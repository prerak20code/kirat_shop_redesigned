import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PAYMENT_METHODS,
  TRACKING_STATUS,
  applyInitializeLegacyTracking,
  applyRecordBill,
  applyRecordPayment,
  applyRecordPurchase,
  applyRemoveBuyer,
  applyRemoveSupplier,
  applyUndoBill,
  applyUndoPurchase,
  applyUndoSale,
  buildBuyerLedgerEntries,
  buildSupplierLedgerEntries,
  calculateBillPricing,
  calculateLineDiscount,
  getBuyerLedgerSummary,
  getSupplierLedgerSummary,
  getTransactionBalance,
  resolveLineItemInfo,
} from './ledger.js'
import { normalizeState } from '../services/dataService.js'

function createIdMaker(prefix = 'id') {
  let n = 0
  return () => `${prefix}-${++n}`
}

function createBaseState() {
  return {
    products: [
      { id: 'p1', name: 'Brake Pad Set', category: 'Braking' },
      { id: 'p2', name: 'Oil Filter', category: 'Filtration' },
    ],
    variants: [
      {
        id: 'v1',
        productId: 'p1',
        brand: 'Bosch',
        vehicle: 'Maruti Swift',
        partNo: 'BP-101',
        barcode: '100001',
        stock: 20,
        minStock: 5,
      },
      {
        id: 'v2',
        productId: 'p2',
        brand: 'Mahle',
        vehicle: 'Hyundai i20',
        partNo: 'OF-202',
        barcode: '100002',
        stock: 15,
        minStock: 4,
      },
    ],
    suppliers: [
      { id: 's1', name: 'Metro Auto Distributors', contact: '9876543210' },
      { id: 's2', name: 'Unused Supplier', contact: '' },
    ],
    buyers: [
      { id: 'b1', name: 'Apex Garage', contact: '9123456780' },
      { id: 'b2', name: 'Unused Buyer', contact: '' },
    ],
    purchases: [],
    sales: [],
    bills: [],
    payments: [],
  }
}

test('Scenario A: Full buyer bill payment marks bill Paid with zero balance', () => {
  const makeId = createIdMaker('a')
  let state = createBaseState()

  const billRes = applyRecordBill(
    state,
    {
      buyerId: 'b1',
      date: '2026-12-01',
      invoiceNo: 'INV-101',
      items: [{ variantId: 'v1', qty: 2, price: 2500 }],
    },
    makeId
  )
  assert.equal(billRes.ok, true)
  state = billRes.state
  assert.equal(billRes.bill.totalAmount, 5000)
  assert.equal(billRes.bill.paymentTrackingStatus, TRACKING_STATUS.TRACKED)
  assert.equal(state.variants.find((v) => v.id === 'v1').stock, 18)

  const payRes = applyRecordPayment(
    state,
    {
      partyType: 'buyer',
      partyId: 'b1',
      transactionType: 'bill',
      transactionId: billRes.bill.id,
      amount: 5000,
      method: 'UPI',
      date: '2026-12-02',
      reference: 'UTR12345',
      notes: 'Full payment',
    },
    makeId
  )
  assert.equal(payRes.ok, true)
  state = payRes.state

  const balance = getTransactionBalance(state, 'bill', billRes.bill.id)
  assert.equal(balance.total, 5000)
  assert.equal(balance.totalPaid, 5000)
  assert.equal(balance.balanceDue, 0)
  assert.equal(balance.status, 'paid')
  assert.equal(balance.statusLabel, 'Paid')

  const summary = getBuyerLedgerSummary(state, 'b1')
  assert.equal(summary.totalSales, 5000)
  assert.equal(summary.amountReceived, 5000)
  assert.equal(summary.outstandingBalance, 0)
  assert.equal(summary.untrackedCount, 0)
})

