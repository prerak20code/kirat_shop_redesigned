// Pure Buyer & Supplier Ledger (Khata Management) calculations, validation,
// and state-transition helpers. Kept free of React/DOM imports so every rule
// can be tested deterministically with Node's built-in test runner and shared
// identically between useShopData actions and UI previews.

export const PAYMENT_METHODS = [
  'Cash',
  'UPI',
  'Bank Transfer',
  'Card',
  'Cheque',
  'Other',
]

export const TRACKING_STATUS = {
  TRACKED: 'tracked',
  UNTRACKED: 'untracked',
}

const EPSILON = 0.005

export function roundMoney(value) {
  const num = Number(value)
  if (!Number.isFinite(num)) return 0
  return Math.round(num * 100) / 100
}

export function isValidDateStr(value) {
  if (typeof value !== 'string') return false
  const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  const dt = new Date(Date.UTC(year, month - 1, day))
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  )
}

export function resolveTrackingStatus(record) {
  return record?.paymentTrackingStatus === TRACKING_STATUS.TRACKED
    ? TRACKING_STATUS.TRACKED
    : TRACKING_STATUS.UNTRACKED
}

export function getOpeningPaidAmount(record) {
  const num = Number(record?.openingPaidAmount)
  if (!Number.isFinite(num) || num <= 0) return 0
  return roundMoney(num)
}

export function getTransactionTotal(transactionType, record) {
  if (!record) return 0
  if (transactionType === 'bill') {
    const direct = Number(record.totalAmount)
    if (Number.isFinite(direct)) return roundMoney(Math.max(0, direct))
    const items = Array.isArray(record.items) ? record.items : []
    return roundMoney(
      items.reduce(
        (sum, item) =>
          sum + Math.max(0, Number(item.qty) || 0) * Math.max(0, Number(item.price) || 0),
        0
      )
    )
  }
  if (transactionType === 'sale') {
    return roundMoney(
      Math.max(0, Number(record.qty) || 0) * Math.max(0, Number(record.price) || 0)
    )
  }
  if (transactionType === 'purchase') {
    return roundMoney(
      Math.max(0, Number(record.qty) || 0) * Math.max(0, Number(record.cost) || 0)
    )
  }
  return 0
}

export function getTransactionRecord(state, transactionType, transactionId) {
  if (!state || !transactionId) return null
  if (transactionType === 'bill') {
    return (Array.isArray(state.bills) ? state.bills : []).find(
      (b) => b.id === transactionId
    ) || null
  }
  if (transactionType === 'sale') {
    return (Array.isArray(state.sales) ? state.sales : []).find(
      (s) => s.id === transactionId
    ) || null
  }
  if (transactionType === 'purchase') {
    return (Array.isArray(state.purchases) ? state.purchases : []).find(
      (p) => p.id === transactionId
    ) || null
  }
  return null
}

export function getTransactionPayments(state, transactionType, transactionId) {
  const list = Array.isArray(state?.payments) ? state.payments : []
  return list
    .map((payment, index) => ({ payment, index }))
    .filter(
      ({ payment }) =>
        payment &&
        payment.transactionType === transactionType &&
        payment.transactionId === transactionId
    )
    .sort(
      (a, b) =>
        String(b.payment.date || '').localeCompare(String(a.payment.date || '')) ||
        b.index - a.index ||
        String(b.payment.id || '').localeCompare(String(a.payment.id || ''))
    )
    .map(({ payment }) => payment)
}

export function getTransactionBalance(state, transactionType, transactionId) {
  const record = getTransactionRecord(state, transactionType, transactionId)
  if (!record) {
    return {
      exists: false,
      transactionType,
      transactionId,
      partyType: transactionType === 'purchase' ? 'supplier' : 'buyer',
      partyId: '',
      total: 0,
      trackingStatus: TRACKING_STATUS.UNTRACKED,
      openingPaidAmount: 0,
      subsequentPaidAmount: 0,
      totalPaid: 0,
      balanceDue: null,
      paymentCount: 0,
      status: 'untracked',
      statusLabel: 'Not Recorded',
      payments: [],
      hasFinancialRecords: false,
    }
  }

  const partyType = transactionType === 'purchase' ? 'supplier' : 'buyer'
  const partyId = transactionType === 'purchase' ? record.supplierId : record.buyerId
  const total = getTransactionTotal(transactionType, record)
  const trackingStatus = resolveTrackingStatus(record)
  const openingPaidAmount = getOpeningPaidAmount(record)
  const payments = getTransactionPayments(state, transactionType, transactionId)
  const subsequentPaidAmount = roundMoney(
    payments.reduce((sum, p) => sum + Math.max(0, Number(p.amount) || 0), 0)
  )
  const hasFinancialRecords = payments.length > 0 || openingPaidAmount > 0

  if (trackingStatus === TRACKING_STATUS.UNTRACKED) {
    return {
      exists: true,
      transactionType,
      transactionId,
      partyType,
      partyId,
      total,
      trackingStatus,
      openingPaidAmount,
      subsequentPaidAmount,
      totalPaid: subsequentPaidAmount,
      balanceDue: null,
      paymentCount: payments.length,
      status: 'untracked',
      statusLabel: 'Not Recorded',
      payments,
      hasFinancialRecords,
    }
  }

  const totalPaid = roundMoney(openingPaidAmount + subsequentPaidAmount)
  const rawRemaining = roundMoney(total - totalPaid)
  const balanceDue = rawRemaining <= EPSILON ? 0 : rawRemaining

  let status = 'unpaid'
  let statusLabel = 'Unpaid'
  if (total <= EPSILON || balanceDue <= EPSILON) {
    status = 'paid'
    statusLabel = 'Paid'
  } else if (totalPaid > EPSILON) {
    status = 'partially_paid'
    statusLabel = 'Partially Paid'
  }

  return {
    exists: true,
    transactionType,
    transactionId,
    partyType,
    partyId,
    total,
    trackingStatus,
    openingPaidAmount,
    subsequentPaidAmount,
    totalPaid,
    balanceDue,
    paymentCount: payments.length,
    status,
    statusLabel,
    payments,
    hasFinancialRecords,
  }
}

