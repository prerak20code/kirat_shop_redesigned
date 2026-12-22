import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader'
import readerWasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url'
import {
  CAMERA_FALLBACK_STRATEGIES,
  CAMERA_FAST_STRATEGIES,
  NATIVE_DETECTOR_FORMATS,
  PHOTO_READER_PASSES,
  PHOTO_ROTATION_FALLBACK_ANGLES,
  createScanConsensus,
  pickBestReadResult,
} from '../lib/scanConsensus'
import {
  adaptiveThresholdImageData,
  cropImageData,
  decodeImageDataProgressive,
  detectBarcodeRegions,
  enhanceContrastImageData,
  invertImageData,
  rotateRightAngleImageData,
  scaleImageData,
  sharpenImageData,
} from '../lib/barcodeImagePreprocess'

// Configure ZXing-C++ WebAssembly once to load the locally bundled .wasm file
// (zero CDN dependency — works offline, in iframes, and under GitHub Pages subpaths).
let wasmReadyPromise = null
export function ensureScannerEngineReady() {
  if (!wasmReadyPromise) {
    wasmReadyPromise = Promise.resolve(
      prepareZXingModule({
        overrides: {
          locateFile: (path, prefix) => {
            if (path.endsWith('.wasm')) return readerWasmUrl
            return `${prefix}${path}`
          },
        },
        fireImmediately: true,
      })
    ).catch((err) => {
      wasmReadyPromise = null
      throw err
    })
  }
  return wasmReadyPromise
}

// Create native BarcodeDetector when available (Android Chrome ML Kit / macOS Vision).
// Reads 1D & 2D codes at arbitrary 0°-360° angles using hardware acceleration.
async function createNativeDetector() {
  if (typeof window === 'undefined' || typeof window.BarcodeDetector !== 'function') {
    return null
  }
  try {
    let formats = NATIVE_DETECTOR_FORMATS
    if (typeof window.BarcodeDetector.getSupportedFormats === 'function') {
      const supported = await window.BarcodeDetector.getSupportedFormats()
      const filtered = NATIVE_DETECTOR_FORMATS.filter((f) => supported.includes(f))
      if (filtered.length === 0) return null
      formats = filtered
    }
    return new window.BarcodeDetector({ formats })
  } catch {
    return null
  }
}

// Human-readable summary of all symbologies supported by the universal reader.
export const SUPPORTED_FORMATS_SUMMARY =
  'All 1D & 2D (0°–360°): QR, DataMatrix, EAN/UPC, Code 128/39/93, Codabar, ITF, DataBar, PDF417, Aztec'

/**
 * Helper: renders a source image/video frame onto a canvas, optionally cropped
 * to center and/or rotated by `angleDeg`. Right-angle rotations (90°/180°/270°)
 * are applied via lossless pixel rotation for sharp bar edges.
 */
function renderFrameToCanvas(
  canvas,
  ctx,
  source,
  sourceW,
  sourceH,
  { crop = 'full', angleDeg = 0, maxDim = 1024 }
) {
  let sx = 0
  let sy = 0
  let sw = sourceW
  let sh = sourceH

  if (crop === 'center') {
    // Generous balanced crop works for both portrait and landscape phones
    sw = Math.floor(sourceW * 0.86)
    sh = Math.floor(sourceH * 0.72)
    sx = Math.floor((sourceW - sw) / 2)
    sy = Math.floor((sourceH - sh) / 2)
  }

  const scale = maxDim > 0 ? Math.min(1, maxDim / Math.max(sw, sh)) : 1
  const dw = Math.max(1, Math.round(sw * scale))
  const dh = Math.max(1, Math.round(sh * scale))

  const normAngle = ((angleDeg % 360) + 360) % 360
  if (normAngle === 0 || normAngle === 90 || normAngle === 180 || normAngle === 270) {
    if (canvas.width !== dw || canvas.height !== dh) {
      canvas.width = dw
      canvas.height = dh
    }
    ctx.drawImage(source, sx, sy, sw, sh, 0, 0, dw, dh)
    const raw = ctx.getImageData(0, 0, dw, dh)
    return normAngle === 0 ? raw : rotateRightAngleImageData(raw, normAngle)
  }

  const rad = (angleDeg * Math.PI) / 180
  const cos = Math.abs(Math.cos(rad))
  const sin = Math.abs(Math.sin(rad))
  const rw = Math.max(1, Math.ceil(dw * cos + dh * sin))
  const rh = Math.max(1, Math.ceil(dw * sin + dh * cos))

  if (canvas.width !== rw || canvas.height !== rh) {
    canvas.width = rw
    canvas.height = rh
  }

  ctx.save()
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, rw, rh)
  ctx.translate(rw / 2, rh / 2)
  ctx.rotate(rad)
  ctx.drawImage(source, sx, sy, sw, sh, -dw / 2, -dh / 2, dw, dh)
  ctx.restore()

  return ctx.getImageData(0, 0, rw, rh)
}