test('Scenario B: Multiple partial buyer payments accumulate accurately', () => {
  const makeId = createIdMaker('b')
  let state = createBaseState()

  const billRes = applyRecordBill(
    state,
    {
      buyerId: 'b1',
      date: '2026-12-03',
      invoiceNo: 'INV-102',
      items: [{ variantId: 'v1', qty: 5, price: 1000 }],
    },
    makeId
  )
  state = billRes.state

  const p1 = applyRecordPayment(
    state,
    {
      partyType: 'buyer',
      partyId: 'b1',
      transactionType: 'bill',
      transactionId: billRes.bill.id,
      amount: 2000,
      method: 'UPI',
      date: '2026-12-03',
    },
    makeId
  )
  assert.equal(p1.ok, true)
  state = p1.state

  const p2 = applyRecordPayment(
    state,
    {
      partyType: 'buyer',
      partyId: 'b1',
      transactionType: 'bill',
      transactionId: billRes.bill.id,
      amount: 1000,
      method: 'Cash',
      date: '2026-12-04',
    },
    makeId
  )
  assert.equal(p2.ok, true)
  state = p2.state

  const balance = getTransactionBalance(state, 'bill', billRes.bill.id)
  assert.equal(balance.total, 5000)
  assert.equal(balance.totalPaid, 3000)
  assert.equal(balance.balanceDue, 2000)
  assert.equal(balance.status, 'partially_paid')
  assert.equal(balance.statusLabel, 'Partially Paid')
  assert.equal(balance.payments.length, 2)
  // Latest payment sorted first
  assert.equal(balance.payments[0].date, '2026-12-04')
  assert.equal(balance.payments[0].amount, 1000)
  assert.equal(balance.payments[1].method, 'UPI')
})

test('Scenario C: Supplier partial purchase payment tracks payable balance', () => {
  const makeId = createIdMaker('c')
  let state = createBaseState()

  const purRes = applyRecordPurchase(
    state,
    {
      supplierId: 's1',
      variantId: 'v1',
      cost: 1000,
      qty: 10,
      date: '2026-12-01',
    },
    makeId
  )
  assert.equal(purRes.ok, true)
  state = purRes.state
  assert.equal(state.variants.find((v) => v.id === 'v1').stock, 30)

  const payRes = applyRecordPayment(
    state,
    {
      partyType: 'supplier',
      partyId: 's1',
      transactionType: 'purchase',
      transactionId: purRes.purchase.id,
      amount: 4000,
      method: 'Bank Transfer',
      date: '2026-12-05',
      reference: 'NEFT-909',
    },
    makeId
  )
  assert.equal(payRes.ok, true)
  state = payRes.state

  const balance = getTransactionBalance(state, 'purchase', purRes.purchase.id)
  assert.equal(balance.total, 10000)
  assert.equal(balance.totalPaid, 4000)
  assert.equal(balance.balanceDue, 6000)
  assert.equal(balance.statusLabel, 'Partially Paid')

  const summary = getSupplierLedgerSummary(state, 's1')
  assert.equal(summary.totalPurchases, 10000)
  assert.equal(summary.amountPaid, 4000)
  assert.equal(summary.outstandingPayable, 6000)
})

test('Scenario D: Multiple bills with the same buyer keep independent and aggregate totals', () => {
  const makeId = createIdMaker('d')
  let state = createBaseState()

  const bill1 = applyRecordBill(
    state,
    {
      buyerId: 'b1',
      date: '2026-12-01',
      invoiceNo: 'INV-201',
      items: [{ variantId: 'v1', qty: 2, price: 1500 }],
    },
    makeId
  )
  state = bill1.state

  const bill2 = applyRecordBill(
    state,
    {
      buyerId: 'b1',
      date: '2026-12-04',
      invoiceNo: 'INV-202',
      items: [{ variantId: 'v2', qty: 4, price: 1000 }],
    },
    makeId
  )
  state = bill2.state

  state = applyRecordPayment(
    state,
    {
      partyType: 'buyer',
      partyId: 'b1',
      transactionType: 'bill',
      transactionId: bill1.bill.id,
      amount: 3000,
      method: 'Cash',
      date: '2026-12-02',
    },
    makeId
  ).state

  state = applyRecordPayment(
    state,
    {
      partyType: 'buyer',
      partyId: 'b1',
      transactionType: 'bill',
      transactionId: bill2.bill.id,
      amount: 1500,
      method: 'Card',
      date: '2026-12-05',
    },
    makeId
  ).state

  assert.equal(getTransactionBalance(state, 'bill', bill1.bill.id).statusLabel, 'Paid')
  assert.equal(getTransactionBalance(state, 'bill', bill2.bill.id).balanceDue, 2500)

  const summary = getBuyerLedgerSummary(state, 'b1')
  assert.equal(summary.totalTransactions, 2)
  assert.equal(summary.totalSales, 7000)
  assert.equal(summary.amountReceived, 4500)
  assert.equal(summary.outstandingBalance, 2500)
})

