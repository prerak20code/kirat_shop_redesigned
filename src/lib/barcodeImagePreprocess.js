// Pure, zero-dependency RGBA pixel preprocessing & barcode-region detection
// utilities for difficult automotive spare-parts packaging:
// - White/light bars on dark colored backgrounds (explicit pixel inversion + channel extraction)
// - 90°, 180°, 270° lossless right-angle rotations
// - Grayscale + percentile contrast stretching
// - O(W*H) integral-image adaptive thresholding (glare & uneven lighting)
// - Bilinear upscaling + 3x3 unsharp mask sharpening for small barcode regions
// - Gradient-density barcode-region (ROI) detection preserving generous quiet zones
//
// Operates on plain ImageData-compatible objects `{ data: Uint8ClampedArray, width, height }`
// so every pass runs identically in browser canvas pipelines and Node.js unit tests.

function clampByte(v) {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0
}

/**
 * Extracts a single-channel luminance buffer (Uint8Array) from RGBA imageData.
 * Supports:
 *  - 'luma': ITU-R BT.601 grayscale (default)
 *  - 'red': Red channel (maximizes separation of white bars on dark blue/cyan packaging)
 *  - 'max': Max(R,G,B) (highlights bright printed bars on dark colored plastics)
 */
export function extractGrayscaleBuffer(imageData, channel = 'luma') {
  const { data, width, height } = imageData
  const n = width * height
  const gray = new Uint8Array(n)

  if (channel === 'red') {
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      gray[i] = data[p]
    }
    return gray
  }

  if (channel === 'max') {
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const r = data[p]
      const g = data[p + 1]
      const b = data[p + 2]
      gray[i] = r >= g ? (r >= b ? r : b) : g >= b ? g : b
    }
    return gray
  }

  for (let i = 0, p = 0; i < n; i++, p += 4) {
    // Fast integer approximation of 0.299R + 0.587G + 0.114B
    gray[i] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8
  }
  return gray
}

function grayBufferToRGBA(gray, width, height) {
  const n = width * height
  const out = new Uint8ClampedArray(n * 4)
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const v = gray[i]
    out[p] = v
    out[p + 1] = v
    out[p + 2] = v
    out[p + 3] = 255
  }
  return { data: out, width, height }
}

/**
 * Explicit pixel inversion (255 - gray) converting white/light bars on dark
 * backgrounds into standard dark bars on a bright background.
 */
export function invertImageData(imageData, { channel = 'luma' } = {}) {
  const { width, height } = imageData
  const gray = extractGrayscaleBuffer(imageData, channel)
  for (let i = 0; i < gray.length; i++) {
    gray[i] = 255 - gray[i]
  }
  return grayBufferToRGBA(gray, width, height)
}

/**
 * Grayscale conversion with percentile auto-contrast stretching (2nd–98th
 * percentile mapped to [0, 255]) and optional polarity inversion.
 */
export function enhanceContrastImageData(
  imageData,
  {
    lowPercentile = 0.02,
    highPercentile = 0.98,
    invert = false,
    channel = 'luma',
    gamma = 1,
  } = {}
) {
  const { width, height } = imageData
  const gray = extractGrayscaleBuffer(imageData, channel)
  const n = gray.length

  const hist = new Uint32Array(256)
  for (let i = 0; i < n; i++) {
    hist[gray[i]]++
  }

  const lowTarget = Math.floor(n * lowPercentile)
  const highTarget = Math.ceil(n * highPercentile)

  let low = 0
  let acc = 0
  for (let i = 0; i < 256; i++) {
    acc += hist[i]
    if (acc >= lowTarget) {
      low = i
      break
    }
  }

  let high = 255
  acc = 0
  for (let i = 0; i < 256; i++) {
    acc += hist[i]
    if (acc >= highTarget) {
      high = i
      break
    }
  }

  const span = Math.max(12, high - low)
  const lut = new Uint8Array(256)
  const invSpan = 1 / span
  for (let i = 0; i < 256; i++) {
    let norm = (i - low) * invSpan
    if (norm < 0) norm = 0
    else if (norm > 1) norm = 1
    if (gamma !== 1) norm = Math.pow(norm, gamma)
    const mapped = clampByte(Math.round(norm * 255))
    lut[i] = invert ? 255 - mapped : mapped
  }

  for (let i = 0; i < n; i++) {
    gray[i] = lut[gray[i]]
  }

  return grayBufferToRGBA(gray, width, height)
}

