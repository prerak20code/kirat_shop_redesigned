import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import PartNumberSearch from './PartNumberSearch'

export default function IdentifyProductModal({
  open,
  scannedCode = '',
  formatLabel = '',
  matchedVariants = [],
  allVariants = [],
  products = [],
  actionLabel = 'Select Product',
  onSelect,
  onRegisterNew = null,
  onClose,
}) {
  const [searchScope, setSearchScope] = useState('matched') // 'matched' | 'all'

  useEffect(() => {
    if (!open) return undefined
    setSearchScope('matched')
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    function handleKeyDown(e) {
      if (e.key === 'Escape') {
        onClose?.()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [open, scannedCode, onClose])

  if (!open) return null

  const activeVariants =
    searchScope === 'all' && allVariants.length > 0 ? allVariants : matchedVariants
  const canExpandToAll =
    searchScope === 'matched' && allVariants.length > matchedVariants.length

  const modalContent = (
    <div
      className="modal-backdrop identify-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="identify-product-title"
    >
      <div className="modal-card identify-modal">
        <div className="modal-head">
          <div>
            <span className="modal-kicker">AMBIGUOUS BARCODE DETECTED</span>
            <h3 id="identify-product-title">Identify Product</h3>
          </div>
          <button
            type="button"
            className="modal-close"
            onClick={onClose}
            aria-label="Close product identification"
          >
            ✕
          </button>
        </div>

        <div className="scanned-code-banner">
          <div>
            <span>SCANNED CODE{formatLabel ? ` · ${formatLabel.toUpperCase()}` : ''}</span>
            <strong className="mono">{scannedCode}</strong>
          </div>
          <span className="identify-count-pill mono">
            {matchedVariants.length} products
          </span>
        </div>

        <div className="identify-message">
          This barcode is associated with multiple products. Enter the part number
          to identify the correct product.
        </div>

        {allVariants.length > matchedVariants.length && (
          <div className="segmented-tabs compact-tabs identify-scope-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={searchScope === 'matched'}
              className={searchScope === 'matched' ? 'active' : ''}
              onClick={() => setSearchScope('matched')}
            >
              Matching &ldquo;{scannedCode}&rdquo; ({matchedVariants.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={searchScope === 'all'}
              className={searchScope === 'all' ? 'active' : ''}
              onClick={() => setSearchScope('all')}
            >
              All catalogue ({allVariants.length})
            </button>
          </div>
        )}

        <div className="identify-search-area">
          <PartNumberSearch
            key={`${scannedCode}-${searchScope}`}
            variants={activeVariants}
            products={products}
            onSelect={(variant) => onSelect?.(variant)}
            placeholder="Enter part number to search…"
            ariaLabel="Enter part number to identify product"
            autoFocus
            showStock
            showSelectButton
            selectButtonLabel={actionLabel}
            inlineList
            clearOnSelect
            includeBarcodeFallback={searchScope === 'all'}
            emptyScopeHint={`Type at least 2 characters of the part number to search across ${activeVariants.length} matching ${activeVariants.length === 1 ? 'product' : 'products'}.`}
            onEmptyFallbackAction={
              canExpandToAll ? () => setSearchScope('all') : null
            }
            emptyFallbackLabel={
              canExpandToAll
                ? `Search all ${allVariants.length} catalogue parts instead`
                : ''
            }
          />
        </div>

        <div className="modal-foot">
          <span className="modal-foot-note">
            Stock is not modified until you submit the transaction.
          </span>
          {onRegisterNew && (
            <button
              type="button"
              className="quick-action quick-action-secondary"
              onClick={onRegisterNew}
            >
              + New part / Change code
            </button>
          )}
          <button
            type="button"
            className="quick-action quick-action-secondary"
            onClick={onClose}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  )

  return typeof document !== 'undefined'
    ? createPortal(modalContent, document.body)
    : modalContent
}