/**
 * Loads an uploaded File or Blob into a drawable source (`ImageBitmap` preferred,
 * falling back to `HTMLImageElement`) while preserving original pixel dimensions.
 */
async function loadDrawableImage(fileOrBlob) {
  try {
    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(fileOrBlob)
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close?.(),
      }
    }
  } catch {
    // Fall back to Image + ObjectURL below
  }

  if (typeof Image === 'undefined' || typeof URL === 'undefined') {
    return null
  }

  return new Promise((resolve) => {
    const url = URL.createObjectURL(fileOrBlob)
    const img = new Image()
    img.onload = () => {
      resolve({
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        cleanup: () => URL.revokeObjectURL(url),
      })
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      resolve(null)
    }
    img.src = url
  })
}

/**
 * Draws a processed RGBA ImageData buffer onto a scratch canvas so native
 * BarcodeDetector (when available) can also inspect enhanced/inverted/ROI frames.
 */
function putImageDataOnCanvas(canvas, ctx, imageData) {
  if (!canvas || !ctx || typeof ImageData === 'undefined') return false
  if (canvas.width !== imageData.width || canvas.height !== imageData.height) {
    canvas.width = imageData.width
    canvas.height = imageData.height
  }
  const pixels =
    imageData.data instanceof Uint8ClampedArray
      ? imageData.data
      : new Uint8ClampedArray(imageData.data)
  ctx.putImageData(new ImageData(pixels, imageData.width, imageData.height), 0, 0)
  return true
}

/**
 * Decodes any 1D or 2D barcode from an uploaded photo / File / Blob using a
 * progressive pipeline that preserves original dimensions on normal scans and
 * escalates cleanly for difficult automotive packaging:
 * 0) Native ML Kit BarcodeDetector on original image (when available)
 * 1) Direct multi-pass ZXing-C++ WASM on original file (zero extra processing)
 * 2) Progressive ImageData pipeline: 90°/270°/180° rotations, explicit inversion,
 *    contrast stretching, integral-image adaptive thresholding, gradient ROI
 *    cropping (preserving quiet zones) + upscaling & sharpening, and red-channel
 *    dark-blue extraction (plus overlapping tile upscales in `enhanced` mode)
 * 3) Diagonal rotation fallback (±15°/±30°/±45°, normal & inverted/adaptive).
 */