export function resolveLineItemInfo(state, variantId) {
  const variants = Array.isArray(state?.variants) ? state.variants : []
  const products = Array.isArray(state?.products) ? state.products : []
  const variant = variants.find((v) => v.id === variantId)
  if (!variant) {
    return {
      exists: false,
      productName: 'Unavailable product',
      brand: '',
      vehicle: '',
      partNo: '',
      barcode: '',
      label: 'Unavailable product (removed from catalogue)',
    }
  }
  const product = products.find((p) => p.id === variant.productId)
  const productName = product ? product.name : 'Unavailable product'
  const parts = [productName, variant.brand, variant.vehicle].filter(Boolean)
  return {
    exists: Boolean(product),
    productName,
    brand: variant.brand || '',
    vehicle: variant.vehicle || '',
    partNo: variant.partNo || '',
    barcode: variant.barcode || '',
    label: parts.join(' · '),
  }
}

function legacySaleReference(sale) {
  if (sale.invoiceNo) return sale.invoiceNo
  const suffix = String(sale.id || '').slice(-6).toUpperCase() || 'SALE'
  return `LEGACY-${suffix}`
}

export function buildBuyerLedgerEntries(state, buyerId) {
  const bills = Array.isArray(state?.bills) ? state.bills : []
  const sales = Array.isArray(state?.sales) ? state.sales : []
  const suppliers = Array.isArray(state?.suppliers) ? state.suppliers : []
  const supplierNameById = new Map(suppliers.map((s) => [s.id, s.name]))
  const existingBillIds = new Set(bills.map((b) => b.id))
  const entries = []

  bills.forEach((bill, index) => {
    if (!bill || bill.buyerId !== buyerId) return
    const items = Array.isArray(bill.items) ? bill.items : []
    const totalUnits =
      Number.isFinite(Number(bill.totalUnits)) && Number(bill.totalUnits) > 0
        ? Number(bill.totalUnits)
        : items.reduce((sum, item) => sum + (Number(item.qty) || 0), 0)
    const balance = getTransactionBalance(state, 'bill', bill.id)
    entries.push({
      key: `bill:${bill.id}`,
      transactionType: 'bill',
      transactionId: bill.id,
      partyType: 'buyer',
      partyId: buyerId,
      reference: bill.invoiceNo || `BILL-${String(bill.id).slice(-6).toUpperCase()}`,
      isLegacyStandalone: false,
      date: bill.date || '',
      itemCount: items.length,
      totalUnits,
      totalAmount: balance.total,
      receivedOrPaid: balance.totalPaid,
      balanceDue: balance.balanceDue,
      trackingStatus: balance.trackingStatus,
      status: balance.status,
      statusLabel: balance.statusLabel,
      openingPaidAmount: balance.openingPaidAmount,
      payments: balance.payments,
      lineItems: items.map((item) => {
        const qty = Number(item.qty) || 0
        const unitPrice = Number(item.price) || 0
        const grossLine = roundMoney(qty * unitPrice)
        const discountAmount = roundMoney(Math.max(0, Number(item.discountAmount) || 0))
        const netLine =
          Number.isFinite(Number(item.netAmount)) && item.netAmount !== undefined
            ? roundMoney(Math.max(0, Number(item.netAmount)))
            : roundMoney(Math.max(0, grossLine - discountAmount))
        return {
          variantId: item.variantId,
          qty,
          unitPrice,
          grossLine,
          discountType: item.discountType || 'amount',
          discountValue: Number(item.discountValue) || 0,
          discountAmount,
          lineTotal: netLine,
          costBasisSupplierId: item.costBasisSupplierId || null,
          costBasisSupplierName: item.costBasisSupplierId
            ? supplierNameById.get(item.costBasisSupplierId) || 'Unknown supplier'
            : '',
          costBasisUnitCost:
            item.costBasisUnitCost !== null && item.costBasisUnitCost !== undefined
              ? Number(item.costBasisUnitCost)
              : null,
          ...resolveLineItemInfo(state, item.variantId),
        }
      }),
      subtotalAmount:
        Number.isFinite(Number(bill.subtotalAmount)) && bill.subtotalAmount !== undefined
          ? roundMoney(Number(bill.subtotalAmount))
          : balance.total,
      itemDiscountTotal: roundMoney(Math.max(0, Number(bill.itemDiscountTotal) || 0)),
      billDiscountType: bill.billDiscountType || 'amount',
      billDiscountValue: Number(bill.billDiscountValue) || 0,
      billDiscountAmount: roundMoney(Math.max(0, Number(bill.billDiscountAmount) || 0)),
      totalDiscountAmount: roundMoney(Math.max(0, Number(bill.totalDiscountAmount) || 0)),
      record: bill,
      sortOrder: index,
    })
  })

  // Include ONLY standalone historical sales not already represented by a bill.
  sales.forEach((sale, index) => {
    if (!sale || sale.buyerId !== buyerId) return
    if (sale.billId && existingBillIds.has(sale.billId)) return
    const balance = getTransactionBalance(state, 'sale', sale.id)
    const qty = Number(sale.qty) || 0
    const unitPrice = Number(sale.price) || 0
    entries.push({
      key: `sale:${sale.id}`,
      transactionType: 'sale',
      transactionId: sale.id,
      partyType: 'buyer',
      partyId: buyerId,
      reference: legacySaleReference(sale),
      isLegacyStandalone: true,
      date: sale.date || '',
      itemCount: 1,
      totalUnits: qty,
      totalAmount: balance.total,
      receivedOrPaid: balance.totalPaid,
      balanceDue: balance.balanceDue,
      trackingStatus: balance.trackingStatus,
      status: balance.status,
      statusLabel: balance.statusLabel,
      openingPaidAmount: balance.openingPaidAmount,
      payments: balance.payments,
      lineItems: [
        {
          variantId: sale.variantId,
          qty,
          unitPrice,
          lineTotal: roundMoney(qty * unitPrice),
          ...resolveLineItemInfo(state, sale.variantId),
        },
      ],
      record: sale,
      sortOrder: bills.length + index,
    })
  })

  entries.sort(
    (a, b) =>
      String(b.date || '').localeCompare(String(a.date || '')) ||
      b.sortOrder - a.sortOrder ||
      String(b.reference || '').localeCompare(String(a.reference || ''))
  )

  return entries
}

