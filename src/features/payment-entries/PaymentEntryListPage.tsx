import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { formatAmount, getPayments, loadPaymentOptions, paymentPath } from './paymentEntryApi';
import { paymentDestinations, type PaymentListRecord } from './models';

const pageSize = 20;
const columns =
  'md:grid-cols-[minmax(0,1.1fr)_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,0.8fr)_minmax(0,0.8fr)_minmax(0,0.8fr)]';

export function PaymentEntryListPage() {
  const { currentUser, logout } = useAuth();
  const navigate = useNavigate();
  const [records, setRecords] = useState<PaymentListRecord[]>([]);
  const [searchText, setSearchText] = useState('');
  const [destinationFilter, setDestinationFilter] = useState('all');
  const [currentPage, setCurrentPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [warnings, setWarnings] = useState<string[]>([]);

  async function loadRecords() {
    setLoading(true);
    setError('');
    setWarnings([]);
    try {
      const result = await getPayments(await loadPaymentOptions());
      setRecords(result.records);
      setWarnings(result.warnings);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load Payment Entries.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadRecords();
  }, []);

  const filteredRecords = useMemo(() => {
    const query = searchText.trim().toLocaleLowerCase();
    return records.filter((record) => {
      if (destinationFilter !== 'all' && record.destination !== destinationFilter) return false;
      return (
        !query ||
        [
          record.name,
          record.customer,
          record.customerName,
          record.paidTo,
          record.modeOfPayment,
          record.postingDate,
          record.referenceNo,
          record.status,
        ].some((value) => value?.toLocaleLowerCase().includes(query))
      );
    });
  }, [records, searchText, destinationFilter]);
  const pageCount = Math.max(1, Math.ceil(filteredRecords.length / pageSize));
  const paginatedRecords = filteredRecords.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize,
  );

  useEffect(() => {
    setCurrentPage((page) => Math.min(page, pageCount));
  }, [pageCount]);

  async function signOut() {
    await logout();
    void navigate('/login', { replace: true });
  }

  function setSearch(value: string) {
    setSearchText(value);
    setCurrentPage(1);
  }

  function setDestination(value: string) {
    setDestinationFilter(value);
    setCurrentPage(1);
  }

  return (
    <div className="min-h-screen bg-[#eef1eb]">
      <header className="relative flex min-h-[72px] items-center justify-between border-b border-[#d6e0da] bg-white px-[clamp(20px,5vw,76px)] max-[580px]:px-4">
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
        {currentUser && (
          <div className="flex items-center gap-3">
            <span className="text-sm font-semibold text-[#24765f] max-[580px]:hidden">
              {currentUser}
            </span>
            <Link
              className="rounded-[10px] border border-[#d6e0da] bg-white px-3 py-2 text-sm font-bold text-[#24765f] no-underline hover:bg-[#f3f8f5]"
              to="/home"
            >
              Home
            </Link>
            <button
              className="rounded-[10px] border border-[#d6e0da] bg-white px-3 py-2 text-sm font-bold text-[#24765f] hover:bg-[#f3f8f5]"
              type="button"
              onClick={() => void signOut()}
            >
              Sign out
            </button>
          </div>
        )}
      </header>

      <section className="bg-[linear-gradient(120deg,#14332b,#24765f)] px-[clamp(20px,5vw,76px)] pt-7 pb-[68px] text-white max-[700px]:px-4">
        <div className="mx-auto w-full max-w-[1440px]">
          <p className="m-0 text-[13px] text-white/75">
            <Link className="text-white/75 no-underline hover:text-white" to="/home">
              Home
            </Link>
            <span className="px-1" aria-hidden="true">
              ›
            </span>
            Payment Entries
          </p>
          <h1 className="mt-2 mb-0 text-[clamp(28px,4vw,36px)] font-extrabold leading-tight">
            Payment Entries
          </h1>
          <p className="mt-2 mb-0 text-sm text-white/80">
            Record customer bank payments made to the company or to a 3rd party.
          </p>
        </div>
      </section>

      <main className="w-full px-4 pb-8 max-[580px]:px-3">
        <section
          className="mx-auto -mt-10 w-full max-w-[1440px] rounded-2xl border border-[#e3eae6] bg-white p-6 shadow-sm max-[580px]:p-4"
          aria-labelledby="payment-records-title"
        >
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <h2 className="m-0 text-xl font-extrabold text-[#14332b]" id="payment-records-title">
                Payment Entry Records
              </h2>
              <p
                className="m-0 rounded-full bg-[#e6f3ee] px-3 py-1 text-xs font-bold text-[#24765f]"
                aria-live="polite"
              >
                {filteredRecords.length} record(s)
              </p>
            </div>
            <Link
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#24765f] px-4 py-2 text-sm font-bold text-white no-underline hover:bg-[#195b48]"
              to="/payment-entry/new"
            >
              <span aria-hidden="true">+</span>Add Payment Entry
            </Link>
          </div>

          <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
            <label
              className="flex w-full max-w-[520px] flex-col gap-[6px] text-sm font-semibold text-[#344a42]"
              htmlFor="payment-entry-search"
            >
              <span>Search Payment Entries</span>
              <input
                className="min-h-11 w-full rounded-xl border border-[#d6e0da] px-3 text-base font-normal outline-none focus:border-[#24765f] focus:ring-2 focus:ring-[#24765f]/20"
                id="payment-entry-search"
                type="search"
                value={searchText}
                placeholder="Search by payment, customer, paid to, reference, date, or status"
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
            <div className="flex flex-wrap items-end gap-3">
              <label
                className="flex flex-col gap-[6px] text-sm font-semibold text-[#344a42]"
                htmlFor="payment-entry-destination"
              >
                <span>Filter by Destination</span>
                <select
                  className="min-h-11 rounded-xl border border-[#d6e0da] bg-white px-3 text-sm font-normal outline-none focus:border-[#24765f]"
                  id="payment-entry-destination"
                  value={destinationFilter}
                  onChange={(event) => setDestination(event.target.value)}
                >
                  <option value="all">All destinations</option>
                  {paymentDestinations.map((destination) => (
                    <option key={destination.value} value={destination.label}>
                      {destination.label}
                    </option>
                  ))}
                </select>
              </label>
              <button
                className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#d6e0da] px-[14px] py-2 text-sm font-semibold text-[#24765f] hover:bg-[#f3f8f5] disabled:opacity-60"
                type="button"
                disabled={loading}
                onClick={() => void loadRecords()}
              >
                <span aria-hidden="true">↻</span>
                {loading ? 'Refreshing...' : 'Refresh list'}
              </button>
            </div>
          </div>

          {warnings.map((warning) => (
            <p
              className="mt-3 rounded-xl border border-[#f1dfb8] bg-[#fffaf0] px-3 py-[10px] text-sm leading-[1.7] text-[#775522]"
              key={warning}
              role="status"
            >
              {warning}
            </p>
          ))}

          {error && (
            <div
              className="mt-3 rounded-xl border border-[#f1d4d0] bg-[#fff7f6] px-3 py-[10px] text-base leading-[1.7] text-[#a34539]"
              role="alert"
            >
              <p className="m-0">{error}</p>
              <button
                className="mt-2 rounded-lg border border-[#e8bdb7] bg-white px-3 py-1 font-bold"
                type="button"
                onClick={() => void loadRecords()}
              >
                Try again
              </button>
            </div>
          )}

          {loading && records.length === 0 ? (
            <p
              className="rounded-xl border border-dashed border-[#d6e0da] px-3 py-[18px] text-center text-[#6d7d77]"
              role="status"
            >
              Loading Payment Entries...
            </p>
          ) : filteredRecords.length ? (
            <>
              <div className="grid gap-2" role="table" aria-label="Payment Entry records">
                <div
                  className={`hidden gap-3 px-3 text-xs font-bold uppercase tracking-wide text-[#81928a] md:grid ${columns}`}
                  role="row"
                >
                  <span role="columnheader">Payment</span>
                  <span role="columnheader">Customer</span>
                  <span role="columnheader">Destination</span>
                  <span role="columnheader">Paid To</span>
                  <span role="columnheader">Amount</span>
                  <span role="columnheader">Date</span>
                  <span role="columnheader">Status</span>
                </div>
                {paginatedRecords.map((record) => (
                  <button
                    className={`grid w-full grid-cols-2 gap-3 rounded-[14px] border border-[#d6e0da] bg-white px-4 py-3 text-left transition hover:border-[#91b9a8] hover:bg-[#fbfdfc] ${columns}`}
                    key={`${record.doctype}:${record.name}`}
                    type="button"
                    onClick={() => void navigate(paymentPath(record))}
                    role="row"
                  >
                    <span
                      className="min-w-0 break-words text-sm font-bold text-[#24765f]"
                      role="cell"
                    >
                      <small className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-[#81928a] md:hidden">
                        Payment
                      </small>
                      {record.name}
                      {record.referenceNo && (
                        <span className="mt-1 block text-xs font-medium text-[#6d7d77]">
                          Ref {record.referenceNo}
                        </span>
                      )}
                    </span>
                    <span
                      className="min-w-0 break-words text-sm font-semibold text-[#344a42]"
                      role="cell"
                    >
                      <small className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-[#81928a] md:hidden">
                        Customer
                      </small>
                      {record.customerName || record.customer}
                    </span>
                    <span className="min-w-0 break-words text-sm text-[#344a42]" role="cell">
                      <small className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-[#81928a] md:hidden">
                        Destination
                      </small>
                      {record.destination}
                    </span>
                    <span className="min-w-0 break-words text-sm text-[#344a42]" role="cell">
                      <small className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-[#81928a] md:hidden">
                        Paid To
                      </small>
                      {record.paidTo || '—'}
                    </span>
                    <span className="text-sm text-[#344a42]" role="cell">
                      <small className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-[#81928a] md:hidden">
                        Amount
                      </small>
                      {formatAmount(record.amount)}
                    </span>
                    <span className="text-sm text-[#344a42]" role="cell">
                      <small className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-[#81928a] md:hidden">
                        Date
                      </small>
                      {record.postingDate || '—'}
                    </span>
                    <span className="text-sm font-bold text-[#14332b]" role="cell">
                      <small className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-[#81928a] md:hidden">
                        Status
                      </small>
                      {record.status}
                    </span>
                  </button>
                ))}
              </div>
              {pageCount > 1 && (
                <nav
                  className="mt-4 flex items-center justify-between gap-3"
                  aria-label="Payment Entry pages"
                >
                  <p className="m-0 text-sm text-[#6d7d77]">
                    Page {currentPage} of {pageCount}
                  </p>
                  <div className="flex gap-2">
                    <button
                      className="min-h-10 rounded-lg border border-[#d6e0da] px-3 text-sm font-semibold text-[#24765f] disabled:opacity-50"
                      type="button"
                      disabled={currentPage === 1}
                      onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}
                    >
                      Previous
                    </button>
                    <button
                      className="min-h-10 rounded-lg border border-[#d6e0da] px-3 text-sm font-semibold text-[#24765f] disabled:opacity-50"
                      type="button"
                      disabled={currentPage === pageCount}
                      onClick={() => setCurrentPage((page) => Math.min(pageCount, page + 1))}
                    >
                      Next
                    </button>
                  </div>
                </nav>
              )}
            </>
          ) : (
            <p
              className="rounded-xl border border-dashed border-[#d6e0da] px-3 py-[18px] text-center text-[#6d7d77]"
              role="status"
            >
              {searchText.trim() || destinationFilter !== 'all'
                ? 'No Payment Entries match your filters.'
                : 'No Payment Entries found.'}
            </p>
          )}
        </section>
      </main>
    </div>
  );
}

export default PaymentEntryListPage;
