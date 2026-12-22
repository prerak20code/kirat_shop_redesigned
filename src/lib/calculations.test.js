import test from 'node:test'
import assert from 'node:assert/strict'
import {
  findVariantByCode,
  findVariantsByBarcode,
  findVariantsByCode,
  matchVariantsByCode,
  searchVariantsByPartNumber,
} from './calculations.js'

const sampleState = {
  products: [
    { id: 'p1', name: 'Stabilizer Link Assembly', category: 'Suspension' },
    { id: 'p2', name: 'Air Filter', category: 'Filtration' },
    { id: 'p3', name: 'Brake Pad Set', category: 'Braking' },
  ],
  variants: [
    {
      id: 'v1',
      productId: 'p1',
      brand: 'Rane',
      vehicle: 'Maruti Swift',
      partNo: '221176292',
      barcode: 'RANE',
      stock: 12,
      minStock: 5,
    },
    {
      id: 'v2',
      productId: 'p1',
      brand: 'Rane',
      vehicle: 'Hyundai i20',
      partNo: '22100820632',
      barcode: 'RANE',
      stock: 4,
      minStock: 5,
    },
    {
      id: 'v3',
      productId: 'p1',
      brand: 'Rane',
      vehicle: 'Honda City',
      partNo: '221176293',
      barcode: 'RANE',
      stock: 0,
      minStock: 5,
    },
    {
      id: 'v4',
      productId: 'p2',
      brand: 'Bosch',
      vehicle: 'Honda City VII',
      partNo: 'HNS-3309 C',
      barcode: '0811330920247',
      stock: 9,
      minStock: 3,
    },
    {
      id: 'v5',
      productId: 'p3',
      brand: 'TVS Girling',
      vehicle: 'Tata Nexon',
      partNo: '9922188',
      barcode: 'A2801602129A',
      stock: 7,
      minStock: 2,
    },
    {
      id: 'v6',
      productId: 'p3',
      brand: 'Bosch',
      vehicle: 'Toyota Innova',
      partNo: 'DUP-500',
      barcode: 'UNIQ-500A',
      stock: 6,
      minStock: 2,
    },
    {
      id: 'v7',
      productId: 'p3',
      brand: 'Brembo',
      vehicle: 'Toyota Fortuner',
      partNo: 'DUP-500',
      barcode: 'UNIQ-500B',
      stock: 3,
      minStock: 2,
    },
  ],
}

test('findVariantsByCode and matchVariantsByCode distinguish zero, unique, and ambiguous barcodes', () => {
  // Unique UPC-A / EAN-13 match
  const uniqueRes = matchVariantsByCode(sampleState, '811330920247')
  assert.equal(uniqueRes.status, 'unique')
  assert.equal(uniqueRes.variant?.id, 'v4')
  assert.equal(uniqueRes.variants.length, 1)
  assert.equal(findVariantByCode(sampleState, '811330920247')?.id, 'v4')

  // Unique Codabar match with and without guards
  assert.equal(matchVariantsByCode(sampleState, '2801602129').status, 'unique')
  assert.equal(matchVariantsByCode(sampleState, '2801602129').variant?.id, 'v5')
  assert.equal(matchVariantsByCode(sampleState, 'A2801602129A').variant?.id, 'v5')

  // Unique part number with spaces/hyphens normalization
  assert.equal(matchVariantsByCode(sampleState, 'hns3309c').status, 'unique')
  assert.equal(matchVariantsByCode(sampleState, 'hns3309c').variant?.id, 'v4')

  // Ambiguous shared barcode "RANE" maps to all 3 variants and NEVER silently picks first
  const ambRes = matchVariantsByCode(sampleState, 'rane')
  assert.equal(ambRes.status, 'ambiguous')
  assert.equal(ambRes.variant, null)
  assert.deepEqual(
    ambRes.variants.map((v) => v.id),
    ['v1', 'v2', 'v3']
  )
  assert.equal(findVariantByCode(sampleState, 'RANE'), null)

  // Duplicate part number scanned directly is also flagged ambiguous
  const dupPartRes = matchVariantsByCode(sampleState, 'dup-500')
  assert.equal(dupPartRes.status, 'ambiguous')
  assert.deepEqual(
    dupPartRes.variants.map((v) => v.id),
    ['v6', 'v7']
  )
  assert.equal(findVariantByCode(sampleState, 'DUP-500'), null)

  // Unknown barcode returns zero matches
  const noneRes = matchVariantsByCode(sampleState, 'UNKNOWN-99999')
  assert.equal(noneRes.status, 'none')
  assert.equal(noneRes.variant, null)
  assert.equal(noneRes.variants.length, 0)
  assert.equal(findVariantsByCode(sampleState, '').length, 0)
})

