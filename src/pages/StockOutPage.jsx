import { useMemo, useState } from 'react'
import { RegMark, ScanIcon } from '../components/Bits'
import ScannerModal from '../components/ScannerModal'
import QuickRegisterModal from '../components/QuickRegisterModal'
import IdentifyProductModal from '../components/IdentifyProductModal'
import PartNumberSearch from '../components/PartNumberSearch'
import BillReceiptModal from '../components/BillReceiptModal'
import {
  matchVariantsByCode,
  lastSaleFor,
  nextInvoiceNo,
  variantLabel,
  variantPurchaseCostInfo,
  variantSupplierStockBreakdown,
} from '../lib/calculations'
import { money, todayStr } from '../lib/format'
import {
  PAYMENT_METHODS,
  calculateBillPricing,
  calculateLineDiscount,
  canUndoTransaction,
  roundMoney,
} from '../lib/ledger'
import { normalizeManualScan } from '../services/scannerAdapter'

function resolveBuyerPricing(data, variantId, buyerId) {
  const buyerLast = buyerId ? lastSaleFor(data, variantId, buyerId) : null
  if (buyerLast) {
    return {
      assumedPrice: String(buyerLast.price),
      buyerLastPrice: buyerLast.price,
      buyerLastDate: buyerLast.date,
      anyLastPrice: buyerLast.price,
      anyLastDate: buyerLast.date,
    }
  }
  const anyLast = lastSaleFor(data, variantId)
  return {
    assumedPrice: '',
    buyerLastPrice: null,
    buyerLastDate: null,
    anyLastPrice: anyLast ? anyLast.price : null,
    anyLastDate: anyLast ? anyLast.date : null,
  }
}

let cartLineCounter = 0
function createCartLineId() {
  return `line-${++cartLineCounter}`
}

