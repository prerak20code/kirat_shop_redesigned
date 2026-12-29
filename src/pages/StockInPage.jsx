import { useMemo, useState } from 'react'
import { RegMark, ScanIcon } from '../components/Bits'
import ScannerModal from '../components/ScannerModal'
import QuickRegisterModal from '../components/QuickRegisterModal'
import IdentifyProductModal from '../components/IdentifyProductModal'
import PartNumberSearch from '../components/PartNumberSearch'
import {
  matchVariantsByCode,
  lastPurchaseFor,
  variantLabel,
} from '../lib/calculations'
import { money, todayStr } from '../lib/format'
import { PAYMENT_METHODS, canUndoTransaction, roundMoney } from '../lib/ledger'
import { normalizeManualScan } from '../services/scannerAdapter'

export default function StockInPage({ data, actions }) {
  const [supplierId, setSupplierId] = useState('')
  const [variantId, setVariantId] = useState('')
  const [cost, setCost] = useState('')
  const [qty, setQty] = useState('1')
  const [date, setDate] = useState(todayStr())
  const [paidNow, setPaidNow] = useState('0')
  const [paidFull, setPaidFull] = useState(false)
  const [paymentMethod, setPaymentMethod] = useState('Cash')

  const [scanInput, setScanInput] = useState('')
  const [scannerOpen, setScannerOpen] = useState(false)
  const [quickRegCode, setQuickRegCode] = useState('')
  const [identifyContext, setIdentifyContext] = useState(null)
  const [scanFeedback, setScanFeedback] = useState(null)
  const [formError, setFormError] = useState('')
  const [historyNotice, setHistoryNotice] = useState('')

  const selectedVariant = data.variants.find((v) => v.id === variantId)
  const purchaseTotal = roundMoney(
    Math.max(0, Number.parseFloat(cost) || 0) *
      Math.max(0, Number.parseInt(qty, 10) || 0)
  )
  const effectivePaidNow = paidFull
    ? purchaseTotal
    : paidNow === ''
      ? 0
      : parseFloat(paidNow)
  const showPaymentMethod = Number.isFinite(effectivePaidNow) && effectivePaidNow > 0

  const hint = useMemo(() => {
    if (!variantId || !supplierId) return null
    const last = lastPurchaseFor(data, variantId, supplierId)
    if (last) {
      return {
        tone: 'accent',
        text: (
          <>
            Last bought from this supplier at <b>{money(last.cost)}</b> on {last.date}.
          </>
        ),
      }
    }
    const lastAny = lastPurchaseFor(data, variantId)
    if (lastAny) {
      const s = data.suppliers.find((x) => x.id === lastAny.supplierId)
      return {
        tone: 'muted',
        text: (
          <>
            No history with this supplier. Most recently purchased from{' '}
            <b>{s ? s.name : 'ANOTHER SUPPLIER'}</b> at <b>{money(lastAny.cost)}</b>
          </>
        ),
      }
    }
    return { tone: 'muted', text: 'No purchase history yet for this part.' }
  }, [data, variantId, supplierId])

  function applyVariantSelection(
    v,
    sourceCode,
    formatLabel,
    { fromSharedBarcode = false, fromPartSearch = false } = {}
  ) {
    setVariantId(v.id)
    setFormError('')
    const lastForSupplier = supplierId
      ? lastPurchaseFor(data, v.id, supplierId)
      : null
    const lastAny = lastForSupplier || lastPurchaseFor(data, v.id)
    if (lastAny && cost === '') {
      setCost(String(lastAny.cost))
    }
    const tag = formatLabel ? ` (${formatLabel})` : ''
    const partNoText = v.partNo ? ` (${v.partNo})` : ''
    let text
    if (fromSharedBarcode) {
      text = `Identified ${variantLabel(data, v)}${partNoText} from shared barcode ${sourceCode}${tag}.`
    } else if (fromPartSearch) {
      text = `Selected ${variantLabel(data, v)}${partNoText} via part number search.`
    } else {
      text = `Matched ${variantLabel(data, v)}${partNoText} via code ${sourceCode || v.barcode || v.partNo}${tag}.`
    }
    setScanFeedback({ tone: 'ok', text })
  }

  function handleCodeDetected({ code, formatLabel }) {
    const match = matchVariantsByCode(data, code)
    if (match.status === 'unique') {
      applyVariantSelection(match.variant, match.normalizedCode, formatLabel)
      return 'ok'
    }
    if (match.status === 'ambiguous') {
      const tag = formatLabel ? ` (${formatLabel})` : ''
      setScannerOpen(false)
      setIdentifyContext({
        code: match.normalizedCode,
        formatLabel,
        matchedVariants: match.variants,
      })
      setScanFeedback({
        tone: 'warn',
        text: `Barcode "${match.normalizedCode}"${tag} matches ${match.variants.length} products — enter the part number to identify the right product.`,
      })
      return 'ambiguous'
    }
    const tag = formatLabel ? ` (${formatLabel})` : ''
    setScanFeedback({
      tone: 'warn',
      text: `Code "${code}"${tag} is not registered yet — save part details once below.`,
    })
    setQuickRegCode(code)
    return 'unknown'
  }

  function submitScanBar(e) {
    e.preventDefault()
    const payload = normalizeManualScan(scanInput, 'manual')
    if (!payload) return
    handleCodeDetected(payload)
    setScanInput('')
  }

  function submit(e) {
    e.preventDefault()
    setFormError('')
    if (!supplierId || !variantId) {
      setFormError('Select a supplier and scan or select a part first.')
      return
    }
    const costNum = parseFloat(cost)
    const qtyNum = parseInt(qty, 10)
    if (!(costNum >= 0) || !(qtyNum > 0)) {
      setFormError('Enter a valid cost per piece and quantity.')
      return
    }
    const paidNowNum = effectivePaidNow
    if (!Number.isFinite(paidNowNum) || paidNowNum < 0) {
      setFormError('Amount paid now cannot be negative.')
      return
    }
    if (roundMoney(paidNowNum) > purchaseTotal + 0.005) {
      setFormError('Amount paid now cannot exceed the purchase total.')
      return
    }

    const res = actions.recordPurchase({
      supplierId,
      variantId,
      cost: costNum,
      qty: qtyNum,
      date,
      initialPayment:
        roundMoney(paidNowNum) > 0
          ? { amount: roundMoney(paidNowNum), method: paymentMethod, date }
          : null,
    })
    if (res && res.ok === false) {
      setFormError(res.error || 'Could not record purchase.')
      return
    }
    const payNote =
      roundMoney(paidNowNum) > 0
        ? ` Recorded ${money(roundMoney(paidNowNum))} paid via ${paymentMethod}.`
        : ''
    setScanFeedback({
      tone: 'ok',
      text: `Added ${qtyNum} unit(s) of ${selectedVariant ? variantLabel(data, selectedVariant) : 'part'} to stock.${payNote}`,
    })
    setCost('')
    setQty('1')
    setPaidNow('0')
    setPaidFull(false)
    setPaymentMethod('Cash')
    setVariantId('')
    setHistoryNotice('')
  }

  function handleUndoPurchase(purchaseId) {
    setHistoryNotice('')
    const check = canUndoTransaction(data, 'purchase', purchaseId)
    if (!check.allowed) {
      setHistoryNotice(check.reason)
      return
    }
    if (!confirm('Undo this purchase? Stock will be reduced back.')) return
    const res = actions.undoPurchase(purchaseId)
    if (res && res.ok === false) {
      setHistoryNotice(res.error)
    }
  }

  return (
    <div className="sheet">
      <RegMark corner="tl" />
      <RegMark corner="tr" />
      <div className="page-head">
        <div>
          <h2 className="title">Stock In</h2>
          <div className="desc">
            Scan incoming boxes to pull saved part &amp; vehicle details automatically and update
            stock.
          </div>
        </div>
        <div className="sheet-tag">INBOUND / {data.purchases.length} RECORDS</div>
      </div>

      <div className="grid2">
        <div className="card">
          <div className="card-inner">
            <h2>Scan or record incoming stock</h2>

            <div className="scan-strip">
              <div className="scan-strip-head">
                <span className="scan-strip-label">FAST PART LOOKUP</span>
                <button
                  type="button"
                  className="quick-action quick-action-primary scan-trigger-btn"
                  onClick={() => setScannerOpen(true)}
                >
                  <ScanIcon />
                  <span>Scan QR / Barcode</span>
                </button>
              </div>
              <form className="scan-strip-form" onSubmit={submitScanBar}>
                <input
                  type="text"
                  value={scanInput}
                  onChange={(e) => setScanInput(e.target.value)}
                  placeholder="Or scan with USB gun / type code & press Enter"
                  aria-label="Scan or enter barcode"
                />
                <button type="submit" className="quick-action quick-action-secondary">
                  Find
                </button>
              </form>
            </div>

            {scanFeedback && (
              <div
                className={`hint ${scanFeedback.tone === 'warn' ? 'danger-hint' : ''}`}
              >
                {scanFeedback.text}
              </div>
            )}
            {formError && <div className="hint danger-hint">{formError}</div>}

            <form onSubmit={submit}>
              <label htmlFor="inSupplier">Supplier</label>
              <select
                id="inSupplier"
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
                required
              >
                <option value="">
                  {data.suppliers.length ? 'Select a supplier' : 'Add a supplier first'}
                </option>
                {data.suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>

              <div className="stockin-part-search-block">
                <PartNumberSearch
                  id="inPartSearch"
                  label="Search part by part number"
                  variants={data.variants}
                  products={data.products}
                  placeholder={
                    data.variants.length
                      ? 'Type part number (min 2 chars, e.g. 221)…'
                      : 'No parts registered yet'
                  }
                  showStock
                  onSelect={(v) =>
                    applyVariantSelection(v, '', '', { fromPartSearch: true })
                  }
                />

                <div className="stockin-select-fallback">
                  <label htmlFor="inVariant">
                    Selected part (or choose from catalogue)
                  </label>
                  <select
                    id="inVariant"
                    value={variantId}
                    onChange={(e) => {
                      const nextId = e.target.value
                      if (!nextId) {
                        setVariantId('')
                        setFormError('')
                        return
                      }
                      const chosen = data.variants.find((x) => x.id === nextId)
                      if (chosen) {
                        applyVariantSelection(chosen, '', '', {
                          fromPartSearch: true,
                        })
                      } else {
                        setVariantId(nextId)
                        setFormError('')
                      }
                    }}
                    required
                  >
                    <option value="">
                      {data.variants.length
                        ? 'Scan a box, search part number, or choose a part'
                        : 'Scan a box to register first part'}
                    </option>
                    {data.variants.map((v) => (
                      <option key={v.id} value={v.id}>
                        {variantLabel(data, v)}
                        {v.partNo ? ` (${v.partNo})` : ''} — stock {v.stock}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {selectedVariant && (
                <div className="selected-part-card">
                  <div>
                    <strong>{variantLabel(data, selectedVariant)}</strong>
                    <span>
                      {selectedVariant.partNo ? `Part No: ${selectedVariant.partNo}` : ''}
                      {selectedVariant.barcode ? ` · Code: ${selectedVariant.barcode}` : ''}
                    </span>
                  </div>
                  <span className="code-pill mono">Stock: {selectedVariant.stock}</span>
                </div>
              )}

              {hint && (
                <div className={`hint ${hint.tone === 'muted' ? 'muted' : ''}`}>
                  {hint.text}
                </div>
              )}

              <div className="row3">
                <div>
                  <label htmlFor="inCost">Cost / piece (₹)</label>
                  <input
                    id="inCost"
                    type="number"
                    min="0"
                    step="0.01"
                    value={cost}
                    onChange={(e) => setCost(e.target.value)}
                    required
                    placeholder="0.00"
                  />
                </div>
                <div>
                  <label htmlFor="inQty">Quantity</label>
                  <div className="stepper">
                    <button
                      type="button"
                      onClick={() =>
                        setQty(String(Math.max(1, (parseInt(qty, 10) || 1) - 1)))
                      }
                      aria-label="Decrease quantity"
                    >
                      −
                    </button>
                    <input
                      id="inQty"
                      type="number"
                      min="1"
                      step="1"
                      value={qty}
                      onChange={(e) => setQty(e.target.value)}
                      required
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setQty(String((parseInt(qty, 10) || 0) + 1))
                      }
                      aria-label="Increase quantity"
                    >
                      +
                    </button>
                  </div>
                </div>
                <div>
                  <label htmlFor="inDate">Date</label>
                  <input
                    id="inDate"
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div className="transaction-preview">
                <div className="transaction-preview-copy">
                  <span className="preview-label">Purchase total</span>
                  <span className="preview-note">
                    {Math.max(0, Number.parseInt(qty, 10) || 0)} units ×{' '}
                    {money(Math.max(0, Number.parseFloat(cost) || 0))} each
                  </span>
                  {selectedVariant && (
                    <span className="preview-stock">
                      On hand: {selectedVariant.stock} →{' '}
                      {selectedVariant.stock +
                        Math.max(0, Number.parseInt(qty, 10) || 0)}{' '}
                      units
                    </span>
                  )}
                </div>
                <strong>
                  {money(
                    Math.max(0, Number.parseFloat(cost) || 0) *
                      Math.max(0, Number.parseInt(qty, 10) || 0)
                  )}
                </strong>
              </div>

              <div className="initial-payment-box">
                <label className="initial-payment-check">
                  <input
                    type="checkbox"
                    checked={paidFull}
                    onChange={(e) => {
                      const next = e.target.checked
                      setPaidFull(next)
                      if (!next) setPaidNow('0')
                      setFormError('')
                    }}
                  />
                  <span>
                    Paid in full
                    {purchaseTotal > 0 ? ` (${money(purchaseTotal)})` : ''}
                  </span>
                </label>
                <div className={showPaymentMethod ? 'row' : ''}>
                  <div>
                    <label htmlFor="inPaidNow">Amount paid now (₹, optional)</label>
                    <input
                      id="inPaidNow"
                      type="number"
                      min="0"
                      step="0.01"
                      value={paidFull ? String(purchaseTotal) : paidNow}
                      onChange={(e) => {
                        setPaidFull(false)
                        setPaidNow(e.target.value)
                        setFormError('')
                      }}
                      placeholder="0.00"
                    />
                  </div>
                  {showPaymentMethod && (
                    <div>
                      <label htmlFor="inPayMethod">Payment method</label>
                      <select
                        id="inPayMethod"
                        value={paymentMethod}
                        onChange={(e) => setPaymentMethod(e.target.value)}
                      >
                        {PAYMENT_METHODS.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
                <div className="initial-payment-note">
                  {paidFull && purchaseTotal > 0
                    ? `Full amount (${money(purchaseTotal)}) will be recorded as paid via ${paymentMethod} in the supplier ledger.`
                    : 'Leave at ₹0 to record this purchase as unpaid in the supplier ledger.'}
                </div>
              </div>

              <button className="primary" type="submit">
                Add to stock <span aria-hidden="true">↗</span>
              </button>
            </form>
          </div>
        </div>

        <div className="card">
          <div className="card-inner">
            <h2>
              Purchase history <span className="count">({data.purchases.length})</span>
            </h2>
            {historyNotice && <div className="hint danger-hint">{historyNotice}</div>}
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Part</th>
                    <th>Supplier</th>
                    <th className="num">Cost</th>
                    <th className="num">Qty</th>
                    <th>Date</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {data.purchases.length === 0 && (
                    <tr>
                      <td colSpan={6}>
                        <div className="empty">No purchases recorded yet.</div>
                      </td>
                    </tr>
                  )}
                  {data.purchases
                    .slice()
                    .reverse()
                    .slice(0, 50)
                    .map((p) => {
                      const v = data.variants.find((x) => x.id === p.variantId)
                      const s = data.suppliers.find((x) => x.id === p.supplierId)
                      return (
                        <tr key={p.id}>
                          <td>{v ? variantLabel(data, v) : '—'}</td>
                          <td>{s ? s.name : '—'}</td>
                          <td className="num">{money(p.cost)}</td>
                          <td className="num">{p.qty}</td>
                          <td className="mono">{p.date}</td>
                          <td>
                            <button
                              type="button"
                              className="ghost"
                              onClick={() => handleUndoPurchase(p.id)}
                            >
                              Undo
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      <ScannerModal
        open={scannerOpen}
        mode="single"
        title="Scan Incoming Part Box"
        subtitle="Scan the box QR code or 1D barcode to load part details or register a new part."
        onScan={handleCodeDetected}
        onClose={() => setScannerOpen(false)}
      />

      <QuickRegisterModal
        open={Boolean(quickRegCode)}
        scannedCode={quickRegCode}
        data={data}
        actions={actions}
        allowOpeningStock={false}
        onRegistered={(newVariantId, code) => {
          setQuickRegCode('')
          setVariantId(newVariantId)
          setScanFeedback({
            tone: 'ok',
            text: `Registered new part under code ${code}. Enter cost & quantity to add stock.`,
          })
        }}
        onClose={() => setQuickRegCode('')}
      />

      <IdentifyProductModal
        open={Boolean(identifyContext)}
        scannedCode={identifyContext?.code || ''}
        formatLabel={identifyContext?.formatLabel || ''}
        matchedVariants={identifyContext?.matchedVariants || []}
        allVariants={data.variants}
        products={data.products}
        onSelect={(variant) => {
          const ctx = identifyContext
          setIdentifyContext(null)
          applyVariantSelection(variant, ctx?.code || '', ctx?.formatLabel || '', {
            fromSharedBarcode: true,
          })
        }}
        onRegisterNew={() => {
          const code = identifyContext?.code || ''
          setIdentifyContext(null)
          if (code) setQuickRegCode(code)
        }}
        onClose={() => setIdentifyContext(null)}
      />
    </div>
  )
}
