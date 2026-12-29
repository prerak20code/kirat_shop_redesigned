import { useCallback, useEffect, useRef, useState } from 'react'
import { loadState, saveState, emptyState } from '../services/dataService'
import { uid } from '../lib/ids'
import { todayStr } from '../lib/format'
import {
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
  getTransactionBalance,
  getTransactionPayments,
} from '../lib/ledger'

// One hook, one source of truth. Every page reads `data` and calls one of
// the action functions below to change it — nothing mutates state directly.
// Generates IDs during synchronous preview and replays the exact same IDs
// inside the functional state updater so returned records match stored state.
function createIdBatch() {
  const ids = []
  return {
    capture: () => {
      const id = uid()
      ids.push(id)
      return id
    },
    makeReplayer: () => {
      let i = 0
      return () => (i < ids.length ? ids[i++] : uid())
    },
  }
}

export function useShopData() {
  const [data, setData] = useState(emptyState)
  const dataRef = useRef(data)
  dataRef.current = data
  const [saveStatus, setSaveStatus] = useState('loading') // loading | ready | saving | saved | err
  const saveTimer = useRef(null)
  const loaded = useRef(false)

  useEffect(() => {
    let cancelled = false
    loadState()
      .then((s) => {
        if (cancelled) return
        dataRef.current = s
        setData(s)
        loaded.current = true
        setSaveStatus('ready')
      })
      .catch((error) => {
        console.error('useShopData could not load the workspace', error)
        if (cancelled) return
        loaded.current = true
        setSaveStatus('err')
      })
    return () => {
      cancelled = true
      clearTimeout(saveTimer.current)
    }
  }, [])

  // Debounced save whenever data changes, after the initial load completes.
  useEffect(() => {
    if (!loaded.current) return
    setSaveStatus('saving')
    clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(async () => {
      try {
        const ok = await saveState(data)
        setSaveStatus(ok ? 'saved' : 'err')
      } catch (error) {
        console.error('useShopData could not save the workspace', error)
        setSaveStatus('err')
      }
    }, 200)
    return () => clearTimeout(saveTimer.current)
  }, [data])

  const addProduct = useCallback((name, category) => {
    if (!name.trim()) return null
    const id = uid()
    setData((d) => ({
      ...d,
      products: [...d.products, { id, name: name.trim(), category: (category || '').trim() }],
    }))
    return id
  }, [])

  const addVariant = useCallback((productId, fields) => {
    if (!productId) return null
    const id = uid()
    setData((d) => ({
      ...d,
      variants: [
        ...d.variants,
        {
          id,
          productId,
          brand: (fields.brand || '').trim(),
          vehicle: (fields.vehicle || '').trim(),
          partNo: (fields.partNo || '').trim(),
          barcode: (fields.barcode || '').trim(),
          stock: parseInt(fields.stock, 10) || 0,
          minStock: parseInt(fields.minStock, 10) || 0,
        },
      ],
    }))
    return id
  }, [])

  const addProductWithVariant = useCallback((fields) => {
    const newProductId = fields.productId || uid()
    const newVariantId = uid()
    setData((d) => {
      const nextProducts = fields.productId
        ? d.products
        : [
            ...d.products,
            {
              id: newProductId,
              name: (fields.newProductName || '').trim(),
              category: (fields.newProductCategory || '').trim(),
            },
          ]
      return {
        ...d,
        products: nextProducts,
        variants: [
          ...d.variants,
          {
            id: newVariantId,
            productId: newProductId,
            brand: (fields.brand || '').trim(),
            vehicle: (fields.vehicle || '').trim(),
            partNo: (fields.partNo || '').trim(),
            barcode: (fields.barcode || '').trim(),
            stock: parseInt(fields.stock, 10) || 0,
            minStock: parseInt(fields.minStock, 10) || 0,
          },
        ],
      }
    })
    return { productId: newProductId, variantId: newVariantId }
  }, [])

  const updateVariantBarcode = useCallback((variantId, barcode) => {
    if (!variantId) return
    const clean = String(barcode || '').trim()
    setData((d) => ({
      ...d,
      variants: d.variants.map((v) =>
        v.id === variantId ? { ...v, barcode: clean } : v
      ),
    }))
  }, [])

  const removeVariant = useCallback((variantId) => {
    setData((d) => ({ ...d, variants: d.variants.filter((v) => v.id !== variantId) }))
  }, [])

  const addSupplier = useCallback((name, contact) => {
    if (!name.trim()) return null
    const id = uid()
    setData((d) => ({
      ...d,
      suppliers: [...d.suppliers, { id, name: name.trim(), contact: (contact || '').trim() }],
    }))
    return id
  }, [])

  const removeSupplier = useCallback((supplierId) => {
    const check = applyRemoveSupplier(dataRef.current, supplierId)
    if (!check.ok) return { ok: false, error: check.error }
    setData((d) => {
      const res = applyRemoveSupplier(d, supplierId)
      return res.ok ? res.state : d
    })
    return { ok: true }
  }, [])

  const addBuyer = useCallback((name, contact) => {
    if (!name.trim()) return null
    const id = uid()
    setData((d) => ({
      ...d,
      buyers: [...d.buyers, { id, name: name.trim(), contact: (contact || '').trim() }],
    }))
    return id
  }, [])

  const removeBuyer = useCallback((buyerId) => {
    const check = applyRemoveBuyer(dataRef.current, buyerId)
    if (!check.ok) return { ok: false, error: check.error }
    setData((d) => {
      const res = applyRemoveBuyer(d, buyerId)
      return res.ok ? res.state : d
    })
    return { ok: true }
  }, [])

  const recordPurchase = useCallback(
    ({ supplierId, variantId, cost, qty, date, initialPayment = null }) => {
      const payload = {
        supplierId,
        variantId,
        cost,
        qty,
        date: date || todayStr(),
        initialPayment,
      }
      const idBatch = createIdBatch()
      const preview = applyRecordPurchase(dataRef.current, payload, idBatch.capture)
      if (!preview.ok) return preview
      setData((d) => {
        const res = applyRecordPurchase(d, payload, idBatch.makeReplayer())
        return res.ok ? res.state : d
      })
      return { ok: true, purchase: preview.purchase, payment: preview.payment }
    },
    []
  )

  const recordPurchasesBatch = useCallback(({ supplierId, date, items }) => {
    if (!supplierId || !Array.isArray(items) || items.length === 0) return
    const purchaseDate = date || todayStr()
    setData((d) => {
      const qtyByVariant = new Map()
      const newPurchases = items.map((item) => {
        qtyByVariant.set(
          item.variantId,
          (qtyByVariant.get(item.variantId) || 0) + item.qty
        )
        return {
          id: uid(),
          supplierId,
          variantId: item.variantId,
          cost: item.cost,
          qty: item.qty,
          date: purchaseDate,
          paymentTrackingStatus: TRACKING_STATUS.TRACKED,
          openingPaidAmount: 0,
        }
      })
      return {
        ...d,
        purchases: [...d.purchases, ...newPurchases],
        variants: d.variants.map((v) =>
          qtyByVariant.has(v.id)
            ? { ...v, stock: v.stock + qtyByVariant.get(v.id) }
            : v
        ),
      }
    })
  }, [])

  const undoPurchase = useCallback((purchaseId) => {
    const check = applyUndoPurchase(dataRef.current, purchaseId)
    if (!check.ok) return { ok: false, error: check.error }
    setData((d) => {
      const res = applyUndoPurchase(d, purchaseId)
      return res.ok ? res.state : d
    })
    return { ok: true }
  }, [])

  const recordSale = useCallback(({ buyerId, variantId, price, qty, date }) => {
    if (!buyerId || !variantId) return
    setData((d) => ({
      ...d,
      sales: [
        ...d.sales,
        {
          id: uid(),
          buyerId,
          variantId,
          price,
          qty,
          date: date || todayStr(),
          paymentTrackingStatus: TRACKING_STATUS.TRACKED,
          openingPaidAmount: 0,
        },
      ],
      variants: d.variants.map((v) => (v.id === variantId ? { ...v, stock: v.stock - qty } : v)),
    }))
  }, [])

  const recordBill = useCallback(
    ({ buyerId, date, invoiceNo, items, billDiscount = null, initialPayment = null }) => {
      const payload = {
        buyerId,
        date: date || todayStr(),
        invoiceNo,
        items,
        billDiscount,
        initialPayment,
      }
      const idBatch = createIdBatch()
      const preview = applyRecordBill(dataRef.current, payload, idBatch.capture)
      if (!preview.ok) return { ok: false, error: preview.error, bill: null }
      setData((d) => {
        const res = applyRecordBill(d, payload, idBatch.makeReplayer())
        return res.ok ? res.state : d
      })
      return { ok: true, bill: preview.bill, payment: preview.payment }
    },
    []
  )

  const undoBill = useCallback((billId) => {
    const check = applyUndoBill(dataRef.current, billId)
    if (!check.ok) return { ok: false, error: check.error }
    setData((d) => {
      const res = applyUndoBill(d, billId)
      return res.ok ? res.state : d
    })
    return { ok: true }
  }, [])

  const undoSale = useCallback((saleId) => {
    const check = applyUndoSale(dataRef.current, saleId)
    if (!check.ok) return { ok: false, error: check.error }
    setData((d) => {
      const res = applyUndoSale(d, saleId)
      return res.ok ? res.state : d
    })
    return { ok: true }
  }, [])

  const recordPayment = useCallback((payload) => {
    const idBatch = createIdBatch()
    const check = applyRecordPayment(dataRef.current, payload, idBatch.capture)
    if (!check.ok) return { ok: false, error: check.error }
    setData((d) => {
      const res = applyRecordPayment(d, payload, idBatch.makeReplayer())
      return res.ok ? res.state : d
    })
    return { ok: true, payment: check.payment, balance: check.balance }
  }, [])

  const initializeLegacyPaymentTracking = useCallback((payload) => {
    const check = applyInitializeLegacyTracking(dataRef.current, payload)
    if (!check.ok) return { ok: false, error: check.error }
    setData((d) => {
      const res = applyInitializeLegacyTracking(d, payload)
      return res.ok ? res.state : d
    })
    return { ok: true, balance: check.balance }
  }, [])

  return {
    data,
    saveStatus,
    actions: {
      addProduct,
      addVariant,
      addProductWithVariant,
      updateVariantBarcode,
      removeVariant,
      addSupplier,
      removeSupplier,
      addBuyer,
      removeBuyer,
      recordPurchase,
      recordPurchasesBatch,
      undoPurchase,
      recordSale,
      recordBill,
      undoBill,
      undoSale,
      recordPayment,
      initializeLegacyPaymentTracking,
      getTransactionPayments: (transactionType, transactionId) =>
        getTransactionPayments(dataRef.current, transactionType, transactionId),
      getTransactionBalance: (transactionType, transactionId) =>
        getTransactionBalance(dataRef.current, transactionType, transactionId),
    },
  }
}
