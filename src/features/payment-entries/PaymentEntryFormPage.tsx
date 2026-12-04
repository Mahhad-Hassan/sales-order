import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import {
  applyWorkflowAction,
  attachmentDownloadUrl,
  attachPaymentFile,
  bankAccountHolder,
  bankAccountProblem,
  documentStatus,
  getEntryBankAccount,
  getCompanyBankAccounts,
  getPaymentAttachments,
  getPaymentDocument,
  getRoutingBankAccount,
  getWorkflowTransitions,
  loadPaymentOptions,
  lookupBankAccount,
  paymentPath,
  savePaymentDocument,
  submitPaymentDocument,
} from './paymentEntryApi';
import {
  paymentDestinations,
  type BankAccountMatch,
  type PaymentAttachment,
  type PaymentDestination,
  type PaymentDoctype,
  type PaymentEntryRecord,
  type PaymentFormValues,
  type PaymentOptions,
  type PaymentRecord,
  type PaymentRoutingRecord,
  type WorkflowTransition,
} from './models';

const cardClass = 'rounded-2xl border border-[#e3eae6] bg-white p-5 shadow-sm sm:p-6';
const fieldClass = 'form-field flex min-w-0 flex-col gap-1.5 text-sm font-semibold text-[#344a42]';
const inputClass =
  'form-input min-h-11 w-full rounded-[10px] border border-[#d6e0da] bg-white px-3 text-sm font-normal text-[#263b34] outline-none focus:border-[#24765f] focus:ring-2 focus:ring-[#24765f]/20 disabled:cursor-not-allowed disabled:bg-[#f3f5f3] disabled:text-[#6d7d77]';
const sectionTitleClass =
  'm-0 mb-4 flex items-center gap-2 text-lg font-extrabold text-[#14332b] before:h-5 before:w-1 before:rounded-full before:bg-[#24765f] before:content-[""]';

const today = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

function emptyForm(): PaymentFormValues {
  return {
    destination: '',
    company: '',
    customer: '',
    customerName: '',
    modeOfPayment: '',
    accountNo: '',
    amount: '',
    referenceNo: '',
    referenceDate: today(),
  };
}

function doctypeFor(destination: Exclude<PaymentDestination, ''>): PaymentDoctype {
  return destination === 'company' ? 'Payment Entry' : 'Payment Routing';
}

function accountNumberOf(match: BankAccountMatch | null): string {
  return match?.bank_account_no || match?.iban || '';
}

function valuesFromRecord(
  doctype: PaymentDoctype,
  record: PaymentRecord,
  match: BankAccountMatch | null,
  options: PaymentOptions | null,
): PaymentFormValues {
  const customerName = (customer: string) =>
    options?.customers.find((option) => option.name === customer)?.customer_name || customer;
  if (doctype === 'Payment Entry') {
    const entry = record as PaymentEntryRecord;
    return {
      destination: 'company',
      company: entry.company,
      customer: entry.party,
      customerName: entry.party_name || customerName(entry.party),
      modeOfPayment: entry.mode_of_payment ?? '',
      accountNo: accountNumberOf(match),
      amount: entry.paid_amount == null ? '' : String(entry.paid_amount),
      referenceNo: entry.reference_no ?? '',
      referenceDate: entry.reference_date ?? '',
    };
  }
  const routing = record as PaymentRoutingRecord;
  return {
    destination: 'third-party',
    company: routing.company,
    customer: routing.party_1 ?? '',
    customerName: customerName(routing.party_1 ?? ''),
    modeOfPayment: routing.mode_of_payment ?? '',
    accountNo: accountNumberOf(match),
    amount: routing.paid_amount_1 == null ? '' : String(routing.paid_amount_1),
    referenceNo: routing.reference_no_1 ?? '',
    referenceDate: routing.reference_date_1 ?? '',
  };
}

function Field({
  label,
  children,
  className = '',
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={`${fieldClass} ${className}`}>
      <span>{label}</span>
      {children}
    </label>
  );
}

function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : 'Unexpected Frappe error.';
}