/**
 * Fast O(W*H) Bradley-Roth integral-image adaptive thresholding.
 * Handles glossy plastic specular reflections and uneven illumination where
 * global thresholding loses half of the barcode.
 */
export function adaptiveThresholdImageData(
  imageData,
  {
    windowRatio = 0.055,
    minRadius = 10,
    maxRadius = 42,
    thresholdFactor = 0.08,
    invert = false,
    channel = 'luma',
  } = {}
) {
  const { width, height } = imageData
  const gray = extractGrayscaleBuffer(imageData, channel)
  const n = width * height

  if (invert) {
    for (let i = 0; i < n; i++) {
      gray[i] = 255 - gray[i]
    }
  }

  // Build 1-padded summed-area table: integral[(y + 1) * stride + (x + 1)]
  const stride = width + 1
  const integral = new Float64Array(stride * (height + 1))
  for (let y = 0; y < height; y++) {
    let rowSum = 0
    const srcRow = y * width
    const dstRow = (y + 1) * stride
    const prevRow = y * stride
    for (let x = 0; x < width; x++) {
      rowSum += gray[srcRow + x]
      integral[dstRow + x + 1] = integral[prevRow + x + 1] + rowSum
    }
  }

  const radius = Math.max(
    minRadius,
    Math.min(maxRadius, Math.round(Math.min(width, height) * windowRatio))
  )
  const scale = 1 - thresholdFactor
  const out = new Uint8ClampedArray(n * 4)

  for (let y = 0; y < height; y++) {
    const y1 = y - radius < 0 ? 0 : y - radius
    const y2 = y + radius >= height ? height - 1 : y + radius
    const rowTop = y1 * stride
    const rowBot = (y2 + 1) * stride
    const srcRow = y * width
    const boxH = y2 - y1 + 1

    for (let x = 0; x < width; x++) {
      const x1 = x - radius < 0 ? 0 : x - radius
      const x2 = x + radius >= width ? width - 1 : x + radius
      const count = boxH * (x2 - x1 + 1)
      const sum =
        integral[rowBot + x2 + 1] -
        integral[rowTop + x2 + 1] -
        integral[rowBot + x1] +
        integral[rowTop + x1]

      const val = gray[srcRow + x] * count < sum * scale ? 0 : 255
      const p = (srcRow + x) * 4
      out[p] = val
      out[p + 1] = val
      out[p + 2] = val
      out[p + 3] = 255
    }
  }

  return { data: out, width, height }
}

/**
 * Exact lossless 90°, 180°, or 270° clockwise rotation of an RGBA ImageData.
 * Preserves sharp bar edges with zero resampling blur.
 */
export function rotateRightAngleImageData(imageData, angleDeg) {
  const norm = ((angleDeg % 360) + 360) % 360
  if (norm === 0) return imageData

  const { data, width, height } = imageData
  if (norm === 180) {
    const out = new Uint8ClampedArray(data.length)
    const total = width * height
    for (let i = 0; i < total; i++) {
      const src = i * 4
      const dst = (total - 1 - i) * 4
      out[dst] = data[src]
      out[dst + 1] = data[src + 1]
      out[dst + 2] = data[src + 2]
      out[dst + 3] = data[src + 3]
    }
    return { data: out, width, height }
  }

  const outW = height
  const outH = width
  const out = new Uint8ClampedArray(data.length)

  if (norm === 90) {
    for (let y = 0; y < height; y++) {
      const srcRow = y * width
      const dstCol = height - 1 - y
      for (let x = 0; x < width; x++) {
        const src = (srcRow + x) * 4
        const dst = (x * outW + dstCol) * 4
        out[dst] = data[src]
        out[dst + 1] = data[src + 1]
        out[dst + 2] = data[src + 2]
        out[dst + 3] = data[src + 3]
      }
    }
    return { data: out, width: outW, height: outH }
  }

  if (norm === 270) {
    for (let y = 0; y < height; y++) {
      const srcRow = y * width
      for (let x = 0; x < width; x++) {
        const src = (srcRow + x) * 4
        const dst = ((width - 1 - x) * outW + y) * 4
        out[dst] = data[src]
        out[dst + 1] = data[src + 1]
        out[dst + 2] = data[src + 2]
        out[dst + 3] = data[src + 3]
      }
    }
    return { data: out, width: outW, height: outH }
  }

  return imageData
}