export function buildSupplierLedgerEntries(state, supplierId) {
  const purchases = Array.isArray(state?.purchases) ? state.purchases : []
  const entries = []

  purchases.forEach((purchase, index) => {
    if (!purchase || purchase.supplierId !== supplierId) return
    const balance = getTransactionBalance(state, 'purchase', purchase.id)
    const qty = Number(purchase.qty) || 0
    const unitCost = Number(purchase.cost) || 0
    const info = resolveLineItemInfo(state, purchase.variantId)
    entries.push({
      key: `purchase:${purchase.id}`,
      transactionType: 'purchase',
      transactionId: purchase.id,
      partyType: 'supplier',
      partyId: supplierId,
      reference: `PUR-${String(purchase.id).slice(-6).toUpperCase()}`,
      date: purchase.date || '',
      itemCount: 1,
      totalUnits: qty,
      unitCost,
      totalAmount: balance.total,
      receivedOrPaid: balance.totalPaid,
      balanceDue: balance.balanceDue,
      trackingStatus: balance.trackingStatus,
      status: balance.status,
      statusLabel: balance.statusLabel,
      openingPaidAmount: balance.openingPaidAmount,
      payments: balance.payments,
      lineItems: [
        {
          variantId: purchase.variantId,
          qty,
          unitPrice: unitCost,
          lineTotal: balance.total,
          ...info,
        },
      ],
      partInfo: info,
      record: purchase,
      sortOrder: index,
    })
  })

  entries.sort(
    (a, b) =>
      String(b.date || '').localeCompare(String(a.date || '')) ||
      b.sortOrder - a.sortOrder ||
      String(b.transactionId || '').localeCompare(String(a.transactionId || ''))
  )

  return entries
}

export function getBuyerLedgerSummary(state, buyerId) {
  const entries = buildBuyerLedgerEntries(state, buyerId)
  let totalSales = 0
  let amountReceived = 0
  let outstandingBalance = 0
  let untrackedCount = 0
  let untrackedAmount = 0
  let trackedCount = 0

  for (const entry of entries) {
    totalSales += entry.totalAmount
    if (entry.trackingStatus === TRACKING_STATUS.UNTRACKED) {
      untrackedCount += 1
      untrackedAmount += entry.totalAmount
    } else {
      trackedCount += 1
      amountReceived += entry.receivedOrPaid
      outstandingBalance += entry.balanceDue || 0
    }
  }

  return {
    totalSales: roundMoney(totalSales),
    amountReceived: roundMoney(amountReceived),
    outstandingBalance: roundMoney(outstandingBalance),
    totalTransactions: entries.length,
    trackedCount,
    untrackedCount,
    untrackedAmount: roundMoney(untrackedAmount),
    entries,
  }
}

export function getSupplierLedgerSummary(state, supplierId) {
  const entries = buildSupplierLedgerEntries(state, supplierId)
  let totalPurchases = 0
  let amountPaid = 0
  let outstandingPayable = 0
  let untrackedCount = 0
  let untrackedAmount = 0
  let trackedCount = 0

  for (const entry of entries) {
    totalPurchases += entry.totalAmount
    if (entry.trackingStatus === TRACKING_STATUS.UNTRACKED) {
      untrackedCount += 1
      untrackedAmount += entry.totalAmount
    } else {
      trackedCount += 1
      amountPaid += entry.receivedOrPaid
      outstandingPayable += entry.balanceDue || 0
    }
  }

  return {
    totalPurchases: roundMoney(totalPurchases),
    amountPaid: roundMoney(amountPaid),
    outstandingPayable: roundMoney(outstandingPayable),
    totalTransactions: entries.length,
    trackedCount,
    untrackedCount,
    untrackedAmount: roundMoney(untrackedAmount),
    entries,
  }
}

