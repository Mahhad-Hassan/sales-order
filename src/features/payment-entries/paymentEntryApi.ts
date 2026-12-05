import { FrappeRequestError, frappeApi } from '../../services/frappeApi';
import type {
  BankAccountMatch,
  BankModeOfPayment,
  PaymentAttachment,
  PaymentCompany,
  PaymentCustomer,
  PaymentDoctype,
  PaymentEntryRecord,
  PaymentListRecord,
  PaymentOptions,
  PaymentRecord,
  PaymentRoutingRecord,
  WorkflowConfiguration,
  WorkflowTransition,
} from './models';

interface ModeOfPaymentDocument {
  name: string;
  type?: string | null;
  enabled?: number;
  accounts?: Array<{ company?: string | null; default_account?: string | null }>;
}

const bankAccountFields = [
  'name',
  'account_name',
  'bank_account_no',
  'iban',
  'party_type',
  'party',
  'is_company_account',
  'company',
  'account',
];

/** Party types a 3rd-party bank account may belong to on a Payment Routing. */
const routingPartyTypes = ['Customer', 'Supplier', 'Employee'];

async function getAllPages<T>(
  doctype: string,
  fields: string[],
  filters: unknown[][] = [],
): Promise<T[]> {
  const pageSize = 500;
  const results: T[] = [];
  for (let start = 0; ; start += pageSize) {
    const page = await frappeApi.getList<T>(doctype, fields, filters, pageSize, start);
    results.push(...page);
    if (page.length < pageSize) return results;
  }
}

async function getWorkflow(doctype: PaymentDoctype): Promise<WorkflowConfiguration | null> {
  const workflow = await frappeApi.getActiveWorkflow<WorkflowConfiguration>(doctype);
  return workflow
    ? { ...workflow, states: workflow.states ?? [], transitions: workflow.transitions ?? [] }
    : null;
}

