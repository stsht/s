import React, { useState } from 'react';
import { buildInquiryContactLink } from '../inquiries/inquiryHelpers.js';
import './InvitationsAdmin.css';

const STATUS_LABELS = {
  pending: 'Pending',
  published: 'Published',
  paused: 'Paused',
  archived: 'Archived',
};

const TIER_LABELS = {
  launch_free: 'Launch Offer (Free)',
  client_complimentary: 'StarShots Client (Free)',
  poster_paid: 'Poster Express',
  editorial_paid: 'Boutique Editorial',
  pro_paid: 'Pro Event Suite',
};

export function InvitationAdminDetail({
  invitation,
  busy = false,
  onClose,
  onUpdateStatus,
  onDelete,
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [freshHostUrl, setFreshHostUrl] = useState('');
  const [copiedLive, setCopiedLive] = useState(false);
  const [copiedHost, setCopiedHost] = useState(false);

  if (!invitation?.id) return null;

  const status = String(invitation.status || 'pending').toLowerCase();
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://starshots.id';
  const liveUrl = `${origin}/i/${invitation.slug}`;
  const contact = buildInquiryContactLink({
    contact_channel: invitation.host_contact_channel || 'whatsapp',
    contact_value: invitation.host_contact || '',
  });

  const waLiveMessage = [
    `Hi ${invitation.host_name || 'there'}, your digital invitation for "${invitation.title}" is now live!`,
    '',
    `Event link: ${liveUrl}`,
    freshHostUrl ? `Host RSVP & Guest Link Portal: ${freshHostUrl}` : '',
    '',
    'Feel free to share it with your guests anytime.',
  ].filter((line, idx, arr) => !(line === '' && arr[idx - 1] === '')).join('\n');

  const waSendUrl = contact?.channel === 'whatsapp' && contact.url
    ? `${contact.url.split('?')[0]}?text=${encodeURIComponent(waLiveMessage)}`
    : '';

  async function handleRegenerateHostKey() {
    const res = await onUpdateStatus?.(invitation.id, { regenerateHostKey: true });
    if (res?.hostKey) {
      setFreshHostUrl(`${origin}/i/${invitation.slug}/host?k=${res.hostKey}`);
    }
  }

  return (
    <div className="inv-admin-detail">
      <div className="detail-heading">
        <div>
          <p className="eyebrow">Digital Invitation</p>
          <h2>{invitation.title || 'Untitled Invitation'}</h2>
        </div>
        <div className="detail-actions">
          <button
            type="button"
            className="db-close-button"
            onClick={onClose}
            aria-label="Close invitation detail"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      </div>

      <div className="inv-admin-badges">
        <span className={`inv-admin-badge is-${status}`}>{STATUS_LABELS[status] || status}</span>
        <span className="inv-admin-badge is-neutral">{invitation.mode === 'poster' ? 'Poster Mode' : invitation.theme_id}</span>
        <span className="inv-admin-badge is-neutral">{TIER_LABELS[invitation.tier] || invitation.tier}</span>
      </div>

      <div className="inv-admin-actions">
        {status !== 'published' ? (
          <button
            type="button"
            className="primary-button"
            disabled={busy}
            onClick={() => onUpdateStatus?.(invitation.id, { status: 'published' })}
          >
            {busy ? 'Publishing…' : 'Publish Live'}
          </button>
        ) : (
          <button
            type="button"
            className="ghost-button"
            disabled={busy}
            onClick={() => onUpdateStatus?.(invitation.id, { status: 'paused' })}
          >
            Pause Link
          </button>
        )}

        <a
          className="ghost-button"
          href={liveUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          {status === 'published' ? 'Open Live Page' : 'Preview Page'}
        </a>

        <button
          type="button"
          className="ghost-button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(liveUrl);
              setCopiedLive(true);
              setTimeout(() => setCopiedLive(false), 1800);
            } catch {}
          }}
        >
          {copiedLive ? 'Copied Link' : 'Copy Link'}
        </button>

        {waSendUrl ? (
          <a
            className="ghost-button"
            href={waSendUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            Send via WhatsApp
          </a>
        ) : contact?.url ? (
          <a
            className="ghost-button"
            href={contact.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open Instagram
          </a>
        ) : null}
      </div>

      <div className="inv-admin-card">
        <div className="inv-admin-row">
          <span>Slug</span>
          <strong>/i/{invitation.slug}</strong>
        </div>
        <div className="inv-admin-row">
          <span>Host</span>
          <strong>{invitation.host_name || '—'}</strong>
        </div>
        <div className="inv-admin-row">
          <span>Contact</span>
          <strong>{contact?.display || invitation.host_contact || '—'}</strong>
        </div>
        <div className="inv-admin-row">
          <span>Occasion</span>
          <strong>{invitation.event_type || 'birthday'}</strong>
        </div>
        <div className="inv-admin-row">
          <span>Date &amp; Time</span>
          <strong>{[invitation.event_date, invitation.event_time].filter(Boolean).join(' · ') || 'TBA'}</strong>
        </div>
        <div className="inv-admin-row">
          <span>Venue</span>
          <strong>{invitation.venue_name || '—'}</strong>
        </div>
      </div>

      <div className="inv-admin-card">
        <div className="inv-admin-host-head">
          <div>
            <strong>Host RSVP &amp; Bulk WA Portal</strong>
            <span>Generate a fresh private portal link to share with the host.</span>
          </div>
          <button
            type="button"
            className="ghost-button compact"
            disabled={busy}
            onClick={handleRegenerateHostKey}
          >
            Generate Portal Link
          </button>
        </div>
        {freshHostUrl ? (
          <div className="inv-admin-host-url">
            <code>{freshHostUrl}</code>
            <button
              type="button"
              className="ghost-button compact"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(freshHostUrl);
                  setCopiedHost(true);
                  setTimeout(() => setCopiedHost(false), 1800);
                } catch {}
              }}
            >
              {copiedHost ? 'Copied' : 'Copy'}
            </button>
          </div>
        ) : null}
      </div>

      <div className="inv-admin-danger">
        {confirmDelete ? (
          <>
            <span>Delete this invitation and all uploaded media?</span>
            <div className="inv-admin-danger-btns">
              <button
                type="button"
                className="ghost-button compact"
                disabled={busy}
                onClick={() => setConfirmDelete(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="danger-button compact"
                disabled={busy}
                onClick={() => onDelete?.(invitation.id)}
              >
                Confirm Delete
              </button>
            </div>
          </>
        ) : (
          <button
            type="button"
            className="ghost-button compact"
            disabled={busy}
            onClick={() => setConfirmDelete(true)}
          >
            Delete Invitation
          </button>
        )}
      </div>
    </div>
  );
}