export function canRemoveBuyer(state, buyerId) {
  const billCount = (Array.isArray(state?.bills) ? state.bills : []).filter(
    (b) => b.buyerId === buyerId
  ).length
  const saleCount = (Array.isArray(state?.sales) ? state.sales : []).filter(
    (s) => s.buyerId === buyerId
  ).length
  const paymentCount = (Array.isArray(state?.payments) ? state.payments : []).filter(
    (p) => p.partyType === 'buyer' && p.partyId === buyerId
  ).length

  if (billCount > 0 || saleCount > 0 || paymentCount > 0) {
    return {
      allowed: false,
      billCount,
      saleCount,
      paymentCount,
      reason:
        'Cannot remove this buyer because historical bills, sales, or payment records exist. Keep the buyer record to preserve ledger integrity.',
    }
  }
  return { allowed: true, billCount: 0, saleCount: 0, paymentCount: 0, reason: '' }
}

export function canRemoveSupplier(state, supplierId) {
  const purchaseCount = (Array.isArray(state?.purchases) ? state.purchases : []).filter(
    (p) => p.supplierId === supplierId
  ).length
  const paymentCount = (Array.isArray(state?.payments) ? state.payments : []).filter(
    (p) => p.partyType === 'supplier' && p.partyId === supplierId
  ).length

  if (purchaseCount > 0 || paymentCount > 0) {
    return {
      allowed: false,
      purchaseCount,
      paymentCount,
      reason:
        'Cannot remove this supplier because historical purchases or payment records exist. Keep the supplier record to preserve ledger integrity.',
    }
  }
  return { allowed: true, purchaseCount: 0, paymentCount: 0, reason: '' }
}

export function canUndoTransaction(state, transactionType, transactionId) {
  const balance = getTransactionBalance(state, transactionType, transactionId)
  if (!balance.exists) {
    return { allowed: false, reason: 'Transaction not found.' }
  }
  if (balance.hasFinancialRecords) {
    return {
      allowed: false,
      reason:
        'Cannot undo this transaction because it has recorded payments or an opening settled amount. Financial history is protected from destructive undo.',
    }
  }
  return { allowed: true, reason: '' }
}

export function applyRecordPayment(state, payload, makeId) {
  const {
    partyType,
    partyId,
    transactionType,
    transactionId,
    amount,
    method,
    date,
    reference = '',
    notes = '',
  } = payload || {}

  if (partyType !== 'buyer' && partyType !== 'supplier') {
    return { ok: false, error: 'Invalid party type.', state }
  }
  const validTxType =
    partyType === 'buyer'
      ? transactionType === 'bill' || transactionType === 'sale'
      : transactionType === 'purchase'
  if (!validTxType) {
    return { ok: false, error: 'Invalid transaction type for this party.', state }
  }

  const partyList =
    partyType === 'buyer'
      ? Array.isArray(state?.buyers)
        ? state.buyers
        : []
      : Array.isArray(state?.suppliers)
        ? state.suppliers
        : []
  if (!partyList.some((p) => p.id === partyId)) {
    return {
      ok: false,
      error: `Selected ${partyType} does not exist.`,
      state,
    }
  }

  const record = getTransactionRecord(state, transactionType, transactionId)
  if (!record) {
    return { ok: false, error: 'Referenced transaction does not exist.', state }
  }

  const ownerPartyId = transactionType === 'purchase' ? record.supplierId : record.buyerId
  if (ownerPartyId !== partyId) {
    return {
      ok: false,
      error: `Transaction does not belong to this ${partyType}.`,
      state,
    }
  }

  const balance = getTransactionBalance(state, transactionType, transactionId)
  if (balance.trackingStatus !== TRACKING_STATUS.TRACKED) {
    return {
      ok: false,
      error:
        'Payment tracking has not been started for this historical transaction. Set its opening payment first.',
      state,
    }
  }

  const amountNum = Number(amount)
  if (!Number.isFinite(amountNum) || amountNum <= 0) {
    return { ok: false, error: 'Payment amount must be greater than zero.', state }
  }
  const roundedAmount = roundMoney(amountNum)
  if (roundedAmount > balance.balanceDue + EPSILON) {
    return {
      ok: false,
      error: 'Payment amount cannot exceed the remaining transaction balance.',
      state,
    }
  }

  if (!PAYMENT_METHODS.includes(method)) {
    return { ok: false, error: 'Select a valid payment method.', state }
  }

  if (!isValidDateStr(date)) {
    return { ok: false, error: 'Enter a valid payment date.', state }
  }

  const payment = {
    id: makeId(),
    partyType,
    partyId,
    transactionType,
    transactionId,
    amount: Math.min(roundedAmount, balance.balanceDue),
    method,
    date: date.trim(),
    reference: String(reference || '').trim(),
    notes: String(notes || '').trim(),
  }

  const nextState = {
    ...state,
    payments: [...(Array.isArray(state.payments) ? state.payments : []), payment],
  }

  return {
    ok: true,
    state: nextState,
    payment,
    balance: getTransactionBalance(nextState, transactionType, transactionId),
  }
}

