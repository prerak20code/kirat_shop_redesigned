import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { roundMoney } from '../lib/ledger'
import { money } from '../lib/format'

export default function StartTrackingModal({
  open,
  entry,
  partyName,
  onConfirm,
  onClose,
}) {
  const isBuyer = entry?.partyType === 'buyer'
  const total = entry?.totalAmount ?? 0

  const [openingAmount, setOpeningAmount] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open || !entry) return
    setOpeningAmount('')
    setError('')
  }, [open, entry])

  if (!open || !entry) return null

  const parsedNum = openingAmount === '' ? 0 : Number(openingAmount)
  const validPreview = Number.isFinite(parsedNum) && parsedNum >= 0 && parsedNum <= total + 0.005
  const previewRemaining = validPreview ? Math.max(0, roundMoney(total - parsedNum)) : 0

  function handleSubmit(e) {
    e.preventDefault()
    setError('')
    const value = openingAmount === '' ? 0 : Number(openingAmount)
    if (!Number.isFinite(value) || value < 0) {
      setError('Amount cannot be negative.')
      return
    }
    const rounded = roundMoney(value)
    if (rounded > total + 0.005) {
      setError('Opening settled amount cannot exceed the original transaction total.')
      return
    }

    const result = onConfirm?.({
      partyType: entry.partyType,
      partyId: entry.partyId,
      transactionType: entry.transactionType,
      transactionId: entry.transactionId,
      openingPaidAmount: rounded,
    })

    if (result && result.ok === false) {
      setError(result.error || 'Could not start tracking for this transaction.')
      return
    }
    onClose?.()
  }

  const modal = (
    <div
      className="modal-backdrop ledger-modal-top"
      role="dialog"
      aria-modal="true"
      aria-labelledby="start-tracking-title"
    >
      <div className="modal-card ledger-modal-card">
        <div className="modal-head">
          <div>
            <span className="modal-kicker">HISTORICAL TRANSACTION RECONCILIATION</span>
            <h3 id="start-tracking-title">Start Payment Tracking</h3>
            <p>
              {partyName || (isBuyer ? 'Buyer' : 'Supplier')} ·{' '}
              <span className="mono">{entry.reference}</span> ({entry.date || '—'})
            </p>
          </div>
          <button
            type="button"
            className="modal-close"
            onClick={onClose}
            aria-label="Close tracking modal"
          >
            ✕
          </button>
        </div>

        <div className="ledger-mini-summary">
          <div>
            <span>Original transaction total</span>
            <strong>{money(total)}</strong>
          </div>
          <div>
            <span>Opening settled</span>
            <strong>{validPreview ? money(parsedNum) : '—'}</strong>
          </div>
          <div className={previewRemaining > 0 ? 'is-due' : ''}>
            <span>Remaining tracked balance</span>
            <strong>{validPreview ? money(previewRemaining) : '—'}</strong>
          </div>
        </div>

        <form onSubmit={handleSubmit}>
          <label htmlFor="openingPaidInput">
            {isBuyer
              ? 'How much has already been received?'
              : 'How much has already been paid?'}
          </label>
          <input
            id="openingPaidInput"
            type="number"
            min="0"
            max={total}
            step="0.01"
            value={openingAmount}
            onChange={(e) => {
              setOpeningAmount(e.target.value)
              setError('')
            }}
            placeholder="0.00"
            autoFocus
          />

          <div className={`hint ${parsedNum === 0 ? 'danger-hint' : 'muted'}`}>
            {parsedNum === 0 ? (
              <>
                <b>Important:</b> Leaving this at <b>{money(0)}</b> means the full{' '}
                <b>{money(total)}</b> will be tracked as currently{' '}
                {isBuyer ? 'unpaid (receivable)' : 'unpaid (payable)'}. Enter{' '}
                <b>{money(total)}</b> if this old transaction was already settled in full.
              </>
            ) : (
              <>
                This amount will be shown separately as{' '}
                <b>
                  {isBuyer ? 'Previously received' : 'Previously paid'} (before tracking started)
                </b>{' '}
                with no invented payment date or method.
              </>
            )}
          </div>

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
              Confirm &amp; Start Tracking
            </button>
          </div>
        </form>
      </div>
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal
}