async function getBankModesOfPayment(): Promise<BankModeOfPayment[]> {
  const names = await getAllPages<{ name: string }>(
    'Mode of Payment',
    ['name'],
    [
      ['type', '=', 'Bank'],
      ['enabled', '=', 1],
    ],
  );
  const documents = await Promise.all(
    names.map(({ name }) => frappeApi.getDocument<ModeOfPaymentDocument>('Mode of Payment', name)),
  );
  return documents
    .filter((mode) => mode.type === 'Bank' && Number(mode.enabled ?? 1) === 1)
    .map((mode) => ({
      name: mode.name,
      defaultAccounts: Object.fromEntries(
        (mode.accounts ?? [])
          .filter((row) => row.company && row.default_account)
          .map((row) => [row.company as string, row.default_account as string]),
      ),
    }))
    .filter((mode) => Object.keys(mode.defaultAccounts).length > 0)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function loadPaymentOptions(): Promise<PaymentOptions> {
  const [customers, allCompanies, permissions, modesOfPayment, entryWorkflow, routingWorkflow] =
    await Promise.all([
      getAllPages<PaymentCustomer>('Customer', ['name', 'customer_name'], [['disabled', '=', 0]]),
      getAllPages<PaymentCompany>('Company', ['name', 'default_currency']),
      frappeApi.getCurrentUserPermissions(),
      getBankModesOfPayment(),
      getWorkflow('Payment Entry'),
      getWorkflow('Payment Routing'),
    ]);
  const applicableCompanyPermissions = (permissions.Company ?? []).filter(
    (permission) =>
      !permission.applicable_for ||
      permission.applicable_for === 'Payment Entry' ||
      permission.applicable_for === 'Payment Routing',
  );
  const allowedCompanies = applicableCompanyPermissions.length
    ? new Set(applicableCompanyPermissions.map((permission) => permission.doc))
    : null;
  return {
    customers,
    companies: allowedCompanies
      ? allCompanies.filter((company) => allowedCompanies.has(company.name))
      : allCompanies,
    modesOfPayment,
    workflows: { 'Payment Entry': entryWorkflow, 'Payment Routing': routingWorkflow },
  };
}

/**
 * Finds the single enabled Bank Account with this account number (or IBAN).
 * Throws a user-facing error when there is no match or more than one.
 */
export async function lookupBankAccount(accountNo: string): Promise<BankAccountMatch> {
  const value = accountNo.trim();
  if (!value) throw new Error('Enter an account number.');
  let matches = await frappeApi.getList<BankAccountMatch>(
    'Bank Account',
    bankAccountFields,
    [
      ['bank_account_no', '=', value],
      ['disabled', '=', 0],
    ],
    2,
  );
  if (!matches.length) {
    matches = await frappeApi.getList<BankAccountMatch>(
      'Bank Account',
      bankAccountFields,
      [
        ['iban', '=', value],
        ['disabled', '=', 0],
      ],
      2,
    );
  }
  if (!matches.length) throw new Error(`No bank account was found with account number ${value}.`);
  if (matches.length > 1) {
    throw new Error(
      `More than one bank account uses account number ${value}. Ask your administrator to correct the bank account records.`,
    );
  }
  return matches[0];
}

export async function getCompanyBankAccounts(company: string): Promise<BankAccountMatch[]> {
  if (!company) return [];
  return getAllPages<BankAccountMatch>('Bank Account', bankAccountFields, [
    ['company', '=', company],
    ['is_company_account', '=', 1],
    ['disabled', '=', 0],
  ]);
}

/** Checks that a looked-up account can be used for the chosen destination. */
export function bankAccountProblem(
  match: BankAccountMatch,
  destination: 'company' | 'third-party',
  company: string,
): string {
  const number = match.bank_account_no || match.iban || match.name;
  if (destination === 'company') {
    if (Number(match.is_company_account) !== 1 || !match.account) {
      return `Account ${number} is not a company bank account. Choose Payment to 3rd Party for payments into someone else's account.`;
    }
    if (company && match.company !== company) {
      return `Account ${number} does not belong to ${company}.`;
    }
    return '';
  }
  if (Number(match.is_company_account) === 1) {
    return `Account ${number} is a company bank account. Choose Payment to Company instead.`;
  }
  if (!match.party_type || !match.party || !routingPartyTypes.includes(match.party_type)) {
    return `Account ${number} is not linked to a customer, supplier, or employee.`;
  }
  return '';
}

/** Account holder name to show next to a matched account number. */
export function bankAccountHolder(match: BankAccountMatch): string {
  return match.account_name || match.party || match.name;
}

async function findBankAccount(filters: unknown[][]): Promise<BankAccountMatch | null> {
  const matches = await frappeApi.getList<BankAccountMatch>(
    'Bank Account',
    [...bankAccountFields, 'is_default'],
    [...filters, ['disabled', '=', 0]],
    20,
  );
  return (
    matches.find((match) => Number((match as { is_default?: number }).is_default) === 1) ??
    matches[0] ??
    null
  );
}

/** Bank account behind a saved Payment Entry (company side). */
export async function getEntryBankAccount(
  record: PaymentEntryRecord,
): Promise<BankAccountMatch | null> {
  if (record.bank_account) {
    const match = await findBankAccount([['name', '=', record.bank_account]]);
    if (match) return match;
  }
  return record.paid_to
    ? findBankAccount([
        ['account', '=', record.paid_to],
        ['is_company_account', '=', 1],
      ])
    : null;
}

/** Bank account behind a saved Payment Routing (3rd-party side). */
export function getRoutingBankAccount(
  record: PaymentRoutingRecord,
): Promise<BankAccountMatch | null> {
  if (!record.party_type_2 || !record.party_2) return Promise.resolve(null);
  return findBankAccount([
    ['party_type', '=', record.party_type_2],
    ['party', '=', record.party_2],
    ['is_company_account', '=', 0],
  ]);
}

export function getPaymentDocument<T extends PaymentRecord>(
  doctype: PaymentDoctype,
  name: string,
): Promise<T> {
  return frappeApi.getDocument<T>(doctype, name);
}

export function savePaymentDocument<T extends PaymentRecord>(
  doctype: PaymentDoctype,
  document: Record<string, unknown>,
  name?: string,
): Promise<T> {
  return name
    ? frappeApi.updateDocument<T>(doctype, name, document)
    : frappeApi.createDocument<T>(doctype, document);
}

export function getPaymentAttachments(
  doctype: PaymentDoctype,
  name: string,
): Promise<PaymentAttachment[]> {
  return frappeApi.getList<PaymentAttachment>(
    'File',
    ['name', 'file_name', 'file_url'],
    [
      ['attached_to_doctype', '=', doctype],
      ['attached_to_name', '=', name],
    ],
    500,
  );
}

/** Attaches a file to a saved Payment Entry or Payment Routing as a private file. */
export function attachPaymentFile(
  doctype: PaymentDoctype,
  name: string,
  file: File,
): Promise<PaymentAttachment> {
  return frappeApi.uploadFile<PaymentAttachment>(file, doctype, name, true);
}

export function attachmentDownloadUrl(attachment: PaymentAttachment): string {
  return frappeApi.fileDownloadUrl(attachment.file_url);
}

export function submitPaymentDocument<T extends PaymentRecord>(document: T): Promise<T> {
  return frappeApi.callMethod<T>('frappe.client.submit', { doc: JSON.stringify(document) });
}

export async function getWorkflowTransitions(
  doctype: PaymentDoctype,
  name: string,
): Promise<WorkflowTransition[]> {
  const workflow = await getWorkflow(doctype);
  const stateField = workflow?.workflow_state_field?.trim();
  if (!name || !workflow || !stateField) return [];
  const document = await getPaymentDocument(doctype, name);
  if (typeof document[stateField] !== 'string' || !String(document[stateField]).trim()) return [];
  return frappeApi.callMethod<WorkflowTransition[]>('frappe.model.workflow.get_transitions', {
    doc: JSON.stringify(document),
  });
}

export async function applyWorkflowAction<T extends PaymentRecord>(
  doctype: PaymentDoctype,
  name: string,
  action: string,
): Promise<T> {
  const transitions = await getWorkflowTransitions(doctype, name);
  if (!transitions.some((transition) => transition.action === action)) {
    throw new Error(
      `This workflow action is no longer available for your account. Refresh the ${doctype} and try again.`,
    );
  }
  await frappeApi.callMethodResponse<unknown>('frappe.model.workflow.apply_workflow', {
    doc: JSON.stringify({ doctype, name }),
    action,
  });
  return getPaymentDocument<T>(doctype, name);
}

export function formatAmount(value: number): string {
  return value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function paymentPath(record: { doctype: PaymentDoctype; name: string }): string {
  return record.doctype === 'Payment Routing'
    ? `/payment-routing/${encodeURIComponent(record.name)}`
    : `/payment-entry/${encodeURIComponent(record.name)}`;
}

export function documentStatus(
  record: Record<string, unknown> & { docstatus: number },
  workflow: WorkflowConfiguration | null,
): string {
  const stateField = workflow?.workflow_state_field?.trim();
  const state = stateField ? record[stateField] : undefined;
  if (typeof state === 'string' && state.trim()) return state;
  return record.docstatus === 1 ? 'Submitted' : record.docstatus === 2 ? 'Cancelled' : 'Draft';
}

/**
 * Customer bank payments for the list page: Payment Routings that receive from a customer, and
 * Payment Entries received from a customer through a bank mode of payment. Payment Entries that a
 * Payment Routing created are left out, since they are shown through their routing.
 */
export async function getPayments(
  options: PaymentOptions,
): Promise<{ records: PaymentListRecord[]; warnings: string[] }> {
  const routingWorkflow = options.workflows['Payment Routing'];
  const entryWorkflow = options.workflows['Payment Entry'];
  const routingStateField = routingWorkflow?.workflow_state_field?.trim();
  const entryStateField = entryWorkflow?.workflow_state_field?.trim();
  const bankModes = options.modesOfPayment.map((mode) => mode.name);
  const customerNames = new Map(
    options.customers.map((customer) => [customer.name, customer.customer_name || customer.name]),
  );

  let routingWarning = '';
  const [routings, entries] = await Promise.all([
    getAllPages<PaymentRoutingRecord>(
      'Payment Routing',
      [
        'name',
        'docstatus',
        'posting_date',
        'mode_of_payment',
        'party_1',
        'party_2',
        'paid_amount_1',
        'reference_no_1',
        'payment_entry_1',
        'payment_entry_2',
        'pe_1_ref_field',
        'pe_2_ref_field',
        ...(routingStateField ? [routingStateField] : []),
      ],
      [
        ['party_type_1', '=', 'Customer'],
        ['payment_type_1', '=', 'Receive'],
      ],
    ).catch((error: unknown) => {
      if (error instanceof FrappeRequestError && error.status === 404) {
        routingWarning =
          'Payment Routing records are unavailable because the Payment Routing DocType was not found in Frappe. Payment Entries to the company are still shown.';
        return [] as PaymentRoutingRecord[];
      }
      throw error;
    }),
    bankModes.length
      ? getAllPages<PaymentEntryRecord>(
          'Payment Entry',
          [
            'name',
            'docstatus',
            'posting_date',
            'mode_of_payment',
            'party',
            'party_name',
            'paid_amount',
            'paid_to',
            'reference_no',
            ...(entryStateField ? [entryStateField] : []),
          ],
          [
            ['payment_type', '=', 'Receive'],
            ['party_type', '=', 'Customer'],
            ['mode_of_payment', 'in', bankModes],
          ],
        )
      : Promise.resolve([] as PaymentEntryRecord[]),
  ]);

  const routedEntries = new Set(
    routings.flatMap((routing) =>
      ['payment_entry_1', 'payment_entry_2', 'pe_1_ref_field', 'pe_2_ref_field']
        .map((field) => routing[field])
        .filter((value): value is string => typeof value === 'string' && Boolean(value)),
    ),
  );

  const records = [
    ...routings.map((routing): PaymentListRecord => ({
      doctype: 'Payment Routing',
      name: routing.name,
      destination: 'Payment to 3rd Party',
      customer: routing.party_1 ?? '',
      customerName: customerNames.get(routing.party_1 ?? '') ?? routing.party_1 ?? '',
      paidTo: routing.party_2 ?? '',
      amount: Number(routing.paid_amount_1 ?? 0),
      modeOfPayment: routing.mode_of_payment ?? '',
      postingDate: routing.posting_date ?? '',
      referenceNo: routing.reference_no_1 ?? '',
      status: documentStatus(routing, routingWorkflow),
    })),
    ...entries
      .filter((entry) => !routedEntries.has(entry.name))
      .map((entry): PaymentListRecord => ({
        doctype: 'Payment Entry',
        name: entry.name,
        destination: 'Payment to Company',
        customer: entry.party,
        customerName: entry.party_name || customerNames.get(entry.party) || entry.party,
        paidTo: entry.paid_to ?? '',
        amount: Number(entry.paid_amount ?? 0),
        modeOfPayment: entry.mode_of_payment ?? '',
        postingDate: entry.posting_date ?? '',
        referenceNo: entry.reference_no ?? '',
        status: documentStatus(entry, entryWorkflow),
      })),
  ].sort((a, b) => b.postingDate.localeCompare(a.postingDate) || b.name.localeCompare(a.name));
  return { records, warnings: routingWarning ? [routingWarning] : [] };
}
