// Pure barcode normalization, format classification, and multi-frame consensus
// state machine. Kept free of DOM/camera/WASM imports so it can be unit-tested
// deterministically and shared across camera, photo, and hardware-gun adapters.

// All 2D matrix formats have built-in Reed-Solomon / error correction and can
// be accepted on the very first valid frame.
const TWO_D_FORMATS = new Set([
  'QRCode',
  'QRCodeModel1',
  'QRCodeModel2',
  'MicroQRCode',
  'RMQRCode',
  'rMQRCode',
  'DataMatrix',
  'Aztec',
  'AztecCode',
  'AztecRune',
  'PDF417',
  'CompactPDF417',
  'MicroPDF417',
  'MaxiCode',
])

// Unchecksummed or weak-check 1D formats where a single noisy camera frame can
// occasionally misread adjacent bars. Requiring 2 agreeing frames within ~1.2s
// prevents phantom codes while feeling instant (~140ms at 15fps).
const CONSENSUS_REQUIRED_FORMATS = new Set([
  'Codabar',
  'ITF',
  'Code39',
  'Code39Std',
  'Code39Ext',
  'Telepen',
  'TelepenAlpha',
  'TelepenNumeric',
])

const FORMAT_LABELS = {
  QRCode: 'QR Code',
  QRCodeModel1: 'QR Code',
  QRCodeModel2: 'QR Code',
  MicroQRCode: 'Micro QR',
  RMQRCode: 'rMQR',
  rMQRCode: 'rMQR',
  DataMatrix: 'Data Matrix',
  Aztec: 'Aztec',
  AztecCode: 'Aztec',
  AztecRune: 'Aztec',
  PDF417: 'PDF417',
  CompactPDF417: 'PDF417',
  MicroPDF417: 'Micro PDF417',
  MaxiCode: 'MaxiCode',
  Code128: 'Code 128',
  Code39: 'Code 39',
  Code39Std: 'Code 39',
  Code39Ext: 'Code 39',
  Code32: 'Code 32',
  Code93: 'Code 93',
  Codabar: 'Codabar',
  ITF: 'ITF',
  ITF14: 'ITF-14',
  EAN13: 'EAN-13',
  EAN8: 'EAN-8',
  UPCA: 'UPC-A',
  UPCE: 'UPC-E',
  ISBN: 'ISBN',
  DataBar: 'GS1 DataBar',
  DataBarOmni: 'GS1 DataBar',
  DataBarStk: 'GS1 DataBar',
  DataBarStkOmni: 'GS1 DataBar',
  DataBarLtd: 'GS1 DataBar',
  DataBarExp: 'GS1 DataBar',
  DataBarExpStk: 'GS1 DataBar',
  PZN: 'PZN',
  Telepen: 'Telepen',
  TelepenAlpha: 'Telepen',
  TelepenNumeric: 'Telepen',
}

// Universal ZXing-C++ reader defaults for live camera frames:
// empty `formats` enables EVERY readable 1D + 2D symbology simultaneously.
export const CAMERA_READER_OPTIONS = {
  formats: [],
  tryHarder: true,
  tryRotate: true,
  tryInvert: true,
  tryDownscale: true,
  tryDenoise: false,
  downscaleFactor: 3,
  downscaleThreshold: 500,
  minLineCount: 2,
  maxNumberOfSymbols: 2,
  textMode: 'HRI',
}

// Multi-pass presets for still photos (e.g. high-res 4K phone camera shots,
// speckled paper labels, low-contrast ink, or vertical boxes).
export const PHOTO_READER_PASSES = [
  {
    formats: [],
    tryHarder: true,
    tryRotate: true,
    tryInvert: true,
    tryDownscale: true,
    tryDenoise: true,
    downscaleFactor: 3,
    downscaleThreshold: 500,
    minLineCount: 2,
    maxNumberOfSymbols: 4,
    textMode: 'HRI',
  },
  {
    formats: [],
    tryHarder: true,
    tryRotate: true,
    tryInvert: true,
    tryDownscale: true,
    tryDenoise: true,
    downscaleFactor: 4,
    downscaleThreshold: 450,
    minLineCount: 1,
    maxNumberOfSymbols: 4,
    textMode: 'HRI',
  },
  {
    formats: [],
    tryHarder: true,
    tryRotate: true,
    tryInvert: true,
    tryDownscale: true,
    tryDenoise: false,
    binarizer: 'GlobalHistogram',
    downscaleFactor: 2,
    downscaleThreshold: 500,
    minLineCount: 1,
    maxNumberOfSymbols: 4,
    textMode: 'HRI',
  },
  {
    formats: [],
    tryHarder: true,
    tryRotate: true,
    tryInvert: true,
    tryDownscale: false,
    tryDenoise: false,
    binarizer: 'FixedThreshold',
    minLineCount: 1,
    maxNumberOfSymbols: 4,
    textMode: 'HRI',
  },
]

