export default function PaymentStatusBadge({ status, label }) {
  const tone =
    status === 'paid'
      ? 'good'
      : status === 'partially_paid'
        ? 'warn'
        : status === 'unpaid'
          ? 'danger'
          : 'neutral'

  const text =
    label ||
    (status === 'paid'
      ? 'Paid'
      : status === 'partially_paid'
        ? 'Partially Paid'
        : status === 'unpaid'
          ? 'Unpaid'
          : 'Not Recorded')

  return <span className={`badge ${tone}`}>{text}</span>
}
