import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader'
import readerWasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url'
import {
  CAMERA_WASM_STRATEGIES,
  NATIVE_DETECTOR_FORMATS,
  PHOTO_READER_PASSES,
  PHOTO_ROTATION_FALLBACK_ANGLES,
  createScanConsensus,
  pickBestReadResult,
} from '../lib/scanConsensus'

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
 * to center and/or rotated by `angleDeg` (for diagonal barcode fallback).
 */
function renderFrameToCanvas(canvas, ctx, source, sourceW, sourceH, { crop = 'full', angleDeg = 0, maxDim = 1024 }) {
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

  const scale = Math.min(1, maxDim / Math.max(sw, sh))
  const dw = Math.max(1, Math.round(sw * scale))
  const dh = Math.max(1, Math.round(sh * scale))

  if (!angleDeg) {
    if (canvas.width !== dw || canvas.height !== dh) {
      canvas.width = dw
      canvas.height = dh
    }
    ctx.drawImage(source, sx, sy, sw, sh, 0, 0, dw, dh)
    return ctx.getImageData(0, 0, dw, dh)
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
 * Decodes any 1D or 2D barcode from an uploaded photo / File / Blob using:
 * 1) Native ML Kit BarcodeDetector (when available on Android Chrome)
 * 2) Multi-pass ZXing-C++ WASM (standard, 4x grainy downscale, GlobalHistogram, FixedThreshold)
 * 3) Diagonal rotated canvas passes (±15°/±30°/±45°) for slanted labels.
 */
export async function scanImageFile(fileOrBlob) {
  if (!fileOrBlob) return null

  let bitmap = null
  try {
    if (typeof createImageBitmap === 'function') {
      bitmap = await createImageBitmap(fileOrBlob)
    }
  } catch {
    bitmap = null
  }

  // Pass 0: Native ML Kit BarcodeDetector on the full bitmap (fast, 360° omnidirectional)
  if (bitmap) {
    try {
      const nativeDetector = await createNativeDetector()
      if (nativeDetector) {
        const nativeResults = await nativeDetector.detect(bitmap)
        const bestNative = pickBestReadResult(nativeResults)
        if (bestNative) {
          bitmap.close?.()
          return { ...bestNative, source: 'photo', engine: 'native' }
        }
      }
    } catch {
      // Fall through to ZXing-WASM multi-pass
    }
  }

  // Pass 1-4: Direct ZXing-C++ WASM multi-pass (handles 0°/90°/180°/270°, 4K grainy photos, inverted)
  await ensureScannerEngineReady()
  for (const passOptions of PHOTO_READER_PASSES) {
    try {
      const results = await readBarcodes(fileOrBlob, passOptions)
      const best = pickBestReadResult(results)
      if (best) {
        bitmap?.close?.()
        return { ...best, source: 'photo', engine: 'wasm' }
      }
    } catch {
      // Try next binarizer/downscale pass
    }
  }

  // Pass 5: Diagonal rotation fallback for tilted/slanted barcodes in static photos
  if (bitmap && typeof document !== 'undefined') {
    try {
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      if (ctx) {
        for (const angleDeg of PHOTO_ROTATION_FALLBACK_ANGLES) {
          const imageData = renderFrameToCanvas(
            canvas,
            ctx,
            bitmap,
            bitmap.width,
            bitmap.height,
            { crop: 'full', angleDeg, maxDim: 1200 }
          )
          const results = await readBarcodes(imageData, PHOTO_READER_PASSES[0])
          const best = pickBestReadResult(results)
          if (best) {
            bitmap.close?.()
            return { ...best, source: 'photo', engine: 'wasm' }
          }
        }
      }
    } catch {
      // Ignore rotated fallback error
    }
  }

  bitmap?.close?.()
  return null
}

/**
 * Decoupled universal dual-engine camera scanner adapter.
 * Combines Android Chrome native ML Kit BarcodeDetector (0°-360° hardware) with
 * offline ZXing-C++ WASM cycling across sharp crop, full frame, grainy contrast,
 * and ±30° diagonal passes. Enforces tiered/cross-engine consensus to prevent
 * random phantom numbers.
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
  let strategyIndex = 0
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
    if (!best || !running) return false
    const verdict = consensus.push(best.code, best.format, Date.now(), 'camera', engine)
    if (verdict.status === 'accepted') {
      onScan?.(verdict.payload)
      return true
    }
    if (verdict.status === 'verifying') {
      onCandidate?.({ ...verdict.payload, progress: verdict.progress })
    }
    return false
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
    try {
      let accepted = false

      // 1) Native ML Kit BarcodeDetector (fast hardware 360° scan directly on video)
      if (nativeDetector) {
        try {
          const nativeResults = await nativeDetector.detect(videoEl)
          if (!running) return
          const bestNative = pickBestReadResult(nativeResults)
          if (bestNative) {
            accepted = handleEngineCandidate(bestNative, 'native')
          }
          consecutiveDecodeErrors = 0
        } catch {
          // Continue with WASM engine
        }
      }

      // 2) Offline ZXing-C++ WASM cycling across sharp crop, full frame, grainy contrast, and ±30° diagonal
      if (!accepted && wasmReady && running) {
        const strategy = CAMERA_WASM_STRATEGIES[strategyIndex % CAMERA_WASM_STRATEGIES.length]
        strategyIndex += 1

        try {
          const imageData = renderFrameToCanvas(
            canvas,
            ctx,
            videoEl,
            videoEl.videoWidth,
            videoEl.videoHeight,
            strategy
          )
          const wasmResults = await readBarcodes(imageData, strategy.readerOptions)
          if (!running) return
          const bestWasm = pickBestReadResult(wasmResults)
          if (bestWasm) {
            handleEngineCandidate(bestWasm, 'wasm')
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
    } finally {
      decodingFrame = false
      if (running) {
        scheduleNextFrame(55)
      }
    }
  }

  async function start(cameraId) {
    await stop()
    consensus.reset()
    strategyIndex = 0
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