export default function StockOutPage({ data, actions }) {
  const [buyerId, setBuyerId] = useState('')
  const [date, setDate] = useState(todayStr())
  const [cart, setCart] = useState([]) // [{ lineId, variantId, qty, price, priceEdited, ... }]

  const [scanInput, setScanInput] = useState('')
  const [scannerOpen, setScannerOpen] = useState(false)
  const [scannerFeedback, setScannerFeedback] = useState(null)
  const [quickRegCode, setQuickRegCode] = useState('')
  const [identifyContext, setIdentifyContext] = useState(null)

  const [checkoutError, setCheckoutError] = useState('')
  const [confirmNegative, setConfirmNegative] = useState(false)
  const [activeReceipt, setActiveReceipt] = useState(null)
  const [historyView, setHistoryView] = useState('bills') // 'bills' | 'items'
  const [receivedNow, setReceivedNow] = useState('0')
  const [receivedFull, setReceivedFull] = useState(false)
  const [paymentMethod, setPaymentMethod] = useState('Cash')
  const [billDiscountType, setBillDiscountType] = useState('amount') // 'amount' | 'percent'
  const [billDiscountValue, setBillDiscountValue] = useState('')
  const [expandedCostIds, setExpandedCostIds] = useState({})
  const [historyNotice, setHistoryNotice] = useState('')

  // Recalculate unedited cart prices when buyer changes
  function handleBuyerChange(nextBuyerId) {
    setBuyerId(nextBuyerId)
    setCheckoutError('')
    setCart((prev) =>
      prev.map((item) => {
        if (item.priceEdited) return item
        const pricing = resolveBuyerPricing(data, item.variantId, nextBuyerId)
        return { ...item, price: pricing.assumedPrice }
      })
    )
  }

  function addVariantToCart(variant, qtyToAdd = 1) {
    if (!variant) return
    setCheckoutError('')
    setConfirmNegative(false)

    setCart((prev) => {
      let existingIdx = -1
      for (let i = prev.length - 1; i >= 0; i -= 1) {
        if (prev[i].variantId === variant.id) {
          existingIdx = i
          break
        }
      }
      if (existingIdx !== -1) {
        return prev.map((x, idx) =>
          idx === existingIdx ? { ...x, qty: x.qty + qtyToAdd } : x
        )
      }
      const pricing = resolveBuyerPricing(data, variant.id, buyerId)
      return [
        ...prev,
        {
          lineId: createCartLineId(),
          variantId: variant.id,
          qty: qtyToAdd,
          price: pricing.assumedPrice,
          priceEdited: false,
          discountType: 'amount',
          discountValue: '',
          discountOpen: false,
          selectedSupplierId: null,
        },
      ]
    })
  }

  function handleCodeScanned({ code, formatLabel }) {
    const tag = formatLabel ? ` [${formatLabel}]` : ''
    const match = matchVariantsByCode(data, code)

    if (match.status === 'unique') {
      const matched = match.variant
      const currentInCart = cart
        .filter((x) => x.variantId === matched.id)
        .reduce((sum, x) => sum + (Number(x.qty) || 0), 0)
      addVariantToCart(matched, 1)
      setScannerFeedback({
        tone: 'ok',
        text: `Added ${variantLabel(data, matched)}${tag} — Qty in bill: ${currentInCart + 1}`,
      })
      return 'ok'
    }

    if (match.status === 'ambiguous') {
      setScannerOpen(false)
      setIdentifyContext({
        code: match.normalizedCode,
        formatLabel,
        matchedVariants: match.variants,
      })
      setScannerFeedback({
        tone: 'warn',
        text: `Barcode "${match.normalizedCode}"${tag} matches ${match.variants.length} products — enter the part number to identify the product.`,
      })
      return 'ambiguous'
    }

    setScannerFeedback({
      tone: 'warn',
      text: `Unknown code "${code}"${tag} — register it once to continue.`,
    })
    setScannerOpen(false)
    setQuickRegCode(code)
    return 'unknown'
  }

  function submitScanInput(e) {
    e.preventDefault()
    const payload = normalizeManualScan(scanInput, 'manual')
    if (!payload) return
    handleCodeScanned(payload)
    setScanInput('')
  }

  function handlePartSearchSelect(variant, sharedContext = null) {
    if (!variant) return
    const currentInCart = cart
      .filter((x) => x.variantId === variant.id)
      .reduce((sum, x) => sum + (Number(x.qty) || 0), 0)
    addVariantToCart(variant, 1)
    const partNoText = variant.partNo ? ` (${variant.partNo})` : ''
    if (sharedContext?.code) {
      setScannerFeedback({
        tone: 'ok',
        text: `Added ${variantLabel(data, variant)}${partNoText} via shared barcode ${sharedContext.code} — Qty in bill: ${currentInCart + 1}`,
      })
    } else {
      setScannerFeedback({
        tone: 'ok',
        text: `Added ${variantLabel(data, variant)}${partNoText} — Qty in bill: ${currentInCart + 1}`,
      })
    }
  }

  function splitCartItemForOtherSupplier(lineId) {
    const srcIdx = cart.findIndex((item) => item.lineId === lineId)
    if (srcIdx === -1) return
    const src = cart[srcIdx]
    const costInfo = purchaseCostByVariant.get(src.variantId)
    const stockInfo = supplierStockByVariant.get(src.variantId)
    const usedSupplierIds = new Set(
      cart
        .filter((item) => item.variantId === src.variantId && item.selectedSupplierId)
        .map((item) => item.selectedSupplierId)
    )
    const unusedSuppliers = (costInfo?.suppliers || []).filter(
      (s) => s.supplierId && !usedSupplierIds.has(s.supplierId)
    )
    const preferredUnused =
      unusedSuppliers.find((s) => {
        const st = stockInfo?.suppliers.find((x) => x.supplierId === s.supplierId)
        return st ? st.remainingUnits > 0 : false
      }) || unusedSuppliers[0]

    const newLineId = createCartLineId()
    const newLine = {
      lineId: newLineId,
      variantId: src.variantId,
      qty: 1,
      price: src.price,
      priceEdited: src.price !== '' || src.priceEdited,
      discountType: 'amount',
      discountValue: '',
      discountOpen: false,
      selectedSupplierId: preferredUnused ? preferredUnused.supplierId : null,
    }

    setCheckoutError('')
    setConfirmNegative(false)
    setCart((prev) => {
      const idx = prev.findIndex((item) => item.lineId === lineId)
      if (idx === -1) return [...prev, newLine]
      return [...prev.slice(0, idx + 1), newLine, ...prev.slice(idx + 1)]
    })
    setExpandedCostIds((prev) => ({
      ...prev,
      [newLineId]: true,
    }))
  }

  function updateItemQty(lineId, nextQty) {
    const qty = Math.max(1, parseInt(nextQty, 10) || 1)
    setConfirmNegative(false)
    setCart((prev) =>
      prev.map((item) => (item.lineId === lineId ? { ...item, qty } : item))
    )
  }

  function updateItemPrice(lineId, nextPrice) {
    setCheckoutError('')
    setCart((prev) =>
      prev.map((item) =>
        item.lineId === lineId
          ? { ...item, price: nextPrice, priceEdited: true }
          : item
      )
    )
  }

  function updateItemDiscount(lineId, patch) {
    setCheckoutError('')
    setCart((prev) =>
      prev.map((item) => (item.lineId === lineId ? { ...item, ...patch } : item))
    )
  }

  function removeItem(lineId) {
    setConfirmNegative(false)
    setCart((prev) => prev.filter((item) => item.lineId !== lineId))
    setExpandedCostIds((prev) => {
      if (!(lineId in prev)) return prev
      const next = { ...prev }
      delete next[lineId]
      return next
    })
  }

  function selectCostSupplier(lineId, supplierId) {
    setConfirmNegative(false)
    setCart((prev) =>
      prev.map((item) =>
        item.lineId === lineId
          ? { ...item, selectedSupplierId: supplierId || null }
          : item
      )
    )
    setExpandedCostIds((prev) => ({
      ...prev,
      [lineId]: false,
    }))
  }

  function toggleSupplierCostBreakdown(lineId) {
    setExpandedCostIds((prev) => ({
      ...prev,
      [lineId]: !prev[lineId],
    }))
  }

  const purchaseCostByVariant = useMemo(() => {
    const map = new Map()
    for (const item of cart) {
      if (!map.has(item.variantId)) {
        map.set(item.variantId, variantPurchaseCostInfo(data, item.variantId))
      }
    }
    return map
  }, [cart, data])

  const supplierStockByVariant = useMemo(() => {
    const map = new Map()
    for (const item of cart) {
      if (!map.has(item.variantId)) {
        map.set(item.variantId, variantSupplierStockBreakdown(data, item.variantId))
      }
    }
    return map
  }, [cart, data])

  const cartSummary = useMemo(() => {
    let totalUnits = 0
    let invalidPrices = 0
    let invalidItemDiscounts = 0
    const overStockItems = []
    const overSupplierStockItems = []
    const lineResults = new Map()
    const validPricingItems = []
    const totalQtyByVariant = new Map()
    const totalQtyByVariantSupplier = new Map()
    const lineCountByVariant = new Map()

    for (const item of cart) {
      const q = Math.max(1, parseInt(item.qty, 10) || 0)
      const p = parseFloat(item.price)
      totalUnits += q
      totalQtyByVariant.set(
        item.variantId,
        (totalQtyByVariant.get(item.variantId) || 0) + q
      )
      lineCountByVariant.set(
        item.variantId,
        (lineCountByVariant.get(item.variantId) || 0) + 1
      )
      if (item.selectedSupplierId) {
        const key = `${item.variantId}::${item.selectedSupplierId}`
        totalQtyByVariantSupplier.set(
          key,
          (totalQtyByVariantSupplier.get(key) || 0) + q
        )
      }
      const priceValid = item.price !== '' && !Number.isNaN(p) && p >= 0
      if (!priceValid) {
        invalidPrices += 1
      }
      const lineCalc = calculateLineDiscount(
        q,
        priceValid ? p : 0,
        item.discountType,
        item.discountValue
      )
      lineResults.set(item.lineId, {
        ...lineCalc,
        priceValid,
      })
      if (priceValid && !lineCalc.ok) {
        invalidItemDiscounts += 1
      }
      validPricingItems.push({
        variantId: item.variantId,
        qty: q,
        price: priceValid ? p : 0,
        discountType: item.discountType || 'amount',
        discountValue: lineCalc.ok ? item.discountValue : 0,
      })
    }

    for (const [variantId, totalQty] of totalQtyByVariant.entries()) {
      const v = data.variants.find((x) => x.id === variantId)
      if (v && totalQty > v.stock) {
        overStockItems.push({
          variantId,
          name: variantLabel(data, v),
          stock: v.stock,
          qty: totalQty,
        })
      }
    }

    for (const [key, totalQty] of totalQtyByVariantSupplier.entries()) {
      const sep = key.indexOf('::')
      const variantId = key.slice(0, sep)
      const supplierId = key.slice(sep + 2)
      const v = data.variants.find((x) => x.id === variantId)
      const supStock = supplierStockByVariant
        .get(variantId)
        ?.suppliers.find((s) => s.supplierId === supplierId)
      if (v && supStock && totalQty > supStock.remainingUnits) {
        overSupplierStockItems.push({
          variantId,
          supplierId,
          supplierName: supStock.supplierName,
          name: variantLabel(data, v),
          remainingUnits: supStock.remainingUnits,
          qty: totalQty,
        })
      }
    }

    const pricing = calculateBillPricing(validPricingItems, {
      type: billDiscountType,
      value: billDiscountValue,
    })

    // Estimate final profit/loss across priced items that have purchase cost history,
    // using the selected supplier's cost (or weighted avg when none selected) and
    // proportionally allocating any bill-level discount across net line totals.
    let costTrackedItems = 0
    let customSupplierCount = 0
    let costBasisTotal = 0
    let revenueForCostTracked = 0
    const afterItemDisc = pricing.ok ? pricing.afterItemDiscountAmount : 0
    const billDiscAmt = pricing.ok ? pricing.billDiscountAmount : 0

    for (const item of cart) {
      const lineRes = lineResults.get(item.lineId)
      const costInfo = purchaseCostByVariant.get(item.variantId)
      if (!lineRes?.priceValid || !costInfo?.hasHistory) continue
      const selectedSup = item.selectedSupplierId
        ? costInfo.suppliers.find((s) => s.supplierId === item.selectedSupplierId)
        : null
      const unitCostBasis = selectedSup ? selectedSup.lastCost : costInfo.avgCost
      if (selectedSup) customSupplierCount += 1
      const q = Math.max(1, parseInt(item.qty, 10) || 0)
      const allocatedBillDisc =
        afterItemDisc > 0 ? (lineRes.netAmount / afterItemDisc) * billDiscAmt : 0
      const finalLineRev = Math.max(0, lineRes.netAmount - allocatedBillDisc)
      costTrackedItems += 1
      costBasisTotal += unitCostBasis * q
      revenueForCostTracked += finalLineRev
    }

    const estimatedProfit =
      costTrackedItems > 0 ? roundMoney(revenueForCostTracked - costBasisTotal) : null
    const estimatedMarginPct =
      estimatedProfit !== null && revenueForCostTracked > 0
        ? Math.round((estimatedProfit / revenueForCostTracked) * 1000) / 10
        : null

    return {
      totalUnits,
      distinctVariantCount: totalQtyByVariant.size,
      totalQtyByVariant,
      totalQtyByVariantSupplier,
      lineCountByVariant,
      subtotalAmount: pricing.subtotalAmount,
      itemDiscountTotal: pricing.itemDiscountTotal,
      afterItemDiscountAmount: pricing.afterItemDiscountAmount,
      billDiscountAmount: pricing.billDiscountAmount,
      totalDiscountAmount: pricing.totalDiscountAmount,
      totalAmount: pricing.totalAmount,
      billDiscountError: pricing.ok ? '' : pricing.error,
      invalidPrices,
      invalidItemDiscounts,
      overStockItems,
      overSupplierStockItems,
      lineResults,
      costTrackedItems,
      customSupplierCount,
      costBasisTotal: roundMoney(costBasisTotal),
      revenueForCostTracked: roundMoney(revenueForCostTracked),
      estimatedProfit,
      estimatedMarginPct,
    }
  }, [
    cart,
    data,
    billDiscountType,
    billDiscountValue,
    purchaseCostByVariant,
    supplierStockByVariant,
  ])

  const roundedBillTotal = roundMoney(cartSummary.totalAmount)
  const effectiveReceivedNow = receivedFull
    ? roundedBillTotal
    : receivedNow === ''
      ? 0
      : parseFloat(receivedNow)
  const showPaymentMethod =
    Number.isFinite(effectiveReceivedNow) && effectiveReceivedNow > 0

  function completeBill() {
    setCheckoutError('')
    if (!buyerId) {
      setCheckoutError('Select a buyer before completing the bill.')
      return
    }
    if (cart.length === 0) {
      setCheckoutError('Scan or add at least one part to the bill.')
      return
    }
    if (cartSummary.invalidPrices > 0) {
      setCheckoutError(
        'Enter a valid unit price (₹) for every part in the bill.'
      )
      return
    }
    if (cartSummary.invalidItemDiscounts > 0) {
      setCheckoutError('Fix invalid item discount values before completing the bill.')
      return
    }
    if (cartSummary.billDiscountError) {
      setCheckoutError(cartSummary.billDiscountError)
      return
    }
    if (
      (cartSummary.overStockItems.length > 0 ||
        cartSummary.overSupplierStockItems.length > 0) &&
      !confirmNegative
    ) {
      setConfirmNegative(true)
      return
    }

    const receivedNowNum = effectiveReceivedNow
    if (!Number.isFinite(receivedNowNum) || receivedNowNum < 0) {
      setCheckoutError('Amount received now cannot be negative.')
      return
    }
    if (roundMoney(receivedNowNum) > roundedBillTotal + 0.005) {
      setCheckoutError('Amount received now cannot exceed the grand bill total.')
      return
    }

    const invoiceNo = nextInvoiceNo(data)
    const result = actions.recordBill({
      buyerId,
      date,
      invoiceNo,
      items: cart.map((item) => {
        const costInfo = purchaseCostByVariant.get(item.variantId)
        const selectedSup =
          item.selectedSupplierId && costInfo?.hasHistory
            ? costInfo.suppliers.find((s) => s.supplierId === item.selectedSupplierId)
            : null
        return {
          variantId: item.variantId,
          qty: Math.max(1, parseInt(item.qty, 10) || 1),
          price: parseFloat(item.price) || 0,
          discountType: item.discountType || 'amount',
          discountValue: item.discountValue === '' ? 0 : parseFloat(item.discountValue) || 0,
          ...(selectedSup
            ? {
                costBasisSupplierId: selectedSup.supplierId,
                costBasisUnitCost: selectedSup.lastCost,
              }
            : {}),
        }
      }),
      billDiscount: {
        type: billDiscountType,
        value: billDiscountValue === '' ? 0 : parseFloat(billDiscountValue) || 0,
      },
      initialPayment:
        roundMoney(receivedNowNum) > 0
          ? { amount: roundMoney(receivedNowNum), method: paymentMethod, date }
          : null,
    })

    if (result && result.ok === false) {
      setCheckoutError(result.error || 'Could not complete bill.')
      return
    }

    const bill = result?.bill || result
    if (bill) {
      setCart([])
      setConfirmNegative(false)
      setScannerFeedback(null)
      setReceivedNow('0')
      setReceivedFull(false)
      setPaymentMethod('Cash')
      setBillDiscountType('amount')
      setBillDiscountValue('')
      setExpandedCostIds({})
      setHistoryNotice('')
      setActiveReceipt(bill)
    }
  }

  function handleUndoBill(bill) {
    setHistoryNotice('')
    const check = canUndoTransaction(data, 'bill', bill.id)
    if (!check.allowed) {
      setHistoryNotice(check.reason)
      return
    }
    if (!confirm(`Undo bill ${bill.invoiceNo}? Stock for all items will be restored.`)) {
      return
    }
    const res = actions.undoBill(bill.id)
    if (res && res.ok === false) {
      setHistoryNotice(res.error)
    }
  }

  function handleUndoSale(sale) {
    setHistoryNotice('')
    const check = sale.billId
      ? canUndoTransaction(data, 'bill', sale.billId)
      : canUndoTransaction(data, 'sale', sale.id)
    if (!check.allowed) {
      setHistoryNotice(
        sale.billId
          ? 'Cannot undo this line item because its parent bill has recorded payments or an opening settled amount.'
          : check.reason
      )
      return
    }
    if (!confirm('Undo this sale line? Stock will be added back.')) return
    const res = actions.undoSale(sale.id)
    if (res && res.ok === false) {
      setHistoryNotice(res.error)
    }
  }

  const bills = Array.isArray(data.bills) ? data.bills : []
  const invoicePreviewNo = nextInvoiceNo(data)

  return (
    <div className="sheet">
      <RegMark corner="tl" />
      <RegMark corner="tr" />
      <div className="page-head">
        <div>
          <h2 className="title">Stock Out — Scan &amp; Bill</h2>
          <div className="desc">
            Scan parts into a live checkout cart, adjust units like a supermarket counter, recall
            and update buyer prices, and print a bill.
          </div>
        </div>
        <div className="sheet-tag">
          POS BILLING / {bills.length} BILLS · {data.sales.length} ITEMS
        </div>
      </div>

      <div className="checkout-layout">
        <div className="card">
          <div className="card-inner">
            <div className="checkout-top-row">
              <div>
                <label htmlFor="outBuyer">Buyer / Garage</label>
                <select
                  id="outBuyer"
                  value={buyerId}
                  onChange={(e) => handleBuyerChange(e.target.value)}
                >
                  <option value="">
                    {data.buyers.length ? 'Select a buyer' : 'Add a buyer first'}
                  </option>
                  {data.buyers.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="outDate">Bill Date</label>
                <input
                  id="outDate"
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </div>
              <div className="invoice-badge-box">
                <span>NEXT BILL</span>
                <strong className="mono">{invoicePreviewNo}</strong>
              </div>
            </div>

            <div className="scan-strip checkout-scan-strip">
              <div className="scan-strip-head">
                <span className="scan-strip-label">
                  SUPERMARKET SCANNER — REPEATED SCANS ADD +1 UNIT
                </span>
                <button
                  type="button"
                  className="quick-action quick-action-primary scan-trigger-btn"
                  onClick={() => {
                    setScannerFeedback(null)
                    setScannerOpen(true)
                  }}
                >
                  <ScanIcon />
                  <span>Scan to Bill (Camera)</span>
                </button>
              </div>

              <div className="checkout-input-grid">
                <form className="scan-strip-form" onSubmit={submitScanInput}>
                  <input
                    type="text"
                    value={scanInput}
                    onChange={(e) => setScanInput(e.target.value)}
                    placeholder="Scan with USB gun or type code + Enter"
                    aria-label="Scan code to add to bill"
                  />
                  <button type="submit" className="quick-action quick-action-secondary">
                    Scan / Add
                  </button>
                </form>

                <div className="manual-pick-row">
                  <PartNumberSearch
                    id="outPartSearch"
                    variants={data.variants}
                    products={data.products}
                    placeholder={
                      data.variants.length
                        ? 'Or search by part no., name, or model…'
                        : 'No parts in catalogue yet'
                    }
                    ariaLabel="Search part by part number, name, or vehicle model to add to bill"
                    showStock
                    includeNameAndVehicle
                    onSelect={(variant) => handlePartSearchSelect(variant)}
                  />
                </div>
              </div>
            </div>

            {scannerFeedback && (
              <div
                className={`hint ${scannerFeedback.tone === 'warn' ? 'danger-hint' : ''}`}
              >
                {scannerFeedback.text}
              </div>
            )}

            <h2>
              Bill Cart <span className="count">({cart.length} items)</span>
            </h2>

            <div className="table-wrap">
              <table className="cart-table">
                <thead>
                  <tr>
                    <th>Part &amp; Vehicle Fit</th>
                    <th>Unit Price (₹)</th>
                    <th>Units</th>
                    <th className="num">Subtotal</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {cart.length === 0 && (
                    <tr>
                      <td colSpan={5}>
                        <div className="empty">
                          Cart is empty. Click <b>Scan to Bill (Camera)</b> or enter a code above to
                          start building the bill.
                        </div>
                      </td>
                    </tr>
                  )}
                  {cart.map((item) => {
                    const v = data.variants.find((x) => x.id === item.variantId)
                    if (!v) return null
                    const pricing = resolveBuyerPricing(data, v.id, buyerId)
                    const unitPriceNum = parseFloat(item.price)
                    const lineCalc = cartSummary.lineResults.get(item.lineId)
                    const grossLine = lineCalc?.grossAmount || 0
                    const lineDiscountAmt = lineCalc?.discountAmount || 0
                    const lineTotal = lineCalc?.netAmount || 0
                    const effectiveUnitRate = lineCalc?.effectiveUnitPrice || 0
                    const hasValidPrice = Boolean(lineCalc?.priceValid)
                    const costInfo = purchaseCostByVariant.get(v.id)
                    const stockInfo = supplierStockByVariant.get(v.id)
                    const selectedSupplier =
                      item.selectedSupplierId && costInfo?.hasHistory
                        ? costInfo.suppliers.find(
                            (s) => s.supplierId === item.selectedSupplierId
                          )
                        : null
                    const selectedSupStock =
                      selectedSupplier && stockInfo
                        ? stockInfo.suppliers.find(
                            (s) => s.supplierId === selectedSupplier.supplierId
                          )
                        : null
                    const activeBuyCost = selectedSupplier
                      ? selectedSupplier.lastCost
                      : costInfo?.avgCost
                    const isCostExpanded = Boolean(expandedCostIds[item.lineId])
                    const hasItemDiscount =
                      item.discountValue !== '' && Number(item.discountValue) > 0
                    const showDiscountControl = item.discountOpen || hasItemDiscount
                    const unitProfit =
                      hasValidPrice && costInfo?.hasHistory
                        ? roundMoney(effectiveUnitRate - activeBuyCost)
                        : null
                    const profitTone =
                      unitProfit === null
                        ? 'muted'
                        : unitProfit > 0.005
                          ? 'good'
                          : unitProfit < -0.005
                            ? 'loss'
                            : 'even'
                    const combinedVariantQty =
                      cartSummary.totalQtyByVariant.get(v.id) || item.qty
                    const variantLineCount =
                      cartSummary.lineCountByVariant.get(v.id) || 1
                    const overStock = combinedVariantQty > v.stock
                    const combinedSupplierQty = selectedSupplier
                      ? cartSummary.totalQtyByVariantSupplier.get(
                          `${v.id}::${selectedSupplier.supplierId}`
                        ) || item.qty
                      : 0
                    const overSupplierStock = Boolean(
                      selectedSupStock &&
                        combinedSupplierQty > selectedSupStock.remainingUnits
                    )
                    const usedByOtherLines = new Set(
                      cart
                        .filter(
                          (other) =>
                            other.lineId !== item.lineId &&
                            other.variantId === v.id &&
                            other.selectedSupplierId
                        )
                        .map((other) => other.selectedSupplierId)
                    )
                    const priceChangedFromHistory =
                      pricing.buyerLastPrice !== null &&
                      !Number.isNaN(unitPriceNum) &&
                      unitPriceNum !== pricing.buyerLastPrice

                    return (
                      <tr key={item.lineId}>
                        <td className="cart-part-cell">
                          <div className="tname">{variantLabel(data, v)}</div>
                          <div className="tsub mono">
                            {v.partNo ? `${v.partNo} · ` : ''}
                            {v.barcode ? `Code ${v.barcode} · ` : ''}
                            <span
                              className={
                                overStock
                                  ? 'stock-inline-warn'
                                  : v.stock <= v.minStock
                                    ? 'stock-inline-low'
                                    : ''
                              }
                            >
                              In stock: {v.stock}
                            </span>
                          </div>
                          {costInfo?.hasHistory ? (
                            <div className={`cost-hint-line is-${profitTone}`}>
                              <span>
                                {selectedSupplier ? (
                                  <>
                                    From {selectedSupplier.supplierName}:{' '}
                                    <strong>{money(selectedSupplier.lastCost)}</strong>
                                    {selectedSupStock && (
                                      <span
                                        className={`sup-stock-inline ${
                                          overSupplierStock ||
                                          selectedSupStock.remainingUnits <= 0
                                            ? 'is-warn'
                                            : ''
                                        }`}
                                      >
                                        {' '}
                                        ·{' '}
                                        {selectedSupStock.remainingUnits <= 0
                                          ? '0 left'
                                          : `${selectedSupStock.remainingUnits} left`}
                                      </span>
                                    )}
                                  </>
                                ) : (
                                  <>
                                    Avg buy <strong>{money(costInfo.avgCost)}</strong>
                                    {costInfo.supplierCount === 1
                                      ? ` (${costInfo.suppliers[0].supplierName})`
                                      : ''}
                                  </>
                                )}
                              </span>
                              {unitProfit !== null && (
                                <span className="cost-margin-pill">
                                  {unitProfit > 0.005
                                    ? `+${money(unitProfit)}/pc`
                                    : unitProfit < -0.005
                                      ? `−${money(Math.abs(unitProfit))}/pc`
                                      : 'Break-even'}
                                </span>
                              )}
                              {costInfo.supplierCount > 1 && (
                                <>
                                  <button
                                    type="button"
                                    className="cost-suppliers-toggle"
                                    onClick={() => toggleSupplierCostBreakdown(item.lineId)}
                                    aria-expanded={isCostExpanded}
                                  >
                                    {selectedSupplier
                                      ? 'Change'
                                      : `Pick supplier (${costInfo.supplierCount})`}{' '}
                                    {isCostExpanded ? '▴' : '▾'}
                                  </button>
                                  <button
                                    type="button"
                                    className="cost-split-btn"
                                    onClick={() =>
                                      splitCartItemForOtherSupplier(item.lineId)
                                    }
                                    title="Add another line for this same part from a different supplier"
                                  >
                                    + Another supplier
                                  </button>
                                </>
                              )}
                            </div>
                          ) : (
                            <div className="cost-hint-line is-muted">
                              No purchase cost recorded yet
                            </div>
                          )}
                          {costInfo?.supplierCount > 1 && isCostExpanded && (
                            <div
                              className="supplier-cost-popover"
                              role="radiogroup"
                              aria-label="Choose supplier cost basis"
                            >
                              <button
                                type="button"
                                role="radio"
                                aria-checked={!selectedSupplier}
                                className={`supplier-cost-option ${!selectedSupplier ? 'is-selected' : ''}`}
                                onClick={() => selectCostSupplier(item.lineId, null)}
                              >
                                <span className="sup-radio-dot" aria-hidden="true" />
                                <div className="supplier-cost-name">
                                  <span>Average (all suppliers)</span>
                                  <small className="mono">{costInfo.totalUnits} pcs total</small>
                                </div>
                                <div className="supplier-cost-values mono">
                                  <strong>{money(costInfo.avgCost)}</strong>
                                </div>
                              </button>
                              {costInfo.suppliers.map((sup) => {
                                const isPicked =
                                  selectedSupplier?.supplierId === sup.supplierId
                                const isUsedElsewhere = usedByOtherLines.has(sup.supplierId)
                                const supDiff = hasValidPrice
                                  ? roundMoney(effectiveUnitRate - sup.lastCost)
                                  : null
                                const supTone =
                                  supDiff === null
                                    ? ''
                                    : supDiff > 0.005
                                      ? 'is-good'
                                      : supDiff < -0.005
                                        ? 'is-loss'
                                        : 'is-even'
                                const supStock = stockInfo?.suppliers.find(
                                  (s) => s.supplierId === sup.supplierId
                                )
                                return (
                                  <button
                                    key={sup.supplierId || sup.supplierName}
                                    type="button"
                                    role="radio"
                                    aria-checked={isPicked}
                                    className={`supplier-cost-option ${isPicked ? 'is-selected' : ''}`}
                                    onClick={() =>
                                      selectCostSupplier(item.lineId, sup.supplierId)
                                    }
                                  >
                                    <span className="sup-radio-dot" aria-hidden="true" />
                                    <div className="supplier-cost-name">
                                      <span>{sup.supplierName}</span>
                                      <small className="mono">
                                        {supStock
                                          ? supStock.remainingUnits <= 0
                                            ? '0 left (out)'
                                            : `${supStock.remainingUnits} left`
                                          : `${sup.totalUnits} pcs`}
                                        {sup.lastDate ? ` · ${sup.lastDate}` : ''}
                                        {isUsedElsewhere ? ' · in bill' : ''}
                                      </small>
                                    </div>
                                    <div className="supplier-cost-values mono">
                                      <strong>{money(sup.lastCost)}</strong>
                                      {Math.abs(sup.avgCost - sup.lastCost) > 0.01 && (
                                        <small>avg {money(sup.avgCost)}</small>
                                      )}
                                      {supDiff !== null && (
                                        <span className={`sup-delta ${supTone}`}>
                                          {supDiff > 0.005
                                            ? `+${money(supDiff)}`
                                            : supDiff < -0.005
                                              ? `−${money(Math.abs(supDiff))}`
                                              : '0'}
                                        </span>
                                      )}
                                    </div>
                                  </button>
                                )
                              })}
                            </div>
                          )}
                          {overStock && (
                            <div className="cart-stock-warn">
                              {variantLineCount > 1
                                ? `Combined qty (${combinedVariantQty}) exceeds total stock (${v.stock}) by ${combinedVariantQty - v.stock} unit(s)`
                                : `Exceeds stock by ${combinedVariantQty - v.stock} unit(s)`}
                            </div>
                          )}
                          {overSupplierStock && (
                            <div className="cart-supplier-warn">
                              {selectedSupStock.remainingUnits <= 0
                                ? `No stock left from ${selectedSupplier.supplierName} (billing ${combinedSupplierQty})`
                                : combinedSupplierQty > item.qty
                                  ? `Combined qty (${combinedSupplierQty}) exceeds ${selectedSupplier.supplierName} stock (${selectedSupStock.remainingUnits} left)`
                                  : `Exceeds ${selectedSupplier.supplierName} stock (${selectedSupStock.remainingUnits} left) by ${combinedSupplierQty - selectedSupStock.remainingUnits} unit(s)`}
                            </div>
                          )}
                        </td>

                        <td className="cart-price-cell">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={item.price}
                            onChange={(e) => updateItemPrice(item.lineId, e.target.value)}
                            placeholder="0.00"
                            aria-label={`Unit price for ${variantLabel(data, v)}`}
                          />
                          {showDiscountControl ? (
                            <div className="item-discount-row">
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={item.discountValue}
                                onChange={(e) =>
                                  updateItemDiscount(item.lineId, {
                                    discountValue: e.target.value,
                                  })
                                }
                                placeholder={
                                  item.discountType === 'percent' ? 'Disc %' : 'Disc ₹'
                                }
                                aria-label={`Discount for ${variantLabel(data, v)}`}
                              />
                              <div className="disc-unit-toggle" role="group" aria-label="Discount type">
                                <button
                                  type="button"
                                  className={item.discountType !== 'percent' ? 'active' : ''}
                                  onClick={() =>
                                    updateItemDiscount(item.lineId, {
                                      discountType: 'amount',
                                    })
                                  }
                                >
                                  ₹
                                </button>
                                <button
                                  type="button"
                                  className={item.discountType === 'percent' ? 'active' : ''}
                                  onClick={() =>
                                    updateItemDiscount(item.lineId, {
                                      discountType: 'percent',
                                    })
                                  }
                                >
                                  %
                                </button>
                              </div>
                              <button
                                type="button"
                                className="disc-clear-btn"
                                title="Remove discount"
                                aria-label="Remove item discount"
                                onClick={() =>
                                  updateItemDiscount(item.lineId, {
                                    discountValue: '',
                                    discountOpen: false,
                                  })
                                }
                              >
                                ×
                              </button>
                            </div>
                          ) : (
                            <div className="item-discount-trigger-row">
                              <button
                                type="button"
                                className="inline-link-btn"
                                onClick={() =>
                                  updateItemDiscount(item.lineId, { discountOpen: true })
                                }
                              >
                                + Discount
                              </button>
                            </div>
                          )}
                          {hasValidPrice && !lineCalc?.ok && (
                            <div className="cart-stock-warn">{lineCalc.error}</div>
                          )}
                          {pricing.buyerLastPrice !== null ? (
                            <div className="price-memory-note is-buyer">
                              Last sold: <b>{money(pricing.buyerLastPrice)}</b> (
                              {pricing.buyerLastDate})
                              {priceChangedFromHistory && (
                                <span className="price-updated-tag"> · updated</span>
                              )}
                            </div>
                          ) : pricing.anyLastPrice !== null ? (
                            <div className="price-memory-note">
                              Other buyer: <b>{money(pricing.anyLastPrice)}</b>{' '}
                              <button
                                type="button"
                                className="inline-link-btn"
                                onClick={() =>
                                  updateItemPrice(item.lineId, String(pricing.anyLastPrice))
                                }
                              >
                                Use
                              </button>
                            </div>
                          ) : (
                            <div className="price-memory-note">
                              No prior sale price
                            </div>
                          )}
                        </td>

                        <td>
                          <div className="stepper">
                            <button
                              type="button"
                              onClick={() => updateItemQty(item.lineId, item.qty - 1)}
                              aria-label="Decrease units"
                            >
                              −
                            </button>
                            <input
                              type="number"
                              min="1"
                              step="1"
                              value={item.qty}
                              onChange={(e) => updateItemQty(item.lineId, e.target.value)}
                              aria-label="Units"
                            />
                            <button
                              type="button"
                              onClick={() => updateItemQty(item.lineId, item.qty + 1)}
                              aria-label="Increase units"
                            >
                              +
                            </button>
                          </div>
                        </td>

                        <td className="num cart-subtotal-cell">
                          {lineDiscountAmt > 0 && (
                            <div className="subtotal-strike mono">
                              {money(grossLine)}
                            </div>
                          )}
                          <strong>{money(lineTotal)}</strong>
                          {lineDiscountAmt > 0 && (
                            <div className="subtotal-disc-note mono">
                              −{money(lineDiscountAmt)}
                            </div>
                          )}
                        </td>

                        <td>
                          <button
                            type="button"
                            className="ghost"
                            onClick={() => removeItem(item.lineId)}
                          >
                            Remove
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

        <div className="card checkout-summary-card">
          <div className="card-inner">
            <h2>Bill Summary</h2>

            <div className="summary-rows">
              <div className="summary-row">
                <span>Buyer</span>
                <strong>
                  {buyerId
                    ? data.buyers.find((b) => b.id === buyerId)?.name || 'Selected'
                    : 'Not selected'}
                </strong>
              </div>
              <div className="summary-row">
                <span>Distinct parts</span>
                <strong className="mono">{cartSummary.distinctVariantCount}</strong>
              </div>
              {cart.length > cartSummary.distinctVariantCount && (
                <div className="summary-row">
                  <span>Bill lines</span>
                  <strong className="mono">{cart.length}</strong>
                </div>
              )}
              <div className="summary-row">
                <span>Total units</span>
                <strong className="mono">{cartSummary.totalUnits}</strong>
              </div>
              {cartSummary.totalDiscountAmount > 0 && (
                <>
                  <div className="summary-row">
                    <span>Subtotal</span>
                    <strong className="mono">{money(cartSummary.subtotalAmount)}</strong>
                  </div>
                  {cartSummary.itemDiscountTotal > 0 && (
                    <div className="summary-row is-discount">
                      <span>Item discounts</span>
                      <strong className="mono">−{money(cartSummary.itemDiscountTotal)}</strong>
                    </div>
                  )}
                  {cartSummary.billDiscountAmount > 0 && (
                    <div className="summary-row is-discount">
                      <span>Bill discount</span>
                      <strong className="mono">−{money(cartSummary.billDiscountAmount)}</strong>
                    </div>
                  )}
                </>
              )}
            </div>

            {cart.length > 0 && (
              <div className="bill-discount-box">
                <div className="bill-discount-head">
                  <label htmlFor="outBillDiscount">Final bill discount</label>
                  <div className="disc-unit-toggle" role="group" aria-label="Bill discount type">
                    <button
                      type="button"
                      className={billDiscountType !== 'percent' ? 'active' : ''}
                      onClick={() => {
                        setBillDiscountType('amount')
                        setCheckoutError('')
                      }}
                    >
                      ₹
                    </button>
                    <button
                      type="button"
                      className={billDiscountType === 'percent' ? 'active' : ''}
                      onClick={() => {
                        setBillDiscountType('percent')
                        setCheckoutError('')
                      }}
                    >
                      %
                    </button>
                  </div>
                </div>
                <input
                  id="outBillDiscount"
                  type="number"
                  min="0"
                  step="0.01"
                  value={billDiscountValue}
                  onChange={(e) => {
                    setBillDiscountValue(e.target.value)
                    setCheckoutError('')
                  }}
                  placeholder={billDiscountType === 'percent' ? '0 %' : '0.00'}
                />
                {cartSummary.billDiscountError && (
                  <div className="cart-stock-warn">{cartSummary.billDiscountError}</div>
                )}
                {!cartSummary.billDiscountError && cartSummary.billDiscountAmount > 0 && (
                  <div className="initial-payment-note">
                    −{money(cartSummary.billDiscountAmount)} deducted after item discounts.
                  </div>
                )}
              </div>
            )}

            <div className="transaction-preview">
              <div className="transaction-preview-copy">
                <span className="preview-label">Final bill total</span>
                <span className="preview-note">
                  {cartSummary.totalUnits} unit(s) across {cart.length} line(s)
                  {cartSummary.totalDiscountAmount > 0
                    ? ` · saved ${money(cartSummary.totalDiscountAmount)}`
                    : ''}
                </span>
              </div>
              <strong>{money(cartSummary.totalAmount)}</strong>
            </div>

            {cartSummary.estimatedProfit !== null && (
              <div
                className={`profit-preview-strip ${
                  cartSummary.estimatedProfit > 0.005
                    ? 'is-good'
                    : cartSummary.estimatedProfit < -0.005
                      ? 'is-loss'
                      : 'is-even'
                }`}
              >
                <div>
                  <span>
                    {cartSummary.estimatedProfit > 0.005
                      ? 'Estimated profit'
                      : cartSummary.estimatedProfit < -0.005
                        ? 'Estimated loss'
                        : 'Break-even sale'}
                  </span>
                  <small>
                    {cartSummary.costTrackedItems < cart.length
                      ? `For ${cartSummary.costTrackedItems} of ${cart.length} items with cost history`
                      : cartSummary.customSupplierCount > 0
                        ? `vs selected buy cost ${money(cartSummary.costBasisTotal)}`
                        : `vs avg buy cost ${money(cartSummary.costBasisTotal)}`}
                  </small>
                </div>
                <strong className="mono">
                  {cartSummary.estimatedProfit > 0.005
                    ? `+${money(cartSummary.estimatedProfit)}`
                    : cartSummary.estimatedProfit < -0.005
                      ? `−${money(Math.abs(cartSummary.estimatedProfit))}`
                      : money(0)}
                  {cartSummary.estimatedMarginPct !== null && (
                    <em>{cartSummary.estimatedMarginPct}%</em>
                  )}
                </strong>
              </div>
            )}

            <div className="initial-payment-box">
              <label className="initial-payment-check">
                <input
                  type="checkbox"
                  checked={receivedFull}
                  onChange={(e) => {
                    const next = e.target.checked
                    setReceivedFull(next)
                    if (!next) setReceivedNow('0')
                    setCheckoutError('')
                  }}
                />
                <span>
                  Received in full
                  {roundedBillTotal > 0 ? ` (${money(roundedBillTotal)})` : ''}
                </span>
              </label>
              <label htmlFor="outReceivedNow">Amount received now (₹, optional)</label>
              <input
                id="outReceivedNow"
                type="number"
                min="0"
                step="0.01"
                value={receivedFull ? String(roundedBillTotal) : receivedNow}
                onChange={(e) => {
                  setReceivedFull(false)
                  setReceivedNow(e.target.value)
                  setCheckoutError('')
                }}
                placeholder="0.00"
              />
              {showPaymentMethod && (
                <>
                  <label htmlFor="outPayMethod">Payment method</label>
                  <select
                    id="outPayMethod"
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value)}
                  >
                    {PAYMENT_METHODS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </>
              )}
              <div className="initial-payment-note">
                {receivedFull && roundedBillTotal > 0
                  ? `Full amount (${money(roundedBillTotal)}) will be recorded as received via ${paymentMethod} in the buyer ledger.`
                  : 'Leave at ₹0 to save this bill as unpaid in the buyer ledger.'}
              </div>
            </div>

            {checkoutError && <div className="hint danger-hint">{checkoutError}</div>}

            {confirmNegative && cartSummary.overStockItems.length > 0 && (
              <div className="hint danger-hint">
                <b>Low stock warning:</b>{' '}
                {cartSummary.overStockItems
                  .map((x) => `${x.name} (have ${x.stock}, billing ${x.qty})`)
                  .join('; ')}
                . Click below again to confirm negative stock.
              </div>
            )}

            {confirmNegative && cartSummary.overSupplierStockItems.length > 0 && (
              <div className="hint danger-hint">
                <b>Supplier stock warning:</b>{' '}
                {cartSummary.overSupplierStockItems
                  .map(
                    (x) =>
                      `${x.name} — ${x.supplierName} has ${x.remainingUnits} left, billing ${x.qty}`
                  )
                  .join('; ')}
                . Use <b>+ Another supplier</b> to split this bill across suppliers, or click
                below again to pull excess from another supplier&apos;s oldest stock.
              </div>
            )}

            <button
              type="button"
              className="primary"
              disabled={cart.length === 0}
              onClick={completeBill}
            >
              {confirmNegative
                ? cartSummary.overStockItems.length > 0
                  ? 'Confirm Negative Stock & Complete Bill'
                  : 'Confirm & Complete Bill'
                : 'Complete Bill & Deduct Stock'}
            </button>

            {cart.length > 0 && (
              <button
                type="button"
                className="quick-action quick-action-secondary"
                style={{ width: '100%', marginTop: 10 }}
                onClick={() => {
                  setCart([])
                  setConfirmNegative(false)
                  setReceivedFull(false)
                  setReceivedNow('0')
                  setBillDiscountType('amount')
                  setBillDiscountValue('')
                  setExpandedCostIds({})
                  setCheckoutError('')
                }}
              >
                Clear cart
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="card" style={{ marginTop: 19 }}>
        <div className="card-inner">
          <div className="history-head">
            <h2 style={{ borderBottom: 'none', margin: 0, padding: 0 }}>
              Billing &amp; Sales History
            </h2>
            <div className="segmented-tabs compact-tabs">
              <button
                type="button"
                className={historyView === 'bills' ? 'active' : ''}
                onClick={() => setHistoryView('bills')}
              >
                Completed Bills ({bills.length})
              </button>
              <button
                type="button"
                className={historyView === 'items' ? 'active' : ''}
                onClick={() => setHistoryView('items')}
              >
                Item Ledger ({data.sales.length})
              </button>
            </div>
          </div>

          {historyNotice && (
            <div className="hint danger-hint" style={{ marginTop: 14 }}>
              {historyNotice}
            </div>
          )}

          <div className="table-wrap" style={{ marginTop: 14 }}>
            {historyView === 'bills' ? (
              <table>
                <thead>
                  <tr>
                    <th>Bill No.</th>
                    <th>Buyer</th>
                    <th className="num">Items</th>
                    <th className="num">Units</th>
                    <th className="num">Total</th>
                    <th>Date</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {bills.length === 0 && (
                    <tr>
                      <td colSpan={7}>
                        <div className="empty">No completed bills yet.</div>
                      </td>
                    </tr>
                  )}
                  {bills
                    .slice()
                    .reverse()
                    .slice(0, 40)
                    .map((bill) => {
                      const buyer = data.buyers.find((b) => b.id === bill.buyerId)
                      return (
                        <tr key={bill.id}>
                          <td className="mono tname">{bill.invoiceNo}</td>
                          <td>{buyer ? buyer.name : '—'}</td>
                          <td className="num">{bill.items?.length || 0}</td>
                          <td className="num">{bill.totalUnits || 0}</td>
                          <td className="num">
                            <strong>{money(bill.totalAmount)}</strong>
                          </td>
                          <td className="mono">{bill.date}</td>
                          <td>
                            <div className="row-actions">
                              <button
                                type="button"
                                className="ghost"
                                onClick={() => setActiveReceipt(bill)}
                              >
                                Receipt
                              </button>
                              <button
                                type="button"
                                className="ghost"
                                onClick={() => handleUndoBill(bill)}
                              >
                                Undo
                              </button>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                </tbody>
              </table>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Part</th>
                    <th>Buyer</th>
                    <th>Bill</th>
                    <th className="num">Price</th>
                    <th className="num">Qty</th>
                    <th>Date</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {data.sales.length === 0 && (
                    <tr>
                      <td colSpan={7}>
                        <div className="empty">No sales recorded yet.</div>
                      </td>
                    </tr>
                  )}
                  {data.sales
                    .slice()
                    .reverse()
                    .slice(0, 50)
                    .map((s) => {
                      const v = data.variants.find((x) => x.id === s.variantId)
                      const b = data.buyers.find((x) => x.id === s.buyerId)
                      return (
                        <tr key={s.id}>
                          <td>{v ? variantLabel(data, v) : '—'}</td>
                          <td>{b ? b.name : '—'}</td>
                          <td className="mono">{s.invoiceNo || '—'}</td>
                          <td className="num">{money(s.price)}</td>
                          <td className="num">{s.qty}</td>
                          <td className="mono">{s.date}</td>
                          <td>
                            <button
                              type="button"
                              className="ghost"
                              onClick={() => handleUndoSale(s)}
                            >
                              Undo
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>

      <ScannerModal
        open={scannerOpen}
        mode="continuous"
        title="Scan Parts Into Bill"
        subtitle="Hold each part box up to the camera. Repeated scans automatically increase units (+1)."
        lastFeedback={scannerFeedback}
        onScan={handleCodeScanned}
        onClose={() => setScannerOpen(false)}
      />

      <QuickRegisterModal
        open={Boolean(quickRegCode)}
        scannedCode={quickRegCode}
        data={data}
        actions={actions}
        allowOpeningStock
        onRegistered={(variantId, code) => {
          setQuickRegCode('')
          const pricing = resolveBuyerPricing(data, variantId, buyerId)
          setCart((prev) => [
            ...prev,
            {
              lineId: createCartLineId(),
              variantId,
              qty: 1,
              price: pricing.assumedPrice,
              priceEdited: false,
              discountType: 'amount',
              discountValue: '',
              discountOpen: false,
              selectedSupplierId: null,
            },
          ])
          setScannerFeedback({
            tone: 'ok',
            text: `Registered code ${code} and added 1 unit to the current bill.`,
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
          handlePartSearchSelect(variant, ctx)
        }}
        onRegisterNew={() => {
          const code = identifyContext?.code || ''
          setIdentifyContext(null)
          if (code) setQuickRegCode(code)
        }}
        onClose={() => setIdentifyContext(null)}
      />

      <BillReceiptModal
        open={Boolean(activeReceipt)}
        bill={activeReceipt}
        data={data}
        onClose={() => setActiveReceipt(null)}
      />
    </div>
  )
}
