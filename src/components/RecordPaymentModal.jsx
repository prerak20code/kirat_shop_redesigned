import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { PAYMENT_METHODS, roundMoney } from '../lib/ledger'
import { money, todayStr } from '../lib/format'

export default function RecordPaymentModal({
  open,
  entry,
  partyName,
  onSubmit,
  onClose,
}) {
  const isBuyer = entry?.partyType === 'buyer'
  const actionLabel = isBuyer ? 'Amount Received' : 'Amount Paid'
  const remaining = entry?.balanceDue ?? 0

  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(todayStr())
  const [method, setMethod] = useState('Cash')
  const [reference, setReference] = useState('')
  const [notes, setNotes] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open || !entry) return
    setAmount('')
    setDate(todayStr())
    setMethod('Cash')
    setReference('')
    setNotes('')
    setError('')
  }, [open, entry])

  if (!open || !entry) return null

  function handleSubmit(e) {
    e.preventDefault()
    setError('')
    const num = Number(amount)
    if (!Number.isFinite(num) || num <= 0) {
      setError('Payment amount must be greater than zero.')
      return
    }
    const rounded = roundMoney(num)
    if (rounded > remaining + 0.005) {
      setError('Payment amount cannot exceed the remaining balance.')
      return
    }
    if (!date) {
      setError('Select a valid payment date.')
      return
    }
    if (!method) {
      setError('Select a payment method.')
      return
    }

    const result = onSubmit?.({
      partyType: entry.partyType,
      partyId: entry.partyId,
      transactionType: entry.transactionType,
      transactionId: entry.transactionId,
      amount: rounded,
      method,
      date,
      reference,
      notes,
    })

    if (result && result.ok === false) {
      setError(result.error || 'Could not record payment.')
      return
    }
    onClose?.()
  }

  const modal = (
    <div
      className="modal-backdrop ledger-modal-top"
      role="dialog"
      aria-modal="true"
      aria-labelledby="record-payment-title"
    >
      <div className="modal-card ledger-modal-card">
        <div className="modal-head">
          <div>
            <span className="modal-kicker">
              {isBuyer ? 'BUYER PAYMENT RECEIVED' : 'SUPPLIER PAYMENT PAID'}
            </span>
            <h3 id="record-payment-title">Record {actionLabel}</h3>
            <p>
              {partyName || (isBuyer ? 'Buyer' : 'Supplier')} ·{' '}
              <span className="mono">{entry.reference}</span>
            </p>
          </div>
          <button
            type="button"
            className="modal-close"
            onClick={onClose}
            aria-label="Close payment modal"
          >
            ✕
          </button>
        </div>

        <div className="ledger-mini-summary">
          <div>
            <span>Original amount</span>
            <strong>{money(entry.totalAmount)}</strong>
          </div>
          <div>
            <span>{isBuyer ? 'Previously received' : 'Previously paid'}</span>
            <strong>{money(entry.receivedOrPaid)}</strong>
          </div>
          <div className="is-due">
            <span>Remaining balance</span>
            <strong>{money(remaining)}</strong>
          </div>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="ledger-field-head">
            <label htmlFor="payAmount">{actionLabel} (₹)</label>
            <button
              type="button"
              className="inline-link-btn ledger-fill-btn"
              onClick={() => {
                setAmount(String(remaining))
                setError('')
              }}
            >
              Fill full balance ({money(remaining)})
            </button>
          </div>
          <input
            id="payAmount"
            type="number"
            min="0.01"
            max={remaining}
            step="0.01"
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value)
              setError('')
            }}
            placeholder="0.00"
            autoFocus
            required
          />

          <div className="row">
            <div>
              <label htmlFor="payDate">Payment date</label>
              <input
                id="payDate"
                type="date"
                value={date}
                onChange={(e) => {
                  setDate(e.target.value)
                  setError('')
                }}
                required
              />
            </div>
            <div>
              <label htmlFor="payMethod">Payment method</label>
              <select
                id="payMethod"
                value={method}
                onChange={(e) => setMethod(e.target.value)}
                required
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <label htmlFor="payRef">Reference number (optional)</label>
          <input
            id="payRef"
            type="text"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            placeholder="e.g. UPI Ref / Cheque No. / UTR"
          />

          <label htmlFor="payNotes">Notes (optional)</label>
          <input
            id="payNotes"
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Any payment remark"
          />

          {error && <div className="hint danger-hint">{error}</div>}

          <div className="modal-foot">
            <button
              type="button"
              className="quick-action quick-action-secondary"
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="quick-action quick-action-primary"
            >
              Save Payment
            </button>
          </div>
        </form>
      </div>
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal
}
