import { createPortal } from 'react-dom'
import PaymentStatusBadge from './PaymentStatusBadge'
import { money } from '../lib/format'

export default function TransactionDetailModal({
  open,
  entry,
  partyName,
  onRecordPayment,
  onStartTracking,
  onClose,
}) {
  if (!open || !entry) return null

  const isBuyer = entry.partyType === 'buyer'
  const isUntracked = entry.trackingStatus === 'untracked'
  const settledLabel = isBuyer ? 'Amount received' : 'Amount paid'
  const balanceLabel = isBuyer ? 'Remaining balance' : 'Remaining payable'
  const canPay = !isUntracked && (entry.balanceDue || 0) > 0

  const modal = (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tx-detail-title"
    >
      <div className="modal-card ledger-detail-modal">
        <div className="modal-head">
          <div>
            <span className="modal-kicker">
              {isBuyer
                ? entry.isLegacyStandalone
                  ? 'HISTORICAL STANDALONE SALE'
                  : 'BUYER INVOICE DETAILS'
                : 'SUPPLIER PURCHASE DETAILS'}
            </span>
            <h3 id="tx-detail-title">
              {isBuyer ? entry.reference : entry.partInfo?.productName || entry.reference}
            </h3>
            <p>
              {partyName || (isBuyer ? 'Buyer' : 'Supplier')} · Date:{' '}
              <span className="mono">{entry.date || '—'}</span>
            </p>
          </div>
          <button
            type="button"
            className="modal-close"
            onClick={onClose}
            aria-label="Close transaction details"
          >
            ✕
          </button>
        </div>

        <div className="ledger-detail-body">
          <div className="ledger-mini-summary is-four">
            <div>
              <span>{isBuyer ? 'Original bill amount' : 'Total purchase value'}</span>
              <strong>{money(entry.totalAmount)}</strong>
            </div>
            <div>
              <span>{settledLabel}</span>
              <strong>{isUntracked ? '—' : money(entry.receivedOrPaid)}</strong>
            </div>
            <div className={!isUntracked && entry.balanceDue > 0 ? 'is-due' : ''}>
              <span>{balanceLabel}</span>
              <strong>{isUntracked ? 'Not tracked' : money(entry.balanceDue)}</strong>
            </div>
            <div>
              <span>Status</span>
              <div className="ledger-status-slot">
                <PaymentStatusBadge status={entry.status} label={entry.statusLabel} />
              </div>
            </div>
          </div>

          <section className="ledger-section">
            <h4>{isBuyer ? 'Items sold' : 'Purchased part'}</h4>
            <div className="table-wrap">
              <table className="ledger-subtable">
                <thead>
                  <tr>
                    <th>Product</th>
                    <th>Brand</th>
                    <th>Vehicle</th>
                    <th>Part No.</th>
                    <th className="num">Qty</th>
                    <th className="num">{isBuyer ? 'Unit Price' : 'Unit Cost'}</th>
                    <th className="num">Line Total</th>
                  </tr>
                </thead>
                <tbody>
                  {(entry.lineItems || []).map((item, idx) => (
                    <tr key={`${item.variantId}-${idx}`}>
                      <td className="tname">
                        {item.productName}
                        {!item.exists && (
                          <div className="tsub">Removed from catalogue</div>
                        )}
                        {isBuyer && item.costBasisSupplierName && (
                          <div className="tsub">Supplier: {item.costBasisSupplierName}</div>
                        )}
                      </td>
                      <td>{item.brand || '—'}</td>
                      <td>{item.vehicle || '—'}</td>
                      <td className="mono">{item.partNo || '—'}</td>
                      <td className="num">{item.qty}</td>
                      <td className="num">
                        {money(item.unitPrice)}
                        {item.discountAmount > 0 && (
                          <div className="receipt-line-disc mono">
                            −{money(item.discountAmount)}
                          </div>
                        )}
                      </td>
                      <td className="num">
                        <strong>{money(item.lineTotal)}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {isBuyer && (entry.totalDiscountAmount || 0) > 0 && (
              <div className="ledger-discount-note">
                Subtotal <strong>{money(entry.subtotalAmount)}</strong>
                {entry.itemDiscountTotal > 0
                  ? ` · Item disc. −${money(entry.itemDiscountTotal)}`
                  : ''}
                {entry.billDiscountAmount > 0
                  ? ` · Bill disc. −${money(entry.billDiscountAmount)}`
                  : ''}
                {' · '}Final <strong>{money(entry.totalAmount)}</strong>
              </div>
            )}
          </section>

          <section className="ledger-section">
            <div className="ledger-section-head">
              <h4>Payment history</h4>
              {isUntracked ? (
                <button
                  type="button"
                  className="quick-action quick-action-primary ledger-inline-cta"
                  onClick={() => onStartTracking?.(entry)}
                >
                  Start Tracking
                </button>
              ) : (
                canPay && (
                  <button
                    type="button"
                    className="quick-action quick-action-primary ledger-inline-cta"
                    onClick={() => onRecordPayment?.(entry)}
                  >
                    Record Payment
                  </button>
                )
              )}
            </div>

            {isUntracked ? (
              <div className="hint muted">
                This historical transaction does not have payment tracking enabled yet.
                Click <b>Start Tracking</b> to record how much was already settled before
                tracking started — it is excluded from your outstanding balance until then.
              </div>
            ) : entry.openingPaidAmount === 0 && (entry.payments || []).length === 0 ? (
              <div className="empty ledger-empty-compact">
                No payments recorded yet. Click <b>Record Payment</b> to log a full or partial payment.
              </div>
            ) : (
              <div className="table-wrap">
                <table className="ledger-subtable">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th className="num">Amount</th>
                      <th>Method</th>
                      <th>Reference</th>
                      <th>Notes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {entry.openingPaidAmount > 0 && (
                      <tr className="ledger-opening-row">
                        <td className="muted-cell">—</td>
                        <td className="num">
                          <strong>{money(entry.openingPaidAmount)}</strong>
                        </td>
                        <td colSpan={3}>
                          {isBuyer
                            ? 'Previously received (before tracking started)'
                            : 'Previously paid (before tracking started)'}
                        </td>
                      </tr>
                    )}
                    {(entry.payments || []).map((payment) => (
                      <tr key={payment.id}>
                        <td className="mono">{payment.date}</td>
                        <td className="num">
                          <strong>{money(payment.amount)}</strong>
                        </td>
                        <td>{payment.method}</td>
                        <td className="mono">{payment.reference || '—'}</td>
                        <td>{payment.notes || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        <div className="modal-foot">
          <button
            type="button"
            className="quick-action quick-action-secondary"
            onClick={onClose}
          >
            Close
          </button>
          {isUntracked ? (
            <button
              type="button"
              className="quick-action quick-action-primary"
              onClick={() => onStartTracking?.(entry)}
            >
              Start Tracking
            </button>
          ) : (
            canPay && (
              <button
                type="button"
                className="quick-action quick-action-primary"
                onClick={() => onRecordPayment?.(entry)}
              >
                Record Payment
              </button>
            )
          )}
        </div>
      </div>
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal
}