export function formatBarcodeLabel(rawFormat) {
  const key = String(rawFormat || '').trim()
  if (!key) return 'Barcode'
  return FORMAT_LABELS[key] || key
}

/**
 * Strips standard Codabar start/stop guard letters (A-D / a-d) so scanned values
 * match the human-readable digits printed on boxes and emitted by USB scanner guns.
 */
export function stripCodabarGuards(rawCode) {
  const trimmed = String(rawCode || '').trim()
  const match = trimmed.match(/^[A-Da-d](.+)[A-Da-d]$/)
  if (match && match[1].length >= 3) {
    return match[1]
  }
  return trimmed
}

/**
 * Normalizes a raw decoded symbol from ZXing-WASM (or another decoder) into a
 * clean, consistent scan payload.
 */
export function normalizeDecodedBarcode(rawText, rawFormat = '') {
  const format = String(rawFormat || '').trim() || 'CODE'
  // Strip stray NUL / control bytes while keeping normal printable text
  let code = String(rawText || '')
    .replace(/[\u0000-\u001F\u007F]+/g, '')
    .trim()

  if (!code) return null

  if (format === 'Codabar') {
    code = stripCodabarGuards(code)
  }

  if (!code) return null

  const is2D = TWO_D_FORMATS.has(format)
  const requiresConsensus = CONSENSUS_REQUIRED_FORMATS.has(format)

  return {
    code,
    format,
    formatLabel: formatBarcodeLabel(format),
    is2D,
    requiresConsensus,
  }
}

/**
 * Picks the strongest valid decoded result from an array of ZXing-WASM ReadResults.
 */
export function pickBestReadResult(results) {
  if (!Array.isArray(results) || results.length === 0) return null
  const valid = results.filter((r) => r && r.isValid !== false && String(r.text || '').trim())
  if (valid.length === 0) return null
  // Prefer 2D or checksummed formats if multiple symbols appear in the same frame
  const sorted = valid.slice().sort((a, b) => {
    const aNeeds = CONSENSUS_REQUIRED_FORMATS.has(a.format) ? 1 : 0
    const bNeeds = CONSENSUS_REQUIRED_FORMATS.has(b.format) ? 1 : 0
    if (aNeeds !== bNeeds) return aNeeds - bNeeds
    return String(b.text || '').length - String(a.text || '').length
  })
  return normalizeDecodedBarcode(sorted[0].text, sorted[0].format)
}

/**
 * Stateful frame-consensus & repeat-cooldown filter for live camera scanning.
 */
export function createScanConsensus({
  consensusWindowMs = 1200,
  requiredReads = 2,
  repeatCooldownMs = 1400,
} = {}) {
  let pending = { code: '', format: '', count: 0, lastAt: 0 }
  let lastAccepted = { code: '', at: 0 }

  function reset() {
    pending = { code: '', format: '', count: 0, lastAt: 0 }
    lastAccepted = { code: '', at: 0 }
  }

  function push(rawText, rawFormat, now = Date.now(), source = 'camera') {
    const normalized = normalizeDecodedBarcode(rawText, rawFormat)
    if (!normalized) return { status: 'ignored' }

    if (
      lastAccepted.code === normalized.code &&
      now - lastAccepted.at < repeatCooldownMs
    ) {
      return { status: 'cooldown', payload: { ...normalized, source } }
    }

    if (!normalized.requiresConsensus || requiredReads <= 1) {
      pending = { code: '', format: '', count: 0, lastAt: 0 }
      lastAccepted = { code: normalized.code, at: now }
      return { status: 'accepted', payload: { ...normalized, source } }
    }

    if (
      pending.code === normalized.code &&
      now - pending.lastAt <= consensusWindowMs
    ) {
      pending.count += 1
      pending.lastAt = now
    } else {
      pending = {
        code: normalized.code,
        format: normalized.format,
        count: 1,
        lastAt: now,
      }
    }

    if (pending.count >= requiredReads) {
      pending = { code: '', format: '', count: 0, lastAt: 0 }
      lastAccepted = { code: normalized.code, at: now }
      return { status: 'accepted', payload: { ...normalized, source } }
    }

    return { status: 'verifying', payload: { ...normalized, source } }
  }

  return { push, reset }
}
