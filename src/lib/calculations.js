// Pure helper functions that derive information from the shop data.
// Kept separate from components so they're easy to unit test later,
// and easy to reuse once similar aggregation happens on a backend.

export function variantLabel(state, variant) {
  const product = state.products.find((p) => p.id === variant.productId)
  const bits = [product ? product.name : '—', variant.brand, variant.vehicle].filter(Boolean)
  return bits.join(' · ')
}

export function lastPurchaseFor(state, variantId, supplierId) {
  const list = state.purchases.filter(
    (p) => p.variantId === variantId && (!supplierId || p.supplierId === supplierId)
  )
  if (!list.length) return null
  // The arrays are append-only in this UI, so for same-day entries the later
  // array position is the most recently recorded transaction.
  return list.map((entry, index) => ({ entry, index }))
    .sort((a, b) => b.entry.date.localeCompare(a.entry.date) || b.index - a.index)[0].entry
}

export function lastSaleFor(state, variantId, buyerId) {
  const list = state.sales.filter(
    (s) => s.variantId === variantId && (!buyerId || s.buyerId === buyerId)
  )
  if (!list.length) return null
  return list.map((entry, index) => ({ entry, index }))
    .sort((a, b) => b.entry.date.localeCompare(a.entry.date) || b.index - a.index)[0].entry
}

export function stockStatus(variant) {
  if (variant.stock <= 0) return 'danger'
  if (variant.stock <= variant.minStock) return 'warn'
  return 'good'
}

export function inventoryStats(state) {
  const total = state.variants.length
  const low = state.variants.filter((v) => v.stock > 0 && v.stock <= v.minStock).length
  const out = state.variants.filter((v) => v.stock <= 0).length
  return { total, low, out }
}

export function supplierAvgCost(state, supplierId) {
  const list = state.purchases.filter((p) => p.supplierId === supplierId && Number(p.qty) > 0)
  if (!list.length) return null
  const units = list.reduce((sum, p) => sum + Number(p.qty), 0)
  if (!units) return null
  return list.reduce((sum, p) => sum + (Number(p.cost) || 0) * Number(p.qty), 0) / units
}

export function buyerAvgPrice(state, buyerId) {
  const list = state.sales.filter((s) => s.buyerId === buyerId && Number(s.qty) > 0)
  if (!list.length) return null
  const units = list.reduce((sum, s) => sum + Number(s.qty), 0)
  if (!units) return null
  return list.reduce((sum, s) => sum + (Number(s.price) || 0) * Number(s.qty), 0) / units
}

/**
 * Compute weighted average purchase cost for a variant across all recorded
 * purchases, plus a per-supplier breakdown sorted by most recent purchase.
 */