/**
 * Crops a clamped rectangular sub-region from an RGBA ImageData without mutating the source.
 */
export function cropImageData(imageData, { x, y, width, height }) {
  const srcW = imageData.width
  const srcH = imageData.height
  const sx = Math.max(0, Math.min(srcW - 1, Math.floor(x)))
  const sy = Math.max(0, Math.min(srcH - 1, Math.floor(y)))
  const sw = Math.max(1, Math.min(srcW - sx, Math.ceil(width)))
  const sh = Math.max(1, Math.min(srcH - sy, Math.ceil(height)))

  if (sx === 0 && sy === 0 && sw === srcW && sh === srcH) {
    return imageData
  }

  const out = new Uint8ClampedArray(sw * sh * 4)
  const srcData = imageData.data
  const rowBytes = sw * 4
  for (let row = 0; row < sh; row++) {
    const srcOffset = ((sy + row) * srcW + sx) * 4
    out.set(srcData.subarray(srcOffset, srcOffset + rowBytes), row * rowBytes)
  }
  return { data: out, width: sw, height: sh }
}

/**
 * Applies a 3x3 unsharp-mask sharpening pass to restore crisp bar edges on
 * slightly soft or upscaled barcode crops.
 */
export function sharpenImageData(imageData, strength = 0.6) {
  const { width, height } = imageData
  if (width < 3 || height < 3 || strength <= 0) return imageData

  const gray = extractGrayscaleBuffer(imageData, 'luma')
  const out = new Uint8ClampedArray(width * height * 4)
  const centerWeight = 1 + 4 * strength

  for (let y = 0; y < height; y++) {
    const row = y * width
    const yUp = y > 0 ? (y - 1) * width : row
    const yDn = y < height - 1 ? (y + 1) * width : row

    for (let x = 0; x < width; x++) {
      const xL = x > 0 ? x - 1 : x
      const xR = x < width - 1 ? x + 1 : x
      const c = gray[row + x]
      const neighbors =
        gray[yUp + x] + gray[yDn + x] + gray[row + xL] + gray[row + xR]
      const val = clampByte(Math.round(c * centerWeight - neighbors * strength))
      const p = (row + x) * 4
      out[p] = val
      out[p + 1] = val
      out[p + 2] = val
      out[p + 3] = 255
    }
  }

  return { data: out, width, height }
}

/**
 * Bilinearly scales an RGBA ImageData (used to upscale small barcode crops so
 * narrow EAN-13 bars have enough pixels per module) with optional sharpening.
 */
export function scaleImageData(
  imageData,
  scaleFactor,
  { maxDim = 1500, sharpenStrength = 0 } = {}
) {
  const { data, width, height } = imageData
  const cappedFactor = Math.min(scaleFactor, maxDim / Math.max(width, height))
  if (Math.abs(cappedFactor - 1) < 0.05 || cappedFactor <= 0) {
    return sharpenStrength > 0 ? sharpenImageData(imageData, sharpenStrength) : imageData
  }

  const dstW = Math.max(1, Math.round(width * cappedFactor))
  const dstH = Math.max(1, Math.round(height * cappedFactor))
  const out = new Uint8ClampedArray(dstW * dstH * 4)

  const xRatio = width / dstW
  const yRatio = height / dstH

  for (let dy = 0; dy < dstH; dy++) {
    const sy = (dy + 0.5) * yRatio - 0.5
    const y0 = sy < 0 ? 0 : sy >= height - 1 ? height - 1 : sy | 0
    const y1 = y0 + 1 < height ? y0 + 1 : y0
    const wy = sy - y0 < 0 ? 0 : sy - y0 > 1 ? 1 : sy - y0
    const wy0 = 1 - wy

    const row0 = y0 * width
    const row1 = y1 * width
    const dstRow = dy * dstW

    for (let dx = 0; dx < dstW; dx++) {
      const sx = (dx + 0.5) * xRatio - 0.5
      const x0 = sx < 0 ? 0 : sx >= width - 1 ? width - 1 : sx | 0
      const x1 = x0 + 1 < width ? x0 + 1 : x0
      const wx = sx - x0 < 0 ? 0 : sx - x0 > 1 ? 1 : sx - x0
      const wx0 = 1 - wx

      const p00 = (row0 + x0) * 4
      const p10 = (row0 + x1) * 4
      const p01 = (row1 + x0) * 4
      const p11 = (row1 + x1) * 4

      const w00 = wx0 * wy0
      const w10 = wx * wy0
      const w01 = wx0 * wy
      const w11 = wx * wy

      const dp = (dstRow + dx) * 4
      out[dp] = clampByte(
        data[p00] * w00 + data[p10] * w10 + data[p01] * w01 + data[p11] * w11
      )
      out[dp + 1] = clampByte(
        data[p00 + 1] * w00 +
          data[p10 + 1] * w10 +
          data[p01 + 1] * w01 +
          data[p11 + 1] * w11
      )
      out[dp + 2] = clampByte(
        data[p00 + 2] * w00 +
          data[p10 + 2] * w10 +
          data[p01 + 2] * w01 +
          data[p11 + 2] * w11
      )
      out[dp + 3] = 255
    }
  }

  const scaled = { data: out, width: dstW, height: dstH }
  return sharpenStrength > 0 ? sharpenImageData(scaled, sharpenStrength) : scaled
}

