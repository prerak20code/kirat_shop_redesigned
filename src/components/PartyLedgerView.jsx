import { useMemo, useState } from 'react'
import { RegMark } from './Bits'
import PaymentStatusBadge from './PaymentStatusBadge'
import TransactionDetailModal from './TransactionDetailModal'
import RecordPaymentModal from './RecordPaymentModal'
import StartTrackingModal from './StartTrackingModal'
import {
  getBuyerLedgerSummary,
  getSupplierLedgerSummary,
} from '../lib/ledger'
import { money } from '../lib/format'

export default function PartyLedgerView({
  partyType, // 'buyer' | 'supplier'
  party,
  data,
  actions,
  onBack,
}) {
  const isBuyer = partyType === 'buyer'
  const [selectedTxKey, setSelectedTxKey] = useState(null) // { transactionType, transactionId }
  const [paymentTxKey, setPaymentTxKey] = useState(null)
  const [trackingTxKey, setTrackingTxKey] = useState(null)
  const [notice, setNotice] = useState(null)

  const summary = useMemo(() => {
    if (!party) return null
    return isBuyer
      ? getBuyerLedgerSummary(data, party.id)
      : getSupplierLedgerSummary(data, party.id)
  }, [data, party, isBuyer])

  if (!party || !summary) return null

  const findEntry = (keyObj) => {
    if (!keyObj) return null
    return (
      summary.entries.find(
        (e) =>
          e.transactionType === keyObj.transactionType &&
          e.transactionId === keyObj.transactionId
      ) || null
    )
  }

  const selectedEntry = findEntry(selectedTxKey)
  const paymentEntry = findEntry(paymentTxKey)
  const trackingEntry = findEntry(trackingTxKey)

  function openPayment(entry) {
    setPaymentTxKey({
      transactionType: entry.transactionType,
      transactionId: entry.transactionId,
    })
  }

  function openTracking(entry) {
    setTrackingTxKey({
      transactionType: entry.transactionType,
      transactionId: entry.transactionId,
    })
  }

  function handleRecordPayment(payload) {
    const res = actions.recordPayment(payload)
    if (res?.ok) {
      setNotice({
        tone: 'ok',
        text: `Recorded ${money(payload.amount)} via ${payload.method}. Ledger balance updated.`,
      })
    }
    return res
  }

  function handleStartTracking(payload) {
    const res = actions.initializeLegacyPaymentTracking(payload)
    if (res?.ok) {
      setNotice({
        tone: 'ok',
        text: `Started payment tracking with ${money(payload.openingPaidAmount)} previously ${isBuyer ? 'received' : 'paid'}.`,
      })
    }
    return res
  }

  const outstandingValue = isBuyer
    ? summary.outstandingBalance
    : summary.outstandingPayable

  return (
    <div className="sheet">
      <RegMark corner="tl" />
      <RegMark corner="tr" />

      <div className="ledger-back-row">
        <button
          type="button"
          className="quick-action quick-action-secondary"
          onClick={onBack}
        >
          ← {isBuyer ? 'Back to Buyers' : 'Back to Suppliers'}
        </button>
      </div>

      <div className="page-head">
        <div>
          <h2 className="title">{party.name}</h2>
          <div className="desc">
            {party.contact ? party.contact : 'No contact details added.'}
          </div>
        </div>
        <div className="sheet-tag">
          {isBuyer ? 'BUYER KHATA' : 'SUPPLIER KHATA'} / {summary.totalTransactions}{' '}
          {summary.totalTransactions === 1 ? 'ENTRY' : 'ENTRIES'}
        </div>
      </div>

      {notice && (
        <div className={`hint ${notice.tone === 'warn' ? 'danger-hint' : ''}`}>
          {notice.text}
        </div>
      )}

      <div className="pillrow">
        <div className="stat st-accent">
          <div className="v">{money(isBuyer ? summary.totalSales : summary.totalPurchases)}</div>
          <div className="l">{isBuyer ? 'Total Sales' : 'Total Purchases'}</div>
          <div className="stat-note">Includes all recorded history</div>
        </div>
        <div className="stat">
          <div className="v">{money(isBuyer ? summary.amountReceived : summary.amountPaid)}</div>
          <div className="l">{isBuyer ? 'Amount Received' : 'Amount Paid'}</div>
          <div className="stat-note">Across {summary.trackedCount} tracked</div>
        </div>
        <div className={`stat ${outstandingValue > 0 ? 'st-danger' : ''}`}>
          <div className="v">{money(outstandingValue)}</div>
          <div className="l">{isBuyer ? 'Outstanding Balance' : 'Outstanding Payable'}</div>
          <div className="stat-note">Tracked transactions only</div>
        </div>
        <div className="stat">
          <div className="v">{summary.totalTransactions}</div>
          <div className="l">Total Transactions</div>
          <div className="stat-note">
            {summary.untrackedCount > 0
              ? `${summary.untrackedCount} not recorded yet`
              : 'All transactions tracked'}
          </div>
        </div>
      </div>

      {summary.untrackedCount > 0 && (
        <div className="hint muted ledger-untracked-note">
          <b>{summary.untrackedCount}</b> historical{' '}
          {summary.untrackedCount === 1 ? 'transaction' : 'transactions'} totaling{' '}
          <b>{money(summary.untrackedAmount)}</b>{' '}
          {summary.untrackedCount === 1 ? 'has' : 'have'} payment status{' '}
          <b>Not Recorded</b> and {summary.untrackedCount === 1 ? 'is' : 'are'} excluded
          from {isBuyer ? 'Outstanding Balance' : 'Outstanding Payable'}. Open any row
          and click <b>Start Tracking</b> to reconcile it.
        </div>
      )}

      <div className="card">
        <div className="card-inner">
          <h2>
            {isBuyer ? 'Buyer transaction history' : 'Supplier purchase history'}{' '}
            <span className="count">({summary.entries.length})</span>
          </h2>

          <div className="table-wrap">
            {isBuyer ? (
              <table>
                <thead>
                  <tr>
                    <th>Invoice No.</th>
                    <th>Date</th>
                    <th className="num">Items</th>
                    <th className="num">Total Units</th>
                    <th className="num">Bill Amount</th>
                    <th className="num">Received</th>
                    <th className="num">Balance Due</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.entries.length === 0 && (
                    <tr>
                      <td colSpan={9}>
                        <div className="empty">No transactions recorded for this buyer yet.</div>
                      </td>
                    </tr>
                  )}
                  {summary.entries.map((entry) => (
                    <tr key={entry.key}>
                      <td className="mono tname">
                        <button
                          type="button"
                          className="tname-link mono"
                          onClick={() =>
                            setSelectedTxKey({
                              transactionType: entry.transactionType,
                              transactionId: entry.transactionId,
                            })
                          }
                        >
                          {entry.reference}
                        </button>
                        {entry.isLegacyStandalone && (
                          <div className="tsub">Legacy sale</div>
                        )}
                      </td>
                      <td className="mono">{entry.date || '—'}</td>
                      <td className="num">{entry.itemCount}</td>
                      <td className="num">{entry.totalUnits}</td>
                      <td className="num">
                        <strong>{money(entry.totalAmount)}</strong>
                      </td>
                      <td className="num">
                        {entry.trackingStatus === 'untracked'
                          ? '—'
                          : money(entry.receivedOrPaid)}
                      </td>
                      <td className="num">
                        {entry.trackingStatus === 'untracked'
                          ? '—'
                          : money(entry.balanceDue)}
                      </td>
                      <td>
                        <PaymentStatusBadge
                          status={entry.status}
                          label={entry.statusLabel}
                        />
                      </td>
                      <td>
                        <button
                          type="button"
                          className="ghost ghost-action"
                          onClick={() =>
                            setSelectedTxKey({
                              transactionType: entry.transactionType,
                              transactionId: entry.transactionId,
                            })
                          }
                        >
                          View Details
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Part</th>
                    <th className="num">Quantity</th>
                    <th className="num">Unit Cost</th>
                    <th className="num">Total</th>
                    <th className="num">Paid</th>
                    <th className="num">Balance Due</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.entries.length === 0 && (
                    <tr>
                      <td colSpan={9}>
                        <div className="empty">
                          No purchases recorded for this supplier yet.
                        </div>
                      </td>
                    </tr>
                  )}
                  {summary.entries.map((entry) => (
                    <tr key={entry.key}>
                      <td className="mono">{entry.date || '—'}</td>
                      <td>
                        <button
                          type="button"
                          className="tname-link"
                          onClick={() =>
                            setSelectedTxKey({
                              transactionType: entry.transactionType,
                              transactionId: entry.transactionId,
                            })
                          }
                        >
                          {entry.partInfo?.productName || 'Unavailable product'}
                        </button>
                        <div className="tsub">
                          {[
                            entry.partInfo?.brand,
                            entry.partInfo?.vehicle,
                            entry.partInfo?.partNo,
                          ]
                            .filter(Boolean)
                            .join(' · ') || '—'}
                        </div>
                      </td>
                      <td className="num">{entry.totalUnits}</td>
                      <td className="num">{money(entry.unitCost)}</td>
                      <td className="num">
                        <strong>{money(entry.totalAmount)}</strong>
                      </td>
                      <td className="num">
                        {entry.trackingStatus === 'untracked'
                          ? '—'
                          : money(entry.receivedOrPaid)}
                      </td>
                      <td className="num">
                        {entry.trackingStatus === 'untracked'
                          ? '—'
                          : money(entry.balanceDue)}
                      </td>
                      <td>
                        <PaymentStatusBadge
                          status={entry.status}
                          label={entry.statusLabel}
                        />
                      </td>
                      <td>
                        <button
                          type="button"
                          className="ghost ghost-action"
                          onClick={() =>
                            setSelectedTxKey({
                              transactionType: entry.transactionType,
                              transactionId: entry.transactionId,
                            })
                          }
                        >
                          View Details
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>

      <TransactionDetailModal
        open={Boolean(selectedEntry)}
        entry={selectedEntry}
        partyName={party.name}
        onRecordPayment={openPayment}
        onStartTracking={openTracking}
        onClose={() => setSelectedTxKey(null)}
      />

      <RecordPaymentModal
        open={Boolean(paymentEntry)}
        entry={paymentEntry}
        partyName={party.name}
        onSubmit={handleRecordPayment}
        onClose={() => setPaymentTxKey(null)}
      />

      <StartTrackingModal
        open={Boolean(trackingEntry)}
        entry={trackingEntry}
        partyName={party.name}
        onConfirm={handleStartTracking}
        onClose={() => setTrackingTxKey(null)}
      />
    </div>
  )
}