export function applyInitializeLegacyTracking(state, payload) {
  const { partyType, partyId, transactionType, transactionId, openingPaidAmount } =
    payload || {}

  const record = getTransactionRecord(state, transactionType, transactionId)
  if (!record) {
    return { ok: false, error: 'Transaction not found.', state }
  }
  const expectedPartyType = transactionType === 'purchase' ? 'supplier' : 'buyer'
  if (partyType && partyType !== expectedPartyType) {
    return { ok: false, error: 'Party type does not match transaction.', state }
  }
  const ownerPartyId = transactionType === 'purchase' ? record.supplierId : record.buyerId
  if (partyId && ownerPartyId !== partyId) {
    return { ok: false, error: 'Transaction does not belong to this party.', state }
  }
  if (resolveTrackingStatus(record) === TRACKING_STATUS.TRACKED) {
    return { ok: false, error: 'Payment tracking is already enabled for this transaction.', state }
  }

  const openingNum = Number(openingPaidAmount)
  const total = getTransactionTotal(transactionType, record)
  if (!Number.isFinite(openingNum) || openingNum < 0) {
    return { ok: false, error: 'Opening settled amount cannot be negative.', state }
  }
  const roundedOpening = roundMoney(openingNum)
  if (roundedOpening > total + EPSILON) {
    return {
      ok: false,
      error: 'Opening settled amount cannot exceed the original transaction total.',
      state,
    }
  }

  const clampedOpening = Math.min(roundedOpening, total)
  const updateRecord = (item) =>
    item.id === transactionId
      ? {
          ...item,
          paymentTrackingStatus: TRACKING_STATUS.TRACKED,
          openingPaidAmount: clampedOpening,
        }
      : item

  let nextState = state
  if (transactionType === 'bill') {
    nextState = {
      ...state,
      bills: (state.bills || []).map(updateRecord),
    }
  } else if (transactionType === 'sale') {
    nextState = {
      ...state,
      sales: (state.sales || []).map(updateRecord),
    }
  } else if (transactionType === 'purchase') {
    nextState = {
      ...state,
      purchases: (state.purchases || []).map(updateRecord),
    }
  } else {
    return { ok: false, error: 'Unsupported transaction type.', state }
  }

  return {
    ok: true,
    state: nextState,
    balance: getTransactionBalance(nextState, transactionType, transactionId),
  }
}

export function validateInitialPaymentInput(initialPayment, totalAmount) {
  if (!initialPayment) return { ok: true, amount: 0 }
  const rawAmt = initialPayment.amount
  if (rawAmt === '' || rawAmt === null || rawAmt === undefined) {
    return { ok: true, amount: 0 }
  }
  const amt = Number(rawAmt)
  if (!Number.isFinite(amt) || amt < 0) {
    return { ok: false, error: 'Initial payment amount cannot be negative.' }
  }
  const rounded = roundMoney(amt)
  if (rounded === 0) return { ok: true, amount: 0 }
  if (rounded > roundMoney(totalAmount) + EPSILON) {
    return {
      ok: false,
      error: 'Initial payment amount cannot exceed the transaction total.',
    }
  }
  if (!PAYMENT_METHODS.includes(initialPayment.method)) {
    return { ok: false, error: 'Select a valid payment method for the initial payment.' }
  }
  return {
    ok: true,
    amount: Math.min(rounded, roundMoney(totalAmount)),
    method: initialPayment.method,
    reference: String(initialPayment.reference || '').trim(),
    notes: String(initialPayment.notes || '').trim(),
    date: initialPayment.date,
  }
}

export function applyRecordPurchase(
  state,
  { supplierId, variantId, cost, qty, date, initialPayment = null },
  makeId
) {
  if (!supplierId || !variantId) {
    return { ok: false, error: 'Select a supplier and part first.', state }
  }
  const costNum = Number(cost)
  const qtyNum = parseInt(qty, 10)
  if (!Number.isFinite(costNum) || costNum < 0 || !(qtyNum > 0)) {
    return { ok: false, error: 'Enter a valid cost per piece and quantity.', state }
  }
  const totalAmount = roundMoney(costNum * qtyNum)
  const payCheck = validateInitialPaymentInput(initialPayment, totalAmount)
  if (!payCheck.ok) return { ok: false, error: payCheck.error, state }

  const purchaseId = makeId()
  const purchaseDate = date
  const purchaseRecord = {
    id: purchaseId,
    supplierId,
    variantId,
    cost: costNum,
    qty: qtyNum,
    date: purchaseDate,
    paymentTrackingStatus: TRACKING_STATUS.TRACKED,
    openingPaidAmount: 0,
  }

  let nextPayments = Array.isArray(state.payments) ? state.payments : []
  let createdPayment = null
  if (payCheck.amount > 0) {
    const payDate = isValidDateStr(payCheck.date) ? payCheck.date : purchaseDate
    createdPayment = {
      id: makeId(),
      partyType: 'supplier',
      partyId: supplierId,
      transactionType: 'purchase',
      transactionId: purchaseId,
      amount: payCheck.amount,
      method: payCheck.method,
      date: payDate,
      reference: payCheck.reference || '',
      notes: payCheck.notes || '',
    }
    nextPayments = [...nextPayments, createdPayment]
  }

  const nextState = {
    ...state,
    purchases: [...(state.purchases || []), purchaseRecord],
    payments: nextPayments,
    variants: (state.variants || []).map((v) =>
      v.id === variantId ? { ...v, stock: v.stock + qtyNum } : v
    ),
  }

  return { ok: true, state: nextState, purchase: purchaseRecord, payment: createdPayment }
}

