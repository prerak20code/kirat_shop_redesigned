import { useEffect, useRef, useState } from 'react'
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
  subtitle = 'Point your camera at any 1D barcode or 2D QR code (horizontal or vertical), upload a label photo, or use a USB scanner.',
  mode = 'single', // 'single' | 'continuous'
  lastFeedback = null, // { tone: 'ok' | 'warn' | 'err', text: string }
  onScan,
  onClose,
}) {
  const adapterRef = useRef(null)
  const fileInputRef = useRef(null)
  const onScanRef = useRef(onScan)
  const onCloseRef = useRef(onClose)
  const soundEnabledRef = useRef(true)
  const lastCodeRef = useRef({ code: '', at: 0 })

  const [cameras, setCameras] = useState([])
  const [selectedCameraId, setSelectedCameraId] = useState('')
  const [cameraState, setCameraState] = useState('starting') // starting | active | error
  const [cameraError, setCameraError] = useState('')
  const [manualCode, setManualCode] = useState('')
  const [soundEnabled, setSoundEnabled] = useState(true)
  const [torchSupported, setTorchSupported] = useState(false)
  const [torchOn, setTorchOn] = useState(false)
  const [verifyingText, setVerifyingText] = useState('')
  const [photoBusy, setPhotoBusy] = useState(false)
  const [photoNotice, setPhotoNotice] = useState(null)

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
    setVerifyingText('')
    setPhotoNotice(null)
    setTorchSupported(false)
    setTorchOn(false)

    const handleDetected = (payload) => {
      setVerifyingText('')
      setPhotoNotice(null)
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
        playScanBeep(result === 'unknown' ? 'unknown' : 'ok')
      }
      if (mode === 'single') {
        onCloseRef.current?.()
      }
    }

    const adapter = createCameraScannerAdapter({
      elementId: VIEWPORT_ID,
      onScan: handleDetected,
      onCandidate: ({ code, formatLabel }) => {
        if (cancelled) return
        setVerifyingText(
          `Reading ${formatLabel || '1D'} barcode ${code}… hold steady`
        )
        clearTimeout(verifyTimer)
        verifyTimer = setTimeout(() => {
          if (!cancelled) setVerifyingText('')
        }, 1200)
      },
      onCapabilities: ({ torchSupported: supported, torchOn: active }) => {
        if (cancelled) return
        setTorchSupported(Boolean(supported))
        setTorchOn(Boolean(active))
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
        await adapter.start(selectedCameraId || undefined)
        if (cancelled) return
        setCameraState('active')

        // Enumerate cameras AFTER stream starts so labels (rear/front) are populated
        const list = await adapter.listCameras()
        if (cancelled) return
        setCameras(list)

        if (!selectedCameraId && list.length > 0) {
          const rear = list.find((c) =>
            /back|rear|environment/i.test(c.label || '')
          )
          if (rear) {
            setSelectedCameraId(rear.id)
          } else {
            setSelectedCameraId(list[0].id)
          }
        }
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
      adapter.stop()
      adapterRef.current = null
    }
  }, [open, mode, selectedCameraId])

  if (!open) return null

  function submitManual(e) {
    e.preventDefault()
    const payload = normalizeManualScan(manualCode, 'manual')
    if (!payload) return
    setPhotoNotice(null)
    const result = onScanRef.current?.(payload)
    if (soundEnabledRef.current) {
      playScanBeep(result === 'unknown' ? 'unknown' : 'ok')
    }
    setManualCode('')
    if (mode === 'single') {
      onCloseRef.current?.()
    }
  }

  async function handlePhotoSelected(e) {
    const file = e.target.files?.[0]
    // Reset input so uploading the same photo twice in continuous mode works
    e.target.value = ''
    if (!file) return

    setPhotoBusy(true)
    setPhotoNotice(null)
    try {
      const decoded = await scanImageFile(file)
      if (!decoded) {
        if (soundEnabledRef.current) playScanBeep('unknown')
        setPhotoNotice({
          tone: 'warn',
          text: 'No readable barcode or QR code found in this photo. Try a sharper angle without glossy tape glare.',
        })
        return
      }
      const result = onScanRef.current?.(decoded)
      if (soundEnabledRef.current) {
        playScanBeep(result === 'unknown' ? 'unknown' : 'ok')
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
      setPhotoNotice({
        tone: 'warn',
        text: 'Could not process that image file. Try a PNG or JPG photo of the label.',
      })
    } finally {
      setPhotoBusy(false)
    }
  }

  async function toggleTorch() {
    if (!adapterRef.current || !torchSupported) return
    const next = await adapterRef.current.setTorch(!torchOn)
    setTorchOn(next)
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="scanner-modal-title"
    >
      <div className="modal-card scanner-modal">
        <div className="modal-head">
          <div>
            <span className="modal-kicker">
              {mode === 'continuous'
                ? 'UNIVERSAL CHECKOUT SCANNER'
                : 'UNIVERSAL 1D & 2D SCANNER'}
            </span>
            <h3 id="scanner-modal-title">{title}</h3>
            <p>{subtitle}</p>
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

        <div className="scanner-toolbar">
          {cameras.length > 0 && (
            <div className="scanner-camera-select">
              <label htmlFor="scannerCameraSelect">Camera</label>
              <select
                id="scannerCameraSelect"
                value={selectedCameraId}
                onChange={(e) => setSelectedCameraId(e.target.value)}
              >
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
              {photoBusy ? 'Reading photo…' : 'Scan photo'}
            </button>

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

        <div className="scanner-stage">
          <div id={VIEWPORT_ID} className="scanner-viewport" />
          {cameraState === 'active' && (
            <div className="scanner-reticle" aria-hidden="true">
              <span className="reticle-corner tl" />
              <span className="reticle-corner tr" />
              <span className="reticle-corner bl" />
              <span className="reticle-corner br" />
            </div>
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
                className="quick-action quick-action-primary"
                style={{ marginTop: 8 }}
                disabled={photoBusy}
                onClick={() => fileInputRef.current?.click()}
              >
                {photoBusy ? 'Reading photo…' : 'Upload / Scan Label Photo'}
              </button>
            </div>
          )}
        </div>

        {verifyingText && (
          <div className="scanner-feedback tone-warn">{verifyingText}</div>
        )}

        {photoNotice && (
          <div className={`scanner-feedback tone-${photoNotice.tone || 'ok'}`}>
            {photoNotice.text}
          </div>
        )}

        {lastFeedback && (
          <div className={`scanner-feedback tone-${lastFeedback.tone || 'ok'}`}>
            {lastFeedback.text}
          </div>
        )}

        <form className="scanner-manual-form" onSubmit={submitManual}>
          <label htmlFor="scannerManualCode">
            USB / Bluetooth scanner gun or manual code entry
          </label>
          <div className="scanner-manual-row">
            <input
              id="scannerManualCode"
              type="text"
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder="Scan with gun or type barcode / QR value (e.g. 7PK1516, 2801602129)"
              autoFocus
            />
            <button type="submit" className="quick-action quick-action-primary">
              Apply code
            </button>
          </div>
        </form>

        <div className="modal-foot">
          <span className="modal-foot-note">{SUPPORTED_FORMATS_SUMMARY}</span>
          <button
            type="button"
            className="quick-action quick-action-secondary"
            onClick={onClose}
          >
            {mode === 'continuous' ? 'Done scanning' : 'Cancel'}
          </button>
        </div>
      </div>
    </div>
  )
}
