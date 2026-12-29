import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { searchVariantsByPartNumber } from '../lib/calculations'

const DEBOUNCE_MS = 260
const MIN_QUERY_LENGTH = 2
const MAX_RESULTS = 20

export default function PartNumberSearch({
  variants = [],
  products = [],
  onSelect,
  placeholder = 'Search by part number (min 2 chars)…',
  label = '',
  id,
  ariaLabel = 'Search by part number',
  autoFocus = false,
  showStock = true,
  showSelectButton = false,
  selectButtonLabel = 'Select Product',
  inlineList = false,
  clearOnSelect = true,
  includeBarcodeFallback = true,
  includeNameAndVehicle = false,
  emptyScopeHint = '',
  onEmptyFallbackAction = null,
  emptyFallbackLabel = '',
}) {
  const generatedId = useId()
  const inputId = id || `part-search-${generatedId}`
  const listboxId = `${inputId}-listbox`

  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [isSearching, setIsSearching] = useState(false)
  const [isOpen, setIsOpen] = useState(inlineList)
  const [activeIndex, setActiveIndex] = useState(-1)

  const containerRef = useRef(null)
  const inputRef = useRef(null)
  const listRef = useRef(null)

  useEffect(() => {
    if (autoFocus) {
      inputRef.current?.focus()
    }
  }, [autoFocus])

  // Debounce typing by ~260ms so large catalogues stay snappy while typing
  useEffect(() => {
    const trimmed = query.trim()
    if (trimmed.length < MIN_QUERY_LENGTH) {
      setDebouncedQuery('')
      setIsSearching(false)
      return undefined
    }
    setIsSearching(true)
    const timer = setTimeout(() => {
      setDebouncedQuery(trimmed)
      setIsSearching(false)
    }, DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [query])

  const results = useMemo(() => {
    if (debouncedQuery.length < MIN_QUERY_LENGTH) return []
    return searchVariantsByPartNumber(variants, products, debouncedQuery, {
      minChars: MIN_QUERY_LENGTH,
      limit: MAX_RESULTS,
      includeBarcodeFallback,
      includeNameAndVehicle,
    })
  }, [variants, products, debouncedQuery, includeBarcodeFallback, includeNameAndVehicle])

  // Reset highlighted index whenever the result list updates
  useEffect(() => {
    setActiveIndex(results.length > 0 ? 0 : -1)
  }, [results])

  // Keep active keyboard-navigated option scrolled into view
  useEffect(() => {
    if (activeIndex < 0 || !listRef.current) return
    const activeEl = listRef.current.querySelector(
      `[data-result-index="${activeIndex}"]`
    )
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ block: 'nearest' })
    }
  }, [activeIndex])

  // Close floating dropdown on outside click
  useEffect(() => {
    if (inlineList || !isOpen) return undefined
    function handleOutside(e) {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setIsOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    return () => document.removeEventListener('mousedown', handleOutside)
  }, [inlineList, isOpen])

  function handleSelectEntry(entry) {
    if (!entry?.variant) return
    onSelect?.(entry.variant)
    if (clearOnSelect) {
      setQuery('')
      setDebouncedQuery('')
      setIsSearching(false)
    } else {
      setQuery(entry.variant.partNo || entry.variant.barcode || '')
    }
    if (!inlineList) {
      setIsOpen(false)
    }
  }

  function handleClear() {
    setQuery('')
    setDebouncedQuery('')
    setIsSearching(false)
    setActiveIndex(-1)
    if (!inlineList) setIsOpen(false)
    inputRef.current?.focus()
  }

  function handleKeyDown(e) {
    if (e.key === 'ArrowDown') {
      if (results.length === 0) return
      e.preventDefault()
      if (!isOpen) setIsOpen(true)
      setActiveIndex((prev) => (prev + 1) % results.length)
      return
    }
    if (e.key === 'ArrowUp') {
      if (results.length === 0) return
      e.preventDefault()
      if (!isOpen) setIsOpen(true)
      setActiveIndex((prev) => (prev <= 0 ? results.length - 1 : prev - 1))
      return
    }
    if (e.key === 'Enter') {
      if (results.length > 0 && (isOpen || inlineList)) {
        e.preventDefault()
        const target =
          activeIndex >= 0 && activeIndex < results.length
            ? results[activeIndex]
            : results[0]
        handleSelectEntry(target)
      }
      return
    }
    if (e.key === 'Escape') {
      if (!inlineList && isOpen) {
        e.preventDefault()
        e.stopPropagation()
        setIsOpen(false)
      } else if (query) {
        e.preventDefault()
        e.stopPropagation()
        handleClear()
      }
    }
  }

  const trimmedQuery = query.trim()
  const hasMinChars = trimmedQuery.length >= MIN_QUERY_LENGTH
  const showPanel = inlineList || (isOpen && trimmedQuery.length > 0)
  const activeOptionId =
    activeIndex >= 0 && results[activeIndex]
      ? `${inputId}-opt-${results[activeIndex].variant.id}`
      : undefined

  return (
    <div
      ref={containerRef}
      className={`part-search ${inlineList ? 'is-inline' : 'is-dropdown'}`}
    >
      {label && <label htmlFor={inputId}>{label}</label>}

      <div className="part-search-input-wrap">
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          value={query}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={showPanel && results.length > 0}
          aria-controls={listboxId}
          aria-activedescendant={activeOptionId}
          aria-label={label ? undefined : ariaLabel}
          autoComplete="off"
          spellCheck="false"
          placeholder={placeholder}
          onFocus={() => {
            if (!inlineList) setIsOpen(true)
          }}
          onChange={(e) => {
            setQuery(e.target.value)
            if (!inlineList) setIsOpen(true)
          }}
          onKeyDown={handleKeyDown}
        />
        {query && (
          <button
            type="button"
            className="part-search-clear"
            onClick={handleClear}
            aria-label="Clear part number search"
          >
            ✕
          </button>
        )}
      </div>

      {showPanel && (
        <div
          ref={listRef}
          id={listboxId}
          role="listbox"
          aria-label="Matching part numbers"
          className={`part-search-results ${inlineList ? 'is-inline' : 'is-popover'}`}
        >
          {!hasMinChars ? (
            <div className="part-search-status">
              {emptyScopeHint ||
                (includeNameAndVehicle
                  ? `Type at least ${MIN_QUERY_LENGTH} characters (part no., name, or vehicle model).`
                  : `Type at least ${MIN_QUERY_LENGTH} characters of the part number to search.`)}
            </div>
          ) : isSearching ? (
            <div className="part-search-status" role="status">
              {includeNameAndVehicle ? 'Searching parts…' : 'Searching part numbers…'}
            </div>
          ) : results.length === 0 ? (
            <div className="part-search-empty">
              <div>
                {includeNameAndVehicle
                  ? 'No parts found matching '
                  : 'No variants found matching part number '}
                <strong className="mono">&ldquo;{debouncedQuery}&rdquo;</strong>.
              </div>
              {onEmptyFallbackAction && emptyFallbackLabel && (
                <button
                  type="button"
                  className="inline-link-btn part-search-fallback-btn"
                  onClick={onEmptyFallbackAction}
                >
                  {emptyFallbackLabel}
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="part-search-meta">
                <span>
                  {results.length} {results.length === 1 ? 'match' : 'matches'}
                  {results.length === MAX_RESULTS ? ` (showing top ${MAX_RESULTS})` : ''}
                </span>
                <span className="part-search-kbd-hint">↑↓ navigate · Enter select</span>
              </div>
              {results.map((entry, idx) => {
                const { variant, productName, isDuplicatePartNo, matchedViaBarcode } = entry
                const isActive = idx === activeIndex
                const stockTone =
                  variant.stock <= 0
                    ? 'is-out'
                    : variant.stock <= variant.minStock
                      ? 'is-low'
                      : 'is-ok'

                return (
                  <div
                    key={variant.id}
                    id={`${inputId}-opt-${variant.id}`}
                    role="option"
                    aria-selected={isActive}
                    data-result-index={idx}
                    className={`part-search-item ${isActive ? 'is-active' : ''}`}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onMouseDown={(e) => {
                      // Prevent input blur before click selects the item
                      e.preventDefault()
                    }}
                    onClick={() => handleSelectEntry(entry)}
                  >
                    <div className="part-search-item-main">
                      <div className="part-search-item-top">
                        <strong className="part-search-partno mono">
                          {variant.partNo || variant.barcode}
                        </strong>
                        {matchedViaBarcode && variant.barcode && (
                          <span className="part-search-dup-tag">
                            {variant.partNo ? `Code: ${variant.barcode}` : 'From barcode'}
                          </span>
                        )}
                        {isDuplicatePartNo && (
                          <span className="part-search-dup-tag">
                            Duplicate part no.
                          </span>
                        )}
                        {showStock && (
                          <span className={`part-search-stock mono ${stockTone}`}>
                            Stock: {variant.stock}
                          </span>
                        )}
                      </div>

                      <div className="part-search-item-details">
                        <span className="part-search-product">{productName}</span>
                        {variant.brand && (
                          <span className="part-search-brand">
                            {variant.brand}
                          </span>
                        )}
                        {variant.vehicle && (
                          <span className="part-search-vehicle">
                            {variant.vehicle}
                          </span>
                        )}
                      </div>

                      {isDuplicatePartNo && (
                        <div className="part-search-dup-meta mono">
                          {variant.barcode
                            ? `Barcode: ${variant.barcode}`
                            : 'No barcode'}
                          {!variant.brand ? ' · Brand unspecified' : ''}
                          {!variant.vehicle ? ' · Vehicle unspecified' : ''}
                        </div>
                      )}
                    </div>

                    {showSelectButton && (
                      <button
                        type="button"
                        className="quick-action quick-action-primary part-search-select-btn"
                        tabIndex={-1}
                        onClick={(e) => {
                          e.stopPropagation()
                          handleSelectEntry(entry)
                        }}
                      >
                        {selectButtonLabel}
                      </button>
                    )}
                  </div>
                )
              })}
            </>
          )}
        </div>
      )}
    </div>
  )
}
