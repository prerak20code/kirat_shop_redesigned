import { useMemo, useState } from 'react'
import { RegMark, DimLine, ScanIcon } from '../components/Bits'
import ScannerModal from '../components/ScannerModal'
import QuickRegisterModal from '../components/QuickRegisterModal'
import QRLabelModal from '../components/QRLabelModal'
import {
  findVariantsByBarcode,
  findVariantsByCode,
  variantLabel,
} from '../lib/calculations'
import { generateShopBarcode } from '../lib/ids'

export default function CatalogPage({ data, actions }) {
  const [pName, setPName] = useState('')
  const [pCategory, setPCategory] = useState('')

  const [vProduct, setVProduct] = useState('')
  const [vBrand, setVBrand] = useState('')
  const [vVehicle, setVVehicle] = useState('')
  const [vPartNo, setVPartNo] = useState('')
  const [vBarcode, setVBarcode] = useState('')
  const [vStock, setVStock] = useState('0')
  const [vMin, setVMin] = useState('5')
  const [formError, setFormError] = useState('')
  const [scanBanner, setScanBanner] = useState(null)

  const [scannerMode, setScannerMode] = useState(null) // 'field' | 'register' | null
  const [quickRegCode, setQuickRegCode] = useState('')
  const [labelModalOpen, setLabelModalOpen] = useState(false)
  const [labelVariantIds, setLabelVariantIds] = useState([])

  const sharedBarcodeMatches = useMemo(() => {
    if (!vBarcode.trim()) return []
    return findVariantsByBarcode(data, vBarcode)
  }, [data, vBarcode])

  function submitProduct(e) {
    e.preventDefault()
    if (!pName.trim()) return
    const createdId = actions.addProduct(pName, pCategory)
    if (createdId) setVProduct(createdId)
    setPName('')
    setPCategory('')
  }

  function submitVariant(e) {
    e.preventDefault()
    setFormError('')
    const productId = vProduct || data.products[0]?.id
    if (!productId) {
      setFormError('Add a product family first before adding a variant.')
      return
    }
    const cleanBarcode = vBarcode.trim()
    const existingShared = cleanBarcode ? findVariantsByBarcode(data, cleanBarcode) : []

    actions.addVariant(productId, {
      brand: vBrand,
      vehicle: vVehicle,
      partNo: vPartNo,
      barcode: cleanBarcode,
      stock: vStock,
      minStock: vMin,
    })

    if (existingShared.length > 0) {
      setScanBanner({
        tone: 'warn',
        text: `Saved variant with shared barcode "${cleanBarcode}" (now shared across ${existingShared.length + 1} variants). Scanning it will prompt for the part number.`,
      })
    } else {
      setScanBanner(null)
    }

    setVBrand('')
    setVVehicle('')
    setVPartNo('')
    setVBarcode('')
    setVStock('0')
    setVMin('5')
  }

  function handleScanResult({ code, formatLabel }) {
    const tag = formatLabel ? ` (${formatLabel})` : ''
    if (scannerMode === 'field') {
      setVBarcode(code)
      const shared = findVariantsByBarcode(data, code)
      if (shared.length > 0) {
        setScanBanner({
          tone: 'warn',
          text: `Captured shared barcode ${code}${tag} (already assigned to ${shared.length} variant${shared.length === 1 ? '' : 's'}). You can still save this variant.`,
        })
      } else {
        setScanBanner({ tone: 'ok', text: `Captured code ${code}${tag} into variant form.` })
      }
      return 'ok'
    }
    const matches = findVariantsByCode(data, code)
    if (matches.length === 1) {
      const existing = matches[0]
      setScanBanner({
        tone: 'ok',
        text: `Code ${code}${tag} is already registered: ${variantLabel(data, existing)} (${existing.stock} in stock). If another product shares this manufacturer barcode, enter it in Add a variant below.`,
      })
      return 'ok'
    }
    if (matches.length > 1) {
      setVBarcode(code)
      setScanBanner({
        tone: 'warn',
        text: `Shared barcode "${code}"${tag} is already associated with ${matches.length} products. It has been filled into Add a variant below if you want to register another product with the same barcode.`,
      })
      return 'ambiguous'
    }
    setQuickRegCode(code)
    return 'unknown'
  }

  function openLabelsFor(ids = []) {
    setLabelVariantIds(ids)
    setLabelModalOpen(true)
  }

  return (
    <div className="sheet">
      <RegMark corner="tl" />
      <RegMark corner="tr" />
      <div className="page-head">
        <div>
          <h2 className="title">Products &amp; Variants</h2>
          <div className="desc">
            Register part families, vehicle compatibility, and unique QR or 1D barcodes once.
          </div>
        </div>
        <div className="page-head-actions">
          <button
            type="button"
            className="quick-action quick-action-secondary"
            onClick={() => openLabelsFor([])}
          >
            Print QR labels
          </button>
          <button
            type="button"
            className="quick-action quick-action-primary scan-trigger-btn"
            onClick={() => {
              setScanBanner(null)
              setScannerMode('register')
            }}
          >
            <ScanIcon />
            <span>Scan new box</span>
          </button>
          <div className="sheet-tag">CATALOGUE / {data.variants.length} VARIANTS</div>
        </div>
      </div>

      {scanBanner && (
        <div className={`hint ${scanBanner.tone === 'warn' ? 'danger-hint' : ''}`}>
          {scanBanner.text}
        </div>
      )}

      <div className="grid2">
        <div className="card">
          <div className="card-inner">
            <h2>Create a product</h2>
            <form onSubmit={submitProduct}>
              <label htmlFor="pName">Product name</label>
              <input
                id="pName"
                value={pName}
                onChange={(e) => setPName(e.target.value)}
                placeholder="e.g. Stabilizer Shaft Rubber"
              />
              <label htmlFor="pCategory">Category</label>
              <input
                id="pCategory"
                value={pCategory}
                onChange={(e) => setPCategory(e.target.value)}
                placeholder="e.g. Suspension, Filtration, Braking"
              />
              <button className="primary" type="submit">
                Add product
              </button>
            </form>

            <DimLine label="Variant Entry" />

            <h2>
              Add a variant <span className="count">to a product</span>
            </h2>
            {formError && <div className="hint danger-hint">{formError}</div>}
            <form onSubmit={submitVariant}>
              <label htmlFor="vProduct">Product</label>
              <select
                id="vProduct"
                value={vProduct}
                onChange={(e) => setVProduct(e.target.value)}
                required
              >
                <option value="">
                  {data.products.length === 0 ? 'Add a product first' : 'Choose a product'}
                </option>
                {data.products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <label htmlFor="vBrand">Brand / Make of part</label>
              <input
                id="vBrand"
                value={vBrand}
                onChange={(e) => setVBrand(e.target.value)}
                placeholder="e.g. RB1"
              />
              <label htmlFor="vVehicle">Compatible vehicle models</label>
              <input
                id="vVehicle"
                value={vVehicle}
                onChange={(e) => setVVehicle(e.target.value)}
                placeholder="e.g. Honda City VII (CTY VII)"
              />
              <label htmlFor="vPartNo">Part number</label>
              <input
                id="vPartNo"
                value={vPartNo}
                onChange={(e) => setVPartNo(e.target.value)}
                placeholder="e.g. HNS-3309 C"
              />
              <label htmlFor="vBarcode">QR / 1D barcode (unique or shared manufacturer code)</label>
              <div className="input-with-actions">
                <input
                  id="vBarcode"
                  value={vBarcode}
                  onChange={(e) => setVBarcode(e.target.value)}
                  placeholder="Scan box code or generate shop QR"
                />
                <div className="input-action-pair">
                  <button
                    type="button"
                    className="ghost input-scan-btn"
                    onClick={() => setScannerMode('field')}
                  >
                    <ScanIcon />
                    <span>Scan</span>
                  </button>
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => setVBarcode(generateShopBarcode(data.variants))}
                  >
                    Generate
                  </button>
                </div>
              </div>
              {sharedBarcodeMatches.length > 0 && (
                <div className="shared-barcode-warn" role="status">
                  <strong>Shared barcode warning:</strong> &ldquo;{vBarcode.trim()}&rdquo; is
                  already associated with {sharedBarcodeMatches.length} other{' '}
                  {sharedBarcodeMatches.length === 1 ? 'product' : 'products'} (
                  {sharedBarcodeMatches
                    .slice(0, 3)
                    .map((v) => v.partNo || variantLabel(data, v))
                    .join(', ')}
                  {sharedBarcodeMatches.length > 3
                    ? ` +${sharedBarcodeMatches.length - 3} more`
                    : ''}
                  ). You can still save — scanning this barcode will prompt for the part number.
                </div>
              )}
              <div className="row">
                <div>
                  <label htmlFor="vStock">Opening stock</label>
                  <input
                    id="vStock"
                    type="number"
                    min="0"
                    value={vStock}
                    onChange={(e) => setVStock(e.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="vMin">Low stock below</label>
                  <input
                    id="vMin"
                    type="number"
                    min="0"
                    value={vMin}
                    onChange={(e) => setVMin(e.target.value)}
                  />
                </div>
              </div>
              <button className="primary" type="submit">
                Add variant
              </button>
            </form>
          </div>
        </div>

        <div className="card">
          <div className="card-inner">
            <h2>
              Parts register <span className="count">({data.variants.length})</span>
            </h2>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Product</th>
                    <th>Brand</th>
                    <th>Vehicle Fit</th>
                    <th>Part No.</th>
                    <th>QR / Barcode</th>
                    <th className="num">Stock</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {data.variants.length === 0 && (
                    <tr>
                      <td colSpan={7}>
                        <div className="empty">
                          No variants yet. Click <b>Scan new box</b> or fill out the form on the
                          left.
                        </div>
                      </td>
                    </tr>
                  )}
                  {data.variants
                    .slice()
                    .reverse()
                    .map((v) => {
                      const product = data.products.find((p) => p.id === v.productId)
                      return (
                        <tr key={v.id}>
                          <td className="tname">{product ? product.name : '—'}</td>
                          <td>{v.brand || '—'}</td>
                          <td>{v.vehicle || '—'}</td>
                          <td className="mono">{v.partNo || '—'}</td>
                          <td>
                            {v.barcode ? (
                              <span className="code-pill mono">{v.barcode}</span>
                            ) : (
                              <button
                                type="button"
                                className="ghost"
                                onClick={() =>
                                  actions.updateVariantBarcode(
                                    v.id,
                                    generateShopBarcode(data.variants)
                                  )
                                }
                              >
                                + Shop QR
                              </button>
                            )}
                          </td>
                          <td className="num">{v.stock}</td>
                          <td>
                            <div className="row-actions">
                              <button
                                type="button"
                                className="ghost"
                                onClick={() => openLabelsFor([v.id])}
                              >
                                QR Label
                              </button>
                              <button
                                type="button"
                                className="ghost"
                                onClick={() => {
                                  if (
                                    confirm(
                                      'Remove this variant? Purchase/sale history for it will remain but it will disappear from lists.'
                                    )
                                  ) {
                                    actions.removeVariant(v.id)
                                  }
                                }}
                              >
                                Remove
                              </button>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      <ScannerModal
        open={Boolean(scannerMode)}
        mode="single"
        title={
          scannerMode === 'field'
            ? 'Capture Part QR or Barcode'
            : 'Scan Part Box to Register'
        }
        subtitle="Scan the unique QR code or 1D barcode on the box."
        onScan={handleScanResult}
        onClose={() => setScannerMode(null)}
      />

      <QuickRegisterModal
        open={Boolean(quickRegCode)}
        scannedCode={quickRegCode}
        data={data}
        actions={actions}
        allowOpeningStock
        onRegistered={(variantId, code) => {
          setQuickRegCode('')
          setScanBanner({
            tone: 'ok',
            text: `Saved part under code ${code}. You can now print its QR label or scan it in Stock In / Out.`,
          })
          return variantId
        }}
        onClose={() => setQuickRegCode('')}
      />

      <QRLabelModal
        open={labelModalOpen}
        data={data}
        actions={actions}
        initialVariantIds={labelVariantIds}
        onClose={() => setLabelModalOpen(false)}
      />
    </div>
  )
}