/**
 * Detects candidate barcode regions (both horizontal 0°/180° and vertical 90°/270°
 * 1D barcodes, plus dense 2D codes) using directional gradient density on a coarse
 * grid, then expands each candidate box generously to preserve quiet zones.
 */
export function detectBarcodeRegions(imageData, { maxRegions = 4 } = {}) {
  const { width, height } = imageData
  if (width < 64 || height < 64) return []

  // Work on a compact working grid (~240px max side) so ROI detection takes ~1-3ms
  const sampleStep = Math.max(1, Math.floor(Math.max(width, height) / 240))
  const sw = Math.max(8, Math.floor(width / sampleStep))
  const sh = Math.max(8, Math.floor(height / sampleStep))
  const gray = new Uint8Array(sw * sh)
  const data = imageData.data

  for (let y = 0; y < sh; y++) {
    const srcRow = y * sampleStep * width
    const dstRow = y * sw
    for (let x = 0; x < sw; x++) {
      const p = (srcRow + x * sampleStep) * 4
      gray[dstRow + x] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8
    }
  }

  // Divide sampled image into a 16x16 energy grid tracking horizontal-bar vs vertical-bar density
  const cols = Math.min(16, Math.max(6, Math.floor(sw / 10)))
  const rows = Math.min(16, Math.max(6, Math.floor(sh / 10)))
  const cellW = sw / cols
  const cellH = sh / rows

  const horizScore = new Float32Array(cols * rows)
  const vertScore = new Float32Array(cols * rows)
  const cellCounts = new Uint32Array(cols * rows)

  for (let y = 1; y < sh - 1; y++) {
    const gr = Math.min(rows - 1, Math.floor(y / cellH))
    const rowOff = y * sw
    const upOff = (y - 1) * sw
    const dnOff = (y + 1) * sw
    for (let x = 1; x < sw - 1; x++) {
      const gc = Math.min(cols - 1, Math.floor(x / cellW))
      const idx = gr * cols + gc
      const gx = Math.abs(gray[rowOff + x + 1] - gray[rowOff + x - 1])
      const gy = Math.abs(gray[dnOff + x] - gray[upOff + x])
      // Horizontal 1D barcode has strong Gx and weak Gy; vertical 90°/270° has strong Gy and weak Gx
      horizScore[idx] += Math.max(0, gx - gy * 0.65)
      vertScore[idx] += Math.max(0, gy - gx * 0.65)
      cellCounts[idx] += 1
    }
  }

  for (let i = 0; i < cols * rows; i++) {
    const c = cellCounts[i] || 1
    horizScore[i] /= c
    vertScore[i] /= c
  }

  function extractOrientationBoxes(scores, orientation) {
    let maxVal = 0
    let sumVal = 0
    for (let i = 0; i < scores.length; i++) {
      if (scores[i] > maxVal) maxVal = scores[i]
      sumVal += scores[i]
    }
    const meanVal = sumVal / Math.max(1, scores.length)
    if (maxVal < 6 || maxVal < meanVal * 1.45) return []

    const threshold = Math.max(meanVal * 1.6, maxVal * 0.42)
    const visited = new Uint8Array(scores.length)
    const components = []

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const startIdx = r * cols + c
        if (visited[startIdx] || scores[startIdx] < threshold) continue

        // BFS connected component of high-gradient cells
        const queue = [[r, c]]
        visited[startIdx] = 1
        let minR = r
        let maxR = r
        let minC = c
        let maxC = c
        let peak = scores[startIdx]
        let totalEnergy = 0

        while (queue.length > 0) {
          const [cr, cc] = queue.shift()
          const cIdx = cr * cols + cc
          totalEnergy += scores[cIdx]
          if (scores[cIdx] > peak) peak = scores[cIdx]
          if (cr < minR) minR = cr
          if (cr > maxR) maxR = cr
          if (cc < minC) minC = cc
          if (cc > maxC) maxC = cc

          for (let dr = -1; dr <= 1; dr++) {
            for (let dc = -1; dc <= 1; dc++) {
              if (dr === 0 && dc === 0) continue
              const nr = cr + dr
              const nc = cc + dc
              if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue
              const nIdx = nr * cols + nc
              if (!visited[nIdx] && scores[nIdx] >= threshold * 0.72) {
                visited[nIdx] = 1
                queue.push([nr, nc])
              }
            }
          }
        }

        const rawX = minC * cellW * sampleStep
        const rawY = minR * cellH * sampleStep
        const rawW = (maxC - minC + 1) * cellW * sampleStep
        const rawH = (maxR - minR + 1) * cellH * sampleStep

        // Skip boxes that already span nearly the entire image
        if (rawW > width * 0.9 && rawH > height * 0.9) continue

        // Generous quiet-zone margin (~28% of region + minimum 32px) so EAN-13
        // start/end quiet zones are never clipped off.
        const padX = Math.max(32, Math.round(rawW * 0.32))
        const padY = Math.max(32, Math.round(rawH * 0.32))

        const x = Math.max(0, Math.floor(rawX - padX))
        const y = Math.max(0, Math.floor(rawY - padY))
        const right = Math.min(width, Math.ceil(rawX + rawW + padX))
        const bottom = Math.min(height, Math.ceil(rawY + rawH + padY))

        components.push({
          x,
          y,
          width: Math.max(1, right - x),
          height: Math.max(1, bottom - y),
          orientation, // 'horizontal' | 'vertical'
          score: peak * 0.65 + totalEnergy * 0.35,
        })
      }
    }

    return components
  }

  const allBoxes = [
    ...extractOrientationBoxes(horizScore, 'horizontal'),
    ...extractOrientationBoxes(vertScore, 'vertical'),
  ].sort((a, b) => b.score - a.score)

  // Deduplicate strongly overlapping boxes
  const kept = []
  for (const box of allBoxes) {
    const overlapsExisting = kept.some((k) => {
      const ix = Math.max(0, Math.min(k.x + k.width, box.x + box.width) - Math.max(k.x, box.x))
      const iy = Math.max(0, Math.min(k.y + k.height, box.y + box.height) - Math.max(k.y, box.y))
      const inter = ix * iy
      const minArea = Math.min(k.width * k.height, box.width * box.height)
      return minArea > 0 && inter / minArea > 0.72 && k.orientation === box.orientation
    })
    if (!overlapsExisting) {
      kept.push(box)
      if (kept.length >= maxRegions) break
    }
  }

  return kept
}