test('Scenario E: Multi-item bill is never duplicated by its sales lines; standalone legacy sale is kept once', () => {
  const makeId = createIdMaker('e')
  let state = createBaseState()

  const billRes = applyRecordBill(
    state,
    {
      buyerId: 'b1',
      date: '2026-12-06',
      invoiceNo: 'INV-301',
      items: [
        { variantId: 'v1', qty: 2, price: 1000 },
        { variantId: 'v2', qty: 3, price: 500 },
      ],
    },
    makeId
  )
  state = billRes.state
  assert.equal(state.sales.length, 2)

  // Add a legacy standalone sale with no billId
  state = {
    ...state,
    sales: [
      ...state.sales,
      {
        id: 'legacy-sale-1',
        buyerId: 'b1',
        variantId: 'v2',
        qty: 1,
        price: 800,
        date: '2026-11-15',
      },
    ],
  }
  state = normalizeState(state)

  const entries = buildBuyerLedgerEntries(state, 'b1')
  assert.equal(entries.length, 2)
  const billEntry = entries.find((e) => e.transactionType === 'bill')
  const legacyEntry = entries.find((e) => e.transactionType === 'sale')
  assert.equal(billEntry.totalAmount, 3500)
  assert.equal(billEntry.itemCount, 2)
  assert.equal(billEntry.totalUnits, 5)
  assert.equal(legacyEntry.transactionId, 'legacy-sale-1')
  assert.equal(legacyEntry.isLegacyStandalone, true)
  assert.equal(legacyEntry.trackingStatus, TRACKING_STATUS.UNTRACKED)
  assert.equal(legacyEntry.statusLabel, 'Not Recorded')

  const summary = getBuyerLedgerSummary(state, 'b1')
  assert.equal(summary.totalSales, 4300)
  assert.equal(summary.outstandingBalance, 3500) // excludes untracked legacy sale
  assert.equal(summary.untrackedCount, 1)
  assert.equal(summary.untrackedAmount, 800)
})

test('normalizeState migrates legacy records to untracked without inventing payment status', () => {
  const legacyRaw = {
    products: [{ id: 'p1', name: 'Clutch Plate' }],
    variants: [{ id: 'v1', productId: 'p1', stock: 5 }],
    suppliers: [{ id: 's1', name: 'Old Supplier' }],
    buyers: [{ id: 'b1', name: 'Old Buyer' }],
    purchases: [{ id: 'pur-old', supplierId: 's1', variantId: 'v1', cost: 400, qty: 3, date: '2025-01-10' }],
    sales: [{ id: 'sale-old', buyerId: 'b1', variantId: 'v1', price: 600, qty: 2, date: '2025-01-12' }],
    bills: [
      {
        id: 'bill-old',
        invoiceNo: 'OLD-1',
        buyerId: 'b1',
        date: '2025-01-15',
        items: [{ variantId: 'v1', qty: 1, price: 700 }],
        totalUnits: 1,
        totalAmount: 700,
      },
    ],
    // payments intentionally missing
  }

  const normalized = normalizeState(legacyRaw)
  assert.deepEqual(normalized.payments, [])
  assert.equal(normalized.purchases[0].paymentTrackingStatus, 'untracked')
  assert.equal(normalized.purchases[0].openingPaidAmount, 0)
  assert.equal(normalized.sales[0].paymentTrackingStatus, 'untracked')
  assert.equal(normalized.bills[0].paymentTrackingStatus, 'untracked')

  const buyerSummary = getBuyerLedgerSummary(normalized, 'b1')
  assert.equal(buyerSummary.totalSales, 1900)
  assert.equal(buyerSummary.amountReceived, 0)
  assert.equal(buyerSummary.outstandingBalance, 0)
  assert.equal(buyerSummary.untrackedCount, 2)
  assert.equal(buyerSummary.untrackedAmount, 1900)

  const supplierSummary = getSupplierLedgerSummary(normalized, 's1')
  assert.equal(supplierSummary.totalPurchases, 1200)
  assert.equal(supplierSummary.amountPaid, 0)
  assert.equal(supplierSummary.outstandingPayable, 0)
  assert.equal(supplierSummary.untrackedCount, 1)
})