export async function scanImageFile(fileOrBlob, { enhanced = false } = {}) {
  if (!fileOrBlob) return null

  const loaded = await loadDrawableImage(fileOrBlob)
  const nativeDetector = await createNativeDetector()

  try {
    // Pass 0: Native ML Kit BarcodeDetector on the full original image (fast, 360°)
    if (loaded && nativeDetector) {
      try {
        const nativeResults = await nativeDetector.detect(loaded.source)
        const bestNative = pickBestReadResult(nativeResults)
        if (bestNative) {
          return { ...bestNative, source: 'photo', engine: 'native', pass: 'native-original' }
        }
      } catch {
        // Fall through to ZXing-WASM multi-pass
      }
    }

    // Pass 1: Direct ZXing-C++ WASM on the unmodified original file/blob
    await ensureScannerEngineReady()
    const directPasses = enhanced ? [PHOTO_READER_PASSES[0]] : PHOTO_READER_PASSES
    for (const passOptions of directPasses) {
      try {
        const results = await readBarcodes(fileOrBlob, passOptions)
        const best = pickBestReadResult(results)
        if (best) {
          return { ...best, source: 'photo', engine: 'wasm', pass: 'original' }
        }
      } catch {
        // Try next pass
      }
    }

    // Pass 2: Comprehensive progressive pixel-preprocessing pipeline
    if (loaded && typeof document !== 'undefined') {
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      const scratchCanvas = nativeDetector ? document.createElement('canvas') : null
      const scratchCtx = scratchCanvas?.getContext('2d', { willReadFrequently: true }) || null

      if (ctx) {
        // Preserve original dimensions up to 3200px (avoiding unnecessary downscaling
        // while keeping extreme high-MP camera photos within canvas memory bounds).
        const fullImageData = renderFrameToCanvas(
          canvas,
          ctx,
          loaded.source,
          loaded.width,
          loaded.height,
          { crop: 'full', angleDeg: 0, maxDim: 3200 }
        )

        const fastPass = {
          ...PHOTO_READER_PASSES[0],
          tryRotate: false,
          minLineCount: 1,
        }
        const binaryPass = {
          ...PHOTO_READER_PASSES[3],
          tryRotate: false,
          tryInvert: false,
          tryDownscale: false,
          minLineCount: 1,
        }

        const decodeImageFn = async (imgData, preset) => {
          const passList =
            preset === 'binary'
              ? [binaryPass]
              : preset === 'multi'
                ? PHOTO_READER_PASSES
                : [fastPass]

          for (const opts of passList) {
            try {
              const results = await readBarcodes(imgData, opts)
              const best = pickBestReadResult(results)
              if (best) return { ...best, engine: 'wasm' }
            } catch {
              // Continue
            }
          }

          // Also let native hardware detector inspect preprocessed/ROI frames if available
          if (nativeDetector && scratchCanvas && scratchCtx) {
            try {
              if (putImageDataOnCanvas(scratchCanvas, scratchCtx, imgData)) {
                const nativeResults = await nativeDetector.detect(scratchCanvas)
                const bestNative = pickBestReadResult(nativeResults)
                if (bestNative) return { ...bestNative, engine: 'native' }
              }
            } catch {
              // Ignore native fallback errors
            }
          }

          return null
        }

        const progressiveHit = await decodeImageDataProgressive(fullImageData, decodeImageFn, {
          enhanced,
          skipOriginal: true,
        })
        if (progressiveHit) {
          return { ...progressiveHit, source: 'photo' }
        }

        // Pass 3: Diagonal rotation fallback for slanted/tilted labels (normal + inverted)
        for (const angleDeg of PHOTO_ROTATION_FALLBACK_ANGLES) {
          const rotated = renderFrameToCanvas(
            canvas,
            ctx,
            loaded.source,
            loaded.width,
            loaded.height,
            { crop: 'full', angleDeg, maxDim: 1300 }
          )

          const directHit = await decodeImageFn(rotated, 'fast')
          if (directHit) {
            return { ...directHit, source: 'photo', pass: `diagonal-${angleDeg}` }
          }

          const invRotated = enhanceContrastImageData(rotated, { invert: true })
          const invHit = await decodeImageFn(invRotated, 'fast')
          if (invHit) {
            return { ...invHit, source: 'photo', pass: `diagonal-invert-${angleDeg}` }
          }

          if (enhanced) {
            const adaptInv = adaptiveThresholdImageData(rotated, { invert: true })
            const adaptInvHit = await decodeImageFn(adaptInv, 'binary')
            if (adaptInvHit) {
              return { ...adaptInvHit, source: 'photo', pass: `diagonal-adaptive-invert-${angleDeg}` }
            }

            const adaptNorm = adaptiveThresholdImageData(rotated, { invert: false })
            const adaptHit = await decodeImageFn(adaptNorm, 'binary')
            if (adaptHit) {
              return { ...adaptHit, source: 'photo', pass: `diagonal-adaptive-${angleDeg}` }
            }
          }
        }
      }
    }

    return null
  } finally {
    loaded?.cleanup?.()
  }
}

/**
 * Prepares one or more ImageData variants for a live-camera strategy without
 * running expensive pixel transformations during fast normal scans.
 */