export function variantPurchaseCostInfo(state, variantId) {
  const purchases = Array.isArray(state?.purchases) ? state.purchases : []
  const suppliersList = Array.isArray(state?.suppliers) ? state.suppliers : []
  const supplierNameById = new Map(suppliersList.map((s) => [s.id, s.name]))

  const matched = []
  purchases.forEach((p, index) => {
    if (!p || p.variantId !== variantId) return
    const qty = Number(p.qty)
    const cost = Number(p.cost)
    if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(cost) || cost < 0) return
    matched.push({ p, index, qty, cost })
  })

  if (matched.length === 0) {
    return {
      hasHistory: false,
      avgCost: null,
      lastCost: null,
      lastDate: '',
      totalUnits: 0,
      supplierCount: 0,
      suppliers: [],
    }
  }

  let totalUnits = 0
  let totalValue = 0
  const bySupplier = new Map()

  const sortedDesc = matched
    .slice()
    .sort((a, b) => String(b.p.date || '').localeCompare(String(a.p.date || '')) || b.index - a.index)

  for (const entry of sortedDesc) {
    totalUnits += entry.qty
    totalValue += entry.cost * entry.qty
    const sid = entry.p.supplierId || '__unknown__'
    let group = bySupplier.get(sid)
    if (!group) {
      group = {
        supplierId: entry.p.supplierId || '',
        supplierName: supplierNameById.get(entry.p.supplierId) || 'Unknown supplier',
        totalUnits: 0,
        totalValue: 0,
        lastCost: entry.cost,
        lastDate: entry.p.date || '',
        minCost: entry.cost,
        maxCost: entry.cost,
        purchaseCount: 0,
      }
      bySupplier.set(sid, group)
    }
    group.totalUnits += entry.qty
    group.totalValue += entry.cost * entry.qty
    group.minCost = Math.min(group.minCost, entry.cost)
    group.maxCost = Math.max(group.maxCost, entry.cost)
    group.purchaseCount += 1
  }

  const suppliers = Array.from(bySupplier.values()).map((g) => ({
    supplierId: g.supplierId,
    supplierName: g.supplierName,
    totalUnits: g.totalUnits,
    avgCost: Math.round((g.totalValue / g.totalUnits) * 100) / 100,
    lastCost: Math.round(g.lastCost * 100) / 100,
    lastDate: g.lastDate,
    minCost: Math.round(g.minCost * 100) / 100,
    maxCost: Math.round(g.maxCost * 100) / 100,
    purchaseCount: g.purchaseCount,
  }))

  return {
    hasHistory: true,
    avgCost: Math.round((totalValue / totalUnits) * 100) / 100,
    lastCost: Math.round(sortedDesc[0].cost * 100) / 100,
    lastDate: sortedDesc[0].p.date || '',
    totalUnits,
    supplierCount: suppliers.length,
    suppliers,
  }
}

/**
 * Estimate remaining stock per supplier for a variant by first deducting sales
 * explicitly tagged with costBasisSupplierId, then allocating untagged sales
 * oldest-first (FIFO), and reconciling cleanly with variant.stock.
 */
