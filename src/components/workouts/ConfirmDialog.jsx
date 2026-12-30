import { AlertTriangle, X } from 'lucide-react'

export default function ConfirmDialog({ title, message, confirmLabel, onConfirm, onCancel, danger = false }) {
  return <div className="confirm-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onCancel() }}>
    <section className="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
      <button className="confirm-close" type="button" aria-label="Close dialog" onClick={onCancel}><X size={18} /></button>
      <div className={`confirm-icon ${danger ? 'danger' : ''}`}><AlertTriangle size={20} /></div>
      <div className="eyebrow">PLEASE CONFIRM</div><h2 id="confirm-title">{title}</h2><p>{message}</p>
      <div className="confirm-actions"><button type="button" className="secondary-button" onClick={onCancel}>Go back</button><button type="button" className={`primary-button ${danger ? 'danger-button' : ''}`} onClick={onConfirm}>{confirmLabel}</button></div>
    </section>
  </div>
}