import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  SUPPORTED_FORMATS_SUMMARY,
  createCameraScannerAdapter,
  normalizeManualScan,
  playScanBeep,
  scanImageFile,
} from '../services/scannerAdapter'

const VIEWPORT_ID = 'parts-ledger-scanner-viewport'

export default function ScannerModal({
  open,
  title = 'Scan Any Barcode or QR',
  subtitle = 'Point your camera at any 1D barcode or 2D QR code at any angle, upload a label photo, or use a USB scanner.',
  mode = 'single', // 'single' | 'continuous'
  lastFeedback = null, // { tone: 'ok' | 'warn' | 'err', text: string }
  onScan,
  onClose,
}) {
  const adapterRef = useRef(null)
  const fileInputRef = useRef(null)
  const lastPhotoFileRef = useRef(null)
  const onScanRef = useRef(onScan)
  const onCloseRef = useRef(onClose)
  const soundEnabledRef = useRef(true)
  const lastCodeRef = useRef({ code: '', at: 0 })
  const focusRingTimerRef = useRef(null)

  const [cameras, setCameras] = useState([])
  const [selectedCameraId, setSelectedCameraId] = useState('auto')
  const [cameraState, setCameraState] = useState('starting') // starting | active | error
  const [cameraError, setCameraError] = useState('')
  const [manualCode, setManualCode] = useState('')
  const [soundEnabled, setSoundEnabled] = useState(true)
  const [torchSupported, setTorchSupported] = useState(false)
  const [torchOn, setTorchOn] = useState(false)
  const [zoomCaps, setZoomCaps] = useState({
    supported: false,
    min: 1,
    max: 1,
    step: 0.1,
    value: 1,
  })
  const [focusSupported, setFocusSupported] = useState(false)
  const [activeEngines, setActiveEngines] = useState('none')
  const [focusRing, setFocusRing] = useState(null)
  const [verifyingText, setVerifyingText] = useState('')
  const [photoBusy, setPhotoBusy] = useState(false)
  const [photoBusyLabel, setPhotoBusyLabel] = useState('Reading photo…')
  const [photoNotice, setPhotoNotice] = useState(null)
  const [canRetryEnhanced, setCanRetryEnhanced] = useState(false)

  useEffect(() => {
    onScanRef.current = onScan
  }, [onScan])

  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    soundEnabledRef.current = soundEnabled
  }, [soundEnabled])

  useEffect(() => {
    if (!open) return undefined

    let cancelled = false
    let verifyTimer = null
    lastCodeRef.current = { code: '', at: 0 }
    lastPhotoFileRef.current = null
    setVerifyingText('')
    setPhotoNotice(null)
    setCanRetryEnhanced(false)
    setTorchSupported(false)
    setTorchOn(false)
    setZoomCaps({ supported: false, min: 1, max: 1, step: 0.1, value: 1 })
    setFocusSupported(false)
    setActiveEngines('none')
    setFocusRing(null)

    const handleDetected = (payload) => {
      setVerifyingText('')
      setPhotoNotice(null)
      setCanRetryEnhanced(false)
      lastPhotoFileRef.current = null
      const now = Date.now()
      if (
        payload.source === 'camera' &&
        lastCodeRef.current.code === payload.code &&
        now - lastCodeRef.current.at < 1400
      ) {
        return
      }
      lastCodeRef.current = { code: payload.code, at: now }

      const result = onScanRef.current?.(payload)
      if (soundEnabledRef.current) {
        playScanBeep(result === 'ok' ? 'ok' : 'unknown')
      }
      if (mode === 'single') {
        onCloseRef.current?.()
      }
    }

    const adapter = createCameraScannerAdapter({
      elementId: VIEWPORT_ID,
      onScan: handleDetected,
      onCandidate: ({ code, formatLabel, progress }) => {
        if (cancelled) return
        const stepLabel =
          progress && progress.needed > 1
            ? ` (${progress.current}/${progress.needed})`
            : ''
        setVerifyingText(
          `Locking on to ${formatLabel || '1D'}${stepLabel}: ${code} — hold steady`
        )
        clearTimeout(verifyTimer)
        verifyTimer = setTimeout(() => {
          if (!cancelled) setVerifyingText('')
        }, 1250)
      },
      onCapabilities: (caps) => {
        if (cancelled || !caps) return
        setTorchSupported(Boolean(caps.torchSupported))
        setTorchOn(Boolean(caps.torchOn))
        setZoomCaps({
          supported: Boolean(caps.zoomSupported),
          min: caps.zoomMin ?? 1,
          max: caps.zoomMax ?? 1,
          step: caps.zoomStep ?? 0.1,
          value: caps.zoomValue ?? 1,
        })
        setFocusSupported(Boolean(caps.focusSupported))
        setActiveEngines(caps.activeEngines || 'none')
      },
      onError: (msg) => {
        if (!cancelled) {
          setCameraState('error')
          setCameraError(msg)
        }
      },
    })
    adapterRef.current = adapter

    async function boot() {
      setCameraState('starting')
      setCameraError('')

      try {
        // Keep 'auto' untouched unless the user manually selects another lens,
        // so Android Chrome stays on the main autofocus rear camera instead of
        // jumping to a fixed-focus ultra-wide sensor.
        await adapter.start(selectedCameraId)
        if (cancelled) return
        setCameraState('active')

        // Enumerate cameras AFTER stream starts so labels (rear/front) are populated
        const list = await adapter.listCameras()
        if (cancelled) return
        setCameras(list)
      } catch (err) {
        if (!cancelled) {
          setCameraState('error')
          setCameraError(
            err?.message ||
              'Camera permission denied or no camera available. You can scan a label photo or type/scan with a USB gun below.'
          )
        }
      }
    }

    boot()

    return () => {
      cancelled = true
      clearTimeout(verifyTimer)
      clearTimeout(focusRingTimerRef.current)
      adapter.stop()
      adapterRef.current = null
    }
  }, [open, mode, selectedCameraId])

  useEffect(() => {
    if (!open) return undefined
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prevOverflow
    }
  }, [open])

  if (!open) return null

  const zoomPresets = zoomCaps.supported
    ? [1, 1.5, 2, 3].filter(
        (level) => level >= zoomCaps.min - 0.05 && level <= zoomCaps.max + 0.05
      )
    : []

  function submitManual(e) {
    e.preventDefault()
    const payload = normalizeManualScan(manualCode, 'manual')
    if (!payload) return
    setPhotoNotice(null)
    const result = onScanRef.current?.(payload)
    if (soundEnabledRef.current) {
      playScanBeep(result === 'ok' ? 'ok' : 'unknown')
    }
    setManualCode('')
    if (mode === 'single') {
      onCloseRef.current?.()
    }
  }

  async function runPhotoScan(file, { enhanced = false } = {}) {
    if (!file) return
    setPhotoBusy(true)
    setPhotoBusyLabel(enhanced ? 'Running enhanced scan…' : 'Reading photo…')
    setPhotoNotice(null)
    try {
      const decoded = await scanImageFile(file, { enhanced })
      if (!decoded) {
        if (soundEnabledRef.current) playScanBeep('unknown')
        if (!enhanced) {
          setCanRetryEnhanced(true)
          setPhotoNotice({
            tone: 'warn',
            text: 'No barcode read on standard pass. Retry enhanced scan for inverted, rotated, glossy, or small labels.',
          })
        } else {
          setCanRetryEnhanced(false)
          setPhotoNotice({
            tone: 'warn',
            text: 'Still no readable barcode after enhanced scan. Try a closer angle without glare or enter the code manually.',
          })
        }
        return
      }

      setCanRetryEnhanced(false)
      lastPhotoFileRef.current = null
      const result = onScanRef.current?.(decoded)
      if (soundEnabledRef.current) {
        playScanBeep(result === 'ok' ? 'ok' : 'unknown')
      }
      if (mode === 'single') {
        onCloseRef.current?.()
      } else {
        setPhotoNotice({
          tone: 'ok',
          text: `Read ${decoded.formatLabel}: ${decoded.code}`,
        })
      }
    } catch {
      setCanRetryEnhanced(false)
      setPhotoNotice({
        tone: 'warn',
        text: 'Could not process that image file. Try a PNG or JPG photo of the label.',
      })
    } finally {
      setPhotoBusy(false)
      setPhotoBusyLabel('Reading photo…')
    }
  }

  async function handlePhotoSelected(e) {
    const file = e.target.files?.[0]
    // Reset input so uploading the same photo twice in continuous mode works
    e.target.value = ''
    if (!file) return

    lastPhotoFileRef.current = file
    setCanRetryEnhanced(false)
    await runPhotoScan(file, { enhanced: false })
  }

  async function handleRetryEnhancedPhoto() {
    if (!lastPhotoFileRef.current || photoBusy) return
    await runPhotoScan(lastPhotoFileRef.current, { enhanced: true })
  }

  async function toggleTorch() {
    if (!adapterRef.current || !torchSupported) return
    const next = await adapterRef.current.setTorch(!torchOn)
    setTorchOn(next)
  }

  async function handleZoomSelect(level) {
    if (!adapterRef.current || !zoomCaps.supported) return
    await adapterRef.current.setZoom(level)
  }

  async function handleStageFocus(e) {
    if (cameraState !== 'active' || !adapterRef.current) return
    const rect = e.currentTarget.getBoundingClientRect()
    const hasPointer = e.clientX > 0 || e.clientY > 0
    const x = hasPointer ? e.clientX - rect.left : rect.width / 2
    const y = hasPointer ? e.clientY - rect.top : rect.height / 2

    setFocusRing({ x, y, id: Date.now() })
    clearTimeout(focusRingTimerRef.current)
    focusRingTimerRef.current = setTimeout(() => {
      setFocusRing(null)
    }, 680)

    await adapterRef.current.triggerFocus()
  }

  const readerModeText =
    activeEngines === 'dual' || activeEngines === 'native'
      ? 'All-angle 1D & 2D'
      : '1D & 2D Active'

  const modalContent = (
    <div
      className="modal-backdrop scanner-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="scanner-modal-title"
    >
      <div className="modal-card scanner-modal">
        <div className="modal-head">
          <div className="scanner-head-copy">
            <span className="modal-kicker">
              {mode === 'continuous'
                ? 'UNIVERSAL CHECKOUT SCANNER'
                : 'UNIVERSAL 1D & 2D SCANNER'}
            </span>
            <h3 id="scanner-modal-title">{title}</h3>
            <p className="scanner-subtitle">{subtitle}</p>
          </div>
          <button
            type="button"
            className="modal-close"
            onClick={onClose}
            aria-label="Close scanner"
          >
            ✕
          </button>
        </div>

        <div className="scanner-body">
          <div className="scanner-stage">
            <div id={VIEWPORT_ID} className="scanner-viewport" />
            {cameraState === 'active' && (
              <>
                <button
                  type="button"
                  className="scanner-focus-surface"
                  aria-label="Tap viewfinder to refocus camera"
                  onClick={handleStageFocus}
                />
                <div className="scanner-reticle" aria-hidden="true">
                  <span className="reticle-corner tl" />
                  <span className="reticle-corner tr" />
                  <span className="reticle-corner bl" />
                  <span className="reticle-corner br" />
                  <span className="scanner-scan-line" />
                </div>
                <div className="scanner-stage-hud" aria-hidden="true">
                  <span className="scanner-mode-tag">{readerModeText}</span>
                  {focusSupported && (
                    <span className="scanner-focus-hint">Tap to focus</span>
                  )}
                </div>
                {focusRing && (
                  <span
                    key={focusRing.id}
                    className="scanner-focus-ring"
                    style={{ left: `${focusRing.x}px`, top: `${focusRing.y}px` }}
                    aria-hidden="true"
                  />
                )}
              </>
            )}
            {cameraState === 'starting' && (
              <div className="scanner-overlay-msg">Starting universal scanner…</div>
            )}
            {cameraState === 'error' && (
              <div className="scanner-overlay-msg is-error">
                <strong>Camera unavailable</strong>
                <span>{cameraError}</span>
                <button
                  type="button"
                  className="quick-action quick-action-primary scanner-error-upload-btn"
                  disabled={photoBusy}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {photoBusy ? photoBusyLabel : 'Upload / Scan Label Photo'}
                </button>
              </div>
            )}
          </div>

          <div className="scanner-toolbar">
            {cameras.length > 0 && (
              <div className="scanner-camera-select">
                <label htmlFor="scannerCameraSelect">Camera lens</label>
                <select
                  id="scannerCameraSelect"
                  value={selectedCameraId}
                  onChange={(e) => setSelectedCameraId(e.target.value)}
                >
                  <option value="auto">Auto (Main rear camera)</option>
                  {cameras.map((cam, idx) => (
                    <option key={cam.id} value={cam.id}>
                      {cam.label || `Camera ${idx + 1}`}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="scanner-toolbar-buttons">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="sr-only-input"
                aria-label="Scan barcode from photo"
                onChange={handlePhotoSelected}
              />
              <button
                type="button"
                className="scanner-toggle scanner-photo-btn"
                disabled={photoBusy}
                onClick={() => fileInputRef.current?.click()}
              >
                {photoBusy ? photoBusyLabel : 'Scan photo'}
              </button>

              {zoomPresets.length > 1 && (
                <div className="scanner-zoom-group" role="group" aria-label="Camera zoom">
                  {zoomPresets.map((level) => {
                    const isActive = Math.abs(zoomCaps.value - level) < 0.2
                    return (
                      <button
                        key={level}
                        type="button"
                        className={`scanner-zoom-btn ${isActive ? 'is-on' : ''}`}
                        onClick={() => handleZoomSelect(level)}
                      >
                        {level}x
                      </button>
                    )
                  })}
                </div>
              )}

              {torchSupported && (
                <button
                  type="button"
                  className={`scanner-toggle ${torchOn ? 'is-on' : ''}`}
                  onClick={toggleTorch}
                >
                  {torchOn ? 'Flash: On' : 'Flash: Off'}
                </button>
              )}

              <button
                type="button"
                className={`scanner-toggle ${soundEnabled ? 'is-on' : ''}`}
                onClick={() => setSoundEnabled((s) => !s)}
              >
                {soundEnabled ? 'Sound: On' : 'Sound: Off'}
              </button>
            </div>
          </div>

          {verifyingText && (
            <div className="scanner-feedback tone-warn">{verifyingText}</div>
          )}

          {photoNotice && (
            <div className={`scanner-feedback tone-${photoNotice.tone || 'ok'}`}>
              <div className="scanner-feedback-row">
                <span>{photoNotice.text}</span>
                {canRetryEnhanced && lastPhotoFileRef.current && (
                  <button
                    type="button"
                    className="scanner-retry-btn"
                    disabled={photoBusy}
                    onClick={handleRetryEnhancedPhoto}
                  >
                    {photoBusy ? 'Retrying…' : 'Retry enhanced scan'}
                  </button>
                )}
              </div>
            </div>
          )}

          {lastFeedback && (
            <div className={`scanner-feedback tone-${lastFeedback.tone || 'ok'}`}>
              {lastFeedback.text}
            </div>
          )}

          <form className="scanner-manual-form" onSubmit={submitManual}>
            <label htmlFor="scannerManualCode">
              USB scanner gun or manual code entry
            </label>
            <div className="scanner-manual-row">
              <input
                id="scannerManualCode"
                type="text"
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value)}
                placeholder="Type or scan barcode / QR value"
              />
              <button type="submit" className="quick-action quick-action-primary">
                Apply
              </button>
            </div>
          </form>
        </div>

        <div className="modal-foot">
          <span className="modal-foot-note">{SUPPORTED_FORMATS_SUMMARY}</span>
          <button
            type="button"
            className="quick-action quick-action-secondary scanner-done-btn"
            onClick={onClose}
          >
            {mode === 'continuous' ? 'Done scanning' : 'Cancel'}
          </button>
        </div>
      </div>
    </div>
  )

  return typeof document !== 'undefined'
    ? createPortal(modalContent, document.body)
    : modalContent
}
