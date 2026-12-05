import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import QRCode from 'qrcode'
import { readBarcodes } from 'zxing-wasm/reader'
import {
  PHOTO_READER_PASSES,
  createScanConsensus,
  normalizeDecodedBarcode,
  pickBestReadResult,
  stripCodabarGuards,
} from './scanConsensus.js'
import { findVariantByCode } from './calculations.js'

test('stripCodabarGuards removes standard A-D start/stop guard letters', () => {
  assert.equal(stripCodabarGuards('A2801602129A'), '2801602129')
  assert.equal(stripCodabarGuards('b7630305565d'), '7630305565')
  assert.equal(stripCodabarGuards('2801602129'), '2801602129')
  assert.equal(stripCodabarGuards('A12A'), 'A12A') // shorter than 3 inner chars kept as-is
})

test('normalizeDecodedBarcode classifies 2D, checksummed 1D, and unchecksummed 1D', () => {
  const qr = normalizeDecodedBarcode('  PL-1001  ', 'QRCode')
  assert.deepEqual(qr, {
    code: 'PL-1001',
    format: 'QRCode',
    formatLabel: 'QR Code',
    is2D: true,
    requiresConsensus: false,
  })

  const code93 = normalizeDecodedBarcode('RANE', 'Code93')
  assert.equal(code93.formatLabel, 'Code 93')
  assert.equal(code93.is2D, false)
  assert.equal(code93.requiresConsensus, false)

  const codabar = normalizeDecodedBarcode('A2801602129A', 'Codabar')
  assert.equal(codabar.code, '2801602129')
  assert.equal(codabar.formatLabel, 'Codabar')
  assert.equal(codabar.requiresConsensus, true)

  const code39 = normalizeDecodedBarcode('7PK1516', 'Code39')
  assert.equal(code39.code, '7PK1516')
  assert.equal(code39.requiresConsensus, true)
})

test('createScanConsensus accepts 2D and checksummed 1D immediately and applies cooldown', () => {
  const c = createScanConsensus({
    consensusWindowMs: 1200,
    requiredReads: 2,
    repeatCooldownMs: 1400,
  })

  const r1 = c.push('PL-1001', 'QRCode', 1000)
  assert.equal(r1.status, 'accepted')
  assert.equal(r1.payload.code, 'PL-1001')

  // Within cooldown -> suppressed
  const r2 = c.push('PL-1001', 'QRCode', 1800)
  assert.equal(r2.status, 'cooldown')

  // After cooldown -> accepted again for supermarket +1 scan
  const r3 = c.push('PL-1001', 'QRCode', 2500)
  assert.equal(r3.status, 'accepted')
})

test('createScanConsensus requires 2 matching frames for Codabar/Code39/ITF', () => {
  const c = createScanConsensus({
    consensusWindowMs: 1200,
    requiredReads: 2,
    repeatCooldownMs: 1400,
  })

  const v1 = c.push('A2801602129A', 'Codabar', 1000)
  assert.equal(v1.status, 'verifying')
  assert.equal(v1.payload.code, '2801602129')

  // Noisy misread resets pending consensus
  const noisy = c.push('A2801602999A', 'Codabar', 1100)
  assert.equal(noisy.status, 'verifying')

  // Two agreeing reads accept cleanly
  const ok1 = c.push('A2801602129A', 'Codabar', 1200)
  assert.equal(ok1.status, 'verifying')
  const ok2 = c.push('A2801602129A', 'Codabar', 1350)
  assert.equal(ok2.status, 'accepted')
  assert.equal(ok2.payload.code, '2801602129')
})

test('findVariantByCode matches Codabar with or without A-D guard letters and UPC/EAN interchangeably', () => {
  const state = {
    variants: [
      { id: 'v1', barcode: '2801602129', partNo: 'P2129 SM80' },
      { id: 'v2', barcode: 'A7630305565A', partNo: 'C5565 NA63' },
      { id: 'v3', barcode: '0811330920247', partNo: 'HNS-3309 C' },
    ],
  }

  assert.equal(findVariantByCode(state, 'A2801602129A')?.id, 'v1')
  assert.equal(findVariantByCode(state, '2801602129')?.id, 'v1')
  assert.equal(findVariantByCode(state, '7630305565')?.id, 'v2')
  assert.equal(findVariantByCode(state, '811330920247')?.id, 'v3')
  assert.equal(findVariantByCode(state, 'hns3309c')?.id, 'v3')
})

async function decodeWithPhotoPasses(blob) {
  for (const pass of PHOTO_READER_PASSES) {
    const results = await readBarcodes(blob, pass)
    const best = pickBestReadResult(results)
    if (best) return best
  }
  return null
}

test('universal multi-pass decoder reads Code 39, Code 93, Codabar, and QR codes from real images', async () => {
  const root = process.cwd()

  // 1. BANDO 7PK1516 (Code 39)
  const bando = await decodeWithPhotoPasses(
    new Blob([fs.readFileSync(path.join(root, 'public/assets/aistudio/image_f10795e3.png'))], {
      type: 'image/png',
    })
  )
  assert.ok(bando, 'BANDO Code 39 photo should decode')
  assert.equal(bando.code, '7PK1516')
  assert.equal(bando.formatLabel, 'Code 39')

  // 2. Rane box (Code 93)
  const rane = await decodeWithPhotoPasses(
    new Blob([fs.readFileSync(path.join(root, 'public/assets/aistudio/image_bed2b8dc.png'))], {
      type: 'image/png',
    })
  )
  assert.ok(rane, 'Rane Code 93 photo should decode')
  assert.equal(rane.code, 'RANE')
  assert.equal(rane.formatLabel, 'Code 93')

  // 3. Super Circle 2801602129 (4K grainy Codabar -> guard stripped)
  const sc1 = await decodeWithPhotoPasses(
    new Blob([fs.readFileSync(path.join(root, 'public/assets/aistudio/image_6d581cf2.png'))], {
      type: 'image/png',
    })
  )
  assert.ok(sc1, 'Super Circle 2801602129 Codabar photo should decode')
  assert.equal(sc1.code, '2801602129')
  assert.equal(sc1.formatLabel, 'Codabar')

  // 4. Super Circle 7630305565 (Codabar -> guard stripped)
  const sc2 = await decodeWithPhotoPasses(
    new Blob([fs.readFileSync(path.join(root, 'public/assets/aistudio/image_8d1c24b3.png'))], {
      type: 'image/png',
    })
  )
  assert.ok(sc2, 'Super Circle 7630305565 Codabar photo should decode')
  assert.equal(sc2.code, '7630305565')
  assert.equal(sc2.formatLabel, 'Codabar')

  // 5. Generated 2D Shop QR Code (PL-1042)
  const qrBuffer = await QRCode.toBuffer('PL-1042', { type: 'png', width: 240 })
  const qr = await decodeWithPhotoPasses(new Blob([qrBuffer], { type: 'image/png' }))
  assert.ok(qr, 'Shop QR label PNG should decode')
  assert.equal(qr.code, 'PL-1042')
  assert.equal(qr.formatLabel, 'QR Code')
})
