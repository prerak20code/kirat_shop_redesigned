import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import QRCode from 'qrcode'
import { readBarcodes } from 'zxing-wasm/reader'
import { writeBarcode } from 'zxing-wasm/writer'
import {
  CAMERA_WASM_STRATEGIES,
  PHOTO_READER_PASSES,
  PHOTO_ROTATION_FALLBACK_ANGLES,
  canonicalizeBarcodeFormat,
  createScanConsensus,
  formatBarcodeLabel,
  isPlausibleBarcodePayload,
  normalizeDecodedBarcode,
  pickBestReadResult,
  stripCodabarGuards,
} from './scanConsensus.js'
import { findVariantByCode } from './calculations.js'

/**
 * Pure-JS helper: converts a 1-channel ZXing BarcodeSymbol into a padded RGBA
 * ImageData-compatible object, optionally rotated by any arbitrary angle.
 */
function symbolToRotatedImageData(symbol, angleDeg = 0, pad = 36) {
  // BarcodeSymbol is 1px per module (and 1px tall for 1D bars), so upscale it
  // to realistic printed-label pixel dimensions before rotating.
  const is1D = symbol.height <= 4
  const scaleX = is1D ? 4 : 6
  const scaleY = is1D ? Math.max(96, Math.ceil(96 / symbol.height)) : 6
  const upW = symbol.width * scaleX
  const upH = symbol.height * scaleY
  const srcW = upW + pad * 2
  const srcH = upH + pad * 2
  const srcGray = new Uint8ClampedArray(srcW * srcH).fill(255)

  for (let y = 0; y < upH; y++) {
    const sy = Math.floor(y / scaleY)
    const srcRow = sy * symbol.width
    const dstRow = (y + pad) * srcW + pad
    for (let x = 0; x < upW; x++) {
      const sx = Math.floor(x / scaleX)
      srcGray[dstRow + x] = symbol.data[srcRow + sx]
    }
  }

  return rotateGrayToRGBA(srcGray, srcW, srcH, angleDeg)
}

function rotateRGBAImageData(img, angleDeg) {
  const gray = new Uint8ClampedArray(img.width * img.height)
  for (let i = 0; i < gray.length; i++) {
    gray[i] = img.data[i * 4]
  }
  return rotateGrayToRGBA(gray, img.width, img.height, angleDeg)
}

