// Pure barcode normalization, anti-noise payload validation, format
// classification, and tiered multi-frame / cross-engine consensus state machine.
// Kept free of DOM/camera/WASM imports so it can be unit-tested deterministically
// and shared across native BarcodeDetector, ZXing-WASM, photo, and USB adapters.

// Map both native BarcodeDetector snake_case names and ZXing-C++ PascalCase names
// into one canonical format identifier.
const FORMAT_ALIASES = {
  qr_code: 'QRCode',
  qrcode: 'QRCode',
  qrcodemodel1: 'QRCodeModel1',
  qrcodemodel2: 'QRCodeModel2',
  micro_qr_code: 'MicroQRCode',
  microqrcode: 'MicroQRCode',
  rmqrcode: 'RMQRCode',
  data_matrix: 'DataMatrix',
  datamatrix: 'DataMatrix',
  aztec: 'Aztec',
  azteccode: 'AztecCode',
  aztecrune: 'AztecRune',
  pdf417: 'PDF417',
  compactpdf417: 'CompactPDF417',
  micropdf417: 'MicroPDF417',
  maxicode: 'MaxiCode',
  code_128: 'Code128',
  code128: 'Code128',
  code_39: 'Code39',
  code39: 'Code39',
  code39std: 'Code39Std',
  code39ext: 'Code39Ext',
  code32: 'Code32',
  code_93: 'Code93',
  code93: 'Code93',
  codabar: 'Codabar',
  itf: 'ITF',
  itf14: 'ITF14',
  ean_13: 'EAN13',
  ean13: 'EAN13',
  ean_8: 'EAN8',
  ean8: 'EAN8',
  upc_a: 'UPCA',
  upca: 'UPCA',
  upc_e: 'UPCE',
  upce: 'UPCE',
  isbn: 'ISBN',
  databar: 'DataBar',
  databaromni: 'DataBarOmni',
  databarstk: 'DataBarStk',
  databarstkomni: 'DataBarStkOmni',
  databarltd: 'DataBarLtd',
  databarexp: 'DataBarExp',
  databarexpstk: 'DataBarExpStk',
  pzn: 'PZN',
  telepen: 'Telepen',
  telepenalpha: 'TelepenAlpha',
  telepennumeric: 'TelepenNumeric',
}

// All 2D matrix formats have built-in Reed-Solomon error correction and can be
// accepted on the very first valid frame.
const TWO_D_FORMATS = new Set([
  'QRCode',
  'QRCodeModel1',
  'QRCodeModel2',
  'MicroQRCode',
  'RMQRCode',
  'DataMatrix',
  'Aztec',
  'AztecCode',
  'AztecRune',
  'PDF417',
  'CompactPDF417',
  'MicroPDF417',
  'MaxiCode',
])

