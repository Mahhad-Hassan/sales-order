const API_BASE_URL = import.meta.env.PROD ? '/api/frappe-proxy' : '';

interface FrappeMessageResponse {
  message: string;
}

interface FrappeLoginResponse {
  message: string;
}

interface FrappeListResponse<T> {
  data: T[];
}

interface FrappeDataResponse<T> {
  data: T;
}

interface FrappeMethodResponse<T> {
  message: T;
  [key: string]: unknown;
}

export class FrappeRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'FrappeRequestError';
  }
}

function plainText(value: string): string {
  const text =
    typeof DOMParser === 'undefined'
      ? value.replace(/<[^>]*>/g, ' ')
      : (new DOMParser().parseFromString(value, 'text/html').body.textContent ?? '');
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Extracts the user-facing message from a Frappe error response body: the `frappe.throw`
 * messages in `_server_messages`, else `message`, else the text of `exception` without its
 * exception class. Tracebacks (`exc`) are never used.
 */
function serverErrorMessage(body: unknown): string {
  if (!body || typeof body !== 'object') return '';
  const response = body as Record<string, unknown>;
  const messages: string[] = [];

  if (typeof response._server_messages === 'string') {
    try {
      const entries: unknown = JSON.parse(response._server_messages);
      for (const entry of Array.isArray(entries) ? entries : [entries]) {
        let parsed: unknown = entry;
        if (typeof entry === 'string') {
          try {
            parsed = JSON.parse(entry);
          } catch {
            parsed = entry;
          }
        }
        const message =
          typeof parsed === 'string'
            ? parsed
            : parsed && typeof parsed === 'object' && 'message' in parsed
              ? String((parsed as { message: unknown }).message ?? '')
              : '';
        const text = plainText(message);
        if (text && !messages.includes(text)) messages.push(text);
      }
    } catch {
      // Ignore malformed server messages and fall back to the other fields.
    }
  }
  if (messages.length) return messages.join(' ');

  if (typeof response.message === 'string' && response.message.trim()) {
    return plainText(response.message);
  }
  if (typeof response.exception === 'string' && response.exception.trim()) {
    return plainText(response.exception.replace(/^[\w.]+(Error|Exception)\s*:\s*/, ''));
  }
  return '';
}

async function readServerErrorMessage(response: Response): Promise<string> {
  try {
    return serverErrorMessage(JSON.parse(await response.text()));
  } catch {
    return '';
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      credentials: 'include',
      headers: {
        ...(init?.body && !(init.body instanceof FormData)
          ? { 'Content-Type': 'application/json' }
          : {}),
        ...init?.headers,
      },
    });
  } catch {
    throw new Error(
      'The browser did not receive a response from the server. Check network and TLS connectivity, and inspect the browser console for CORS or preflight errors.',
    );
  }

  if (!response.ok) {
    const isLoginRequest = path.split('?')[0] === '/api/method/login';
    if (isLoginRequest && (response.status === 400 || response.status === 401)) {
      throw new FrappeRequestError(
        'The server rejected the login. Check the username and password, or verify the account is allowed to sign in.',
        response.status,
      );
    }
    if (isLoginRequest && response.status === 429) {
      throw new FrappeRequestError(
        'Login attempts are temporarily rate-limited. Wait a moment and try again.',
        response.status,
      );
    }
    if (response.status === 403 && response.headers.get('cf-mitigated') === 'challenge') {
      throw new FrappeRequestError(
        'The API request was blocked by a security challenge. Contact your system administrator to allow this application to access the required routes.',
        response.status,
      );
    }
    if (response.status === 401) {
      if (typeof window !== 'undefined' && !isLoginRequest) {
        window.dispatchEvent(new CustomEvent('frappe:unauthorized', { detail: { path } }));
      }
      throw new FrappeRequestError('Sign-in is required or the session has expired.', response.status);
    }
    const serverMessage = await readServerErrorMessage(response);
    if (response.status === 403) {
      throw new FrappeRequestError(
        serverMessage
          ? `Your account does not have permission for this action: ${serverMessage}`
          : 'Your account does not have permission for this action.',
        response.status,
      );
    }
    if (response.status >= 500) {
      throw new FrappeRequestError(
        serverMessage
          ? `Server error (HTTP ${response.status}): ${serverMessage}`
          : `Server error (HTTP ${response.status}). Please try again later or contact your system administrator.`,
        response.status,
      );
    }
    throw new FrappeRequestError(
      serverMessage || `Request failed (HTTP ${response.status}).`,
      response.status,
    );
  }

  if (response.status === 204) {
    return undefined as T;
  }
  return response.json() as Promise<T>;
}

/** Form metadata per doctype, kept for the browser session. */
const docTypeMetaCache = new Map<string, Promise<Record<string, unknown>>>();

async function loadDocTypeMeta(doctype: string): Promise<Record<string, unknown>> {
  const response = await request<FrappeMethodResponse<unknown>>(
    '/api/method/frappe.desk.form.load.getdoctype',
    { method: 'POST', body: JSON.stringify({ doctype }) },
  );
  const docs = Array.isArray(response.docs) ? (response.docs as Array<Record<string, unknown>>) : [];
  const meta = docs.find((doc) => doc.name === doctype);
  if (!meta) throw new Error(`Frappe did not return the ${doctype} definition.`);
  return meta;
}

function getDocTypeMetaCached(doctype: string): Promise<Record<string, unknown>> {
  let cached = docTypeMetaCache.get(doctype);
  if (!cached) {
    cached = loadDocTypeMeta(doctype);
    docTypeMetaCache.set(doctype, cached);
    cached.catch(() => docTypeMetaCache.delete(doctype));
  }
  return cached;
}