test('applyInitializeLegacyTracking validates openingPaidAmount and keeps it separate from payments', () => {
  const makeId = createIdMaker('lt')
  let state = normalizeState({
    ...createBaseState(),
    bills: [
      {
        id: 'bill-legacy',
        invoiceNo: 'LEG-1',
        buyerId: 'b1',
        date: '2025-05-01',
        items: [{ variantId: 'v1', qty: 1, price: 4000 }],
        totalUnits: 1,
        totalAmount: 4000,
      },
    ],
  })

  // Direct payment blocked while untracked
  const blockedPay = applyRecordPayment(
    state,
    {
      partyType: 'buyer',
      partyId: 'b1',
      transactionType: 'bill',
      transactionId: 'bill-legacy',
      amount: 1000,
      method: 'Cash',
      date: '2026-12-01',
    },
    makeId
  )
  assert.equal(blockedPay.ok, false)

  // Reject negative and above-total opening amounts
  assert.equal(
    applyInitializeLegacyTracking(state, {
      partyType: 'buyer',
      partyId: 'b1',
      transactionType: 'bill',
      transactionId: 'bill-legacy',
      openingPaidAmount: -10,
    }).ok,
    false
  )
  assert.equal(
    applyInitializeLegacyTracking(state, {
      partyType: 'buyer',
      partyId: 'b1',
      transactionType: 'bill',
      transactionId: 'bill-legacy',
      openingPaidAmount: 4500,
    }).ok,
    false
  )

  // Valid partial opening amount
  const initRes = applyInitializeLegacyTracking(state, {
    partyType: 'buyer',
    partyId: 'b1',
    transactionType: 'bill',
    transactionId: 'bill-legacy',
    openingPaidAmount: 1500,
  })
  assert.equal(initRes.ok, true)
  state = initRes.state
  assert.equal(state.payments.length, 0) // opening amount is NOT fabricated as a payment record
  assert.equal(initRes.balance.openingPaidAmount, 1500)
  assert.equal(initRes.balance.totalPaid, 1500)
  assert.equal(initRes.balance.balanceDue, 2500)
  assert.equal(initRes.balance.statusLabel, 'Partially Paid')

  // Cannot re-initialize an already-tracked transaction
  assert.equal(
    applyInitializeLegacyTracking(state, {
      partyType: 'buyer',
      partyId: 'b1',
      transactionType: 'bill',
      transactionId: 'bill-legacy',
      openingPaidAmount: 0,
    }).ok,
    false
  )

  // Subsequent payment settles remaining 2500
  const payRes = applyRecordPayment(
    state,
    {
      partyType: 'buyer',
      partyId: 'b1',
      transactionType: 'bill',
      transactionId: 'bill-legacy',
      amount: 2500,
      method: 'UPI',
      date: '2026-12-08',
    },
    makeId
  )
  assert.equal(payRes.ok, true)
  assert.equal(payRes.balance.statusLabel, 'Paid')
  assert.equal(payRes.state.payments.length, 1)
})