function prepareLiveStrategyFrames(canvas, ctx, videoEl, strategy) {
  const srcW = videoEl.videoWidth
  const srcH = videoEl.videoHeight

  if (strategy.preprocess === 'roi-auto') {
    const base = renderFrameToCanvas(canvas, ctx, videoEl, srcW, srcH, {
      crop: 'full',
      angleDeg: 0,
      maxDim: strategy.maxDim || 1280,
    })
    const regions = detectBarcodeRegions(base, { maxRegions: 1 })
    if (regions.length === 0) return []

    const region = regions[0]
    const cropped = cropImageData(base, region)
    const cropMax = Math.max(cropped.width, cropped.height)
    let prepared =
      cropMax < 640
        ? scaleImageData(cropped, Math.min(2, 840 / Math.max(1, cropMax)), {
            maxDim: 1120,
            sharpenStrength: 0.45,
          })
        : sharpenImageData(cropped, 0.4)

    if (region.orientation === 'vertical') {
      prepared = rotateRightAngleImageData(prepared, 90)
    }

    // Try both standard polarity and contrast-inverted polarity on the targeted ROI
    return [prepared, enhanceContrastImageData(prepared, { invert: true })]
  }

  const base = renderFrameToCanvas(canvas, ctx, videoEl, srcW, srcH, strategy)

  switch (strategy.preprocess) {
    case 'invert':
      return [invertImageData(base)]
    case 'contrast':
      return [enhanceContrastImageData(base, { invert: false })]
    case 'contrast-invert':
      return [enhanceContrastImageData(base, { invert: true })]
    case 'adaptive':
      return [adaptiveThresholdImageData(base, { invert: false })]
    case 'adaptive-invert':
      return [adaptiveThresholdImageData(base, { invert: true })]
    default:
      return [base]
  }
}

/**
 * Decoupled universal dual-engine camera scanner adapter.
 * Combines native BarcodeDetector (0°-360° hardware when available) with
 * offline ZXing-C++ WASM using progressive fallback:
 * - Normal scans run only lightweight zero-transform passes (`CAMERA_FAST_STRATEGIES`).
 * - Only after consecutive misses does the loop interleave fallback strategies
 *   (`CAMERA_FALLBACK_STRATEGIES`: explicit inversion, 90°/270° rotation,
 *   contrast enhancement, adaptive thresholding, targeted ROI crop, and ±30°).
 * - Preserves tiered/cross-engine consensus, torch, zoom, and focus controls.
 */