export const frappeApi = {
  /**
   * A doctype's form metadata (fields, and permissions including Custom DocPerm), read the same way
   * Frappe's desk does. Unlike reading the DocType document, this only needs read access to the
   * doctype itself. It is cached for the browser session; reload the page to see changes.
   */
  async getDocTypeMeta<T>(doctype: string): Promise<T> {
    return (await getDocTypeMetaCached(doctype)) as T;
  },

  /**
   * Active workflow of a doctype, taken from its form metadata. Unlike listing the Workflow
   * doctype, this only needs read access to the doctype itself. Cached like the metadata.
   */
  async getActiveWorkflow<T>(doctype: string): Promise<T | null> {
    const meta = await getDocTypeMetaCached(doctype);
    const workflowDocs = Array.isArray(meta.__workflow_docs)
      ? (meta.__workflow_docs as Array<Record<string, unknown>>)
      : [];
    const workflow = workflowDocs.find(
      (doc) =>
        (doc.doctype ?? 'Workflow') === 'Workflow' &&
        doc.document_type === doctype &&
        Number(doc.is_active) === 1,
    );
    return (workflow as T | undefined) ?? null;
  },

  /** The logged-in user's own User Permissions, grouped by allowed doctype. */
  async getCurrentUserPermissions(): Promise<
    Record<string, Array<{ doc: string; applicable_for?: string | null; is_default?: number }>>
  > {
    const response = await request<
      FrappeMethodResponse<
        Record<string, Array<{ doc: string; applicable_for?: string | null; is_default?: number }>>
      >
    >('/api/method/frappe.core.doctype.user_permission.user_permission.get_current_user_permissions', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    return response.message ?? {};
  },

  async getList<T>(
    doctype: string,
    fields: string[],
    filters: unknown[][] = [],
    limitPageLength = 20,
    limitStart = 0,
  ): Promise<T[]> {
    const params = new URLSearchParams({
      fields: JSON.stringify(fields),
      limit_page_length: String(limitPageLength),
      limit_start: String(limitStart),
    });
    if (filters.length) {
      params.set('filters', JSON.stringify(filters));
    }
    const response = await request<FrappeListResponse<T>>(
      `/api/resource/${encodeURIComponent(doctype)}?${params.toString()}`,
    );
    return response.data;
  },

  async getDocument<T>(doctype: string, name: string): Promise<T> {
    const response = await request<FrappeDataResponse<T>>(
      `/api/resource/${encodeURIComponent(doctype)}/${encodeURIComponent(name)}`,
    );
    return response.data;
  },

  async createDocument<T>(doctype: string, document: Record<string, unknown>): Promise<T> {
    const response = await request<FrappeDataResponse<T>>(
      `/api/resource/${encodeURIComponent(doctype)}`,
      { method: 'POST', body: JSON.stringify(document) },
    );
    return response.data;
  },

  async updateDocument<T>(
    doctype: string,
    name: string,
    changes: Record<string, unknown>,
  ): Promise<T> {
    const response = await request<FrappeDataResponse<T>>(
      `/api/resource/${encodeURIComponent(doctype)}/${encodeURIComponent(name)}`,
      { method: 'PUT', body: JSON.stringify(changes) },
    );
    return response.data;
  },

  async deleteDocument(doctype: string, name: string): Promise<void> {
    await request<unknown>(
      `/api/resource/${encodeURIComponent(doctype)}/${encodeURIComponent(name)}`,
      { method: 'DELETE' },
    );
  },

  async callMethod<T>(method: string, args: Record<string, unknown>): Promise<T> {
    const response = await request<FrappeMethodResponse<T>>(
      `/api/method/${method.split('.').map(encodeURIComponent).join('.')}`,
      { method: 'POST', body: JSON.stringify(args) },
    );
    return response.message;
  },

  async callMethodResponse<T>(
    method: string,
    args: Record<string, unknown>,
  ): Promise<FrappeMethodResponse<T>> {
    return request<FrappeMethodResponse<T>>(
      `/api/method/${method.split('.').map(encodeURIComponent).join('.')}`,
      { method: 'POST', body: JSON.stringify(args) },
    );
  },

  /**
   * Link that downloads an attached file through Frappe's permission-checked download method.
   * Unlike the raw `/private/files/...` URL, it goes through the API proxy in production.
   */
  fileDownloadUrl(fileUrl: string): string {
    return `${API_BASE_URL}/api/method/download_file?file_url=${encodeURIComponent(fileUrl)}`;
  },

  async uploadFile<T>(
    file: File,
    doctype: string,
    docname: string,
    isPrivate = true,
  ): Promise<T> {
    const formData = new FormData();
    formData.append('file', file, file.name);
    formData.append('doctype', doctype);
    formData.append('docname', docname);
    formData.append('is_private', isPrivate ? '1' : '0');
    const response = await request<FrappeMethodResponse<T>>('/api/method/upload_file', {
      method: 'POST',
      body: formData,
    });
    return response.message;
  },

  async login(username: string, password: string): Promise<string> {
    await request<FrappeLoginResponse>('/api/method/login', {
      method: 'POST',
      body: JSON.stringify({ usr: username, pwd: password }),
    });
    const response = await request<FrappeMessageResponse>(
      '/api/method/frappe.auth.get_logged_user',
    );
    return response.message;
  },

  async getLoggedUser(): Promise<string> {
    const response = await request<FrappeMessageResponse>(
      '/api/method/frappe.auth.get_logged_user',
    );
    return response.message;
  },

  async logout(): Promise<void> {
    await request<FrappeMessageResponse>('/api/method/logout', {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },
};