test('applyRecordPayment rejects invalid amounts, overpayments, bad dates, bad methods, and mismatched parties', () => {
  const makeId = createIdMaker('val')
  let state = createBaseState()
  const billRes = applyRecordBill(
    state,
    {
      buyerId: 'b1',
      date: '2026-12-01',
      invoiceNo: 'INV-VAL',
      items: [{ variantId: 'v1', qty: 1, price: 1000 }],
    },
    makeId
  )
  state = billRes.state
  const basePayload = {
    partyType: 'buyer',
    partyId: 'b1',
    transactionType: 'bill',
    transactionId: billRes.bill.id,
    amount: 500,
    method: PAYMENT_METHODS[0],
    date: '2026-12-02',
  }

  assert.equal(applyRecordPayment(state, { ...basePayload, amount: 0 }, makeId).ok, false)
  assert.equal(applyRecordPayment(state, { ...basePayload, amount: -50 }, makeId).ok, false)
  assert.equal(applyRecordPayment(state, { ...basePayload, amount: 1000.01 }, makeId).ok, false)
  assert.equal(applyRecordPayment(state, { ...basePayload, date: '2026-02-30' }, makeId).ok, false)
  assert.equal(applyRecordPayment(state, { ...basePayload, method: 'Crypto' }, makeId).ok, false)
  assert.equal(applyRecordPayment(state, { ...basePayload, partyId: 'b2' }, makeId).ok, false)
  assert.equal(
    applyRecordPayment(state, { ...basePayload, transactionId: 'does-not-exist' }, makeId).ok,
    false
  )
})

test('Atomic optional initial payment works for both bills and purchases and rejects overpayment', () => {
  const makeId = createIdMaker('init')
  const state = createBaseState()

  // Rejected bill initial payment leaves state untouched
  const badBill = applyRecordBill(
    state,
    {
      buyerId: 'b1',
      date: '2026-12-01',
      invoiceNo: 'INV-BAD',
      items: [{ variantId: 'v1', qty: 1, price: 1000 }],
      initialPayment: { amount: 1500, method: 'Cash', date: '2026-12-01' },
    },
    makeId
  )
  assert.equal(badBill.ok, false)
  assert.equal(badBill.state.bills.length, 0)
  assert.equal(badBill.state.payments.length, 0)
  assert.equal(badBill.state.variants.find((v) => v.id === 'v1').stock, 20)

  // Valid bill with partial initial payment
  const okBill = applyRecordBill(
    state,
    {
      buyerId: 'b1',
      date: '2026-12-01',
      invoiceNo: 'INV-OK',
      items: [{ variantId: 'v1', qty: 2, price: 1000 }],
      initialPayment: { amount: 750, method: 'UPI', date: '2026-12-01' },
    },
    makeId
  )
  assert.equal(okBill.ok, true)
  assert.equal(okBill.payment.amount, 750)
  assert.equal(okBill.state.payments.length, 1)
  assert.equal(
    getTransactionBalance(okBill.state, 'bill', okBill.bill.id).balanceDue,
    1250
  )

  // Rejected purchase initial payment leaves state untouched
  const badPur = applyRecordPurchase(
    okBill.state,
    {
      supplierId: 's1',
      variantId: 'v2',
      cost: 500,
      qty: 2,
      date: '2026-12-01',
      initialPayment: { amount: 1001, method: 'Cheque', date: '2026-12-01' },
    },
    makeId
  )
  assert.equal(badPur.ok, false)
  assert.equal(badPur.state.purchases.length, 0)

  // Valid purchase with full initial payment
  const okPur = applyRecordPurchase(
    okBill.state,
    {
      supplierId: 's1',
      variantId: 'v2',
      cost: 500,
      qty: 2,
      date: '2026-12-01',
      initialPayment: { amount: 1000, method: 'Bank Transfer', date: '2026-12-01' },
    },
    makeId
  )
  assert.equal(okPur.ok, true)
  assert.equal(okPur.payment.amount, 1000)
  assert.equal(
    getTransactionBalance(okPur.state, 'purchase', okPur.purchase.id).statusLabel,
    'Paid'
  )
})

test('resolveLineItemInfo handles deleted variant or deleted product gracefully', () => {
  const state = createBaseState()
  const missing = resolveLineItemInfo(state, 'deleted-variant')
  assert.equal(missing.exists, false)
  assert.equal(missing.productName, 'Unavailable product')

  const orphanState = {
    ...state,
    products: state.products.filter((p) => p.id !== 'p1'),
  }
  const orphan = resolveLineItemInfo(orphanState, 'v1')
  assert.equal(orphan.exists, false)
  assert.equal(orphan.productName, 'Unavailable product')
  assert.equal(orphan.brand, 'Bosch')
})

