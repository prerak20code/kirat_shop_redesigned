export function RegMark({ corner }) {
  return (
    <div className={`regmark ${corner}`} aria-hidden="true">
      <svg viewBox="0 0 14 14">
        <line x1="7" y1="0" x2="7" y2="14" stroke="currentColor" strokeWidth="1" />
        <line x1="0" y1="7" x2="14" y2="7" stroke="currentColor" strokeWidth="1" />
      </svg>
    </div>
  )
}

export function DimLine({ label }) {
  return (
    <div className="dimline" aria-hidden="true">
      <div className="seg" />
      <span className="label">{label}</span>
      <div className="seg" />
    </div>
  )
}

export function Badge({ status, children }) {
  return <span className={`badge ${status}`}>{children}</span>
}

export function BrandMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M6 10.5 16 5l10 5.5v11L16 27 6 21.5v-11Z" stroke="#182017" strokeWidth="1.7" strokeLinejoin="round" />
      <path d="m6.5 11 9.5 5.4 9.5-5.4M16 16.4V26" stroke="#182017" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M11 8l10 5.7" stroke="#718c2b" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="16" cy="16.5" r="2.1" fill="#182017" />
    </svg>
  )
}

export function ScanIcon() {
  return (
    <svg className="scan-btn-icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 7V4.5A1.5 1.5 0 0 1 4.5 3H7M13 3h2.5A1.5 1.5 0 0 1 17 4.5V7M17 13v2.5a1.5 1.5 0 0 1-1.5 1.5H13M7 17H4.5A1.5 1.5 0 0 1 3 15.5V13" />
      <path d="M5.5 10h9" />
    </svg>
  )
}