export function calculateLineDiscount(qty, price, discountType = 'amount', discountValue = 0) {
  const cleanQty = Math.max(0, Number(qty) || 0)
  const cleanPrice = Math.max(0, Number(price) || 0)
  const grossAmount = roundMoney(cleanQty * cleanPrice)
  const type = discountType === 'percent' ? 'percent' : 'amount'
  const rawEmpty = discountValue === '' || discountValue === null || discountValue === undefined
  const numeric = rawEmpty ? 0 : Number(discountValue)

  if (!Number.isFinite(numeric) || numeric < 0) {
    return {
      ok: false,
      error: 'Item discount cannot be negative.',
      grossAmount,
      discountType: type,
      discountValue: 0,
      discountAmount: 0,
      netAmount: grossAmount,
      effectiveUnitPrice: cleanQty > 0 ? roundMoney(grossAmount / cleanQty) : 0,
    }
  }

  let discountAmount = 0
  if (type === 'percent') {
    if (numeric > 100 + EPSILON) {
      return {
        ok: false,
        error: 'Item discount percentage cannot exceed 100%.',
        grossAmount,
        discountType: type,
        discountValue: numeric,
        discountAmount: 0,
        netAmount: grossAmount,
        effectiveUnitPrice: cleanQty > 0 ? roundMoney(grossAmount / cleanQty) : 0,
      }
    }
    discountAmount = roundMoney((grossAmount * Math.min(numeric, 100)) / 100)
  } else {
    if (numeric > grossAmount + EPSILON) {
      return {
        ok: false,
        error: 'Item discount cannot exceed the line subtotal.',
        grossAmount,
        discountType: type,
        discountValue: numeric,
        discountAmount: 0,
        netAmount: grossAmount,
        effectiveUnitPrice: cleanQty > 0 ? roundMoney(grossAmount / cleanQty) : 0,
      }
    }
    discountAmount = Math.min(roundMoney(numeric), grossAmount)
  }

  const netAmount = roundMoney(Math.max(0, grossAmount - discountAmount))
  return {
    ok: true,
    error: '',
    grossAmount,
    discountType: type,
    discountValue: roundMoney(numeric),
    discountAmount,
    netAmount,
    effectiveUnitPrice: cleanQty > 0 ? roundMoney(netAmount / cleanQty) : 0,
  }
}

export function calculateBillPricing(items = [], billDiscount = null) {
  const safeItems = Array.isArray(items) ? items : []
  const computedItems = []
  let totalUnits = 0
  let subtotalAmount = 0
  let itemDiscountTotal = 0

  for (const item of safeItems) {
    const qty = Number(item.qty) || 0
    const price = Number(item.price) || 0
    const lineCalc = calculateLineDiscount(
      qty,
      price,
      item.discountType,
      item.discountValue
    )
    if (!lineCalc.ok) {
      return {
        ok: false,
        error: lineCalc.error,
        items: [],
        totalUnits: 0,
        subtotalAmount: 0,
        itemDiscountTotal: 0,
        afterItemDiscountAmount: 0,
        billDiscountType: billDiscount?.type === 'percent' ? 'percent' : 'amount',
        billDiscountValue: 0,
        billDiscountAmount: 0,
        totalDiscountAmount: 0,
        totalAmount: 0,
      }
    }
    totalUnits += qty
    subtotalAmount += lineCalc.grossAmount
    itemDiscountTotal += lineCalc.discountAmount
    computedItems.push({
      variantId: item.variantId,
      qty,
      price,
      discountType: lineCalc.discountType,
      discountValue: lineCalc.discountValue,
      discountAmount: lineCalc.discountAmount,
      netAmount: lineCalc.netAmount,
      grossAmount: lineCalc.grossAmount,
      effectiveUnitPrice: lineCalc.effectiveUnitPrice,
      costBasisSupplierId: item.costBasisSupplierId || null,
      costBasisUnitCost:
        item.costBasisUnitCost !== null &&
        item.costBasisUnitCost !== undefined &&
        Number.isFinite(Number(item.costBasisUnitCost))
          ? roundMoney(item.costBasisUnitCost)
          : null,
    })
  }

  subtotalAmount = roundMoney(subtotalAmount)
  itemDiscountTotal = roundMoney(itemDiscountTotal)
  const afterItemDiscountAmount = roundMoney(Math.max(0, subtotalAmount - itemDiscountTotal))

  const billDiscountType = billDiscount?.type === 'percent' ? 'percent' : 'amount'
  const rawBillDisc = billDiscount?.value
  const billDiscEmpty = rawBillDisc === '' || rawBillDisc === null || rawBillDisc === undefined
  const billDiscNum = billDiscEmpty ? 0 : Number(rawBillDisc)

  if (!Number.isFinite(billDiscNum) || billDiscNum < 0) {
    return {
      ok: false,
      error: 'Bill discount cannot be negative.',
      items: computedItems,
      totalUnits,
      subtotalAmount,
      itemDiscountTotal,
      afterItemDiscountAmount,
      billDiscountType,
      billDiscountValue: 0,
      billDiscountAmount: 0,
      totalDiscountAmount: itemDiscountTotal,
      totalAmount: afterItemDiscountAmount,
    }
  }

  let billDiscountAmount = 0
  if (billDiscountType === 'percent') {
    if (billDiscNum > 100 + EPSILON) {
      return {
        ok: false,
        error: 'Bill discount percentage cannot exceed 100%.',
        items: computedItems,
        totalUnits,
        subtotalAmount,
        itemDiscountTotal,
        afterItemDiscountAmount,
        billDiscountType,
        billDiscountValue: billDiscNum,
        billDiscountAmount: 0,
        totalDiscountAmount: itemDiscountTotal,
        totalAmount: afterItemDiscountAmount,
      }
    }
    billDiscountAmount = roundMoney((afterItemDiscountAmount * Math.min(billDiscNum, 100)) / 100)
  } else {
    if (billDiscNum > afterItemDiscountAmount + EPSILON) {
      return {
        ok: false,
        error: 'Bill discount cannot exceed the subtotal after item discounts.',
        items: computedItems,
        totalUnits,
        subtotalAmount,
        itemDiscountTotal,
        afterItemDiscountAmount,
        billDiscountType,
        billDiscountValue: billDiscNum,
        billDiscountAmount: 0,
        totalDiscountAmount: itemDiscountTotal,
        totalAmount: afterItemDiscountAmount,
      }
    }
    billDiscountAmount = Math.min(roundMoney(billDiscNum), afterItemDiscountAmount)
  }

  const totalDiscountAmount = roundMoney(itemDiscountTotal + billDiscountAmount)
  const totalAmount = roundMoney(Math.max(0, afterItemDiscountAmount - billDiscountAmount))

  return {
    ok: true,
    error: '',
    items: computedItems,
    totalUnits,
    subtotalAmount,
    itemDiscountTotal,
    afterItemDiscountAmount,
    billDiscountType,
    billDiscountValue: roundMoney(billDiscNum),
    billDiscountAmount,
    totalDiscountAmount,
    totalAmount,
  }
}