test('Deletion and undo safeguards protect financial history while permitting clean undos', () => {
  const makeId = createIdMaker('safe')
  let state = createBaseState()

  // Empty parties can be removed
  assert.equal(applyRemoveBuyer(state, 'b2').ok, true)
  assert.equal(applyRemoveSupplier(state, 's2').ok, true)

  // Create bill and purchase without payments
  const billRes = applyRecordBill(
    state,
    {
      buyerId: 'b1',
      date: '2026-12-01',
      invoiceNo: 'INV-S1',
      items: [
        { variantId: 'v1', qty: 1, price: 1000 },
        { variantId: 'v2', qty: 1, price: 500 },
      ],
    },
    makeId
  )
  state = billRes.state
  const purRes = applyRecordPurchase(
    state,
    {
      supplierId: 's1',
      variantId: 'v1',
      cost: 400,
      qty: 5,
      date: '2026-12-01',
    },
    makeId
  )
  state = purRes.state

  // Parties with transactions cannot be removed
  assert.equal(applyRemoveBuyer(state, 'b1').ok, false)
  assert.equal(applyRemoveSupplier(state, 's1').ok, false)

  // Undo succeeds when no payments or opening settled amount exist
  const cleanUndoPur = applyUndoPurchase(state, purRes.purchase.id)
  assert.equal(cleanUndoPur.ok, true)
  assert.equal(cleanUndoPur.state.purchases.length, 0)

  const cleanUndoBill = applyUndoBill(state, billRes.bill.id)
  assert.equal(cleanUndoBill.ok, true)
  assert.equal(cleanUndoBill.state.bills.length, 0)
  assert.equal(cleanUndoBill.state.sales.length, 0)

  // Record payments and verify undo is blocked for purchase, bill, AND bill line item
  state = applyRecordPayment(
    state,
    {
      partyType: 'supplier',
      partyId: 's1',
      transactionType: 'purchase',
      transactionId: purRes.purchase.id,
      amount: 100,
      method: 'Cash',
      date: '2026-12-02',
    },
    makeId
  ).state
  state = applyRecordPayment(
    state,
    {
      partyType: 'buyer',
      partyId: 'b1',
      transactionType: 'bill',
      transactionId: billRes.bill.id,
      amount: 200,
      method: 'UPI',
      date: '2026-12-02',
    },
    makeId
  ).state

  assert.equal(applyUndoPurchase(state, purRes.purchase.id).ok, false)
  assert.equal(applyUndoBill(state, billRes.bill.id).ok, false)
  const billLineSale = state.sales.find((s) => s.billId === billRes.bill.id)
  assert.equal(applyUndoSale(state, billLineSale.id).ok, false)

  // Supplier ledger helper also omits deleted-variant errors
  const supplierEntries = buildSupplierLedgerEntries(
    { ...state, variants: [] },
    's1'
  )
  assert.equal(supplierEntries.length, 1)
  assert.equal(supplierEntries[0].partInfo.productName, 'Unavailable product')
})

