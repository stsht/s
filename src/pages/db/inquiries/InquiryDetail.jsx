import {
  buildInquiryContactLink,
  formatInquiryTimestamp,
  INQUIRY_STATUS_LABELS,
} from './inquiryHelpers.js';
import './Inquiries.css';

export function InquiryDetail({
  inquiry,
  busy = false,
  onClose,
  onSetStatus,
  onConvertToClient,
  onDelete,
}) {
  if (!inquiry) return null;
  const status = String(inquiry.status || 'new').toLowerCase();
  const statusLabel = INQUIRY_STATUS_LABELS[status] || 'New';
  const contact = buildInquiryContactLink(inquiry);
  const createdLabel = formatInquiryTimestamp(inquiry.created_at);

  return (
    <div className="inq-detail">
      <div className="detail-heading">
        <div>
          <p className="eyebrow">Booking Inquiry</p>
          <h2>{inquiry.name || 'Unnamed Lead'}</h2>
        </div>
        <div className="detail-actions">
          <span className={`inq-status-badge is-${status}`}>{statusLabel}</span>
          <button
            type="button"
            className="db-close-button"
            onClick={onClose}
            aria-label="Close inquiry detail"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      </div>

      <div className="inq-primary-cta">
        {contact.url ? (
          <a
            href={contact.url}
            target="_blank"
            rel="noopener noreferrer"
            className="primary-button inq-contact-link"
          >
            {contact.label} &nearr;
          </a>
        ) : null}
        <button
          type="button"
          className="ghost-button compact"
          disabled={busy}
          onClick={() => onConvertToClient?.(inquiry)}
        >
          Convert to Client
        </button>
      </div>

      <div className="inq-meta-grid">
        <div className="inq-meta-card">
          <span className="inq-meta-label">Occasion</span>
          <strong className="inq-meta-value">{inquiry.occasion || '—'}</strong>
        </div>
        <div className="inq-meta-card">
          <span className="inq-meta-label">Preferred Date / Venue</span>
          <strong className="inq-meta-value">{inquiry.event_date || 'Not specified'}</strong>
        </div>
        <div className="inq-meta-card">
          <span className="inq-meta-label">{contact.channel === 'instagram' ? 'Instagram' : 'WhatsApp'}</span>
          <strong className="inq-meta-value">{contact.display || '—'}</strong>
        </div>
        <div className="inq-meta-card">
          <span className="inq-meta-label">Received (WIB)</span>
          <strong className="inq-meta-value">{createdLabel || '—'}</strong>
        </div>
      </div>

      {inquiry.notes ? (
        <div className="inq-notes-box">
          <span className="inq-meta-label">Client Notes</span>
          <p>{inquiry.notes}</p>
        </div>
      ) : null}

      <div className="inq-actions-row">
        {status !== 'replied' ? (
          <button
            type="button"
            className="inq-action-btn"
            disabled={busy}
            onClick={() => onSetStatus?.(inquiry.id, 'replied')}
          >
            Mark Replied
          </button>
        ) : (
          <button
            type="button"
            className="inq-action-btn"
            disabled={busy}
            onClick={() => onSetStatus?.(inquiry.id, 'new')}
          >
            Move to New
          </button>
        )}

        {status !== 'spam' ? (
          <button
            type="button"
            className="inq-action-btn is-muted"
            disabled={busy}
            onClick={() => onSetStatus?.(inquiry.id, 'spam')}
          >
            Mark Spam
          </button>
        ) : (
          <button
            type="button"
            className="inq-action-btn"
            disabled={busy}
            onClick={() => onSetStatus?.(inquiry.id, 'new')}
          >
            Restore
          </button>
        )}

        <button
          type="button"
          className="inq-action-btn is-danger"
          disabled={busy}
          onClick={() => onDelete?.(inquiry.id)}
        >
          Delete
        </button>
      </div>
    </div>
  );
}