export function variantSupplierStockBreakdown(state, variantId) {
  const variant = (Array.isArray(state?.variants) ? state.variants : []).find(
    (v) => v.id === variantId
  )
  const shelfStock = Math.max(0, Number(variant?.stock) || 0)
  const minStock = Math.max(0, Number(variant?.minStock) || 0)
  const purchases = Array.isArray(state?.purchases) ? state.purchases : []
  const sales = Array.isArray(state?.sales) ? state.sales : []
  const suppliersList = Array.isArray(state?.suppliers) ? state.suppliers : []
  const supplierNameById = new Map(suppliersList.map((s) => [s.id, s.name]))

  const lots = []
  const supplierMeta = new Map()

  purchases.forEach((p, index) => {
    if (!p || p.variantId !== variantId) return
    const qty = Math.max(0, Number(p.qty) || 0)
    const cost = Number(p.cost)
    if (qty <= 0 || !Number.isFinite(cost) || cost < 0) return
    const supplierId = p.supplierId || ''
    lots.push({
      supplierId,
      date: p.date || '',
      index,
      cost,
      qty,
      remaining: qty,
    })
  })

  if (lots.length === 0) {
    return {
      hasPurchases: false,
      shelfStock,
      openingStockUnits: shelfStock,
      outOfStockSupplierCount: 0,
      suppliers: [],
    }
  }

  // Sort oldest-first for FIFO allocation
  lots.sort(
    (a, b) => String(a.date).localeCompare(String(b.date)) || a.index - b.index
  )

  for (const lot of lots) {
    const key = lot.supplierId || '__unknown__'
    let meta = supplierMeta.get(key)
    if (!meta) {
      meta = {
        supplierId: lot.supplierId,
        supplierName: supplierNameById.get(lot.supplierId) || 'Unknown supplier',
        purchasedUnits: 0,
        soldUnits: 0,
        totalValue: 0,
        lastCost: lot.cost,
        lastDate: lot.date,
        lastIndex: lot.index,
      }
      supplierMeta.set(key, meta)
    }
    meta.purchasedUnits += lot.qty
    meta.totalValue += lot.cost * lot.qty
    if (
      String(lot.date).localeCompare(String(meta.lastDate)) > 0 ||
      (lot.date === meta.lastDate && lot.index >= meta.lastIndex)
    ) {
      meta.lastCost = lot.cost
      meta.lastDate = lot.date
      meta.lastIndex = lot.index
    }
  }

  const taggedSales = []
  const untaggedSales = []
  sales.forEach((s, index) => {
    if (!s || s.variantId !== variantId) return
    const qty = Math.max(0, Number(s.qty) || 0)
    if (qty <= 0) return
    if (s.costBasisSupplierId) {
      taggedSales.push({ supplierId: s.costBasisSupplierId, qty, date: s.date || '', index })
    } else {
      untaggedSales.push({ qty, date: s.date || '', index })
    }
  })

  // Step 1: Deduct explicitly tagged sales from that supplier's oldest lots first
  let overflowTagged = 0
  for (const ts of taggedSales) {
    let need = ts.qty
    for (const lot of lots) {
      if (need <= 0) break
      if (lot.supplierId !== ts.supplierId || lot.remaining <= 0) continue
      const take = Math.min(lot.remaining, need)
      lot.remaining -= take
      need -= take
      const meta = supplierMeta.get(lot.supplierId || '__unknown__')
      if (meta) meta.soldUnits += take
    }
    if (need > 0) overflowTagged += need
  }

  // Step 2: Deduct untagged sales (and any tagged overflow) oldest-first (FIFO)
  let remainingUntagged =
    untaggedSales.reduce((sum, s) => sum + s.qty, 0) + overflowTagged
  for (const lot of lots) {
    if (remainingUntagged <= 0) break
    if (lot.remaining <= 0) continue
    const take = Math.min(lot.remaining, remainingUntagged)
    lot.remaining -= take
    remainingUntagged -= take
    const meta = supplierMeta.get(lot.supplierId || '__unknown__')
    if (meta) meta.soldUnits += take
  }

  // Step 3: Reconcile cleanly against actual shelfStock
  const totalLotRemaining = lots.reduce((sum, l) => sum + l.remaining, 0)
  if (shelfStock === 0) {
    for (const lot of lots) lot.remaining = 0
  } else if (totalLotRemaining > shelfStock) {
    let excess = totalLotRemaining - shelfStock
    for (const lot of lots) {
      if (excess <= 0) break
      if (lot.remaining <= 0) continue
      const trim = Math.min(lot.remaining, excess)
      lot.remaining -= trim
      excess -= trim
    }
  }

  const remainingByKey = new Map()
  let totalAttributedRemaining = 0
  for (const lot of lots) {
    const key = lot.supplierId || '__unknown__'
    remainingByKey.set(key, (remainingByKey.get(key) || 0) + lot.remaining)
    totalAttributedRemaining += lot.remaining
  }

  const suppliers = Array.from(supplierMeta.entries())
    .map(([key, meta]) => {
      const remainingUnits = remainingByKey.get(key) || 0
      const status =
        remainingUnits <= 0
          ? 'danger'
          : minStock > 0 && remainingUnits <= minStock
            ? 'warn'
            : 'good'
      return {
        supplierId: meta.supplierId,
        supplierName: meta.supplierName,
        purchasedUnits: meta.purchasedUnits,
        soldUnits: meta.soldUnits,
        remainingUnits,
        lastCost: Math.round(meta.lastCost * 100) / 100,
        avgCost: Math.round((meta.totalValue / meta.purchasedUnits) * 100) / 100,
        lastDate: meta.lastDate,
        lastIndex: meta.lastIndex,
        status,
      }
    })
    .sort(
      (a, b) =>
        String(b.lastDate).localeCompare(String(a.lastDate)) ||
        b.lastIndex - a.lastIndex
    )
    .map(({ lastIndex, ...rest }) => rest)

  const outOfStockSupplierCount = suppliers.filter(
    (s) => s.remainingUnits <= 0
  ).length

  return {
    hasPurchases: true,
    shelfStock,
    openingStockUnits: Math.max(0, shelfStock - totalAttributedRemaining),
    outOfStockSupplierCount,
    suppliers,
  }
}