test('Per-item and bill-level discounts compute, validate, persist to ledger, and survive undoSale', () => {
  const makeId = createIdMaker('disc')
  let state = createBaseState()

  // Percent and flat line discounts
  const pctLine = calculateLineDiscount(2, 1000, 'percent', 10)
  assert.equal(pctLine.ok, true)
  assert.equal(pctLine.discountAmount, 200)
  assert.equal(pctLine.netAmount, 1800)
  assert.equal(pctLine.effectiveUnitPrice, 900)

  assert.equal(calculateLineDiscount(1, 500, 'amount', 600).ok, false)
  assert.equal(calculateLineDiscount(1, 500, 'percent', 120).ok, false)
  assert.equal(calculateLineDiscount(1, 500, 'amount', -5).ok, false)

  // Combined item + bill discount
  const pricing = calculateBillPricing(
    [
      { variantId: 'v1', qty: 2, price: 1000, discountType: 'percent', discountValue: 10 }, // 2000 - 200 = 1800
      { variantId: 'v2', qty: 1, price: 1200, discountType: 'amount', discountValue: 200 }, // 1200 - 200 = 1000
    ],
    { type: 'amount', value: 300 }
  )
  assert.equal(pricing.ok, true)
  assert.equal(pricing.subtotalAmount, 3200)
  assert.equal(pricing.itemDiscountTotal, 400)
  assert.equal(pricing.afterItemDiscountAmount, 2800)
  assert.equal(pricing.billDiscountAmount, 300)
  assert.equal(pricing.totalDiscountAmount, 700)
  assert.equal(pricing.totalAmount, 2500)

  // Initial payment exceeding DISCOUNTED final total is rejected
  const overPay = applyRecordBill(
    state,
    {
      buyerId: 'b1',
      date: '2026-12-20',
      invoiceNo: 'INV-D1',
      items: [
        { variantId: 'v1', qty: 2, price: 1000, discountType: 'percent', discountValue: 10 },
        { variantId: 'v2', qty: 1, price: 1200, discountType: 'amount', discountValue: 200 },
      ],
      billDiscount: { type: 'amount', value: 300 },
      initialPayment: { amount: 2600, method: 'Cash', date: '2026-12-20' },
    },
    makeId
  )
  assert.equal(overPay.ok, false)

  // Valid discounted bill with full payment = ₹2,500
  const okBill = applyRecordBill(
    state,
    {
      buyerId: 'b1',
      date: '2026-12-20',
      invoiceNo: 'INV-D2',
      items: [
        { variantId: 'v1', qty: 2, price: 1000, discountType: 'percent', discountValue: 10 },
        { variantId: 'v2', qty: 1, price: 1200, discountType: 'amount', discountValue: 200 },
      ],
      billDiscount: { type: 'amount', value: 300 },
      initialPayment: { amount: 2500, method: 'UPI', date: '2026-12-20' },
    },
    makeId
  )
  assert.equal(okBill.ok, true)
  assert.equal(okBill.bill.totalAmount, 2500)
  assert.equal(okBill.payment.amount, 2500)
  assert.equal(
    getTransactionBalance(okBill.state, 'bill', okBill.bill.id).statusLabel,
    'Paid'
  )

  const entries = buildBuyerLedgerEntries(okBill.state, 'b1')
  assert.equal(entries[0].subtotalAmount, 3200)
  assert.equal(entries[0].itemDiscountTotal, 400)
  assert.equal(entries[0].billDiscountAmount, 300)
  assert.equal(entries[0].totalAmount, 2500)

  // Unpaid discounted bill: undoing one line recomputes remaining bill accurately
  const unpaidBill = applyRecordBill(
    state,
    {
      buyerId: 'b1',
      date: '2026-12-21',
      invoiceNo: 'INV-D3',
      items: [
        { variantId: 'v1', qty: 2, price: 1000, discountType: 'percent', discountValue: 10 }, // net 1800
        { variantId: 'v2', qty: 1, price: 1200, discountType: 'amount', discountValue: 200 }, // net 1000
      ],
      billDiscount: { type: 'amount', value: 300 },
    },
    makeId
  )
  assert.equal(unpaidBill.ok, true)
  const v2Sale = unpaidBill.state.sales.find(
    (s) => s.billId === unpaidBill.bill.id && s.variantId === 'v2'
  )
  const afterUndo = applyUndoSale(unpaidBill.state, v2Sale.id)
  assert.equal(afterUndo.ok, true)
  const updatedBill = afterUndo.state.bills.find((b) => b.id === unpaidBill.bill.id)
  assert.equal(updatedBill.subtotalAmount, 2000)
  assert.equal(updatedBill.itemDiscountTotal, 200)
  assert.equal(updatedBill.billDiscountAmount, 300)
  assert.equal(updatedBill.totalAmount, 1500)

  // Selected supplier cost basis persists on bill item and linked sale record
  const costBill = applyRecordBill(
    state,
    {
      buyerId: 'b1',
      date: '2026-12-22',
      invoiceNo: 'INV-COST1',
      items: [
        {
          variantId: 'v1',
          qty: 2,
          price: 900,
          costBasisSupplierId: 's1',
          costBasisUnitCost: 650,
        },
      ],
    },
    makeId
  )
  assert.equal(costBill.ok, true)
  assert.equal(costBill.bill.items[0].costBasisSupplierId, 's1')
  assert.equal(costBill.bill.items[0].costBasisUnitCost, 650)
  const costSale = costBill.state.sales.find((s) => s.billId === costBill.bill.id)
  assert.equal(costSale.costBasisSupplierId, 's1')
  assert.equal(costSale.costBasisUnitCost, 650)
})

