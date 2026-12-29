import { useMemo, useState } from 'react'
import { RegMark, Badge, ScanIcon } from '../components/Bits'
import Gauge from '../components/Gauge'
import HeroDiagram from '../components/HeroDiagram'
import ScannerModal from '../components/ScannerModal'
import {
  lastPurchaseFor,
  lastSaleFor,
  stockStatus,
  inventoryStats,
  variantSupplierStockBreakdown,
} from '../lib/calculations'
import { money } from '../lib/format'

const STATUS_LABEL = { danger: 'Out of stock', warn: 'Low stock', good: 'In stock' }

export default function InventoryPage({ data }) {
  const [search, setSearch] = useState('')
  const [supplierFilter, setSupplierFilter] = useState('')
  const [scannerOpen, setScannerOpen] = useState(false)

  const breakdownByVariant = useMemo(() => {
    const map = new Map()
    for (const v of data.variants) {
      map.set(v.id, variantSupplierStockBreakdown(data, v.id))
    }
    return map
  }, [data])

  const selectedSupplier = supplierFilter
    ? data.suppliers.find((s) => s.id === supplierFilter) || null
    : null

  // Compute KPI cards for either overall inventory or the selected supplier
  const metrics = useMemo(() => {
    if (!supplierFilter) {
      const { total, low, out } = inventoryStats(data)
      const units = data.variants.reduce(
        (sum, variant) => sum + Math.max(0, Number(variant.stock) || 0),
        0
      )
      return { total, units, low, out }
    }
    let total = 0
    let units = 0
    let low = 0
    let out = 0
    for (const v of data.variants) {
      const bd = breakdownByVariant.get(v.id)
      const sup = bd?.suppliers.find((s) => s.supplierId === supplierFilter)
      if (!sup) continue
      total += 1
      units += Math.max(0, sup.remainingUnits)
      if (sup.status === 'danger') out += 1
      else if (sup.status === 'warn') low += 1
    }
    return { total, units, low, out }
  }, [data, supplierFilter, breakdownByVariant])

  const q = search.trim().toLowerCase()
  const rows = data.variants
    .map((v) => {
      const breakdown = breakdownByVariant.get(v.id)
      const filteredSupplierEntry = supplierFilter
        ? breakdown?.suppliers.find((s) => s.supplierId === supplierFilter) || null
        : null
      return { v, breakdown, filteredSupplierEntry }
    })
    .filter(({ v, filteredSupplierEntry }) => {
      if (supplierFilter && !filteredSupplierEntry) return false
      if (!q) return true
      const product = data.products.find((p) => p.id === v.productId)
      const hay = [
        product ? product.name : '',
        v.brand,
        v.vehicle,
        v.partNo,
        v.barcode,
      ]
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    })

  return (
    <div className="sheet">
      <RegMark corner="tl" />
      <RegMark corner="tr" />

      <div className="page-head">
        <div>
          <h2 className="title">Inventory overview</h2>
          <div className="desc">
            A clear view of every tracked part, its stock position and supplier-wise availability.
          </div>
        </div>
        <div className="sheet-tag">
          {selectedSupplier
            ? `SUPPLIER VIEW / ${selectedSupplier.name.toUpperCase()}`
            : 'STOCK REGISTER / LIVE VIEW'}
        </div>
      </div>

      <section className="hero-card" aria-label="Inventory overview introduction">
        <div className="hero-flex">
          <div className="hero-copy">
            <div className="eyebrow">YOUR STOCKROOM, AT A GLANCE</div>
            <h3>Know what&apos;s on the shelf.</h3>
            <p>
              Each variant is tracked as its own SKU with its unique QR or barcode. See supplier
              names and stock levels right in the table, or filter to a single supplier anytime.
            </p>
          </div>
          <div className="hero-svg-wrap" aria-hidden="true">
            <HeroDiagram />
          </div>
        </div>
      </section>

      <div className="pillrow" aria-label="Inventory metrics">
        <div className="stat st-accent">
          <div className="v">{metrics.total.toLocaleString('en-IN')}</div>
          <div className="l">
            {selectedSupplier ? 'Parts from supplier' : 'Tracked variants'}
          </div>
          <div className="stat-note">
            {selectedSupplier ? selectedSupplier.name : 'Distinct part configurations'}
          </div>
        </div>
        <div className="stat">
          <div className="v">{metrics.units.toLocaleString('en-IN')}</div>
          <div className="l">Units on hand</div>
          <div className="stat-note">
            {selectedSupplier ? 'Remaining from this supplier' : 'Across positive stock balances'}
          </div>
        </div>
        <div className="stat st-amber">
          <div className="v">{metrics.low.toLocaleString('en-IN')}</div>
          <div className="l">Low stock</div>
          <div className="stat-note">At or below the set threshold</div>
        </div>
        <div className="stat st-danger">
          <div className="v">{metrics.out.toLocaleString('en-IN')}</div>
          <div className="l">Out of stock</div>
          <div className="stat-note">
            {selectedSupplier ? 'Needs reorder from supplier' : 'Needs replenishment'}
          </div>
        </div>
      </div>

      <div className="card inventory-table-card">
        <div className="card-inner">
          <div className="table-section-head">
            <div>
              <h2 className="table-title">
                Parts register{' '}
                <span className="count">
                  {rows.length} of {supplierFilter ? metrics.total : data.variants.length}
                </span>
              </h2>
              <p>
                {selectedSupplier
                  ? `Showing parts ever bought from ${selectedSupplier.name}, including out-of-stock items.`
                  : 'Stock health, supplier availability, and most recent transaction prices by variant.'}
              </p>
            </div>
            <span className="table-caption">
              {selectedSupplier ? 'SUPPLIER STOCK VIEW' : 'SKU LEVEL DETAIL'}
            </span>
          </div>

          <div className="search-with-scan inventory-filter-bar">
            <div className="searchbar">
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label="Search inventory"
                placeholder="Search by part, brand, vehicle, part number or QR/barcode"
              />
            </div>
            <select
              className="supplier-filter-select"
              value={supplierFilter}
              onChange={(e) => setSupplierFilter(e.target.value)}
              aria-label="Filter inventory by supplier"
            >
              <option value="">All suppliers</option>
              {data.suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="quick-action quick-action-primary scan-trigger-btn"
              onClick={() => setScannerOpen(true)}
            >
              <ScanIcon />
              <span>Scan to check</span>
            </button>
          </div>

          {selectedSupplier && (
            <div className="hint muted" style={{ marginBottom: 14 }}>
              Showing remaining stock from <b>{selectedSupplier.name}</b> (calculated from
              purchases, supplier-tagged sales, and oldest-first deduction for untagged sales).
              Pick a supplier during <b>Stock Out</b> for exact batch tracking.
            </div>
          )}

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Part / variant</th>
                  <th>Vehicle fit</th>
                  <th>Supplier</th>
                  <th>Part / Code</th>
                  <th>{selectedSupplier ? 'Supplier stock' : 'Stock level'}</th>
                  <th>Status</th>
                  <th className="num">
                    {selectedSupplier ? 'Supplier cost' : 'Last cost'}
                  </th>
                  <th className="num">Last sold</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={8}>
                      <div className="empty">
                        {selectedSupplier ? (
                          <>
                            No purchases recorded from <b>{selectedSupplier.name}</b> match this
                            search.
                          </>
                        ) : data.variants.length === 0 ? (
                          <>
                            Your register is ready. Add a product and its first variant in{' '}
                            <b>Parts catalogue</b> to get started.
                          </>
                        ) : (
                          'No parts match this search. Try a different term.'
                        )}
                      </div>
                    </td>
                  </tr>
                )}
                {rows.map(({ v, breakdown, filteredSupplierEntry }) => {
                  const product = data.products.find((p) => p.id === v.productId)
                  const displayStock = filteredSupplierEntry
                    ? filteredSupplierEntry.remainingUnits
                    : v.stock
                  const status = filteredSupplierEntry
                    ? filteredSupplierEntry.status
                    : stockStatus(v)
                  const lastP = filteredSupplierEntry
                    ? null
                    : lastPurchaseFor(data, v.id)
                  const lastS = lastSaleFor(data, v.id)
                  const supList = breakdown?.suppliers || []

                  return (
                    <tr key={v.id}>
                      <td>
                        <div className="tname">
                          {product ? product.name : 'Unknown product'}
                          {v.brand && <span className="variant-brand">{v.brand}</span>}
                        </div>
                        {v.partNo && <div className="tsub mono">{v.partNo}</div>}
                      </td>
                      <td>{v.vehicle || <span className="muted-cell">Not specified</span>}</td>
                      <td className="inv-supplier-col">
                        {filteredSupplierEntry ? (
                          <div>
                            <div className="tname">{filteredSupplierEntry.supplierName}</div>
                            <div className="tsub mono">
                              Bought {filteredSupplierEntry.purchasedUnits} · Sold{' '}
                              {filteredSupplierEntry.soldUnits}
                            </div>
                          </div>
                        ) : supList.length === 0 ? (
                          <span className="muted-cell">—</span>
                        ) : (
                          <div className="inv-sup-list">
                            {supList.map((sup) => (
                              <div
                                key={sup.supplierId || sup.supplierName}
                                className="inv-sup-line"
                              >
                                <span>{sup.supplierName}</span>
                                <span className={`inv-sup-qty mono is-${sup.status}`}>
                                  {sup.remainingUnits <= 0
                                    ? '0 out'
                                    : `${sup.remainingUnits}`}
                                </span>
                              </div>
                            ))}
                            {breakdown.openingStockUnits > 0 && (
                              <div className="inv-sup-line is-muted">
                                <span>Opening</span>
                                <span className="mono">{breakdown.openingStockUnits}</span>
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="mono">
                        <div>{v.partNo || '—'}</div>
                        {v.barcode && <div className="tsub">{v.barcode}</div>}
                      </td>
                      <td>
                        <div className="gaugewrap">
                          <Gauge
                            stock={displayStock}
                            minStock={v.minStock}
                            status={status}
                          />
                          <div>
                            <div className="gauge-num">{displayStock}</div>
                            <div className="gauge-unit">
                              {selectedSupplier ? 'LEFT' : 'UNITS'}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td>
                        <Badge status={status}>{STATUS_LABEL[status]}</Badge>
                      </td>
                      <td className="num">
                        {filteredSupplierEntry ? (
                          <div>
                            <div>{money(filteredSupplierEntry.lastCost)}</div>
                            {Math.abs(
                              filteredSupplierEntry.avgCost -
                                filteredSupplierEntry.lastCost
                            ) > 0.01 && (
                              <div className="tsub mono">
                                avg {money(filteredSupplierEntry.avgCost)}
                              </div>
                            )}
                          </div>
                        ) : lastP ? (
                          money(lastP.cost)
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="num">{lastS ? money(lastS.price) : '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <ScannerModal
        open={scannerOpen}
        mode="single"
        title="Scan Part to Check Stock"
        subtitle="Scan any box QR code or barcode to filter the inventory table to that part."
        onScan={({ code }) => {
          setSearch(code)
          return 'ok'
        }}
        onClose={() => setScannerOpen(false)}
      />
    </div>
  )
}