export function applyRecordBill(
  state,
  { buyerId, date, invoiceNo, items, billDiscount = null, initialPayment = null },
  makeId
) {
  if (!buyerId || !Array.isArray(items) || items.length === 0) {
    return { ok: false, error: 'Select a buyer and add at least one item.', state }
  }
  const pricing = calculateBillPricing(items, billDiscount)
  if (!pricing.ok) return { ok: false, error: pricing.error, state }

  const cleanItems = pricing.items.map((item) => ({
    variantId: item.variantId,
    qty: item.qty,
    price: item.price,
    discountType: item.discountType,
    discountValue: item.discountValue,
    discountAmount: item.discountAmount,
    netAmount: item.netAmount,
    ...(item.costBasisSupplierId
      ? {
          costBasisSupplierId: item.costBasisSupplierId,
          costBasisUnitCost: item.costBasisUnitCost,
        }
      : {}),
  }))
  const {
    totalUnits,
    subtotalAmount,
    itemDiscountTotal,
    afterItemDiscountAmount,
    billDiscountType,
    billDiscountValue,
    billDiscountAmount,
    totalDiscountAmount,
    totalAmount,
  } = pricing

  const payCheck = validateInitialPaymentInput(initialPayment, totalAmount)
  if (!payCheck.ok) return { ok: false, error: payCheck.error, state }

  const billId = makeId()
  const billDate = date
  const billRecord = {
    id: billId,
    invoiceNo,
    buyerId,
    date: billDate,
    items: cleanItems,
    totalUnits,
    subtotalAmount,
    itemDiscountTotal,
    afterItemDiscountAmount,
    billDiscountType,
    billDiscountValue,
    billDiscountAmount,
    totalDiscountAmount,
    totalAmount,
    paymentTrackingStatus: TRACKING_STATUS.TRACKED,
    openingPaidAmount: 0,
  }

  const qtyByVariant = new Map()
  const newSales = cleanItems.map((item) => {
    qtyByVariant.set(item.variantId, (qtyByVariant.get(item.variantId) || 0) + item.qty)
    return {
      id: makeId(),
      billId,
      invoiceNo,
      buyerId,
      variantId: item.variantId,
      price: item.price,
      qty: item.qty,
      discountType: item.discountType,
      discountValue: item.discountValue,
      discountAmount: item.discountAmount,
      netAmount: item.netAmount,
      ...(item.costBasisSupplierId
        ? {
            costBasisSupplierId: item.costBasisSupplierId,
            costBasisUnitCost: item.costBasisUnitCost,
          }
        : {}),
      date: billDate,
      paymentTrackingStatus: TRACKING_STATUS.TRACKED,
      openingPaidAmount: 0,
    }
  })

  let nextPayments = Array.isArray(state.payments) ? state.payments : []
  let createdPayment = null
  if (payCheck.amount > 0) {
    const payDate = isValidDateStr(payCheck.date) ? payCheck.date : billDate
    createdPayment = {
      id: makeId(),
      partyType: 'buyer',
      partyId: buyerId,
      transactionType: 'bill',
      transactionId: billId,
      amount: payCheck.amount,
      method: payCheck.method,
      date: payDate,
      reference: payCheck.reference || '',
      notes: payCheck.notes || '',
    }
    nextPayments = [...nextPayments, createdPayment]
  }

  const nextState = {
    ...state,
    bills: [...(state.bills || []), billRecord],
    sales: [...(state.sales || []), ...newSales],
    payments: nextPayments,
    variants: (state.variants || []).map((v) =>
      qtyByVariant.has(v.id)
        ? { ...v, stock: v.stock - qtyByVariant.get(v.id) }
        : v
    ),
  }

  return { ok: true, state: nextState, bill: billRecord, payment: createdPayment }
}

export function applyRemoveBuyer(state, buyerId) {
  const check = canRemoveBuyer(state, buyerId)
  if (!check.allowed) return { ok: false, error: check.reason, state }
  return {
    ok: true,
    state: {
      ...state,
      buyers: (state.buyers || []).filter((b) => b.id !== buyerId),
    },
  }
}