test('Same part from two different suppliers can be billed on separate lines in one bill', () => {
  const makeId = createIdMaker('split')
  let state = createBaseState()
  // Ensure two suppliers exist
  state.suppliers = [
    { id: 's1', name: 'Metro Auto Distributors', contact: '9876543210' },
    { id: 's2', name: 'Apex Spares', contact: '9000011111' },
  ]
  state.variants = state.variants.map((v) =>
    v.id === 'v1' ? { ...v, stock: 15 } : v
  )

  const splitBill = applyRecordBill(
    state,
    {
      buyerId: 'b1',
      date: '2026-12-29',
      invoiceNo: 'INV-SPLIT-1',
      items: [
        {
          variantId: 'v1',
          qty: 10,
          price: 800,
          costBasisSupplierId: 's1',
          costBasisUnitCost: 600,
        },
        {
          variantId: 'v1',
          qty: 1,
          price: 820,
          costBasisSupplierId: 's2',
          costBasisUnitCost: 650,
        },
      ],
    },
    makeId
  )
  assert.equal(splitBill.ok, true)
  state = splitBill.state

  // Combined 11 units deducted from v1 (15 - 11 = 4)
  assert.equal(state.variants.find((v) => v.id === 'v1').stock, 4)
  assert.equal(splitBill.bill.items.length, 2)
  assert.equal(splitBill.bill.totalUnits, 11)
  assert.equal(splitBill.bill.totalAmount, 8820)

  // Two distinct sale records created with their own supplier cost basis
  const billSales = state.sales.filter((s) => s.billId === splitBill.bill.id)
  assert.equal(billSales.length, 2)
  assert.equal(billSales[0].costBasisSupplierId, 's1')
  assert.equal(billSales[0].qty, 10)
  assert.equal(billSales[1].costBasisSupplierId, 's2')
  assert.equal(billSales[1].qty, 1)

  // Buyer ledger preserves both lines and resolves supplier names without duplicating bills
  const entries = buildBuyerLedgerEntries(state, 'b1')
  assert.equal(entries.length, 1)
  assert.equal(entries[0].lineItems.length, 2)
  assert.equal(entries[0].lineItems[0].costBasisSupplierName, 'Metro Auto Distributors')
  assert.equal(entries[0].lineItems[1].costBasisSupplierName, 'Apex Spares')

  // Undoing one split line preserves costBasisSupplierId & unit cost on the remaining line
  const afterUndoOne = applyUndoSale(state, billSales[1].id)
  assert.equal(afterUndoOne.ok, true)
  assert.equal(afterUndoOne.state.variants.find((v) => v.id === 'v1').stock, 5)
  const rebuiltBill = afterUndoOne.state.bills.find((b) => b.id === splitBill.bill.id)
  assert.equal(rebuiltBill.items.length, 1)
  assert.equal(rebuiltBill.items[0].costBasisSupplierId, 's1')
  assert.equal(rebuiltBill.items[0].costBasisUnitCost, 600)
  assert.equal(rebuiltBill.totalAmount, 8000)

  // Undoing the full original split bill restores all 11 units back to 15
  const afterUndoAll = applyUndoBill(state, splitBill.bill.id)
  assert.equal(afterUndoAll.ok, true)
  assert.equal(afterUndoAll.state.variants.find((v) => v.id === 'v1').stock, 15)
})