export function normalizeScanCode(raw) {
  return String(raw || '').trim()
}

function compactCode(raw) {
  return String(raw || '').replace(/[\s-]+/g, '').toLowerCase()
}

const CODABAR_GUARDED_RE = /^[a-d]([0-9\-$:/.+]{3,})[a-d]$/
const CODABAR_BODY_RE = /^[0-9\-$:/.+]{3,}$/

function stripCodabarCompact(compact) {
  const m = compact.match(CODABAR_GUARDED_RE)
  return m ? m[1] : null
}

function getUpcEanAlternate(compact) {
  if (!/^\d{12,13}$/.test(compact)) return ''
  if (compact.length === 12) return `0${compact}`
  return compact.startsWith('0') ? compact.slice(1) : ''
}

function fieldMatchesNormalizedCode(storedRaw, { lower, compact, upcAlt, codabarCore, inputHasCodabarGuards }) {
  if (!storedRaw) return false
  const storedTrimmed = String(storedRaw).trim()
  if (!storedTrimmed) return false
  if (storedTrimmed.toLowerCase() === lower) return true

  const storedCompact = compactCode(storedTrimmed)
  if (!storedCompact) return false
  if (storedCompact === compact) return true

  if (upcAlt && storedCompact === upcAlt) return true

  if (codabarCore) {
    const storedCore = stripCodabarCompact(storedCompact)
    if (storedCore && storedCore === codabarCore) return true
    if (inputHasCodabarGuards && storedCompact === codabarCore) return true
    if (!inputHasCodabarGuards && storedCore && storedCore === compact) return true
  }

  return false
}

function buildCodeMatchers(rawCode) {
  const code = normalizeScanCode(rawCode)
  if (!code) return null
  const lower = code.toLowerCase()
  const compact = compactCode(code)
  if (!compact) return null
  const upcAlt = getUpcEanAlternate(compact)
  const strippedInput = stripCodabarCompact(compact)
  const inputHasCodabarGuards = Boolean(strippedInput)
  const codabarCore = strippedInput || (CODABAR_BODY_RE.test(compact) ? compact : null)
  return { code, lower, compact, upcAlt, codabarCore, inputHasCodabarGuards }
}

/**
 * Return ALL variants whose barcode or part number matches the scanned/entered code,
 * preserving case-insensitive, space/hyphen-normalized, UPC-A/EAN-13, and Codabar
 * guard-letter equivalence. Never collapses ambiguous matches into the first variant.
 */
export function findVariantsByCode(state, rawCode) {
  const matchers = buildCodeMatchers(rawCode)
  if (!matchers || !Array.isArray(state?.variants)) return []

  const seen = new Set()
  const matches = []
  for (const v of state.variants) {
    if (!v || seen.has(v.id)) continue
    const barcodeHit = fieldMatchesNormalizedCode(v.barcode, matchers)
    const partNoHit = fieldMatchesNormalizedCode(v.partNo, {
      ...matchers,
      upcAlt: '',
      codabarCore: null,
      inputHasCodabarGuards: false,
    })
    if (barcodeHit || partNoHit) {
      seen.add(v.id)
      matches.push(v)
    }
  }
  return matches
}

/**
 * Return ALL variants whose barcode field matches rawBarcode (used for shared-barcode
 * warnings during catalogue registration without confusing part numbers for barcodes).
 */
export function findVariantsByBarcode(state, rawBarcode) {
  const matchers = buildCodeMatchers(rawBarcode)
  if (!matchers || !Array.isArray(state?.variants)) return []

  const seen = new Set()
  const matches = []
  for (const v of state.variants) {
    if (!v || seen.has(v.id)) continue
    if (fieldMatchesNormalizedCode(v.barcode, matchers)) {
      seen.add(v.id)
      matches.push(v)
    }
  }
  return matches
}