/**
 * Generates deterministic overlapping fallback crop windows (center + 4 quadrants)
 * with generous overlap so a small off-center barcode is never split across edges.
 */
export function buildFallbackTileRegions(width, height) {
  if (width < 480 && height < 480) return []
  const tileW = Math.round(width * 0.62)
  const tileH = Math.round(height * 0.62)
  const rightX = Math.max(0, width - tileW)
  const bottomY = Math.max(0, height - tileH)
  const centerX = Math.floor((width - tileW) / 2)
  const centerY = Math.floor((height - tileH) / 2)

  return [
    { x: centerX, y: centerY, width: tileW, height: tileH, orientation: 'any' },
    { x: 0, y: 0, width: tileW, height: tileH, orientation: 'any' },
    { x: rightX, y: 0, width: tileW, height: tileH, orientation: 'any' },
    { x: 0, y: bottomY, width: tileW, height: tileH, orientation: 'any' },
    { x: rightX, y: bottomY, width: tileW, height: tileH, orientation: 'any' },
  ]
}

/**
 * Comprehensive progressive decoding pipeline for still ImageData frames.
 * Starts with zero-overhead passes on original dimensions and escalates ONLY when
 * earlier stages return no valid barcode:
 *   1) Original image (standard passes — preserves original dimensions)
 *   2) Explicit 90° / 270° / 180° rotations
 *   3) Explicit inverted (white-on-dark-blue/black) at 0°, 90°, 270°, 180°
 *   4) Grayscale + contrast-enhanced (normal & inverted) at 0°, 90°, 270°
 *   5) Adaptive thresholding (normal & inverted, handles glossy glare & uneven lighting)
 *   6) Targeted gradient ROI crops (preserving quiet zones) + 2x upscale & sharpen
 *   7) Enhanced-mode deep passes (red-channel dark-blue boost, extra threshold offsets,
 *      and overlapping tile upscales for tiny off-center labels)
 */