export function PaymentEntryFormPage({
  doctype: routeDoctype = 'Payment Entry',
}: {
  doctype?: PaymentDoctype;
}) {
  const { name: routeName = '' } = useParams();
  const name = routeName === 'new' ? '' : routeName;
  const { currentUser, logout } = useAuth();
  const navigate = useNavigate();
  const [options, setOptions] = useState<PaymentOptions | null>(null);
  const [values, setValues] = useState<PaymentFormValues>(emptyForm);
  const [record, setRecord] = useState<PaymentRecord | null>(null);
  const [recordDoctype, setRecordDoctype] = useState<PaymentDoctype | null>(null);
  const [accountMatch, setAccountMatch] = useState<BankAccountMatch | null>(null);
  const [companyBankAccounts, setCompanyBankAccounts] = useState<BankAccountMatch[]>([]);
  const [companyAccountsLoading, setCompanyAccountsLoading] = useState(false);
  const [companyAccountsError, setCompanyAccountsError] = useState('');
  const [accountChecking, setAccountChecking] = useState(false);
  const [accountError, setAccountError] = useState('');
  const [loadingOptions, setLoadingOptions] = useState(true);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [summaryError, setSummaryError] = useState('');
  const [workflowError, setWorkflowError] = useState('');
  const [transitions, setTransitions] = useState<WorkflowTransition[]>([]);
  const [transitionsLoading, setTransitionsLoading] = useState(false);
  const [customerDropdownOpen, setCustomerDropdownOpen] = useState(false);
  const [customerSearch, setCustomerSearch] = useState('');
  const [attachments, setAttachments] = useState<PaymentAttachment[]>([]);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [attaching, setAttaching] = useState(false);
  const [attachmentError, setAttachmentError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);

  const destination = values.destination;
  const doctype: PaymentDoctype | null =
    recordDoctype ?? (destination ? doctypeFor(destination) : null);
  const workflow = doctype ? (options?.workflows[doctype] ?? null) : null;
  const workflowActive = Boolean(
    workflow && Number(workflow.is_active) === 1 && workflow.workflow_state_field.trim(),
  );
  const docstatus = record?.docstatus ?? 0;
  const isReadOnly = Boolean(record && docstatus !== 0);
  const accountCustomer =
    destination === 'company' && accountMatch?.party_type === 'Customer' && accountMatch.party
      ? accountMatch.party
      : '';
  const customerReadOnly = isReadOnly || Boolean(accountCustomer);

  const modeChoices = useMemo(() => {
    const available = (options?.modesOfPayment ?? [])
      .filter((mode) => Boolean(mode.defaultAccounts[values.company]))
      .map((mode) => mode.name);
    return values.modeOfPayment && !available.includes(values.modeOfPayment)
      ? [values.modeOfPayment, ...available]
      : available;
  }, [options?.modesOfPayment, values.company, values.modeOfPayment]);
  const filteredCustomers = useMemo(() => {
    const query = customerSearch.trim().toLocaleLowerCase();
    return (options?.customers ?? []).filter((customer) => {
      const customerName = customer.customer_name || customer.name;
      return (
        !query ||
        customerName.toLocaleLowerCase().includes(query) ||
        customer.name.toLocaleLowerCase().includes(query)
      );
    });
  }, [customerSearch, options?.customers]);

  async function showRecord(
    target: PaymentDoctype,
    saved: PaymentRecord,
    loadedOptions: PaymentOptions | null,
  ) {
    const match =
      target === 'Payment Entry'
        ? await getEntryBankAccount(saved as PaymentEntryRecord)
        : await getRoutingBankAccount(saved as PaymentRoutingRecord);
    setRecord(saved);
    setRecordDoctype(target);
    setAccountMatch(match);
    setAccountError('');
    setValues(valuesFromRecord(target, saved, match, loadedOptions));
  }

  async function refreshAttachments(target: PaymentDoctype, savedName: string) {
    try {
      setAttachments(await getPaymentAttachments(target, savedName));
    } catch (cause) {
      setAttachmentError(`Could not load attachments: ${errorText(cause)}`);
    }
  }

  /** Uploads files to a saved document and returns an error message for any that failed. */
  async function uploadFiles(target: PaymentDoctype, savedName: string, files: File[]) {
    const failed: string[] = [];
    for (const file of files) {
      try {
        await attachPaymentFile(target, savedName, file);
      } catch (cause) {
        failed.push(`"${file.name}" (${errorText(cause)})`);
      }
    }
    await refreshAttachments(target, savedName);
    return failed.length ? `Could not attach ${failed.join(', ')}.` : '';
  }

  async function addFiles(files: File[]) {
    if (!files.length) return;
    setAttachmentError('');
    if (!record || !doctype) {
      setPendingFiles((current) => [...current, ...files]);
      return;
    }
    setAttaching(true);
    try {
      setAttachmentError(await uploadFiles(doctype, record.name, files));
    } finally {
      setAttaching(false);
    }
  }

  async function refreshTransitions(target: PaymentDoctype, savedName: string) {
    setTransitionsLoading(true);
    setWorkflowError('');
    try {
      setTransitions(await getWorkflowTransitions(target, savedName));
    } catch (cause) {
      setWorkflowError(`Could not load workflow actions: ${errorText(cause)}`);
    } finally {
      setTransitionsLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    async function initialize() {
      setLoadingOptions(true);
      setError('');
      setMessage('');
      try {
        const loaded = await loadPaymentOptions();
        if (!active) return;
        setOptions(loaded);
        if (!name) {
          setValues({
            ...emptyForm(),
            company: loaded.companies.length === 1 ? loaded.companies[0].name : '',
          });
          setRecord(null);
          setRecordDoctype(null);
          setAccountMatch(null);
          setAccountError('');
          setTransitions([]);
          setAttachments([]);
          setPendingFiles([]);
          setAttachmentError('');
          return;
        }

        setLoading(true);
        const loadedRecord = await getPaymentDocument<PaymentRecord>(routeDoctype, name);
        if (!active) return;
        const customer =
          routeDoctype === 'Payment Entry'
            ? (loadedRecord as PaymentEntryRecord).party
            : ((loadedRecord as PaymentRoutingRecord).party_1 ?? '');
        if (customer && !loaded.customers.some((option) => option.name === customer)) {
          loaded.customers.push({
            name: customer,
            customer_name:
              routeDoctype === 'Payment Entry'
                ? (loadedRecord as PaymentEntryRecord).party_name
                : customer,
          });
          setOptions({ ...loaded, customers: [...loaded.customers] });
        }
        await showRecord(routeDoctype, loadedRecord, loaded);
        if (!active) return;
        setAttachmentError('');
        await refreshAttachments(routeDoctype, name);
        if (!active) return;
        const recordWorkflow = loaded.workflows[routeDoctype];
        if (
          recordWorkflow &&
          Number(recordWorkflow.is_active) === 1 &&
          recordWorkflow.workflow_state_field.trim() &&
          Number(loadedRecord.docstatus) !== 2
        ) {
          await refreshTransitions(routeDoctype, name);
        } else {
          setTransitions([]);
        }
      } catch (cause) {
        if (active)
          setError(
            `Could not load ${name ? `${routeDoctype} ${name}` : 'Payment Entry options'}: ${errorText(cause)}`,
          );
      } finally {
        if (active) {
          setLoadingOptions(false);
          setLoading(false);
        }
      }
    }
    void initialize();
    return () => {
      active = false;
    };
    // showRecord and refreshTransitions only use state setters and their arguments.
  }, [name, routeDoctype]);

  useEffect(() => {
    let active = true;
    if (destination !== 'company' || !values.company) {
      setCompanyBankAccounts([]);
      setCompanyAccountsError('');
      setCompanyAccountsLoading(false);
      return () => {
        active = false;
      };
    }

    setCompanyAccountsLoading(true);
    setCompanyAccountsError('');
    void getCompanyBankAccounts(values.company)
      .then((accounts) => {
        if (active) setCompanyBankAccounts(accounts);
      })
      .catch((cause: unknown) => {
        if (active) {
          setCompanyBankAccounts([]);
          setCompanyAccountsError(`Could not load company bank accounts: ${errorText(cause)}`);
        }
      })
      .finally(() => {
        if (active) setCompanyAccountsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [destination, values.company]);

  function setField<K extends keyof PaymentFormValues>(field: K, value: PaymentFormValues[K]) {
    setValues((current) => ({ ...current, [field]: value }));
  }

  function setDestination(value: PaymentDestination) {
    setValues((current) => ({ ...current, destination: value, accountNo: '' }));
    setAccountMatch(null);
    setAccountError('');
    setError('');
    setMessage('');
  }

  function setCompany(value: string) {
    setValues((current) => ({
      ...current,
      company: value,
      modeOfPayment: '',
      accountNo: '',
    }));
    setAccountMatch(null);
    setAccountError('');
  }

  function setAccountNo(value: string) {
    setField('accountNo', value);
    setAccountMatch(null);
    setAccountError('');
  }

  function setCustomerFromAccount(customerName: string) {
    const customer = options?.customers.find((option) => option.name === customerName);
    setValues((current) => ({
      ...current,
      customer: customerName,
      customerName: customer?.customer_name || customerName,
    }));
    setCustomerDropdownOpen(false);
    setCustomerSearch('');
  }

  function selectCompanyAccount(accountName: string) {
    const match = companyBankAccounts.find((account) => account.name === accountName) ?? null;
    setAccountMatch(match);
    setAccountError('');
    setField('accountNo', match?.bank_account_no || match?.iban || '');
    if (match?.party_type === 'Customer' && match.party) {
      setCustomerFromAccount(match.party);
    }
  }

  function selectCustomer(customer: { name: string; customer_name?: string | null }) {
    setValues((current) => ({
      ...current,
      customer: customer.name,
      customerName: customer.customer_name || customer.name,
    }));
    setCustomerDropdownOpen(false);
    setCustomerSearch('');
  }

  /** Looks up the entered account number and checks it fits the chosen destination. */
  async function checkAccount(): Promise<BankAccountMatch | null> {
    if (!destination) return null;
    const accountNo = values.accountNo.trim();
    if (
      accountMatch &&
      (accountMatch.bank_account_no === accountNo ||
        accountMatch.iban === accountNo ||
        accountMatch.name === accountNo)
    ) {
      const problem = bankAccountProblem(accountMatch, destination, values.company);
      setAccountError(problem);
      return problem ? null : accountMatch;
    }
    setAccountMatch(null);
    setAccountError('');
    if (!accountNo) return null;
    setAccountChecking(true);
    try {
      const match = await lookupBankAccount(accountNo);
      setAccountMatch(match);
      if (destination === 'company' && match.party_type === 'Customer' && match.party) {
        setCustomerFromAccount(match.party);
      }
      const problem = bankAccountProblem(match, destination, values.company);
      if (problem) {
        setAccountError(problem);
        return null;
      }
      setAccountMatch(match);
      return match;
    } catch (cause) {
      setAccountError(errorText(cause));
      return null;
    } finally {
      setAccountChecking(false);
    }
  }

  async function completeSave(
    submit: boolean,
    workflowAction = false,
    existingAction?: string,
    fromSummary = false,
  ) {
    if (loadingOptions || loading || saving || isReadOnly) return;
    setError('');
    setMessage('');
    if (fromSummary) setSummaryError('');
    const reportError = (message: string) => {
      if (fromSummary) setSummaryError(message);
      else setError(message);
    };
    if (!destination) {
      reportError('Select where the payment was made: Payment to Company or Payment to 3rd Party.');
      return;
    }
    const target = doctypeFor(destination);
    const requiredMissing =
      !values.company ||
      !values.customer ||
      !values.modeOfPayment ||
      !values.accountNo.trim() ||
      !values.amount.trim() ||
      !values.referenceNo.trim() ||
      !values.referenceDate;
    if (requiredMissing) {
      reportError(
        'Complete the required customer, mode of payment, account number, amount, reference no, and reference date fields.',
      );
      return;
    }
    const amount = Number(values.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      reportError('Enter an amount greater than zero.');
      return;
    }
    const mode = options?.modesOfPayment.find((option) => option.name === values.modeOfPayment);
    const modeAccount = mode?.defaultAccounts[values.company];
    if (!mode || !modeAccount) {
      reportError(`Select a bank mode of payment that is set up for ${values.company}.`);
      return;
    }

    setSaving(true);
    try {
      const match = await checkAccount();
      if (!match) {
        reportError('Enter a valid account number before saving.');
        return;
      }
      const referenceNo = values.referenceNo.trim();
      const postingDate = (record?.posting_date as string | undefined) || today();
      // Hidden values are filled in here or left empty for the backend to fill. Accounts the
      // backend derives are sent empty so it recomputes them when a draft is changed.
      const document: Record<string, unknown> =
        target === 'Payment Entry'
          ? {
              doctype: target,
              company: values.company,
              posting_date: postingDate,
              payment_type: 'Receive',
              party_type: 'Customer',
              party: values.customer,
              mode_of_payment: mode.name,
              bank_account: match.name,
              paid_from: null,
              paid_to: match.account,
              paid_amount: amount,
              received_amount: amount,
              reference_no: referenceNo,
              reference_date: values.referenceDate,
            }
          : {
              doctype: target,
              company: values.company,
              posting_date: postingDate,
              mode_of_payment: mode.name,
              // Payment Routing looks up this account using the user's default company, not the
              // document's, so it is sent from the Mode of Payment for the selected company.
              account_no: modeAccount,
              payment_type_1: 'Receive',
              party_type_1: 'Customer',
              party_1: values.customer,
              payment_type_2: 'Pay',
              party_type_2: match.party_type,
              party_2: match.party,
              paid_amount_1: amount,
              paid_amount_2: amount,
              received_amount_1: null,
              received_amount_2: null,
              exchange_rate_1: null,
              exchange_rate_2: null,
              base_amount_1: null,
              base_amount_2: null,
              payment_account_1: null,
              payment_account_2: null,
              paid_account_currency_1: null,
              paid_account_currency_2: null,
              reference_no_1: referenceNo,
              reference_date_1: values.referenceDate,
              reference_no_2: referenceNo,
              reference_date_2: values.referenceDate,
            };

      let saved = await savePaymentDocument<PaymentRecord>(target, document, record?.name);
      let submitError = '';
      // Files picked before the first save are attached now, before any submit or workflow
      // action, so the payment proof is on the document when it moves on.
      if (pendingFiles.length) {
        const uploadError = await uploadFiles(target, saved.name, pendingFiles);
        setPendingFiles([]);
        if (uploadError) {
          submitError =
            submit || workflowAction
              ? `Draft was saved, but it was not submitted because a file could not be attached. ${uploadError}`
              : `Draft was saved, but a file could not be attached. ${uploadError}`;
        }
      }
      if (submitError) {
        // Leave the document as a draft so the missing file can be attached first.
      } else if (workflowAction) {
        const action =
          existingAction ?? (await getWorkflowTransitions(target, saved.name))[0]?.action;
        if (!action)
          throw new Error(`No workflow action is currently available for this ${target}.`);
        try {
          saved = await applyWorkflowAction<PaymentRecord>(target, saved.name, action);
        } catch (cause) {
          saved = await getPaymentDocument<PaymentRecord>(target, saved.name);
          submitError = `Draft was saved, but its workflow action could not be applied: ${errorText(cause)}`;
        }
      } else if (submit) {
        try {
          saved = await submitPaymentDocument(saved);
        } catch (cause) {
          saved = await getPaymentDocument<PaymentRecord>(target, saved.name);
          submitError = `Draft was saved, but Frappe could not submit it: ${errorText(cause)}`;
        }
      }
      await showRecord(target, saved, options);
      setError(submitError);
      setMessage(
        submitError
          ? `${target} ${saved.name} remains a draft.`
          : submit
            ? `${target} ${saved.name} submitted successfully.`
            : workflowAction
              ? `${target} ${saved.name} workflow action completed.`
              : `${target} ${saved.name} saved successfully.`,
      );
      const savedPath = paymentPath({ doctype: target, name: saved.name });
      if (saved.name !== name || target !== routeDoctype)
        void navigate(savedPath, { replace: true });
      if (workflowActive && saved.docstatus !== 2) await refreshTransitions(target, saved.name);
      if (fromSummary) {
        if (submitError) {
          setSummaryError(submitError);
        } else {
          setSummaryOpen(false);
        }
      } else if (!submit && !workflowAction && saved.docstatus === 0) {
        setSummaryError(submitError);
        setSummaryOpen(true);
      }
    } catch (cause) {
      if (fromSummary) setSummaryError(errorText(cause));
      else setError(errorText(cause));
    } finally {
      setSaving(false);
    }
  }

  function submitFromSummary() {
    if (workflowActive) {
      const transition =
        transitions.find((option) => option.action.toLocaleLowerCase() === 'submit') ??
        transitions.find((option) => {
          const nextState = workflow?.states?.find((state) => state.state === option.next_state);
          return Number(nextState?.doc_status) === 1;
        });
      if (!transition) {
        setSummaryError('No workflow action is currently available to submit this payment.');
        return;
      }
      void completeSave(false, true, transition.action, true);
      return;
    }
    void completeSave(true, false, undefined, true);
  }

  async function runWorkflowAction(action: string) {
    if (!record || !doctype || saving) return;
    setSaving(true);
    setError('');
    setMessage('');
    setWorkflowError('');
    try {
      const updated = await applyWorkflowAction<PaymentRecord>(doctype, record.name, action);
      await showRecord(doctype, updated, options);
      setMessage(`${doctype} ${updated.name}: ${action} completed.`);
      await refreshTransitions(doctype, updated.name);
    } catch (cause) {
      setWorkflowError(`Could not apply workflow action: ${errorText(cause)}`);
    } finally {
      setSaving(false);
    }
  }

  async function signOut() {
    await logout();
    void navigate('/login', { replace: true });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void completeSave(false);
  }

  const statusLabel = record ? documentStatus(record, workflow) : 'New';
  const routing = recordDoctype === 'Payment Routing' ? (record as PaymentRoutingRecord) : null;
  const linkedEntries = [routing?.payment_entry_1, routing?.payment_entry_2].filter(
    (entry): entry is string => Boolean(entry),
  );
  const destinationLabel =
    paymentDestinations.find((option) => option.value === destination)?.label ?? '';
  const pageTitle = name || 'New Payment Entry';

  return (
    <div className="min-h-screen bg-[#eef1eb]">
      <header className="relative flex min-h-[72px] flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-[#d6e0da] bg-white px-[clamp(20px,5vw,76px)] py-2 max-[580px]:px-3">
        <Link
          className="inline-flex items-center gap-3 text-[#14332b] no-underline"
          to="/home"
          aria-label="Home"
        >
          <span
            className="flex h-10 w-10 items-center justify-center rounded-full bg-[#24765f] text-sm font-extrabold text-white"
            aria-hidden="true"
          >
            AV
          </span>
          <span className="text-left">
            <strong className="block text-[18px] font-extrabold leading-tight">AGROVISIONS</strong>
            <small className="mt-1 block text-xs text-[#6d7d77]">Payment Entry Management</small>
          </span>
        </Link>
        <div className="flex shrink-0 items-center gap-3 max-[380px]:gap-1.5">
          <span className="text-sm font-semibold text-[#24765f] max-[580px]:hidden">
            {currentUser}
          </span>
          <Link
            className="rounded-lg border border-[#d6e0da] bg-white px-3 py-1 text-sm font-bold text-[#24765f] no-underline hover:bg-[#f3f8f5] max-[380px]:px-2 max-[380px]:text-xs"
            to="/home"
          >
            Home
          </Link>
          <button
            className="rounded-lg border border-[#e0e8e4] bg-white px-3 py-1 text-sm font-bold text-[#a34539] hover:bg-[#fff7f6] max-[380px]:px-2 max-[380px]:text-xs"
            type="button"
            onClick={() => void signOut()}
          >
            Sign out
          </button>
        </div>
      </header>

      <section className="bg-[linear-gradient(120deg,#14332b,#24765f)] px-[clamp(20px,5vw,76px)] pt-7 pb-[76px] text-white max-[700px]:px-4 max-[700px]:pt-6 max-[700px]:pb-[68px]">
        <div className="mx-auto w-full max-w-[1200px]">
          <p className="m-0 text-[13px] text-white/75">
            <Link className="text-white/75 no-underline hover:text-white" to="/home">
              Home
            </Link>
            <span className="px-1" aria-hidden="true">
              ›
            </span>
            <Link className="text-white/75 no-underline hover:text-white" to="/payment-entries">
              Payment Entries
            </Link>
            <span className="px-1" aria-hidden="true">
              ›
            </span>
            {name || 'New'}
          </p>
          <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
            <div>
              <h1 className="m-0 text-[clamp(28px,4vw,36px)] font-extrabold leading-tight">
                {pageTitle}
              </h1>
              <p className="mt-2 mb-0 text-sm text-white/80">
                {destinationLabel
                  ? `${destinationLabel} · ${doctype}`
                  : 'Record a customer bank payment.'}
              </p>
            </div>
            {record && (
              <span
                className="rounded-full bg-white/15 px-4 py-2 text-sm font-semibold"
                aria-live="polite"
              >
                {statusLabel}
              </span>
            )}
          </div>
        </div>
      </section>

      <main className="w-full px-4 pb-8 max-[580px]:px-3">
        <section className="mx-auto -mt-12 w-full max-w-[1200px]">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#e3eae6] bg-white p-4 shadow-sm">
            <Link
              className="inline-flex min-h-[42px] items-center rounded-[10px] border border-[#d6e0da] px-[13px] py-2 text-sm font-semibold text-[#24765f] no-underline hover:bg-[#f3f8f5]"
              to="/payment-entries"
            >
              ← Back to Payment Entries
            </Link>
            {record && doctype && (
              <span className="text-sm text-[#6d7d77]">
                {doctype} {record.name} · Status: {statusLabel}
              </span>
            )}
          </div>

          {loadingOptions || loading ? (
            <p
              className="rounded-xl border border-dashed border-[#d6e0da] bg-white p-5 text-center text-sm text-[#6d7d77]"
              role="status"
            >
              {loadingOptions ? 'Loading Payment Entry options...' : 'Loading Payment Entry...'}
            </p>
          ) : !options ? (
            <div
              className="rounded-xl border border-[#f1d4d0] bg-[#fff7f6] p-4 text-sm text-[#a34539]"
              role="alert"
            >
              <p className="m-0">{error || 'Could not load Payment Entry options.'}</p>
              <button
                className="mt-3 rounded-lg border border-[#e8bdb7] bg-white px-3 py-2 font-bold"
                type="button"
                onClick={() => window.location.reload()}
              >
                Try again
              </button>
            </div>
          ) : (
            <form className="grid gap-5" onSubmit={handleSubmit} noValidate>
              <section className={cardClass} aria-label="Payment destination">
                <h2 className={sectionTitleClass}>Payment Destination</h2>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <Field label="Payment Destination *">
                    <select
                      className={inputClass}
                      value={destination}
                      disabled={Boolean(record)}
                      aria-invalid={!destination}
                      onChange={(event) => setDestination(event.target.value as PaymentDestination)}
                    >
                      <option value="" />
                      {paymentDestinations.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                    {!destination ? (
                      <small className="text-xs font-normal text-[#a34539]">Required field</small>
                    ) : (
                      <small className="text-xs font-normal text-[#6d7d77]">
                        {destination === 'company'
                          ? 'The customer paid into a company bank account.'
                          : "The customer paid into a 3rd party's bank account."}
                      </small>
                    )}
                  </Field>
                  {options.companies.length > 1 && (
                    <Field label="Company *">
                      <select
                        className={inputClass}
                        value={values.company}
                        disabled={isReadOnly || Boolean(record)}
                        onChange={(event) => setCompany(event.target.value)}
                      >
                        <option value="">Select company...</option>
                        {options.companies.map((company) => (
                          <option key={company.name} value={company.name}>
                            {company.name}
                          </option>
                        ))}
                      </select>
                    </Field>
                  )}
                </div>
              </section>

              {destination && (
                <section className={cardClass} aria-label="Payment details">
                  <h2 className={sectionTitleClass}>Payment Details</h2>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    <Field label="Customer *">
                      <div className="relative">
                        <button
                          className={`${inputClass} relative flex items-center justify-between text-left`}
                          type="button"
                          aria-haspopup="listbox"
                          aria-expanded={customerDropdownOpen}
                          aria-invalid={!values.customer}
                          disabled={customerReadOnly}
                          onClick={() => {
                            setCustomerDropdownOpen((open) => !open);
                            setCustomerSearch('');
                          }}
                          onKeyDown={(event) => {
                            if (event.key === 'Escape') setCustomerDropdownOpen(false);
                          }}
                        >
                          <span className="truncate">
                            {values.customer
                              ? values.customerName || values.customer
                              : 'Select customer...'}
                          </span>
                          <span
                            aria-hidden="true"
                            className="ml-3 border-x-[5px] border-x-transparent border-t-[6px] border-t-current"
                          />
                        </button>
                        {customerDropdownOpen && (
                          <div
                            className="absolute top-[calc(100%+6px)] right-0 left-0 z-20 max-h-80 overflow-hidden rounded-xl border border-[#d6e0da] bg-white shadow-xl"
                            role="region"
                            aria-label="Customer search"
                          >
                            <input
                              className="w-full border-0 border-b border-[#d6e0da] bg-white px-3 py-2 text-sm outline-none"
                              type="search"
                              autoFocus
                              placeholder="Search customers"
                              aria-label="Search customers"
                              value={customerSearch}
                              onChange={(event) => setCustomerSearch(event.target.value)}
                            />
                            <div
                              className="max-h-64 overflow-y-auto"
                              role="listbox"
                              aria-label="Customer options"
                            >
                              {filteredCustomers.length ? (
                                filteredCustomers.map((customer) => (
                                  <button
                                    className="block w-full border-0 bg-white px-3 py-2 text-left text-sm hover:bg-[#f3f8f5]"
                                    key={customer.name}
                                    type="button"
                                    role="option"
                                    aria-selected={values.customer === customer.name}
                                    onClick={() => selectCustomer(customer)}
                                  >
                                    {customer.customer_name || customer.name}
                                  </button>
                                ))
                              ) : (
                                <p className="m-0 px-3 py-3 text-sm text-[#6d7d77]" role="status">
                                  No matching customers.
                                </p>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                      {!values.customer && (
                        <small className="text-xs font-normal text-[#a34539]">Required field</small>
                      )}
                    </Field>

                    <Field label="Mode of Payment *">
                      <select
                        className={inputClass}
                        value={values.modeOfPayment}
                        disabled={isReadOnly}
                        aria-invalid={!values.modeOfPayment}
                        onChange={(event) => setField('modeOfPayment', event.target.value)}
                      >
                        <option value="">Select mode of payment...</option>
                        {modeChoices.map((mode) => (
                          <option key={mode} value={mode}>
                            {mode}
                          </option>
                        ))}
                      </select>
                      {!isReadOnly && !modeChoices.length && (
                        <small className="text-xs font-normal text-[#a34539]">
                          No bank mode of payment is set up for {values.company || 'this company'}.
                        </small>
                      )}
                    </Field>

                    <Field
                      label={
                        destination === 'company'
                          ? 'Company Account Number *'
                          : 'Paid Into Account Number *'
                      }
                    >
                      {destination === 'company' ? (
                        <select
                          className={inputClass}
                          value={accountMatch?.name ?? ''}
                          disabled={isReadOnly || companyAccountsLoading || !values.company}
                          aria-invalid={Boolean(accountError) || !values.accountNo.trim()}
                          onChange={(event) => selectCompanyAccount(event.target.value)}
                        >
                          <option value="">
                            {companyAccountsLoading
                              ? 'Loading company accounts...'
                              : 'Select company account number...'}
                          </option>
                          {companyBankAccounts.map((account) => (
                            <option key={account.name} value={account.name}>
                              {[account.bank_account_no || account.iban, account.account_name]
                                .filter(Boolean)
                                .join(' - ') || account.name}
                            </option>
                          ))}
                          {accountMatch &&
                            !companyBankAccounts.some(
                              (account) => account.name === accountMatch.name,
                            ) && (
                              <option value={accountMatch.name}>
                                {[
                                  accountMatch.bank_account_no || accountMatch.iban,
                                  accountMatch.account_name,
                                ]
                                  .filter(Boolean)
                                  .join(' - ') || accountMatch.name}
                              </option>
                            )}
                        </select>
                      ) : (
                        <input
                          className={inputClass}
                          value={values.accountNo}
                          disabled={isReadOnly}
                          inputMode="numeric"
                          autoComplete="off"
                          aria-invalid={Boolean(accountError) || !values.accountNo.trim()}
                          placeholder="Enter account number"
                          onChange={(event) => setAccountNo(event.target.value)}
                          onBlur={() => void checkAccount()}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault();
                              void checkAccount();
                            }
                          }}
                        />
                      )}
                      {companyAccountsLoading && destination === 'company' ? (
                        <small className="text-xs font-normal text-[#6d7d77]" role="status">
                          Loading company account numbers...
                        </small>
                      ) : companyAccountsError && destination === 'company' ? (
                        <small className="text-xs font-normal text-[#a34539]" role="alert">
                          {companyAccountsError}
                        </small>
                      ) : accountChecking ? (
                        <small className="text-xs font-normal text-[#6d7d77]" role="status">
                          Checking account number...
                        </small>
                      ) : accountError ? (
                        <small className="text-xs font-normal text-[#a34539]" role="alert">
                          {accountError}
                        </small>
                      ) : accountMatch ? (
                        <small className="text-xs font-semibold text-[#24765f]" role="status">
                          ✓ {bankAccountHolder(accountMatch)}
                        </small>
                      ) : !values.accountNo.trim() &&
                        destination === 'company' &&
                        !companyAccountsLoading &&
                        !companyAccountsError &&
                        values.company &&
                        !companyBankAccounts.length ? (
                        <small className="text-xs font-normal text-[#a34539]" role="status">
                          No enabled company bank accounts found for {values.company}.
                        </small>
                      ) : (
                        !values.accountNo.trim() && (
                          <small className="text-xs font-normal text-[#a34539]">
                            Required field
                          </small>
                        )
                      )}
                    </Field>

                    <Field label="Amount *">
                      <input
                        className={inputClass}
                        type="number"
                        min="0"
                        step="0.01"
                        inputMode="decimal"
                        value={values.amount}
                        disabled={isReadOnly}
                        aria-invalid={!values.amount.trim()}
                        onChange={(event) => setField('amount', event.target.value)}
                      />
                    </Field>

                    <Field label="Reference No *">
                      <input
                        className={inputClass}
                        value={values.referenceNo}
                        disabled={isReadOnly}
                        aria-invalid={!values.referenceNo.trim()}
                        placeholder="Cheque or transaction reference"
                        onChange={(event) => setField('referenceNo', event.target.value)}
                      />
                    </Field>

                    <Field label="Reference Date *">
                      <input
                        className={inputClass}
                        type="date"
                        value={values.referenceDate}
                        disabled={isReadOnly}
                        aria-invalid={!values.referenceDate}
                        onChange={(event) => setField('referenceDate', event.target.value)}
                      />
                    </Field>
                  </div>
                </section>
              )}

              {destination && (
                <section className={cardClass} aria-label="Attachments">
                  <h2 className={sectionTitleClass}>Attachments</h2>
                  {attachments.length > 0 && (
                    <ul className="m-0 mb-3 grid list-none gap-2 p-0 text-sm">
                      {attachments.map((attachment) => (
                        <li key={attachment.name} className="min-w-0 break-words">
                          <a
                            className="font-semibold text-[#24765f] hover:text-[#195b48]"
                            href={attachmentDownloadUrl(attachment)}
                          >
                            {attachment.file_name}
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}
                  {pendingFiles.length > 0 && (
                    <ul className="m-0 mb-3 grid list-none gap-2 p-0 text-sm text-[#344a42]">
                      {pendingFiles.map((file, index) => (
                        <li
                          key={`${file.name}:${index}`}
                          className="flex min-w-0 flex-wrap items-center gap-2"
                        >
                          <span className="break-words">{file.name}</span>
                          <small className="text-xs text-[#6d7d77]">
                            Will be attached when you save.
                          </small>
                          <button
                            className="text-xs font-semibold text-[#a34539] hover:underline"
                            type="button"
                            disabled={saving}
                            onClick={() =>
                              setPendingFiles((current) => current.filter((_, i) => i !== index))
                            }
                          >
                            Remove
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {!attachments.length && !pendingFiles.length && (
                    <p className="m-0 mb-3 text-sm text-[#6d7d77]">No attachments yet.</p>
                  )}
                  {docstatus !== 2 && (
                    <>
                      <input
                        ref={fileInput}
                        className="hidden"
                        type="file"
                        multiple
                        onChange={(event) => {
                          const files = Array.from(event.target.files ?? []);
                          event.target.value = '';
                          void addFiles(files);
                        }}
                      />
                      <button
                        className="text-sm font-bold text-[#24765f] hover:text-[#195b48] hover:underline disabled:opacity-60"
                        type="button"
                        disabled={attaching || saving}
                        onClick={() => fileInput.current?.click()}
                      >
                        {attaching ? 'Attaching...' : '+ Add attachment'}
                      </button>
                    </>
                  )}
                  {attachmentError && (
                    <p className="m-0 mt-2 text-sm text-[#a34539]" role="alert">
                      {attachmentError}
                    </p>
                  )}
                </section>
              )}

              {linkedEntries.length > 0 && (
                <section className={cardClass} aria-label="Linked payment entries">
                  <h2 className={sectionTitleClass}>Linked Payment Entries</h2>
                  <dl className="m-0 grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
                    {linkedEntries.map((entry, index) => (
                      <Info key={entry} label={`Payment Entry ${index + 1}`} value={entry} />
                    ))}
                  </dl>
                </section>
              )}

              {message && (
                <p
                  className="m-0 rounded-xl border border-[#b9dccf] bg-[#e6f3ee] px-4 py-3 text-sm font-semibold text-[#24765f]"
                  role="status"
                >
                  {message}
                </p>
              )}
              {error && (
                <p
                  className="m-0 rounded-xl border border-[#f1d4d0] bg-[#fff7f6] px-4 py-3 text-sm text-[#a34539]"
                  role="alert"
                >
                  {error}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-center gap-3 rounded-2xl border border-[#e3eae6] bg-white p-4 shadow-sm">
                {workflowActive ? (
                  <>
                    {!isReadOnly && (
                      <button
                        className="min-h-11 rounded-[10px] border border-[#d6e0da] px-5 py-2 text-sm font-bold text-[#24765f] disabled:opacity-60"
                        type="submit"
                        disabled={saving}
                      >
                        {saving ? 'Saving...' : 'Save Draft'}
                      </button>
                    )}
                    {transitionsLoading ? (
                      <button
                        className="min-h-11 rounded-xl bg-[#24765f] px-5 py-2 text-sm font-bold text-white disabled:opacity-60"
                        type="button"
                        disabled
                      >
                        Loading workflow...
                      </button>
                    ) : transitions.length ? (
                      transitions.map((transition) => (
                        <button
                          className="min-h-11 rounded-xl bg-[#24765f] px-5 py-2 text-sm font-bold text-white hover:bg-[#195b48] disabled:opacity-60"
                          key={`${transition.action}:${transition.next_state}`}
                          type="button"
                          disabled={saving}
                          onClick={() =>
                            isReadOnly
                              ? void runWorkflowAction(transition.action)
                              : void completeSave(false, true, transition.action)
                          }
                        >
                          {saving ? 'Applying...' : transition.action}
                        </button>
                      ))
                    ) : !record ? (
                      <button
                        className="min-h-11 rounded-xl bg-[#24765f] px-5 py-2 text-sm font-bold text-white disabled:opacity-60"
                        type="button"
                        disabled={saving}
                        onClick={() => void completeSave(false, true)}
                      >
                        {saving ? 'Saving...' : 'Save & Continue'}
                      </button>
                    ) : (
                      !workflowError && (
                        <p className="m-0 text-sm text-[#6d7d77]" role="status">
                          No workflow actions are currently available.
                        </p>
                      )
                    )}
                  </>
                ) : docstatus === 0 ? (
                  <>
                    <button
                      className="min-h-11 rounded-[10px] border border-[#d6e0da] px-5 py-2 text-sm font-bold text-[#24765f] disabled:opacity-60"
                      type="submit"
                      disabled={saving}
                    >
                      {saving ? 'Saving...' : 'Save Draft'}
                    </button>
                  </>
                ) : (
                  <p className="m-0 text-sm text-[#6d7d77]" role="status">
                    This {doctype ?? 'payment'} is {statusLabel.toLocaleLowerCase()}.
                  </p>
                )}
                {workflowError && (
                  <p className="m-0 w-full text-sm text-[#8b3c2c]" role="alert">
                    {workflowError}
                  </p>
                )}
              </div>
            </form>
          )}
        </section>
      </main>
      {summaryOpen && record && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#10251f]/60 p-4"
          role="presentation"
        >
          <section
            className="my-auto w-full max-w-2xl rounded-2xl border border-[#e3eae6] bg-white p-5 shadow-2xl sm:p-7"
            role="dialog"
            aria-modal="true"
            aria-labelledby="payment-summary-title"
            aria-describedby="payment-summary-description"
          >
            <div className="mb-5">
              <p className="mb-1 text-xs font-bold uppercase tracking-wider text-[#24765f]">
                Draft saved
              </p>
              <h2 className="m-0 text-2xl font-extrabold text-[#14332b]" id="payment-summary-title">
                Payment Summary
              </h2>
              <p className="mb-0 mt-2 text-sm text-[#6d7d77]" id="payment-summary-description">
                Review the payment details before submitting.
              </p>
            </div>
            <dl className="m-0 grid grid-cols-1 gap-4 rounded-xl bg-[#f4f7f5] p-4 text-sm sm:grid-cols-2">
              <Info label="Payment ID" value={record.name} />
              <Info label="Payment Destination" value={destinationLabel} />
              <Info label="Company" value={values.company} />
              <Info label="Customer" value={values.customerName || values.customer} />
              <Info label="Mode of Payment" value={values.modeOfPayment} />
              <Info label="Account Number" value={values.accountNo} />
              <Info
                label="Amount"
                value={
                  Number.isFinite(Number(values.amount))
                    ? Number(values.amount).toLocaleString(undefined, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })
                    : values.amount
                }
              />
              <Info label="Reference No" value={values.referenceNo} />
              <Info label="Reference Date" value={values.referenceDate} />
            </dl>
            {summaryError && (
              <p
                className="mb-0 mt-4 rounded-xl border border-[#f1d4d0] bg-[#fff7f6] px-3 py-2 text-sm text-[#a34539]"
                role="alert"
              >
                {summaryError}
              </p>
            )}
            <div className="mt-6 flex flex-wrap justify-end gap-3">
              <button
                className="min-h-11 rounded-[10px] border border-[#d6e0da] bg-white px-5 py-2 text-sm font-bold text-[#24765f] hover:bg-[#f3f8f5] disabled:opacity-60"
                type="button"
                disabled={saving}
                onClick={() => {
                  setSummaryOpen(false);
                  setSummaryError('');
                }}
              >
                Edit
              </button>
              <button
                className="min-h-11 rounded-[10px] bg-[#24765f] px-5 py-2 text-sm font-bold text-white hover:bg-[#195b48] disabled:cursor-wait disabled:opacity-60"
                type="button"
                disabled={
                  saving ||
                  Boolean(summaryError && summaryError.includes('file could not be attached'))
                }
                onClick={submitFromSummary}
              >
                {saving ? 'Submitting...' : 'Submit'}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-bold text-[#6d7d77]">{label}</dt>
      <dd className="m-0 break-words text-[#344a42]">{value || '—'}</dd>
    </div>
  );
}

export default PaymentEntryFormPage;