// Unchecksummed or weak-check 1D formats prone to single-frame false positives
// on busy auto-parts packaging (corrugation, printed text, partial bars).
const UNCHECKSUMMED_1D_FORMATS = new Set([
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

// Native BarcodeDetector formats to request on supported browsers (Android Chrome ML Kit)
export const NATIVE_DETECTOR_FORMATS = [
  'qr_code',
  'data_matrix',
  'aztec',
  'pdf417',
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'code_128',
  'code_39',
  'code_93',
  'codabar',
  'itf',
]

// Fast live-camera strategies tried first on every scan (zero heavy pixel transforms).
export const CAMERA_FAST_STRATEGIES = [
  {
    name: 'center-sharp',
    tier: 'fast',
    crop: 'center',
    angleDeg: 0,
    maxDim: 1120,
    preprocess: 'none',
    readerOptions: {
      formats: [],
      tryHarder: true,
      tryRotate: true,
      tryInvert: true,
      tryDownscale: true,
      tryDenoise: false,
      downscaleFactor: 2,
      downscaleThreshold: 500,
      minLineCount: 2,
      maxNumberOfSymbols: 3,
      textMode: 'HRI',
    },
  },
  {
    name: 'full-frame',
    tier: 'fast',
    crop: 'full',
    angleDeg: 0,
    maxDim: 1024,
    preprocess: 'none',
    readerOptions: {
      formats: [],
      tryHarder: true,
      tryRotate: true,
      tryInvert: true,
      tryDownscale: true,
      tryDenoise: false,
      downscaleFactor: 3,
      downscaleThreshold: 500,
      minLineCount: 2,
      maxNumberOfSymbols: 3,
      textMode: 'HRI',
    },
  },
  {
    name: 'grainy-contrast',
    tier: 'fast',
    crop: 'full',
    angleDeg: 0,
    maxDim: 960,
    preprocess: 'none',
    readerOptions: {
      formats: [],
      tryHarder: true,
      tryRotate: true,
      tryInvert: true,
      tryDownscale: true,
      tryDenoise: true,
      binarizer: 'GlobalHistogram',
      downscaleFactor: 4,
      downscaleThreshold: 450,
      minLineCount: 1,
      maxNumberOfSymbols: 3,
      textMode: 'HRI',
    },
  },
]

// Progressive fallback strategies activated only when normal detection misses,
// covering inverted dark packaging, 90°/270° rotated labels, contrast-enhanced /
// adaptive-threshold glare recovery, targeted ROI crops, and ±30° diagonals.
export const CAMERA_FALLBACK_STRATEGIES = [
  {
    name: 'inverted-center',
    tier: 'fallback',
    crop: 'center',
    angleDeg: 0,
    maxDim: 1120,
    preprocess: 'invert',
    readerOptions: {
      formats: [],
      tryHarder: true,
      tryRotate: true,
      tryInvert: false,
      tryDownscale: true,
      tryDenoise: false,
      downscaleFactor: 2,
      downscaleThreshold: 500,
      minLineCount: 1,
      maxNumberOfSymbols: 3,
      textMode: 'HRI',
    },
  },
  {
    name: 'rotate-90',
    tier: 'fallback',
    crop: 'full',
    angleDeg: 90,
    maxDim: 1120,
    preprocess: 'none',
    readerOptions: {
      formats: [],
      tryHarder: true,
      tryRotate: false,
      tryInvert: true,
      tryDownscale: true,
      tryDenoise: false,
      downscaleFactor: 2,
      downscaleThreshold: 500,
      minLineCount: 1,
      maxNumberOfSymbols: 3,
      textMode: 'HRI',
    },
  },
  {
    name: 'rotate-270',
    tier: 'fallback',
    crop: 'full',
    angleDeg: 270,
    maxDim: 1120,
    preprocess: 'none',
    readerOptions: {
      formats: [],
      tryHarder: true,
      tryRotate: false,
      tryInvert: true,
      tryDownscale: true,
      tryDenoise: false,
      downscaleFactor: 2,
      downscaleThreshold: 500,
      minLineCount: 1,
      maxNumberOfSymbols: 3,
      textMode: 'HRI',
    },
  },
  {
    name: 'inverted-rotate-90',
    tier: 'fallback',
    crop: 'full',
    angleDeg: 90,
    maxDim: 1120,
    preprocess: 'contrast-invert',
    readerOptions: {
      formats: [],
      tryHarder: true,
      tryRotate: false,
      tryInvert: false,
      tryDownscale: true,
      tryDenoise: true,
      downscaleFactor: 2,
      downscaleThreshold: 500,
      minLineCount: 1,
      maxNumberOfSymbols: 3,
      textMode: 'HRI',
    },
  },
  {
    name: 'inverted-rotate-270',
    tier: 'fallback',
    crop: 'full',
    angleDeg: 270,
    maxDim: 1120,
    preprocess: 'contrast-invert',
    readerOptions: {
      formats: [],
      tryHarder: true,
      tryRotate: false,
      tryInvert: false,
      tryDownscale: true,
      tryDenoise: true,
      downscaleFactor: 2,
      downscaleThreshold: 500,
      minLineCount: 1,
      maxNumberOfSymbols: 3,
      textMode: 'HRI',
    },
  },
  {
    name: 'enhanced-contrast',
    tier: 'fallback',
    crop: 'center',
    angleDeg: 0,
    maxDim: 1120,
    preprocess: 'contrast',
    readerOptions: {
      formats: [],
      tryHarder: true,
      tryRotate: true,
      tryInvert: true,
      tryDownscale: true,
      tryDenoise: true,
      downscaleFactor: 2,
      downscaleThreshold: 500,
      minLineCount: 1,
      maxNumberOfSymbols: 3,
      textMode: 'HRI',
    },
  },
  {
    name: 'adaptive-glare',
    tier: 'fallback',
    crop: 'center',
    angleDeg: 0,
    maxDim: 1024,
    preprocess: 'adaptive',
    readerOptions: {
      formats: [],
      tryHarder: true,
      tryRotate: true,
      tryInvert: false,
      tryDownscale: false,
      tryDenoise: false,
      binarizer: 'FixedThreshold',
      minLineCount: 1,
      maxNumberOfSymbols: 3,
      textMode: 'HRI',
    },
  },
  {
    name: 'adaptive-inverted-90',
    tier: 'fallback',
    crop: 'full',
    angleDeg: 90,
    maxDim: 1024,
    preprocess: 'adaptive-invert',
    readerOptions: {
      formats: [],
      tryHarder: true,
      tryRotate: false,
      tryInvert: false,
      tryDownscale: false,
      tryDenoise: false,
      binarizer: 'FixedThreshold',
      minLineCount: 1,
      maxNumberOfSymbols: 3,
      textMode: 'HRI',
    },
  },
  {
    name: 'roi-targeted',
    tier: 'fallback',
    crop: 'roi',
    angleDeg: 0,
    maxDim: 1280,
    preprocess: 'roi-auto',
    readerOptions: {
      formats: [],
      tryHarder: true,
      tryRotate: true,
      tryInvert: true,
      tryDownscale: true,
      tryDenoise: true,
      downscaleFactor: 2,
      downscaleThreshold: 500,
      minLineCount: 1,
      maxNumberOfSymbols: 3,
      textMode: 'HRI',
    },
  },
  {
    name: 'diagonal-plus-30',
    tier: 'fallback',
    crop: 'center',
    angleDeg: 30,
    maxDim: 900,
    preprocess: 'none',
    readerOptions: {
      formats: [],
      tryHarder: true,
      tryRotate: true,
      tryInvert: true,
      tryDownscale: true,
      tryDenoise: false,
      downscaleFactor: 2,
      downscaleThreshold: 500,
      minLineCount: 2,
      maxNumberOfSymbols: 2,
      textMode: 'HRI',
    },
  },
  {
    name: 'diagonal-minus-30',
    tier: 'fallback',
    crop: 'center',
    angleDeg: -30,
    maxDim: 900,
    preprocess: 'none',
    readerOptions: {
      formats: [],
      tryHarder: true,
      tryRotate: true,
      tryInvert: true,
      tryDownscale: true,
      tryDenoise: false,
      downscaleFactor: 2,
      downscaleThreshold: 500,
      minLineCount: 2,
      maxNumberOfSymbols: 2,
      textMode: 'HRI',
    },
  },
]

// Complete ordered strategy list (fast first, then progressive fallbacks).
export const CAMERA_WASM_STRATEGIES = [
  ...CAMERA_FAST_STRATEGIES,
  ...CAMERA_FALLBACK_STRATEGIES,
]

// Multi-pass presets for still photos (high-res 4K shots, speckled thermal labels,
// low-contrast ink, or vertical/tilted boxes).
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

// Explicit right-angle rotations tried before diagonal fallbacks on hard photos.
export const PHOTO_RIGHT_ANGLE_ROTATIONS = [90, 270, 180]

// Diagonal fallback angles tried on still photos if 0°/90°/180°/270° yields no match.
export const PHOTO_ROTATION_FALLBACK_ANGLES = [30, -30, 15, -15, 45, -45]

export function canonicalizeBarcodeFormat(rawFormat) {
  const cleaned = String(rawFormat || '').trim()
  if (!cleaned) return 'CODE'
  const key = cleaned.toLowerCase().replace(/[\s-]+/g, '')
  return FORMAT_ALIASES[key] || FORMAT_ALIASES[cleaned.toLowerCase()] || cleaned
}

export function formatBarcodeLabel(rawFormat) {
  const canonical = canonicalizeBarcodeFormat(rawFormat)
  if (!canonical || canonical === 'CODE') return 'Barcode'
  return FORMAT_LABELS[canonical] || canonical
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
 * Validates standard GS1 modulo-10 check digits for EAN-13, EAN-8, and UPC-A.
 */
export function isValidGs1CheckDigit(digits) {
  if (!/^\d+$/.test(digits) || digits.length < 8) return false
  let sum = 0
  const bodyLen = digits.length - 1
  for (let i = 0; i < bodyLen; i++) {
    const d = digits.charCodeAt(bodyLen - 1 - i) - 48
    sum += d * (i % 2 === 0 ? 3 : 1)
  }
  const expected = (10 - (sum % 10)) % 10
  return expected === digits.charCodeAt(bodyLen) - 48
}

/**
 * Validates decoded payloads against format-specific anti-noise rules to prevent
 * random phantom numbers from printed text lines, corrugated cardboard edges,
 * or partial 1D bar fragments.
 */
export function isPlausibleBarcodePayload(code, canonicalFormat) {
  if (!code || typeof code !== 'string') return false

  // Reject ITF fragments shorter than 6 digits or odd-length (ITF encodes digit pairs,
  // and 4-digit ITF is notorious for false triggers on random striped textures).
  if (canonicalFormat === 'ITF') {
    return /^\d{6,}$/.test(code) && code.length % 2 === 0
  }
  if (canonicalFormat === 'ITF14') {
    return /^\d{14}$/.test(code) && isValidGs1CheckDigit(code)
  }

  // Codabar on auto parts/shipping labels is at least 4 payload characters.
  if (canonicalFormat === 'Codabar') {
    return code.length >= 4 && /^[0-9\-.$:/+]+$/.test(code)
  }

  // Code 39 without mandatory checksum: require >= 3 chars to block 1-2 char bar noise.
  if (
    canonicalFormat === 'Code39' ||
    canonicalFormat === 'Code39Std' ||
    canonicalFormat === 'Code39Ext'
  ) {
    return code.length >= 3
  }

  // Retail fixed-length numeric codes with strict GS1 check-digit validation
  if (canonicalFormat === 'EAN13') {
    return /^\d{13}$/.test(code) && isValidGs1CheckDigit(code)
  }
  if (canonicalFormat === 'EAN8') {
    return /^\d{8}$/.test(code) && isValidGs1CheckDigit(code)
  }
  if (canonicalFormat === 'UPCA') {
    return /^\d{12}$/.test(code) && isValidGs1CheckDigit(code)
  }
  if (canonicalFormat === 'UPCE') {
    if (/^\d{12,13}$/.test(code)) return isValidGs1CheckDigit(code)
    return /^\d{6,8}$/.test(code)
  }

  // Checksummed 1D (Code 128, Code 93, DataBar, etc.): require >= 2 chars
  if (!TWO_D_FORMATS.has(canonicalFormat)) {
    return code.length >= 2
  }

  return code.length >= 1
}

/**
 * Normalizes a raw decoded symbol from either native BarcodeDetector or ZXing-WASM
 * into a clean, validated scan payload. Returns null if rejected by anti-noise rules.
 */
export function normalizeDecodedBarcode(rawText, rawFormat = '') {
  const format = canonicalizeBarcodeFormat(rawFormat)
  let code = String(rawText || '')
    .replace(/[\u0000-\u001F\u007F]+/g, '')
    .trim()

  if (!code) return null

  if (format === 'Codabar') {
    code = stripCodabarGuards(code)
  }

  if (!isPlausibleBarcodePayload(code, format)) return null

  const is2D = TWO_D_FORMATS.has(format)
  const isUnchecksummed1D = UNCHECKSUMMED_1D_FORMATS.has(format)

  return {
    code,
    format,
    formatLabel: formatBarcodeLabel(format),
    is2D,
    isUnchecksummed1D,
    requiresConsensus: !is2D,
  }
}

/**
 * Picks the strongest valid decoded result from an array of ZXing-WASM or native
 * BarcodeDetector results. Prefers 2D > checksummed 1D > unchecksummed 1D.
 */
export function pickBestReadResult(results) {
  if (!Array.isArray(results) || results.length === 0) return null

  const candidates = []
  for (const r of results) {
    if (!r || r.isValid === false) continue
    const rawText = r.text ?? r.rawValue ?? ''
    const rawFormat = r.format ?? ''
    const normalized = normalizeDecodedBarcode(rawText, rawFormat)
    if (normalized) candidates.push(normalized)
  }

  if (candidates.length === 0) return null

  candidates.sort((a, b) => {
    const rank = (x) => (x.is2D ? 0 : x.isUnchecksummed1D ? 2 : 1)
    const rDiff = rank(a) - rank(b)
    if (rDiff !== 0) return rDiff
    return b.code.length - a.code.length
  })

  return candidates[0]
}

/**
 * Tiered frame-consensus & cross-engine corroboration filter for live camera scans:
 * - 2D Matrix (QR, DataMatrix, Aztec, PDF417): accepted immediately (1 read).
 * - Checksummed 1D (Code 128, Code 93, EAN, UPC, DataBar): requires 2 reads
 *   within window, or immediate accept if both native & wasm engines agree.
 * - Unchecksummed 1D (Codabar, Code 39, ITF): requires 3 reads within window,
 *   or 2 reads if both native & wasm engines agree — preventing random numbers.
 */
export function createScanConsensus({
  consensusWindowMs = 1400,
  checksummed1DReads = 2,
  unchecksummed1DReads = 3,
  repeatCooldownMs = 1500,
} = {}) {
  let pending = { code: '', format: '', count: 0, lastAt: 0, engines: new Set() }
  let lastAccepted = { code: '', at: 0 }

  function codesEquivalent(a, b) {
    if (!a || !b) return false
    if (a === b) return true
    // Native BarcodeDetector reports UPC-A as 12 digits while ZXing-C++ reports
    // it as 0-prefixed 13-digit EAN-13. Treat them as the same physical barcode.
    if (/^\d{12}$/.test(a) && b === `0${a}`) return true
    if (/^\d{12}$/.test(b) && a === `0${b}`) return true
    return false
  }

  function reset() {
    pending = { code: '', format: '', count: 0, lastAt: 0, engines: new Set() }
    lastAccepted = { code: '', at: 0 }
  }

  function push(
    rawText,
    rawFormat,
    now = Date.now(),
    source = 'camera',
    engine = 'wasm'
  ) {
    const normalized = normalizeDecodedBarcode(rawText, rawFormat)
    if (!normalized) return { status: 'ignored' }

    if (
      codesEquivalent(lastAccepted.code, normalized.code) &&
      now - lastAccepted.at < repeatCooldownMs
    ) {
      return { status: 'cooldown', payload: { ...normalized, source, engine } }
    }

    // 2D codes have built-in Reed-Solomon error correction -> accept immediately
    if (normalized.is2D) {
      pending = { code: '', format: '', count: 0, lastAt: 0, engines: new Set() }
      lastAccepted = { code: normalized.code, at: now }
      return { status: 'accepted', payload: { ...normalized, source, engine } }
    }

    // Track agreeing reads within the consensus window
    if (
      codesEquivalent(pending.code, normalized.code) &&
      now - pending.lastAt <= consensusWindowMs
    ) {
      pending.count += 1
      pending.lastAt = now
      pending.engines.add(engine)
    } else {
      pending = {
        code: normalized.code,
        format: normalized.format,
        count: 1,
        lastAt: now,
        engines: new Set([engine]),
      }
    }

    const hasCrossEngineAgreement = pending.engines.size >= 2
    const targetReads = normalized.isUnchecksummed1D
      ? hasCrossEngineAgreement
        ? Math.max(2, unchecksummed1DReads - 1)
        : unchecksummed1DReads
      : hasCrossEngineAgreement
        ? 1
        : checksummed1DReads

    if (pending.count >= targetReads) {
      pending = { code: '', format: '', count: 0, lastAt: 0, engines: new Set() }
      lastAccepted = { code: normalized.code, at: now }
      return { status: 'accepted', payload: { ...normalized, source, engine } }
    }

    return {
      status: 'verifying',
      progress: { current: pending.count, needed: targetReads },
      payload: { ...normalized, source, engine },
    }
  }

  return { push, reset }
}