function rotateGrayToRGBA(srcGray, srcW, srcH, angleDeg) {
  const rad = (angleDeg * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const absCos = Math.abs(cos)
  const absSin = Math.abs(sin)

  const dstW = Math.max(1, Math.ceil(srcW * absCos + srcH * absSin))
  const dstH = Math.max(1, Math.ceil(srcW * absSin + srcH * absCos))
  const data = new Uint8ClampedArray(dstW * dstH * 4)

  const srcCx = (srcW - 1) / 2
  const srcCy = (srcH - 1) / 2
  const dstCx = (dstW - 1) / 2
  const dstCy = (dstH - 1) / 2

  for (let y = 0; y < dstH; y++) {
    const dy = y - dstCy
    for (let x = 0; x < dstW; x++) {
      const dx = x - dstCx
      // Inverse rotation to sample from source
      const sx = Math.round(dx * cos + dy * sin + srcCx)
      const sy = Math.round(-dx * sin + dy * cos + srcCy)
      let v = 255
      if (sx >= 0 && sx < srcW && sy >= 0 && sy < srcH) {
        v = srcGray[sy * srcW + sx]
      }
      const idx = (y * dstW + x) * 4
      data[idx] = v
      data[idx + 1] = v
      data[idx + 2] = v
      data[idx + 3] = 255
    }
  }

  return { data, width: dstW, height: dstH }
}

test('canonicalizeBarcodeFormat unifies native BarcodeDetector snake_case and ZXing PascalCase names', () => {
  assert.equal(canonicalizeBarcodeFormat('qr_code'), 'QRCode')
  assert.equal(canonicalizeBarcodeFormat('QRCode'), 'QRCode')
  assert.equal(canonicalizeBarcodeFormat('code_128'), 'Code128')
  assert.equal(canonicalizeBarcodeFormat('code_39'), 'Code39')
  assert.equal(canonicalizeBarcodeFormat('code_93'), 'Code93')
  assert.equal(canonicalizeBarcodeFormat('codabar'), 'Codabar')
  assert.equal(canonicalizeBarcodeFormat('itf'), 'ITF')
  assert.equal(canonicalizeBarcodeFormat('ean_13'), 'EAN13')
  assert.equal(canonicalizeBarcodeFormat('ean_8'), 'EAN8')
  assert.equal(canonicalizeBarcodeFormat('upc_a'), 'UPCA')
  assert.equal(canonicalizeBarcodeFormat('upc_e'), 'UPCE')
  assert.equal(canonicalizeBarcodeFormat('data_matrix'), 'DataMatrix')
  assert.equal(canonicalizeBarcodeFormat('aztec'), 'Aztec')
  assert.equal(canonicalizeBarcodeFormat('pdf417'), 'PDF417')

  assert.equal(formatBarcodeLabel('qr_code'), 'QR Code')
  assert.equal(formatBarcodeLabel('code_128'), 'Code 128')
  assert.equal(formatBarcodeLabel('ean_13'), 'EAN-13')
  assert.equal(formatBarcodeLabel('data_matrix'), 'Data Matrix')
})

test('stripCodabarGuards removes standard A-D start/stop guard letters', () => {
  assert.equal(stripCodabarGuards('A2801602129A'), '2801602129')
  assert.equal(stripCodabarGuards('b7630305565d'), '7630305565')
  assert.equal(stripCodabarGuards('2801602129'), '2801602129')
  assert.equal(stripCodabarGuards('A12A'), 'A12A') // shorter than 3 inner chars kept as-is
})

test('isPlausibleBarcodePayload blocks random short noise fragments while accepting valid codes', () => {
  // Noisy false-positive fragments rejected
  assert.equal(isPlausibleBarcodePayload('1234', 'ITF'), false) // < 6 digits ITF noise
  assert.equal(isPlausibleBarcodePayload('1234567', 'ITF'), false) // odd-length ITF
  assert.equal(isPlausibleBarcodePayload('123', 'Codabar'), false) // < 4 chars Codabar
  assert.equal(isPlausibleBarcodePayload('AB', 'Code39'), false) // < 3 chars Code 39
  assert.equal(isPlausibleBarcodePayload('12345', 'EAN13'), false) // bad EAN-13 length
  assert.equal(isPlausibleBarcodePayload('9', 'Code128'), false) // single-char 1D noise

  // Valid payloads accepted
  assert.equal(isPlausibleBarcodePayload('123456', 'ITF'), true)
  assert.equal(isPlausibleBarcodePayload('2801602129', 'Codabar'), true)
  assert.equal(isPlausibleBarcodePayload('7PK1516', 'Code39'), true)
  assert.equal(isPlausibleBarcodePayload('RANE', 'Code93'), true)
  assert.equal(isPlausibleBarcodePayload('8901234567890', 'EAN13'), true)
  assert.equal(isPlausibleBarcodePayload('A', 'QRCode'), true)

  // normalizeDecodedBarcode returns null for rejected fragments
  assert.equal(normalizeDecodedBarcode('1234', 'itf'), null)
  assert.equal(normalizeDecodedBarcode('A123A', 'Codabar'), null)
  assert.equal(normalizeDecodedBarcode('X9', 'Code39'), null)
})

test('normalizeDecodedBarcode classifies 2D, checksummed 1D, and unchecksummed 1D', () => {
  const qr = normalizeDecodedBarcode('  PL-1001  ', 'qr_code')
  assert.deepEqual(qr, {
    code: 'PL-1001',
    format: 'QRCode',
    formatLabel: 'QR Code',
    is2D: true,
    isUnchecksummed1D: false,
    requiresConsensus: false,
  })

  const code93 = normalizeDecodedBarcode('RANE', 'code_93')
  assert.equal(code93.format, 'Code93')
  assert.equal(code93.formatLabel, 'Code 93')
  assert.equal(code93.is2D, false)
  assert.equal(code93.isUnchecksummed1D, false)
  assert.equal(code93.requiresConsensus, true)

  const codabar = normalizeDecodedBarcode('A2801602129A', 'codabar')
  assert.equal(codabar.code, '2801602129')
  assert.equal(codabar.formatLabel, 'Codabar')
  assert.equal(codabar.isUnchecksummed1D, true)
  assert.equal(codabar.requiresConsensus, true)

  const code39 = normalizeDecodedBarcode('7PK1516', 'Code39')
  assert.equal(code39.code, '7PK1516')
  assert.equal(code39.isUnchecksummed1D, true)
  assert.equal(code39.requiresConsensus, true)
})

test('createScanConsensus accepts 2D immediately and enforces cooldown', () => {
  const c = createScanConsensus({
    consensusWindowMs: 1400,
    checksummed1DReads: 2,
    unchecksummed1DReads: 3,
    repeatCooldownMs: 1500,
  })

  const r1 = c.push('PL-1001', 'qr_code', 1000, 'camera', 'native')
  assert.equal(r1.status, 'accepted')
  assert.equal(r1.payload.code, 'PL-1001')

  // Within cooldown -> suppressed
  const r2 = c.push('PL-1001', 'QRCode', 1800, 'camera', 'wasm')
  assert.equal(r2.status, 'cooldown')

  // After cooldown -> accepted again for supermarket +1 scan
  const r3 = c.push('PL-1001', 'QRCode', 2600, 'camera', 'wasm')
  assert.equal(r3.status, 'accepted')
})

test('createScanConsensus enforces 2-frame consensus for checksummed 1D and 3-frame (or 2 cross-engine) for unchecksummed 1D', () => {
  const c = createScanConsensus({
    consensusWindowMs: 1400,
    checksummed1DReads: 2,
    unchecksummed1DReads: 3,
    repeatCooldownMs: 1500,
  })

  // Checksummed 1D (Code 128): single engine needs 2 agreeing frames
  const c1 = c.push('BOSCH-1234', 'Code128', 1000, 'camera', 'wasm')
  assert.equal(c1.status, 'verifying')
  assert.deepEqual(c1.progress, { current: 1, needed: 2 })
  const c2 = c.push('BOSCH-1234', 'code_128', 1120, 'camera', 'wasm')
  assert.equal(c2.status, 'accepted')
  assert.equal(c2.payload.code, 'BOSCH-1234')

  // Unchecksummed 1D (Codabar): single engine needs 3 agreeing frames
  const u1 = c.push('A2801602129A', 'Codabar', 3000, 'camera', 'wasm')
  assert.equal(u1.status, 'verifying')
  assert.deepEqual(u1.progress, { current: 1, needed: 3 })

  // Noisy random misread resets pending consensus -> never emits random number
  const noisy = c.push('A9999999999A', 'Codabar', 3080, 'camera', 'wasm')
  assert.equal(noisy.status, 'verifying')
  assert.deepEqual(noisy.progress, { current: 1, needed: 3 })

  // Three agreeing reads from single engine accept cleanly
  assert.equal(c.push('A2801602129A', 'Codabar', 3150, 'camera', 'wasm').status, 'verifying')
  assert.equal(c.push('A2801602129A', 'Codabar', 3250, 'camera', 'wasm').status, 'verifying')
  const u3 = c.push('A2801602129A', 'Codabar', 3350, 'camera', 'wasm')
  assert.equal(u3.status, 'accepted')
  assert.equal(u3.payload.code, '2801602129')

  // Cross-engine agreement (native + wasm) fast-tracks unchecksummed 1D to 2 reads
  const x1 = c.push('7PK1516', 'code_39', 6000, 'camera', 'native')
  assert.equal(x1.status, 'verifying')
  const x2 = c.push('7PK1516', 'Code39', 6090, 'camera', 'wasm')
  assert.equal(x2.status, 'accepted')
  assert.equal(x2.payload.code, '7PK1516')

  // Cross-engine UPC-A (12-digit native) + EAN-13 (0-prefixed 13-digit WASM) agree cleanly
  const uNative = c.push('036000291452', 'upc_a', 8000, 'camera', 'native')
  assert.equal(uNative.status, 'verifying')
  const uWasm = c.push('0036000291452', 'EAN13', 8060, 'camera', 'wasm')
  assert.equal(uWasm.status, 'accepted')

  // Short random ITF noise is ignored completely
  assert.equal(c.push('4821', 'ITF', 9000, 'camera', 'wasm').status, 'ignored')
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

async function decodeWithPhotoPasses(input) {
  for (const pass of PHOTO_READER_PASSES) {
    const results = await readBarcodes(input, pass)
    const best = pickBestReadResult(results)
    if (best) return best
  }
  return null
}

async function decodeWithLiveStrategies(imageData) {
  for (const strategy of CAMERA_WASM_STRATEGIES) {
    const frame = strategy.angleDeg
      ? rotateRGBAImageData(imageData, strategy.angleDeg)
      : imageData
    const results = await readBarcodes(frame, strategy.readerOptions)
    const best = pickBestReadResult(results)
    if (best) return best
  }
  return null
}

test('universal reader decodes all major 1D & 2D symbologies across 0°, 90°, 180°, 270° and inverted', async () => {
  const cases = [
    // 2D Matrix formats
    { writeFormat: 'QRCode', input: 'PL-2048-BRAKE', expectedCode: 'PL-2048-BRAKE', expectedLabel: 'QR Code' },
    { writeFormat: 'DataMatrix', input: 'DM-7PK1516', expectedCode: 'DM-7PK1516', expectedLabel: 'Data Matrix' },
    { writeFormat: 'Aztec', input: 'AZ-90210-PARTS', expectedCode: 'AZ-90210-PARTS', expectedLabel: 'Aztec' },
    { writeFormat: 'PDF417', input: 'PDF417-PARTS-8841', expectedCode: 'PDF417-PARTS-8841', expectedLabel: 'PDF417' },
    // 1D Checksummed formats
    { writeFormat: 'Code128', input: 'BOSCH-0986AB1234', expectedCode: 'BOSCH-0986AB1234', expectedLabel: 'Code 128' },
    { writeFormat: 'Code93', input: 'RANE221008', expectedCode: 'RANE221008', expectedLabel: 'Code 93' },
    { writeFormat: 'EAN13', input: '8901234567890', expectedCode: '8901234567890', expectedLabel: 'EAN-13' },
    { writeFormat: 'EAN8', input: '96385074', expectedCode: '96385074', expectedLabel: 'EAN-8' },
    { writeFormat: 'UPCA', input: '036000291452', expectedCode: '0036000291452', expectedLabel: 'EAN-13' },
    { writeFormat: 'UPCE', input: '01234565', expectedCode: '0012345000065', expectedLabel: 'UPC-E' },
    { writeFormat: 'DataBarOmni', input: '01234567890128', expectedCode: '(01)01234567890128', expectedLabel: 'GS1 DataBar' },
    // 1D Unchecksummed formats
    { writeFormat: 'Code39', input: '7PK1516', expectedCode: '7PK1516', expectedLabel: 'Code 39' },
    { writeFormat: 'Codabar', input: 'A2801602129A', expectedCode: '2801602129', expectedLabel: 'Codabar' },
    { writeFormat: 'ITF', input: '1234567890', expectedCode: '1234567890', expectedLabel: 'ITF' },
  ]

  for (const tc of cases) {
    for (const rotate of [0, 90, 180, 270]) {
      const generated = await writeBarcode(tc.input, {
        format: tc.writeFormat,
        scale: 3,
        rotate,
        addQuietZones: true,
      })
      assert.equal(generated.error, '', `writeBarcode failed for ${tc.writeFormat}: ${generated.error}`)
      assert.ok(generated.image, `writeBarcode image missing for ${tc.writeFormat}`)

      const decoded = await decodeWithPhotoPasses(generated.image)
      assert.ok(decoded, `Failed to decode ${tc.writeFormat} at ${rotate}°`)
      assert.equal(
        decoded.code,
        tc.expectedCode,
        `Wrong code for ${tc.writeFormat} at ${rotate}°: got ${decoded.code}`
      )
      assert.equal(
        decoded.formatLabel,
        tc.expectedLabel,
        `Wrong format label for ${tc.writeFormat} at ${rotate}°`
      )
    }
  }

  // Inverted (white-on-black / laser-etched on dark metal parts) 2D codes
  for (const tc of [
    { writeFormat: 'QRCode', input: 'INV-QR-404', expectedCode: 'INV-QR-404' },
    { writeFormat: 'DataMatrix', input: 'INV-DM-505', expectedCode: 'INV-DM-505' },
    { writeFormat: 'Aztec', input: 'INV-AZ-606', expectedCode: 'INV-AZ-606' },
  ]) {
    const inv = await writeBarcode(tc.input, {
      format: tc.writeFormat,
      scale: 3,
      invert: true,
      addQuietZones: true,
    })
    const decoded = await decodeWithPhotoPasses(inv.image)
    assert.ok(decoded, `Failed to decode inverted ${tc.writeFormat}`)
    assert.equal(decoded.code, tc.expectedCode)
  }
})

test('live diagonal strategies and photo rotation fallback decode tilted +28° and -30° 1D & 2D barcodes', async () => {
  const tiltedCases = [
    { writeFormat: 'QRCode', input: 'TILT-QR-77', expectedCode: 'TILT-QR-77' },
    { writeFormat: 'DataMatrix', input: 'TILT-DM-88', expectedCode: 'TILT-DM-88' },
    { writeFormat: 'Code128', input: 'TILT-C128-55', expectedCode: 'TILT-C128-55' },
    { writeFormat: 'EAN13', input: '8901234567890', expectedCode: '8901234567890' },
    { writeFormat: 'Code39', input: '7PK1516', expectedCode: '7PK1516' },
    { writeFormat: 'Codabar', input: 'A7630305565A', expectedCode: '7630305565' },
  ]

  for (const tc of tiltedCases) {
    const generated = await writeBarcode(tc.input, {
      format: tc.writeFormat,
      scale: 3,
      addQuietZones: true,
    })
    assert.ok(generated.symbol, `symbol missing for ${tc.writeFormat}`)

    for (const tiltAngle of [28, -30]) {
      const tiltedFrame = symbolToRotatedImageData(generated.symbol, tiltAngle, 32)
      const liveDecoded = await decodeWithLiveStrategies(tiltedFrame)
      assert.ok(
        liveDecoded,
        `Live diagonal strategies failed on ${tc.writeFormat} tilted ${tiltAngle}°`
      )
      assert.equal(
        liveDecoded.code,
        tc.expectedCode,
        `Wrong code on tilted ${tc.writeFormat} (${tiltAngle}°)`
      )

      // Also verify photo rotation fallback angles recover tilted 1D barcodes
      let photoDecoded = await decodeWithPhotoPasses(tiltedFrame)
      if (!photoDecoded) {
        for (const angle of PHOTO_ROTATION_FALLBACK_ANGLES) {
          const rotated = rotateRGBAImageData(tiltedFrame, angle)
          const results = await readBarcodes(rotated, PHOTO_READER_PASSES[0])
          photoDecoded = pickBestReadResult(results)
          if (photoDecoded) break
        }
      }
      assert.ok(
        photoDecoded,
        `Photo rotation fallback failed on ${tc.writeFormat} tilted ${tiltAngle}°`
      )
      assert.equal(photoDecoded.code, tc.expectedCode)
    }
  }
})

test('universal multi-pass decoder reads Code 39, Code 93, Codabar, and QR codes from real box photos', async () => {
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