export function applyRemoveSupplier(state, supplierId) {
  const check = canRemoveSupplier(state, supplierId)
  if (!check.allowed) return { ok: false, error: check.reason, state }
  return {
    ok: true,
    state: {
      ...state,
      suppliers: (state.suppliers || []).filter((s) => s.id !== supplierId),
    },
  }
}

export function applyUndoPurchase(state, purchaseId) {
  const p = (state.purchases || []).find((x) => x.id === purchaseId)
  if (!p) return { ok: false, error: 'Purchase not found.', state }
  const check = canUndoTransaction(state, 'purchase', purchaseId)
  if (!check.allowed) return { ok: false, error: check.reason, state }
  return {
    ok: true,
    state: {
      ...state,
      purchases: state.purchases.filter((x) => x.id !== purchaseId),
      variants: state.variants.map((v) =>
        v.id === p.variantId ? { ...v, stock: v.stock - p.qty } : v
      ),
    },
  }
}

export function applyUndoBill(state, billId) {
  const billSales = (state.sales || []).filter((s) => s.billId === billId)
  const bill = (state.bills || []).find((b) => b.id === billId)
  if (!bill && billSales.length === 0) {
    return { ok: false, error: 'Bill not found.', state }
  }
  if (bill) {
    const check = canUndoTransaction(state, 'bill', billId)
    if (!check.allowed) return { ok: false, error: check.reason, state }
  }
  const restoreByVariant = new Map()
  const sourceItems = billSales.length > 0 ? billSales : bill?.items || []
  for (const item of sourceItems) {
    restoreByVariant.set(
      item.variantId,
      (restoreByVariant.get(item.variantId) || 0) + (Number(item.qty) || 0)
    )
  }

  return {
    ok: true,
    state: {
      ...state,
      bills: (state.bills || []).filter((b) => b.id !== billId),
      sales: (state.sales || []).filter((s) => s.billId !== billId),
      variants: (state.variants || []).map((v) =>
        restoreByVariant.has(v.id)
          ? { ...v, stock: v.stock + restoreByVariant.get(v.id) }
          : v
      ),
    },
  }
}

export function applyUndoSale(state, saleId) {
  const s = (state.sales || []).find((x) => x.id === saleId)
  if (!s) return { ok: false, error: 'Sale not found.', state }

  if (s.billId) {
    const billCheck = canUndoTransaction(state, 'bill', s.billId)
    if (!billCheck.allowed) {
      return {
        ok: false,
        error:
          'Cannot undo this line item because its parent bill has recorded payments or an opening settled amount.',
        state,
      }
    }
  } else {
    const saleCheck = canUndoTransaction(state, 'sale', saleId)
    if (!saleCheck.allowed) return { ok: false, error: saleCheck.reason, state }
  }

  const nextSales = state.sales.filter((x) => x.id !== saleId)
  const nextBills = s.billId
    ? (state.bills || [])
        .map((b) => {
          if (b.id !== s.billId) return b
          const remainingSales = nextSales.filter((x) => x.billId === b.id)
          if (remainingSales.length === 0) return null
          const remainingPricing = calculateBillPricing(
            remainingSales.map((x) => ({
              variantId: x.variantId,
              qty: x.qty,
              price: x.price,
              discountType: x.discountType || 'amount',
              discountValue: x.discountValue || 0,
              costBasisSupplierId: x.costBasisSupplierId || null,
              costBasisUnitCost: x.costBasisUnitCost ?? null,
            })),
            {
              type: b.billDiscountType || 'amount',
              value: b.billDiscountValue || 0,
            }
          )
          const safePricing = remainingPricing.ok
            ? remainingPricing
            : calculateBillPricing(
                remainingSales.map((x) => ({
                  variantId: x.variantId,
                  qty: x.qty,
                  price: x.price,
                  discountType: x.discountType || 'amount',
                  discountValue: x.discountValue || 0,
                  costBasisSupplierId: x.costBasisSupplierId || null,
                  costBasisUnitCost: x.costBasisUnitCost ?? null,
                })),
                null
              )
          return {
            ...b,
            items: safePricing.items.map((x) => ({
              variantId: x.variantId,
              qty: x.qty,
              price: x.price,
              discountType: x.discountType,
              discountValue: x.discountValue,
              discountAmount: x.discountAmount,
              netAmount: x.netAmount,
              ...(x.costBasisSupplierId
                ? {
                    costBasisSupplierId: x.costBasisSupplierId,
                    costBasisUnitCost: x.costBasisUnitCost,
                  }
                : {}),
            })),
            totalUnits: safePricing.totalUnits,
            subtotalAmount: safePricing.subtotalAmount,
            itemDiscountTotal: safePricing.itemDiscountTotal,
            afterItemDiscountAmount: safePricing.afterItemDiscountAmount,
            billDiscountType: safePricing.billDiscountType,
            billDiscountValue: safePricing.billDiscountValue,
            billDiscountAmount: safePricing.billDiscountAmount,
            totalDiscountAmount: safePricing.totalDiscountAmount,
            totalAmount: safePricing.totalAmount,
          }
        })
        .filter(Boolean)
    : state.bills || []

  return {
    ok: true,
    state: {
      ...state,
      bills: nextBills,
      sales: nextSales,
      variants: (state.variants || []).map((v) =>
        v.id === s.variantId ? { ...v, stock: v.stock + s.qty } : v
      ),
    },
  }
}
