import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { findVariantsByBarcode, variantLabel } from '../lib/calculations'
import { generateShopBarcode } from '../lib/ids'

export default function QuickRegisterModal({
  open,
  scannedCode,
  data,
  actions,
  allowOpeningStock = false,
  onRegistered,
  onClose,
}) {
  const [mode, setMode] = useState('new') // 'new' | 'link'
  const [codeToSave, setCodeToSave] = useState(scannedCode || '')
  const [editingCode, setEditingCode] = useState(false)
  const [productId, setProductId] = useState(data.products[0]?.id || '__new__')
  const [newProductName, setNewProductName] = useState('')
  const [newProductCategory, setNewProductCategory] = useState('')
  const [brand, setBrand] = useState('')
  const [vehicle, setVehicle] = useState('')
  const [partNo, setPartNo] = useState('')
  const [stock, setStock] = useState('0')
  const [minStock, setMinStock] = useState('5')
  const [linkVariantId, setLinkVariantId] = useState(
    data.variants.find((v) => !v.barcode)?.id || data.variants[0]?.id || ''
  )
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return undefined
    const existingWithCode = scannedCode
      ? findVariantsByBarcode(data, scannedCode)
      : []
    setMode('new')
    setCodeToSave(scannedCode || '')
    // Auto-open the code editor when the scanned code is already shared by other variants
    setEditingCode(existingWithCode.length > 0)
    setProductId(data.products[0]?.id || '__new__')
    setNewProductName('')
    setNewProductCategory('')
    setBrand('')
    setVehicle('')
    setPartNo('')
    setStock('0')
    setMinStock('5')
    setLinkVariantId(
      data.variants.find((v) => !v.barcode)?.id || data.variants[0]?.id || ''
    )
    setError('')

    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prevOverflow
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, scannedCode])

  const sharedMatches = useMemo(() => {
    const clean = String(codeToSave || '').trim()
    if (!clean) return []
    return findVariantsByBarcode(data, clean)
  }, [data, codeToSave])

  if (!open) return null

  const cleanScanned = String(scannedCode || '').trim()
  const cleanCodeToSave = String(codeToSave || '').trim()
  const codeWasChanged =
    Boolean(cleanScanned) &&
    cleanCodeToSave.toLowerCase() !== cleanScanned.toLowerCase()

  function handleCreate(e) {
    e.preventDefault()
    setError('')
    const creatingNewProduct = !productId || productId === '__new__'
    if (creatingNewProduct && !newProductName.trim()) {
      setError('Enter a product name (e.g. Stabilizer Shaft Rubber).')
      return
    }
    const effectiveCode = cleanCodeToSave || partNo.trim() || cleanScanned
    // If the owner replaced a generic scanned code (e.g. RANE) with a custom code
    // and left Part Number empty, save it into Part Number as if typed manually.
    const effectivePartNo =
      partNo.trim() || (codeWasChanged && cleanCodeToSave ? cleanCodeToSave : '')

    if (!brand.trim() && !vehicle.trim() && !effectivePartNo) {
      setError('Enter at least a brand, supported vehicle, or part number.')
      return
    }

    const result = actions.addProductWithVariant({
      productId: creatingNewProduct ? null : productId,
      newProductName,
      newProductCategory,
      brand,
      vehicle,
      partNo: effectivePartNo,
      barcode: effectiveCode,
      stock: allowOpeningStock ? stock : '0',
      minStock,
    })
    onRegistered(result.variantId, effectiveCode)
  }

  function handleLink(e) {
    e.preventDefault()
    setError('')
    if (!linkVariantId) {
      setError('Select an existing part variant to link.')
      return
    }
    const effectiveCode = cleanCodeToSave || cleanScanned
    actions.updateVariantBarcode(linkVariantId, effectiveCode)
    onRegistered(linkVariantId, effectiveCode)
  }

  const modalContent = (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-reg-title"
    >
      <div className="modal-card quick-reg-modal">
        <div className="modal-head">
          <div>
            <span className="modal-kicker">FIRST-TIME PART REGISTRATION</span>
            <h3 id="quick-reg-title">New code scanned — save part once</h3>
            <p>
              Save the part and vehicle fit once. If the box QR is a common company name (like
              RANE), you can change the saved code to the part number or a shop QR below.
            </p>
          </div>
          <button
            type="button"
            className="modal-close"
            onClick={onClose}
            aria-label="Close registration"
          >
            ✕
          </button>
        </div>

        <div className="scanned-code-banner">
          <div>
            <span>{codeWasChanged ? 'CODE TO SAVE (EDITED)' : 'SCANNED CODE'}</span>
            <strong className="mono">{cleanCodeToSave || cleanScanned || '—'}</strong>
            {codeWasChanged && (
              <span className="scanned-code-orig mono">
                Original scan: {cleanScanned}
              </span>
            )}
          </div>
          <button
            type="button"
            className="scanned-code-edit-btn"
            onClick={() => setEditingCode((v) => !v)}
          >
            {editingCode ? 'Done editing' : 'Change code'}
          </button>
        </div>

        {editingCode && (
          <div className="edit-scanned-code-box">
            <label htmlFor="qrEditableCode">
              Change scanned code (saves to barcode &amp; part number if Part No. is blank)
            </label>
            <input
              id="qrEditableCode"
              type="text"
              value={codeToSave}
              onChange={(e) => setCodeToSave(e.target.value)}
              placeholder="Enter part number or custom barcode / QR"
            />
            <div className="edit-code-actions">
              <button
                type="button"
                className="ghost"
                disabled={!partNo.trim()}
                onClick={() => setCodeToSave(partNo.trim())}
              >
                Use Part No.
              </button>
              <button
                type="button"
                className="ghost"
                disabled={!cleanCodeToSave}
                onClick={() => setPartNo(cleanCodeToSave)}
              >
                Copy to Part No.
              </button>
              {cleanScanned &&
                brand.trim().toLowerCase() !== cleanScanned.toLowerCase() && (
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => setBrand(cleanScanned)}
                  >
                    Move &ldquo;{cleanScanned}&rdquo; to Brand
                  </button>
                )}
              <button
                type="button"
                className="ghost"
                onClick={() => setCodeToSave(generateShopBarcode(data.variants))}
              >
                Generate QR
              </button>
              {codeWasChanged && (
                <button
                  type="button"
                  className="ghost"
                  onClick={() => setCodeToSave(cleanScanned)}
                >
                  Reset
                </button>
              )}
            </div>
          </div>
        )}

        {sharedMatches.length > 0 && (
          <div className="shared-barcode-warn" role="status">
            <strong>Shared barcode warning:</strong> &ldquo;{cleanCodeToSave}&rdquo; is already
            assigned to {sharedMatches.length} other{' '}
            {sharedMatches.length === 1 ? 'product' : 'products'}. You can keep it as a shared
            manufacturer code or change it above to the part number / a unique shop QR.
          </div>
        )}

        <div className="segmented-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'new'}
            className={mode === 'new' ? 'active' : ''}
            onClick={() => {
              setMode('new')
              setError('')
            }}
          >
            Register new part
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'link'}
            className={mode === 'link' ? 'active' : ''}
            onClick={() => {
              setMode('link')
              setError('')
            }}
            disabled={data.variants.length === 0}
          >
            Link to existing part ({data.variants.length})
          </button>
        </div>

        {error && <div className="hint danger-hint">{error}</div>}

        {mode === 'new' ? (
          <form onSubmit={handleCreate}>
            <label htmlFor="qrProduct">Product family</label>
            <select
              id="qrProduct"
              value={productId}
              onChange={(e) => setProductId(e.target.value)}
            >
              <option value="__new__">+ Create new product family</option>
              {data.products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.category ? ` (${p.category})` : ''}
                </option>
              ))}
            </select>

            {(!productId || productId === '__new__') && (
              <div className="row">
                <div>
                  <label htmlFor="qrNewPName">New product name</label>
                  <input
                    id="qrNewPName"
                    value={newProductName}
                    onChange={(e) => setNewProductName(e.target.value)}
                    placeholder="e.g. Stabilizer Shaft Rubber"
                  />
                </div>
                <div>
                  <label htmlFor="qrNewPCat">Category</label>
                  <input
                    id="qrNewPCat"
                    value={newProductCategory}
                    onChange={(e) => setNewProductCategory(e.target.value)}
                    placeholder="e.g. Suspension / Rubber"
                  />
                </div>
              </div>
            )}

            <div className="row">
              <div>
                <label htmlFor="qrBrand">Brand / Make</label>
                <input
                  id="qrBrand"
                  value={brand}
                  onChange={(e) => setBrand(e.target.value)}
                  placeholder="e.g. Rane"
                />
              </div>
              <div>
                <label htmlFor="qrPartNo">Part number</label>
                <input
                  id="qrPartNo"
                  value={partNo}
                  onChange={(e) => setPartNo(e.target.value)}
                  placeholder="e.g. 221176292"
                />
              </div>
            </div>

            <label htmlFor="qrVehicle">Supported vehicle models</label>
            <input
              id="qrVehicle"
              value={vehicle}
              onChange={(e) => setVehicle(e.target.value)}
              placeholder="e.g. Honda City VII (CTY VII)"
            />

            <div className="row">
              {allowOpeningStock && (
                <div>
                  <label htmlFor="qrStock">Opening stock</label>
                  <input
                    id="qrStock"
                    type="number"
                    min="0"
                    value={stock}
                    onChange={(e) => setStock(e.target.value)}
                  />
                </div>
              )}
              <div>
                <label htmlFor="qrMinStock">Low stock alert below</label>
                <input
                  id="qrMinStock"
                  type="number"
                  min="0"
                  value={minStock}
                  onChange={(e) => setMinStock(e.target.value)}
                />
              </div>
            </div>

            <div className="modal-foot">
              <button
                type="button"
                className="quick-action quick-action-secondary"
                onClick={onClose}
              >
                Cancel
              </button>
              <button type="submit" className="quick-action quick-action-primary">
                Save &amp; use this part
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleLink}>
            <label htmlFor="qrLinkVariant">Choose existing part variant</label>
            <select
              id="qrLinkVariant"
              value={linkVariantId}
              onChange={(e) => setLinkVariantId(e.target.value)}
            >
              <option value="">Select a variant</option>
              {data.variants.map((v) => (
                <option key={v.id} value={v.id}>
                  {variantLabel(data, v)}
                  {v.partNo ? ` (${v.partNo})` : ''}
                  {v.barcode ? ` [Code: ${v.barcode}]` : ' [No code yet]'}
                </option>
              ))}
            </select>
            <div className="hint muted">
              Linking attaches <b>{cleanCodeToSave || cleanScanned}</b> to the chosen variant so
              future scans pull it up immediately.
            </div>
            <div className="modal-foot">
              <button
                type="button"
                className="quick-action quick-action-secondary"
                onClick={onClose}
              >
                Cancel
              </button>
              <button type="submit" className="quick-action quick-action-primary">
                Link code &amp; continue
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  )

  return typeof document !== 'undefined'
    ? createPortal(modalContent, document.body)
    : modalContent
}
