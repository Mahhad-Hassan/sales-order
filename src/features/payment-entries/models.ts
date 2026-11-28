export type PaymentDoctype = 'Payment Entry' | 'Payment Routing';

export type PaymentDestination = '' | 'company' | 'third-party';

export const paymentDestinations: Array<{
  value: Exclude<PaymentDestination, ''>;
  label: string;
  doctype: PaymentDoctype;
}> = [
  { value: 'company', label: 'Payment to Company', doctype: 'Payment Entry' },
  { value: 'third-party', label: 'Payment to 3rd Party', doctype: 'Payment Routing' },
];

export interface PaymentCustomer {
  name: string;
  customer_name?: string | null;
}

export interface PaymentCompany {
  name: string;
  default_currency?: string | null;
}

export interface BankModeOfPayment {
  name: string;
  /** Default bank account per company, from the Mode of Payment accounts table. */
  defaultAccounts: Record<string, string>;
}

export interface BankAccountMatch {
  name: string;
  account_name?: string | null;
  bank_account_no?: string | null;
  iban?: string | null;
  party_type?: string | null;
  party?: string | null;
  is_company_account?: number;
  company?: string | null;
  account?: string | null;
}

export interface WorkflowTransition {
  state: string;
  action: string;
  next_state: string;
  allowed: string;
  condition?: string | null;
}

export interface WorkflowConfiguration {
  name: string;
  document_type: string;
  workflow_state_field: string;
  is_active: number;
  states?: Array<{ state: string; doc_status: number | string }>;
  transitions?: WorkflowTransition[];
}

export interface PaymentOptions {
  customers: PaymentCustomer[];
  companies: PaymentCompany[];
  modesOfPayment: BankModeOfPayment[];
  workflows: Record<PaymentDoctype, WorkflowConfiguration | null>;
}

export interface PaymentEntryRecord extends Record<string, unknown> {
  name: string;
  docstatus: number;
  company: string;
  posting_date: string;
  payment_type: string;
  party_type: string;
  party: string;
  party_name?: string | null;
  mode_of_payment?: string | null;
  paid_amount?: number | null;
  paid_to?: string | null;
  bank_account?: string | null;
  reference_no?: string | null;
  reference_date?: string | null;
}

export interface PaymentRoutingRecord extends Record<string, unknown> {
  name: string;
  docstatus: number;
  company: string;
  posting_date: string;
  mode_of_payment?: string | null;
  party_type_1?: string | null;
  party_1?: string | null;
  party_type_2?: string | null;
  party_2?: string | null;
  paid_amount_1?: number | null;
  reference_no_1?: string | null;
  reference_date_1?: string | null;
  payment_entry_1?: string | null;
  payment_entry_2?: string | null;
}

export type PaymentRecord = PaymentEntryRecord | PaymentRoutingRecord;

export interface PaymentListRecord {
  doctype: PaymentDoctype;
  name: string;
  destination: string;
  customer: string;
  customerName: string;
  paidTo: string;
  amount: number;
  modeOfPayment: string;
  postingDate: string;
  referenceNo: string;
  status: string;
}

export interface PaymentAttachment {
  name: string;
  file_name: string;
  file_url: string;
}

export interface PaymentFormValues {
  destination: PaymentDestination;
  company: string;
  customer: string;
  customerName: string;
  modeOfPayment: string;
  accountNo: string;
  amount: string;
  referenceNo: string;
  referenceDate: string;
}
