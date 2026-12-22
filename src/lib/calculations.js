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
  { minChars = 2, limit = 20, includeBarcodeFallback = true } = {}
) {
  const query = normalizeScanCode(rawQuery)
  if (query.length < minChars || !Array.isArray(variants)) return []

  const queryLower = query.toLowerCase()
  const queryCompact = compactCode(query)
  const productById = new Map(
    (Array.isArray(products) ? products : []).map((p) => [p.id, p])
  )

  const prefixMatches = []
  const containsMatches = []
  const barcodePrefixMatches = []
  const barcodeContainsMatches = []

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
    const partMatch = testField(v.partNo)

    if (partMatch) {
      const entry = {
        variant: v,
        productName: product ? product.name : '—',
        category: product ? product.category : '',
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
          productName: product ? product.name : '—',
          category: product ? product.category : '',
          partNoKey: barcodeMatch.key,
          matchedViaBarcode: true,
        }
        if (barcodeMatch.kind === 'prefix') {
          barcodePrefixMatches.push(entry)
        } else {
          barcodeContainsMatches.push(entry)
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

  prefixMatches.sort(compareEntries)
  containsMatches.sort(compareEntries)
  barcodePrefixMatches.sort(compareEntries)
  barcodeContainsMatches.sort(compareEntries)

  const combined = [
    ...prefixMatches,
    ...containsMatches,
    ...barcodePrefixMatches,
    ...barcodeContainsMatches,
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

  return combined.map((entry) => ({
    ...entry,
    isDuplicatePartNo:
      !entry.matchedViaBarcode && (duplicateCounts.get(entry.partNoKey) || 0) > 1,
  }))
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