export async function decodeImageDataProgressive(
  imageData,
  decodeImageFn,
  { enhanced = false, skipOriginal = false } = {}
) {
  if (!imageData || !imageData.width || !imageData.height) return null

  async function tryDecode(img, readerPreset = 'default', meta = {}) {
    const hit = await decodeImageFn(img, readerPreset)
    if (hit) {
      return { ...hit, ...meta }
    }
    return null
  }

  // Stage 1: Original image untouched (fast path for normal scans)
  let hit = null
  if (!skipOriginal) {
    hit = await tryDecode(imageData, 'multi', { pass: 'original' })
    if (hit) return hit
  }

  // Build a working-resolution copy (max 1600px) ONLY if the original photo is huge (> 1600px)
  // while keeping original full-res imageData for ROI cropping later!
  const maxSide = Math.max(imageData.width, imageData.height)
  const workImg =
    maxSide > 1600 ? scaleImageData(imageData, 1600 / maxSide, { maxDim: 1600 }) : imageData

  // Stage 2: Explicit right-angle rotations on original polarity (90°, 270°, 180°)
  for (const angle of [90, 270, 180]) {
    const rotated = rotateRightAngleImageData(workImg, angle)
    hit = await tryDecode(rotated, 'fast', { pass: `rotate-${angle}` })
    if (hit) return hit
  }

  // Stage 3: Explicit inverted passes (0°, 90°, 270°, 180°) for white-on-dark packaging
  const inverted0 = invertImageData(workImg)
  hit = await tryDecode(inverted0, 'fast', { pass: 'invert-0' })
  if (hit) return hit

  for (const angle of [90, 270, 180]) {
    const invRot = rotateRightAngleImageData(inverted0, angle)
    hit = await tryDecode(invRot, 'fast', { pass: `invert-${angle}` })
    if (hit) return hit
  }

  // Stage 4: Grayscale + percentile contrast enhancement (normal & inverted, 0°/90°/270°)
  const contrastNorm = enhanceContrastImageData(workImg, { invert: false })
  for (const angle of [0, 90, 270]) {
    const img = angle === 0 ? contrastNorm : rotateRightAngleImageData(contrastNorm, angle)
    hit = await tryDecode(img, 'fast', { pass: `contrast-${angle}` })
    if (hit) return hit
  }

  const contrastInv = enhanceContrastImageData(workImg, { invert: true })
  for (const angle of [0, 90, 270]) {
    const img = angle === 0 ? contrastInv : rotateRightAngleImageData(contrastInv, angle)
    hit = await tryDecode(img, 'fast', { pass: `contrast-invert-${angle}` })
    if (hit) return hit
  }

  // Stage 5: Adaptive thresholding (glare & uneven illumination, normal & inverted)
  const adaptiveOffsets = enhanced ? [0.08, 0.04, 0.14] : [0.08]
  for (const offset of adaptiveOffsets) {
    const adaptNorm = adaptiveThresholdImageData(workImg, {
      thresholdFactor: offset,
      invert: false,
    })
    for (const angle of [0, 90, 270]) {
      const img = angle === 0 ? adaptNorm : rotateRightAngleImageData(adaptNorm, angle)
      hit = await tryDecode(img, 'binary', { pass: `adaptive-${angle}` })
      if (hit) return hit
    }

    const adaptInv = adaptiveThresholdImageData(workImg, {
      thresholdFactor: offset,
      invert: true,
    })
    for (const angle of [0, 90, 270]) {
      const img = angle === 0 ? adaptInv : rotateRightAngleImageData(adaptInv, angle)
      hit = await tryDecode(img, 'binary', { pass: `adaptive-invert-${angle}` })
      if (hit) return hit
    }
  }

  // Stage 6: Targeted barcode-region (ROI) cropping from FULL-RES original image
  // with quiet-zone preservation + upscaling & sharpening for small barcodes
  const roiRegions = detectBarcodeRegions(imageData, { maxRegions: enhanced ? 5 : 3 })
  for (const region of roiRegions) {
    const cropped = cropImageData(imageData, region)
    const cropMax = Math.max(cropped.width, cropped.height)
    const targetScale = cropMax < 720 ? Math.min(2.5, 960 / Math.max(1, cropMax)) : 1
    const prepared =
      targetScale > 1.1
        ? scaleImageData(cropped, targetScale, { maxDim: 1400, sharpenStrength: 0.5 })
        : sharpenImageData(cropped, 0.45)

    // Prioritize the detected orientation first so 90°/270° vertical ROI decodes immediately
    const angles = region.orientation === 'vertical' ? [90, 270, 0] : [0, 90, 270]

    for (const angle of angles) {
      const oriented = angle === 0 ? prepared : rotateRightAngleImageData(prepared, angle)
      hit = await tryDecode(oriented, 'fast', { pass: `roi-${angle}` })
      if (hit) return hit

      const roiContrastInv = enhanceContrastImageData(oriented, { invert: true })
      hit = await tryDecode(roiContrastInv, 'fast', { pass: `roi-contrast-invert-${angle}` })
      if (hit) return hit

      const roiContrast = enhanceContrastImageData(oriented, { invert: false })
      hit = await tryDecode(roiContrast, 'fast', { pass: `roi-contrast-${angle}` })
      if (hit) return hit

      const roiAdaptInv = adaptiveThresholdImageData(oriented, {
        thresholdFactor: 0.08,
        invert: true,
      })
      hit = await tryDecode(roiAdaptInv, 'binary', { pass: `roi-adaptive-invert-${angle}` })
      if (hit) return hit

      const roiAdapt = adaptiveThresholdImageData(oriented, {
        thresholdFactor: 0.08,
        invert: false,
      })
      hit = await tryDecode(roiAdapt, 'binary', { pass: `roi-adaptive-${angle}` })
      if (hit) return hit
    }
  }

  // Stage 7: Deep enhanced passes (red-channel extraction for dark-blue glossy labels +
  // deterministic overlapping tile upscales for tiny off-center barcodes)
  const redInv = enhanceContrastImageData(workImg, {
    invert: true,
    channel: 'red',
    lowPercentile: 0.01,
    highPercentile: 0.99,
  })
  for (const angle of [0, 90, 270]) {
    const img = angle === 0 ? redInv : rotateRightAngleImageData(redInv, angle)
    hit = await tryDecode(img, 'fast', { pass: `red-invert-${angle}` })
    if (hit) return hit
  }

  const redAdaptInv = adaptiveThresholdImageData(workImg, {
    thresholdFactor: 0.07,
    invert: true,
    channel: 'red',
  })
  for (const angle of [0, 90, 270]) {
    const img = angle === 0 ? redAdaptInv : rotateRightAngleImageData(redAdaptInv, angle)
    hit = await tryDecode(img, 'binary', { pass: `red-adaptive-invert-${angle}` })
    if (hit) return hit
  }

  if (enhanced) {
    const tiles = buildFallbackTileRegions(imageData.width, imageData.height)
    for (const tile of tiles) {
      const cropped = cropImageData(imageData, tile)
      const cropMax = Math.max(cropped.width, cropped.height)
      const prepared =
        cropMax < 900
          ? scaleImageData(cropped, Math.min(2, 1100 / Math.max(1, cropMax)), {
              maxDim: 1300,
              sharpenStrength: 0.55,
            })
          : scaleImageData(cropped, Math.min(1, 1200 / cropMax), {
              maxDim: 1200,
              sharpenStrength: 0.45,
            })

      for (const angle of [0, 90, 270]) {
        const oriented = angle === 0 ? prepared : rotateRightAngleImageData(prepared, angle)
        hit = await tryDecode(oriented, 'fast', { pass: `tile-${angle}` })
        if (hit) return hit

        const tileInv = enhanceContrastImageData(oriented, { invert: true, channel: 'red' })
        hit = await tryDecode(tileInv, 'fast', { pass: `tile-inv-${angle}` })
        if (hit) return hit

        const tileAdaptInv = adaptiveThresholdImageData(oriented, {
          thresholdFactor: 0.08,
          invert: true,
        })
        hit = await tryDecode(tileAdaptInv, 'binary', { pass: `tile-adapt-inv-${angle}` })
        if (hit) return hit
      }
    }
  }

  return null
}