export function createCameraScannerAdapter({
  elementId,
  onScan,
  onError,
  onCandidate,
  onCapabilities,
}) {
  let stream = null
  let videoEl = null
  let videoTrack = null
  let nativeDetector = null
  let wasmReady = false
  let running = false
  let loopTimer = null
  let decodingFrame = false
  let fastStrategyIndex = 0
  let fallbackStrategyIndex = 0
  let consecutiveMisses = 0
  let useFallbackNext = false
  let stickyStrategy = null
  let stickyRemainingFrames = 0
  let consecutiveDecodeErrors = 0

  let torchOn = false
  let torchSupported = false
  let zoomInfo = { supported: false, min: 1, max: 1, step: 0.1, value: 1 }
  let focusSupported = false

  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const consensus = createScanConsensus({
    consensusWindowMs: 1400,
    checksummed1DReads: 2,
    unchecksummed1DReads: 3,
    repeatCooldownMs: 1500,
  })

  function emitCapabilities() {
    onCapabilities?.({
      torchSupported,
      torchOn,
      zoomSupported: zoomInfo.supported,
      zoomMin: zoomInfo.min,
      zoomMax: zoomInfo.max,
      zoomStep: zoomInfo.step,
      zoomValue: zoomInfo.value,
      focusSupported,
      activeEngines:
        nativeDetector && wasmReady
          ? 'dual'
          : nativeDetector
            ? 'native'
            : wasmReady
              ? 'wasm'
              : 'none',
    })
  }

  async function listCameras() {
    try {
      if (!navigator.mediaDevices?.enumerateDevices) return []
      const devices = await navigator.mediaDevices.enumerateDevices()
      return devices
        .filter((d) => d.kind === 'videoinput')
        .map((d, idx) => ({
          id: d.deviceId,
          label: d.label || `Camera ${idx + 1}`,
        }))
    } catch {
      return []
    }
  }

  async function setTorch(enabled) {
    if (!videoTrack || !torchSupported) return false
    try {
      await videoTrack.applyConstraints({ advanced: [{ torch: Boolean(enabled) }] })
      torchOn = Boolean(enabled)
      emitCapabilities()
      return torchOn
    } catch {
      return torchOn
    }
  }

  async function setZoom(level) {
    if (!videoTrack || !zoomInfo.supported) return zoomInfo.value
    const clamped = Math.min(zoomInfo.max, Math.max(zoomInfo.min, Number(level) || 1))
    try {
      await videoTrack.applyConstraints({ advanced: [{ zoom: clamped }] })
      zoomInfo = { ...zoomInfo, value: clamped }
      emitCapabilities()
      return clamped
    } catch {
      return zoomInfo.value
    }
  }

  async function triggerFocus() {
    if (!videoTrack || !focusSupported) return false
    try {
      const caps = videoTrack.getCapabilities?.()
      if (Array.isArray(caps?.focusMode)) {
        if (caps.focusMode.includes('single-shot')) {
          await videoTrack.applyConstraints({ advanced: [{ focusMode: 'single-shot' }] })
        }
        if (caps.focusMode.includes('continuous')) {
          await videoTrack.applyConstraints({ advanced: [{ focusMode: 'continuous' }] })
        }
        return true
      }
    } catch {
      // Focus pulse is best-effort
    }
    return false
  }

  function handleEngineCandidate(best, engine) {
    if (!best || !running) return 'ignored'
    const verdict = consensus.push(best.code, best.format, Date.now(), 'camera', engine)
    if (verdict.status === 'accepted') {
      onScan?.(verdict.payload)
      return 'accepted'
    }
    if (verdict.status === 'verifying') {
      onCandidate?.({ ...verdict.payload, progress: verdict.progress })
      return 'verifying'
    }
    return verdict.status
  }

  function selectNextWasmStrategy() {
    // If a fallback strategy just produced a verifying 1D candidate, immediately
    // repeat that winning strategy for the next 2 frames so multi-frame consensus
    // completes smoothly without waiting for a full fallback sweep.
    if (stickyStrategy && stickyRemainingFrames > 0) {
      stickyRemainingFrames -= 1
      return stickyStrategy
    }
    stickyStrategy = null

    // Fast path: keep normal scans lightweight with zero heavy pixel transforms.
    if (consecutiveMisses < 3 || !useFallbackNext) {
      const strategy = CAMERA_FAST_STRATEGIES[fastStrategyIndex % CAMERA_FAST_STRATEGIES.length]
      fastStrategyIndex += 1
      if (consecutiveMisses >= 3) {
        useFallbackNext = true
      }
      return strategy
    }

    // Progressive fallback: interleave one specialized fallback strategy between fast frames.
    const fallback =
      CAMERA_FALLBACK_STRATEGIES[fallbackStrategyIndex % CAMERA_FALLBACK_STRATEGIES.length]
    fallbackStrategyIndex += 1
    useFallbackNext = false
    return fallback
  }

  function scheduleNextFrame(delayMs = 55) {
    if (!running) return
    clearTimeout(loopTimer)
    loopTimer = setTimeout(scanLoopTick, delayMs)
  }

  async function scanLoopTick() {
    if (!running || !videoEl || decodingFrame) return
    if (videoEl.readyState < 2 || !videoEl.videoWidth || !videoEl.videoHeight) {
      scheduleNextFrame(100)
      return
    }

    decodingFrame = true
    let ranHeavyFallback = false
    try {
      let accepted = false
      let anyHit = false

      // 1) Native ML Kit BarcodeDetector (fast hardware 360° scan directly on video)
      if (nativeDetector) {
        try {
          const nativeResults = await nativeDetector.detect(videoEl)
          if (!running) return
          const bestNative = pickBestReadResult(nativeResults)
          if (bestNative) {
            anyHit = true
            const status = handleEngineCandidate(bestNative, 'native')
            accepted = status === 'accepted'
          }
          consecutiveDecodeErrors = 0
        } catch {
          // Continue with WASM engine
        }
      }

      // 2) Offline ZXing-C++ WASM with progressive fallback escalation
      if (!accepted && wasmReady && running) {
        const strategy = selectNextWasmStrategy()
        ranHeavyFallback = strategy.tier === 'fallback'

        try {
          const frames = prepareLiveStrategyFrames(canvas, ctx, videoEl, strategy)
          let bestWasm = null

          for (const frameData of frames) {
            if (!running) return
            const wasmResults = await readBarcodes(frameData, strategy.readerOptions)
            if (!running) return
            const hit = pickBestReadResult(wasmResults)
            if (hit) {
              bestWasm = hit
              break
            }
          }

          if (bestWasm) {
            anyHit = true
            const status = handleEngineCandidate(bestWasm, 'wasm')
            if (status === 'verifying' && strategy.tier === 'fallback') {
              stickyStrategy = strategy
              stickyRemainingFrames = 2
            } else if (status === 'accepted') {
              stickyStrategy = null
              stickyRemainingFrames = 0
            }
          }
          consecutiveDecodeErrors = 0
        } catch (err) {
          consecutiveDecodeErrors += 1
          if (consecutiveDecodeErrors >= 10 && !nativeDetector) {
            onError?.(
              err?.message ||
                'Barcode engine encountered an unexpected error. Try reloading or using "Scan photo".'
            )
            await stop()
            return
          }
        }
      }

      if (anyHit) {
        consecutiveMisses = 0
        useFallbackNext = false
      } else {
        consecutiveMisses += 1
      }
    } finally {
      decodingFrame = false
      if (running) {
        scheduleNextFrame(ranHeavyFallback ? 75 : 55)
      }
    }
  }

  async function start(cameraId) {
    await stop()
    consensus.reset()
    fastStrategyIndex = 0
    fallbackStrategyIndex = 0
    consecutiveMisses = 0
    useFallbackNext = false
    stickyStrategy = null
    stickyRemainingFrames = 0
    consecutiveDecodeErrors = 0

    if (!navigator.mediaDevices?.getUserMedia) {
      const msg =
        'Camera API is unavailable in this browser or context. Use "Scan photo" or a USB scanner below.'
      onError?.(msg)
      throw new Error(msg)
    }

    const host = document.getElementById(elementId)
    if (!host) {
      const msg = 'Scanner viewport element not found.'
      onError?.(msg)
      throw new Error(msg)
    }

    try {
      // Boot both engines in parallel — if WASM fails but native works (or vice versa),
      // scanning still succeeds cleanly; if both fail, surface a real error immediately.
      const [nativeInstance, wasmOk] = await Promise.all([
        createNativeDetector(),
        ensureScannerEngineReady()
          .then(() => true)
          .catch(() => false),
      ])

      nativeDetector = nativeInstance
      wasmReady = wasmOk

      if (!nativeDetector && !wasmReady) {
        throw new Error(
          'Barcode decoder engine failed to initialize. Refresh the page or use manual / USB entry below.'
        )
      }

      const useSpecificDevice = cameraId && cameraId !== 'auto'
      const videoConstraints = useSpecificDevice
        ? {
            deviceId: { exact: cameraId },
            width: { ideal: 1920, min: 640 },
            height: { ideal: 1080, min: 480 },
          }
        : {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1920, min: 640 },
            height: { ideal: 1080, min: 480 },
          }

      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: videoConstraints,
      })

      videoTrack = stream.getVideoTracks()[0] || null
      torchOn = false
      torchSupported = false
      zoomInfo = { supported: false, min: 1, max: 1, step: 0.1, value: 1 }
      focusSupported = false

      if (videoTrack && typeof videoTrack.getCapabilities === 'function') {
        try {
          const caps = videoTrack.getCapabilities()
          const settings = videoTrack.getSettings?.() || {}
          torchSupported = Boolean(caps && caps.torch)

          if (caps?.zoom && typeof caps.zoom.max === 'number' && caps.zoom.max > caps.zoom.min) {
            zoomInfo = {
              supported: true,
              min: caps.zoom.min || 1,
              max: caps.zoom.max,
              step: caps.zoom.step || 0.1,
              value: settings.zoom || caps.zoom.min || 1,
            }
          }

          if (Array.isArray(caps?.focusMode) && caps.focusMode.length > 0) {
            focusSupported = true
            if (caps.focusMode.includes('continuous')) {
              await videoTrack.applyConstraints({
                advanced: [{ focusMode: 'continuous' }],
              })
            }
          }
        } catch {
          // Camera capability tuning is strictly best-effort
        }
      }

      emitCapabilities()

      host.innerHTML = ''
      videoEl = document.createElement('video')
      videoEl.className = 'scanner-video'
      videoEl.setAttribute('playsinline', 'true')
      videoEl.muted = true
      videoEl.autoplay = true
      videoEl.srcObject = stream
      host.appendChild(videoEl)

      await videoEl.play()
      running = true
      scheduleNextFrame(100)
    } catch (err) {
      await stop()
      const message =
        err?.name === 'NotAllowedError'
          ? 'Camera permission denied. Allow camera access, use "Scan photo", or enter a code below.'
          : err?.name === 'NotFoundError'
            ? 'No camera found on this device. Use "Scan photo" or a USB scanner below.'
            : err?.name === 'OverconstrainedError'
              ? 'Selected camera lens is unavailable. Switch back to "Auto (Main rear camera)".'
              : err?.message || 'Could not access camera.'
      onError?.(message)
      throw new Error(message)
    }
  }

  async function stop() {
    running = false
    decodingFrame = false
    clearTimeout(loopTimer)
    loopTimer = null
    consecutiveMisses = 0
    useFallbackNext = false
    stickyStrategy = null
    stickyRemainingFrames = 0
    consensus.reset()

    if (videoTrack && torchOn) {
      try {
        await videoTrack.applyConstraints({ advanced: [{ torch: false }] })
      } catch {
        // Ignore torch shutdown errors
      }
    }
    torchOn = false
    torchSupported = false
    zoomInfo = { supported: false, min: 1, max: 1, step: 0.1, value: 1 }
    focusSupported = false
    videoTrack = null

    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop()
        } catch {
          // Ignore track stop errors
        }
      }
      stream = null
    }

    if (videoEl) {
      try {
        videoEl.pause()
        videoEl.srcObject = null
      } catch {
        // Ignore video cleanup errors
      }
      videoEl.remove()
      videoEl = null
    }

    const host = document.getElementById(elementId)
    if (host) {
      host.innerHTML = ''
    }
  }

  return {
    listCameras,
    start,
    stop,
    setTorch,
    setZoom,
    triggerFocus,
    isRunning: () => running,
  }
}

