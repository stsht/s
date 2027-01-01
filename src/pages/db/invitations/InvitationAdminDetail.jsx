import React, { useMemo, useState } from 'react';
import { buildInquiryContactLink } from '../inquiries/inquiryHelpers.js';
import { INVITATION_EVENT_TYPES, INVITATION_THEMES, normalizeInvitationContent } from '../../../utils/invitationHelpers.js';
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

const THEME_LABELS = {
  'korean-pastel': 'Korean Pastel',
  'pure-editorial': 'Pure Editorial',
  'botanical-watercolor': 'Botanical Watercolor',
  'modern-oriental': 'Modern Oriental',
  'classic-champagne': 'Classic Champagne',
};

export function InvitationAdminDetail({
  invitation,
  deliveries = [],
  busy = false,
  onClose,
  onUpdateStatus,
  onDelete,
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmRegen, setConfirmRegen] = useState(false);
  const [freshHostUrl, setFreshHostUrl] = useState('');
  const [copiedLive, setCopiedLive] = useState(false);
  const [copiedHost, setCopiedHost] = useState(false);

  // Inline Edit Mode
  const [editing, setEditing] = useState(false);
  const [editError, setEditError] = useState('');
  const [form, setForm] = useState({
    title: invitation?.title || '',
    subtitle: invitation?.subtitle || '',
    eventDate: invitation?.event_date || '',
    eventTime: invitation?.event_time || '',
    venueName: invitation?.venue_name || '',
    venueAddress: invitation?.venue_address || '',
    mapsUrl: invitation?.maps_url || '',
    themeId: invitation?.theme_id || 'korean-pastel',
    eventType: invitation?.event_type || 'birthday',
  });

  // Gallery Bridge Selection
  const [selectedDeliveryId, setSelectedDeliveryId] = useState(invitation?.delivery_id || '');
  const [bridgeSaved, setBridgeSaved] = useState(false);

  const sortedDeliveries = useMemo(() => (
    [...(Array.isArray(deliveries) ? deliveries : [])]
      .filter((d) => d?.id && d?.short_code)
      .sort((a, b) => String(b.event_date || b.created_at || '').localeCompare(String(a.event_date || a.created_at || '')))
      .slice(0, 80)
  ), [deliveries]);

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

  function openEditor() {
    setEditError('');
    setForm({
      title: invitation.title || '',
      subtitle: invitation.subtitle || '',
      eventDate: invitation.event_date || '',
      eventTime: invitation.event_time || '',
      venueName: invitation.venue_name || '',
      venueAddress: invitation.venue_address || '',
      mapsUrl: invitation.maps_url || '',
      themeId: invitation.theme_id || 'korean-pastel',
      eventType: invitation.event_type || 'birthday',
    });
    setEditing(true);
  }

  async function handleSaveEdit(e) {
    e.preventDefault();
    setEditError('');
    if (form.title.trim().length < 2) {
      setEditError('Event title must be at least 2 characters.');
      return;
    }
    const res = await onUpdateStatus?.(invitation.id, {
      title: form.title.trim(),
      subtitle: form.subtitle.trim(),
      eventDate: form.eventDate.trim(),
      eventTime: form.eventTime.trim(),
      venueName: form.venueName.trim(),
      venueAddress: form.venueAddress.trim(),
      mapsUrl: form.mapsUrl.trim(),
      themeId: form.themeId,
      eventType: form.eventType,
    });
    if (res?.ok) {
      setEditing(false);
    } else {
      setEditError(res?.error || 'Could not save changes.');
    }
  }

  async function handleSaveGalleryBridge() {
    const nextContent = normalizeInvitationContent(invitation.content_json);
    nextContent.galleryBridge = {
      ...nextContent.galleryBridge,
      enabled: Boolean(selectedDeliveryId),
      label: nextContent.galleryBridge?.label || 'View Event Gallery',
    };
    const res = await onUpdateStatus?.(invitation.id, {
      deliveryId: selectedDeliveryId || null,
      content: nextContent,
    });
    if (res?.ok) {
      setBridgeSaved(true);
      setTimeout(() => setBridgeSaved(false), 2000);
    }
  }

  async function handleRegenerateHostKey() {
    setConfirmRegen(false);
    const res = await onUpdateStatus?.(invitation.id, { regenerateHostKey: true });
    if (res?.hostKey) {
      setFreshHostUrl(`${origin}/i/${invitation.slug}/host?k=${res.hostKey}`);
    }
  }

  const rsvpCount = Number(invitation.rsvp_count || 0);
  const totalPax = Number(invitation.total_pax || 0);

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
        <span className="inv-admin-badge is-neutral">{invitation.mode === 'poster' ? 'Poster Mode' : (THEME_LABELS[invitation.theme_id] || invitation.theme_id)}</span>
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

        <button
          type="button"
          className="ghost-button"
          disabled={busy}
          onClick={() => (editing ? setEditing(false) : openEditor())}
        >
          {editing ? 'Cancel Edit' : 'Edit Details'}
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

      {editing ? (
        <form className="inv-admin-card inv-admin-edit-form" onSubmit={handleSaveEdit}>
          <strong className="inv-admin-card-title">Edit Invitation Details</strong>
          <label className="inv-admin-field">
            <span>Event Title</span>
            <input
              type="text"
              value={form.title}
              onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
              maxLength={120}
              required
            />
          </label>
          <label className="inv-admin-field">
            <span>Subtitle</span>
            <input
              type="text"
              value={form.subtitle}
              onChange={(e) => setForm((f) => ({ ...f, subtitle: e.target.value }))}
              maxLength={160}
            />
          </label>
          <div className="inv-admin-edit-grid">
            <label className="inv-admin-field">
              <span>Date</span>
              <input
                type="date"
                value={form.eventDate}
                onChange={(e) => setForm((f) => ({ ...f, eventDate: e.target.value }))}
              />
            </label>
            <label className="inv-admin-field">
              <span>Time</span>
              <input
                type="text"
                value={form.eventTime}
                onChange={(e) => setForm((f) => ({ ...f, eventTime: e.target.value }))}
                maxLength={60}
              />
            </label>
          </div>
          <label className="inv-admin-field">
            <span>Venue Name</span>
            <input
              type="text"
              value={form.venueName}
              onChange={(e) => setForm((f) => ({ ...f, venueName: e.target.value }))}
              maxLength={140}
            />
          </label>
          <label className="inv-admin-field">
            <span>Venue Address</span>
            <input
              type="text"
              value={form.venueAddress}
              onChange={(e) => setForm((f) => ({ ...f, venueAddress: e.target.value }))}
              maxLength={260}
            />
          </label>
          <label className="inv-admin-field">
            <span>Google Maps URL</span>
            <input
              type="url"
              value={form.mapsUrl}
              onChange={(e) => setForm((f) => ({ ...f, mapsUrl: e.target.value }))}
              maxLength={500}
            />
          </label>
          <div className="inv-admin-edit-grid">
            <label className="inv-admin-field">
              <span>Theme</span>
              <select
                value={form.themeId}
                onChange={(e) => setForm((f) => ({ ...f, themeId: e.target.value }))}
              >
                {INVITATION_THEMES.map((th) => (
                  <option key={th} value={th}>{THEME_LABELS[th] || th}</option>
                ))}
              </select>
            </label>
            <label className="inv-admin-field">
              <span>Occasion</span>
              <select
                value={form.eventType}
                onChange={(e) => setForm((f) => ({ ...f, eventType: e.target.value }))}
              >
                {INVITATION_EVENT_TYPES.map((et) => (
                  <option key={et} value={et}>{et}</option>
                ))}
              </select>
            </label>
          </div>
          {editError ? <div className="inv-admin-err">{editError}</div> : null}
          <div className="inv-admin-edit-actions">
            <button type="button" className="ghost-button compact" onClick={() => setEditing(false)}>Cancel</button>
            <button type="submit" className="primary-button compact" disabled={busy}>
              {busy ? 'Saving…' : 'Save Changes'}
            </button>
          </div>
        </form>
      ) : null}

      <div className="inv-admin-card">
        <div className="inv-admin-row">
          <span>Slug</span>
          <strong>/i/{invitation.slug}</strong>
        </div>
        <div className="inv-admin-row">
          <span>RSVPs</span>
          <strong>{rsvpCount} responses · {totalPax} pax</strong>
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

      {/* Post-Event Delivery Gallery Bridge */}
      <div className="inv-admin-card">
        <div className="inv-admin-host-head">
          <div>
            <strong>Post-Event Gallery Bridge</strong>
            <span>Link a StarShots delivery so guests can jump to event photos directly from this invite.</span>
          </div>
        </div>
        <div className="inv-admin-bridge-row">
          <select
            value={selectedDeliveryId}
            onChange={(e) => setSelectedDeliveryId(e.target.value)}
            aria-label="Select StarShots delivery"
          >
            <option value="">No gallery linked</option>
            {sortedDeliveries.map((d) => (
              <option key={d.id} value={d.id}>
                {d.client_name || d.title || d.short_code} ({d.event_date || d.short_code})
              </option>
            ))}
          </select>
          <button
            type="button"
            className="ghost-button compact"
            disabled={busy}
            onClick={handleSaveGalleryBridge}
          >
            {bridgeSaved ? 'Saved' : 'Save Bridge'}
          </button>
        </div>
      </div>

      {/* Safe Host Key Regeneration with Explicit Warning */}
      <div className="inv-admin-card">
        <div className="inv-admin-host-head">
          <div>
            <strong>Host RSVP &amp; Bulk WA Portal</strong>
            <span>Regenerating issues a new private key and replaces the host&apos;s previous link.</span>
          </div>
          {!confirmRegen ? (
            <button
              type="button"
              className="ghost-button compact"
              disabled={busy}
              onClick={() => setConfirmRegen(true)}
            >
              Regenerate Link
            </button>
          ) : null}
        </div>
        {confirmRegen ? (
          <div className="inv-admin-warn-box">
            <span>Regenerating invalidates the host&apos;s previous portal link. Continue?</span>
            <div className="inv-admin-danger-btns">
              <button
                type="button"
                className="ghost-button compact"
                disabled={busy}
                onClick={() => setConfirmRegen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="primary-button compact"
                disabled={busy}
                onClick={handleRegenerateHostKey}
              >
                Yes, Regenerate
              </button>
            </div>
          </div>
        ) : null}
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