/**
 * Classify barcode lookup into exact zero / unique / ambiguous outcomes so callers
 * can never silently treat a common barcode as unique.
 */
export function matchVariantsByCode(state, rawCode) {
  const normalizedCode = normalizeScanCode(rawCode)
  const variants = findVariantsByCode(state, normalizedCode)
  if (variants.length === 0) {
    return { status: 'none', variant: null, variants: [], normalizedCode }
  }
  if (variants.length === 1) {
    return { status: 'unique', variant: variants[0], variants, normalizedCode }
  }
  return { status: 'ambiguous', variant: null, variants, normalizedCode }
}

/**
 * Safe single-variant lookup: returns the matched variant ONLY when the code maps
 * uniquely to a single variant. Returns null for zero matches OR ambiguous codes.
 */
export function findVariantByCode(state, rawCode) {
  const matches = findVariantsByCode(state, rawCode)
  return matches.length === 1 ? matches[0] : null
}

/**
 * Search variants by part number (case-insensitive, prefix matches ranked before
 * contains matches, starting at minChars characters, capped at limit results).
 * Also falls back to matching variant.barcode (ranked after partNo matches) when
 * includeBarcodeFallback is enabled, so parts whose part number was captured only
 * in the scanned barcode/QR code are still found if typed manually later.
 */
