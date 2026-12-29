import { useState } from 'react'
import { RegMark } from '../components/Bits'
import PartyLedgerView from '../components/PartyLedgerView'
import { buyerAvgPrice } from '../lib/calculations'
import { canRemoveBuyer } from '../lib/ledger'
import { money } from '../lib/format'

export default function BuyersPage({ data, actions }) {
  const [name, setName] = useState('')
  const [contact, setContact] = useState('')
  const [selectedBuyerId, setSelectedBuyerId] = useState(null)
  const [notice, setNotice] = useState(null)

  const selectedBuyer = selectedBuyerId
    ? data.buyers.find((b) => b.id === selectedBuyerId) || null
    : null

  if (selectedBuyer) {
    return (
      <PartyLedgerView
        partyType="buyer"
        party={selectedBuyer}
        data={data}
        actions={actions}
        onBack={() => {
          setSelectedBuyerId(null)
          setNotice(null)
        }}
      />
    )
  }

  function submit(e) {
    e.preventDefault()
    if (!name.trim()) return
    actions.addBuyer(name, contact)
    setName('')
    setContact('')
    setNotice(null)
  }

  function handleRemoveBuyer(buyer) {
    const check = canRemoveBuyer(data, buyer.id)
    if (!check.allowed) {
      setNotice({ tone: 'warn', text: check.reason })
      return
    }
    if (!confirm(`Remove buyer "${buyer.name}"?`)) return
    const res = actions.removeBuyer(buyer.id)
    if (res && res.ok === false) {
      setNotice({ tone: 'warn', text: res.error })
    } else {
      setNotice({ tone: 'ok', text: `Removed buyer "${buyer.name}".` })
    }
  }

  return (
    <div className="sheet">
      <RegMark corner="tl" />
      <RegMark corner="tr" />
      <div className="page-head">
        <div>
          <h2 className="title">Buyers</h2>
          <div className="desc">
            Keep customer details, sale history, and buyer khata balances in one place.
          </div>
        </div>
        <div className="sheet-tag">DIRECTORY / {data.buyers.length} BUYERS</div>
      </div>

      {notice && (
        <div className={`hint ${notice.tone === 'warn' ? 'danger-hint' : ''}`}>
          {notice.text}
        </div>
      )}

      <div className="grid2">
        <div className="card">
          <div className="card-inner">
            <h2>Add a buyer</h2>
            <form onSubmit={submit}>
              <label htmlFor="bName">Name</label>
              <input id="bName" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Sharma Motors" />
              <label htmlFor="bContact">Contact</label>
              <input id="bContact" value={contact} onChange={(e) => setContact(e.target.value)} placeholder="Phone / address (optional)" />
              <button className="primary" type="submit">Add buyer</button>
            </form>
          </div>
        </div>
        <div className="card">
          <div className="card-inner">
            <h2>Buyer directory <span className="count">({data.buyers.length})</span></h2>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Contact</th>
                    <th className="num">Bought</th>
                    <th className="num">Weighted avg. price</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {data.buyers.length === 0 && (
                    <tr><td colSpan={5}><div className="empty">No buyers yet.</div></td></tr>
                  )}
                  {data.buyers.slice().reverse().map((b) => {
                    const list = data.sales.filter((s) => s.buyerId === b.id)
                    const avg = buyerAvgPrice(data, b.id)
                    return (
                      <tr key={b.id}>
                        <td className="tname">
                          <button
                            type="button"
                            className="tname-link"
                            onClick={() => {
                              setNotice(null)
                              setSelectedBuyerId(b.id)
                            }}
                          >
                            {b.name}
                          </button>
                        </td>
                        <td>{b.contact || '—'}</td>
                        <td className="num">{list.length}</td>
                        <td className="num">{avg !== null ? money(avg) : '—'}</td>
                        <td>
                          <div className="row-actions">
                            <button
                              type="button"
                              className="ghost ghost-action"
                              onClick={() => {
                                setNotice(null)
                                setSelectedBuyerId(b.id)
                              }}
                            >
                              View Ledger
                            </button>
                            <button
                              type="button"
                              className="ghost"
                              onClick={() => handleRemoveBuyer(b)}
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
    </div>
  )
}