/**
 * Keyboard-wedge / USB & Bluetooth scanner gun helper.
 * Normalizes manual or gun-typed submissions into the same scan event shape.
 */
export function normalizeManualScan(rawCode, source = 'manual') {
  const code = String(rawCode || '').trim()
  if (!code) return null
  return { code, format: 'INPUT', formatLabel: 'Manual / Gun', source }
}

/**
 * Lightweight Web Audio confirmation beep (supermarket checkout feel, no external audio assets).
 */
let audioCtx = null
export function playScanBeep(tone = 'ok') {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext
    if (!AudioCtx) return
    if (!audioCtx) audioCtx = new AudioCtx()
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {})
    }

    const now = audioCtx.currentTime
    const osc = audioCtx.createOscillator()
    const gain = audioCtx.createGain()
    osc.connect(gain)
    gain.connect(audioCtx.destination)

    if (tone === 'unknown') {
      osc.type = 'triangle'
      osc.frequency.setValueAtTime(520, now)
      osc.frequency.setValueAtTime(380, now + 0.08)
      gain.gain.setValueAtTime(0.08, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18)
      osc.start(now)
      osc.stop(now + 0.19)
    } else {
      osc.type = 'sine'
      osc.frequency.setValueAtTime(1040, now)
      gain.gain.setValueAtTime(0.09, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11)
      osc.start(now)
      osc.stop(now + 0.12)
    }
  } catch {
    // Audio feedback is strictly best-effort
  }
}