export function searchVariantsByPartNumber(
  variants,
  products,
  rawQuery,
  {
    minChars = 2,
    limit = 20,
    includeBarcodeFallback = true,
    includeNameAndVehicle = false,
  } = {}
) {
  const query = normalizeScanCode(rawQuery)
  if (query.length < minChars || !Array.isArray(variants)) return []

  const queryLower = query.toLowerCase()
  const queryCompact = compactCode(query)
  const queryTokens = queryLower.split(/\s+/).filter(Boolean)
  const productById = new Map(
    (Array.isArray(products) ? products : []).map((p) => [p.id, p])
  )

  const prefixMatches = []
  const containsMatches = []
  const barcodePrefixMatches = []
  const barcodeContainsMatches = []
  const detailPhraseMatches = []
  const detailTokenMatches = []

  const testField = (rawValue) => {
    const trimmed = String(rawValue || '').trim()
    if (!trimmed) return null
    const lower = trimmed.toLowerCase()
    const compact = compactCode(trimmed)
    const isPrefix =
      lower.startsWith(queryLower) ||
      (queryCompact.length >= minChars && compact.startsWith(queryCompact))
    if (isPrefix) return { kind: 'prefix', key: lower }
    const isContains =
      lower.includes(queryLower) ||
      (queryCompact.length >= minChars && compact.includes(queryCompact))
    if (isContains) return { kind: 'contains', key: lower }
    return null
  }

  for (const v of variants) {
    if (!v) continue
    const product = productById.get(v.productId)
    const productName = product ? product.name : '—'
    const category = product ? product.category : ''
    const partMatch = testField(v.partNo)

    if (partMatch) {
      const entry = {
        variant: v,
        productName,
        category,
        partNoKey: partMatch.key,
        matchedViaBarcode: false,
      }
      if (partMatch.kind === 'prefix') {
        prefixMatches.push(entry)
      } else {
        containsMatches.push(entry)
      }
      continue
    }

    if (includeBarcodeFallback) {
      const barcodeMatch = testField(v.barcode)
      if (barcodeMatch) {
        const entry = {
          variant: v,
          productName,
          category,
          partNoKey: barcodeMatch.key,
          matchedViaBarcode: true,
        }
        if (barcodeMatch.kind === 'prefix') {
          barcodePrefixMatches.push(entry)
        } else {
          barcodeContainsMatches.push(entry)
        }
        continue
      }
    }

    if (includeNameAndVehicle) {
      const nameLower = String(product?.name || '').toLowerCase()
      const vehicleLower = String(v.vehicle || '').toLowerCase()
      const brandLower = String(v.brand || '').toLowerCase()
      const haystack = [
        nameLower,
        brandLower,
        vehicleLower,
        String(category || '').toLowerCase(),
        String(v.partNo || '').toLowerCase(),
        String(v.barcode || '').toLowerCase(),
      ].join(' ')
      const haystackCompact = compactCode(haystack)

      const phraseHit =
        nameLower.includes(queryLower) ||
        vehicleLower.includes(queryLower) ||
        brandLower.includes(queryLower) ||
        (queryCompact.length >= minChars &&
          (compactCode(nameLower).includes(queryCompact) ||
            compactCode(vehicleLower).includes(queryCompact)))

      const allTokensHit =
        queryTokens.length > 0 &&
        queryTokens.every(
          (tok) => haystack.includes(tok) || haystackCompact.includes(compactCode(tok))
        )

      if (phraseHit || allTokensHit) {
        const entry = {
          variant: v,
          productName,
          category,
          partNoKey: String(v.partNo || v.barcode || '').trim().toLowerCase(),
          matchedViaBarcode: false,
          matchedViaDetails: true,
        }
        if (phraseHit) {
          detailPhraseMatches.push(entry)
        } else {
          detailTokenMatches.push(entry)
        }
      }
    }
  }

  const compareEntries = (a, b) =>
    a.partNoKey.localeCompare(b.partNoKey) ||
    a.productName.localeCompare(b.productName) ||
    (a.variant.brand || '').localeCompare(b.variant.brand || '') ||
    (a.variant.vehicle || '').localeCompare(b.variant.vehicle || '') ||
    String(a.variant.id || '').localeCompare(String(b.variant.id || ''))

  const compareDetailEntries = (a, b) =>
    a.productName.localeCompare(b.productName) ||
    (a.variant.vehicle || '').localeCompare(b.variant.vehicle || '') ||
    (a.variant.brand || '').localeCompare(b.variant.brand || '') ||
    a.partNoKey.localeCompare(b.partNoKey) ||
    String(a.variant.id || '').localeCompare(String(b.variant.id || ''))

  prefixMatches.sort(compareEntries)
  containsMatches.sort(compareEntries)
  barcodePrefixMatches.sort(compareEntries)
  barcodeContainsMatches.sort(compareEntries)
  detailPhraseMatches.sort(compareDetailEntries)
  detailTokenMatches.sort(compareDetailEntries)

  const combined = [
    ...prefixMatches,
    ...containsMatches,
    ...barcodePrefixMatches,
    ...barcodeContainsMatches,
    ...detailPhraseMatches,
    ...detailTokenMatches,
  ].slice(0, limit)

  // Count occurrences of each normalized part number across the catalogue so the UI
  // can flag duplicate part numbers and surface distinguishing details.
  const duplicateCounts = new Map()
  for (const v of variants) {
    if (!v?.partNo) continue
    const key = String(v.partNo).trim().toLowerCase()
    if (!key) continue
    duplicateCounts.set(key, (duplicateCounts.get(key) || 0) + 1)
  }

  return combined.map((entry) => {
    const normalizedPartNo = String(entry.variant?.partNo || '').trim().toLowerCase()
    return {
      ...entry,
      isDuplicatePartNo:
        !entry.matchedViaBarcode &&
        normalizedPartNo.length > 0 &&
        (duplicateCounts.get(normalizedPartNo) || 0) > 1,
    }
  })
}

export function nextInvoiceNo(state) {
  const bills = Array.isArray(state.bills) ? state.bills : []
  let maxNum = 0
  for (const b of bills) {
    const m = String(b.invoiceNo || '').match(/(\d+)$/)
    if (m) {
      maxNum = Math.max(maxNum, parseInt(m[1], 10) || 0)
    }
  }
  return `INV-${String(maxNum + 1).padStart(4, '0')}`
}
