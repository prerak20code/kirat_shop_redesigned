import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader'
import readerWasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url'
import {
  CAMERA_READER_OPTIONS,
  PHOTO_READER_PASSES,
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

// Human-readable summary of all symbologies supported by the universal reader.
export const SUPPORTED_FORMATS_SUMMARY =
  'All 1D & 2D: QR, DataMatrix, EAN/UPC, Code 128/39/93, Codabar, ITF, DataBar, PDF417, Aztec'

/**
 * Decodes any 1D or 2D barcode from an uploaded photo / File / Blob using
 * multi-pass ZXing-C++ (standard, aggressive 4x downscale for 4K/grainy labels,
 * global histogram, and fixed threshold). Handles any rotation automatically.
 */
export async function scanImageFile(fileOrBlob) {
  if (!fileOrBlob) return null
  await ensureScannerEngineReady()

  for (const passOptions of PHOTO_READER_PASSES) {
    try {
      const results = await readBarcodes(fileOrBlob, passOptions)
      const best = pickBestReadResult(results)
      if (best) {
        return { ...best, source: 'photo' }
      }
    } catch {
      // Try next binarizer/downscale pass
    }
  }
  return null
}

/**
 * Decoupled universal camera scanner adapter powered by ZXing-C++ (WASM).
 * Emits normalized `{ code, format, formatLabel, is2D, source }` payloads.
 * Reads all 1D linear and 2D matrix symbologies in any orientation (0°/90°/180°/270°).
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
  let running = false
  let loopTimer = null
  let decodingFrame = false
  let frameIndex = 0
  let torchOn = false
  let torchSupported = false

  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const consensus = createScanConsensus({
    consensusWindowMs: 1200,
    requiredReads: 2,
    repeatCooldownMs: 1400,
  })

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
      return torchOn
    } catch {
      return torchOn
    }
  }

  function scheduleNextFrame(delayMs = 70) {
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
      const vw = videoEl.videoWidth
      const vh = videoEl.videoHeight

      // Alternate between a crisp center crop (ideal for small/dense 1D box labels)
      // and the full frame (ideal for wide, vertical, or off-center labels).
      const useCenterCrop = frameIndex % 2 === 0
      frameIndex += 1

      let sx = 0
      let sy = 0
      let sw = vw
      let sh = vh

      if (useCenterCrop) {
        sw = Math.floor(vw * 0.88)
        sh = Math.floor(vh * 0.64)
        sx = Math.floor((vw - sw) / 2)
        sy = Math.floor((vh - sh) / 2)
      }

      // Cap processing dimension to keep WASM decode fast (~20-40ms) while
      // retaining enough resolution for thin 1D bars (Code 39/93/128/Codabar).
      const maxDim = useCenterCrop ? 1024 : 960
      const scale = Math.min(1, maxDim / Math.max(sw, sh))
      const dw = Math.max(1, Math.round(sw * scale))
      const dh = Math.max(1, Math.round(sh * scale))

      if (canvas.width !== dw || canvas.height !== dh) {
        canvas.width = dw
        canvas.height = dh
      }

      ctx.drawImage(videoEl, sx, sy, sw, sh, 0, 0, dw, dh)
      const imageData = ctx.getImageData(0, 0, dw, dh)

      const results = await readBarcodes(imageData, CAMERA_READER_OPTIONS)
      if (!running) return

      const best = pickBestReadResult(results)
      if (best) {
        const verdict = consensus.push(best.code, best.format, Date.now(), 'camera')
        if (verdict.status === 'accepted') {
          onScan?.(verdict.payload)
        } else if (verdict.status === 'verifying') {
          onCandidate?.(verdict.payload)
        }
      }
    } catch {
      // Ignore individual frame decode failures and continue scanning
    } finally {
      decodingFrame = false
      if (running) {
        scheduleNextFrame(65)
      }
    }
  }

  async function start(cameraId) {
    await stop()
    consensus.reset()
    frameIndex = 0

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
      await ensureScannerEngineReady()

      const videoConstraints = cameraId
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

      if (videoTrack && typeof videoTrack.getCapabilities === 'function') {
        try {
          const caps = videoTrack.getCapabilities()
          torchSupported = Boolean(caps && caps.torch)
          // Enable continuous autofocus if the device camera supports it
          if (Array.isArray(caps?.focusMode) && caps.focusMode.includes('continuous')) {
            await videoTrack.applyConstraints({
              advanced: [{ focusMode: 'continuous' }],
            })
          }
        } catch {
          // Camera capability tuning is strictly best-effort
        }
      }

      onCapabilities?.({ torchSupported, torchOn })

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
      scheduleNextFrame(120)
    } catch (err) {
      await stop()
      const message =
        err?.name === 'NotAllowedError'
          ? 'Camera permission denied. Allow camera access, use "Scan photo", or enter a code below.'
          : err?.name === 'NotFoundError'
            ? 'No camera found on this device. Use "Scan photo" or a USB scanner below.'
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