test('findVariantsByBarcode checks barcode field for shared-barcode warnings', () => {
  const raneMatches = findVariantsByBarcode(sampleState, ' RANE ')
  assert.deepEqual(
    raneMatches.map((v) => v.id),
    ['v1', 'v2', 'v3']
  )
  // Does not falsely collide a part number against barcodes
  assert.equal(findVariantsByBarcode(sampleState, '221176292').length, 0)
})

test('searchVariantsByPartNumber enforces min 2 chars, ranks prefix before contains, caps at 20, and flags duplicates', () => {
  // Below 2 chars returns empty
  assert.equal(
    searchVariantsByPartNumber(sampleState.variants, sampleState.products, '2').length,
    0
  )

  // "221" ranks prefix matches (v2, v1, v3) ahead of contains match (v5: 9922188)
  const hits = searchVariantsByPartNumber(
    sampleState.variants,
    sampleState.products,
    '221'
  )
  assert.deepEqual(
    hits.map((h) => h.variant.partNo),
    ['22100820632', '221176292', '221176293', '9922188']
  )
  assert.equal(hits[0].productName, 'Stabilizer Link Assembly')
  assert.equal(hits[0].isDuplicatePartNo, false)

  // Case-insensitive and hyphen/space tolerant
  const compactHits = searchVariantsByPartNumber(
    sampleState.variants,
    sampleState.products,
    'hns33'
  )
  assert.equal(compactHits.length, 1)
  assert.equal(compactHits[0].variant.id, 'v4')

  // Duplicate part numbers are all returned with isDuplicatePartNo = true
  const dupHits = searchVariantsByPartNumber(
    sampleState.variants,
    sampleState.products,
    'DUP-500'
  )
  assert.equal(dupHits.length, 2)
  assert.equal(dupHits[0].isDuplicatePartNo, true)
  assert.equal(dupHits[1].isDuplicatePartNo, true)
  assert.notEqual(dupHits[0].variant.id, dupHits[1].variant.id)

  // Cap at 20 results
  const manyVariants = Array.from({ length: 30 }, (_, i) => ({
    id: `mv-${i}`,
    productId: 'p1',
    brand: 'Rane',
    vehicle: `Car ${i}`,
    partNo: `22100${String(i).padStart(2, '0')}`,
    barcode: 'RANE',
    stock: i,
    minStock: 2,
  }))
  const capped = searchVariantsByPartNumber(manyVariants, sampleState.products, '221')
  assert.equal(capped.length, 20)
})

test('searchVariantsByPartNumber falls back to scanned barcode/QR value when partNo was left empty', () => {
  const variantsWithBarcodeOnly = [
    ...sampleState.variants,
    {
      id: 'v8',
      productId: 'p2',
      brand: 'Fenner',
      vehicle: 'Hyundai Verna',
      partNo: '',
      barcode: '7PK1516',
      stock: 4,
      minStock: 2,
    },
  ]

  // Typing partial or full part number captured in barcode finds the variant
  const partialHits = searchVariantsByPartNumber(
    variantsWithBarcodeOnly,
    sampleState.products,
    '7pk'
  )
  assert.equal(partialHits.length, 1)
  assert.equal(partialHits[0].variant.id, 'v8')
  assert.equal(partialHits[0].matchedViaBarcode, true)

  // When barcode fallback is disabled (inside IdentifyProductModal for shared barcode),
  // searching the shared barcode itself does not return barcode-only noise
  const scopedHits = searchVariantsByPartNumber(
    sampleState.variants.slice(0, 3),
    sampleState.products,
    'RA',
    { includeBarcodeFallback: false }
  )
  assert.equal(scopedHits.length, 0)
})
