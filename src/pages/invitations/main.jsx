import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { InvitationCanvas } from '../../components/invitations/InvitationCanvas.jsx';
import {
  createDefaultInvitationContent,
  normalizeInvitationSlug,
} from '../../utils/invitationHelpers.js';
import './invitations.css';

const STUDIO_WA = '6282260882006';

const EVENT_TYPE_OPTIONS = [
  { id: 'birthday', label: '1st / Kids Birthday', defaultSubtitle: 'First Birthday Celebration', splitKids: true },
  { id: 'fullmoon', label: 'Baby Fullmoon', defaultSubtitle: 'Baby Fullmoon · Manyue', splitKids: true },
  { id: 'four_months', label: '4 Months', defaultSubtitle: 'Four Months Celebration', splitKids: true },
  { id: 'intimate', label: 'Intimate Party', defaultSubtitle: 'Intimate Gathering', splitKids: false },
  { id: 'celebration', label: 'Celebration', defaultSubtitle: 'You Are Invited', splitKids: false },
];

const THEME_OPTIONS = [
  { id: 'korean-pastel', label: 'Korean Pastel', swatch: ['#FAF8F2', '#667563'] },
  { id: 'pure-editorial', label: 'Pure Editorial', swatch: ['#FFFFFF', '#1D1D1F'] },
  { id: 'botanical-watercolor', label: 'Botanical', swatch: ['#FDFBF7', '#D9A7A7'] },
  { id: 'modern-oriental', label: 'Oriental', swatch: ['#FCF9F4', '#7A1C1C'] },
  { id: 'classic-champagne', label: 'Champagne', swatch: ['#FBF9F4', '#8C6D3F'] },
];

const DRESS_CODE_PRESETS = [
  { label: 'Cream & Sage', colors: ['#FAF8F2', '#E5D5BF', '#A9B8A3', '#667563'] },
  { label: 'Warm Neutrals', colors: ['#FFFFFF', '#EDE7DD', '#C5B8A5', '#4A433B'] },
  { label: 'Soft Pastel', colors: ['#FDF5F5', '#F3D7DA', '#DCE6DF', '#F6E8C8'] },
  { label: 'Classic Monochrome', colors: ['#FFFFFF', '#D4D4D8', '#52525B', '#18181B'] },
];

async function compressImageToWebp(file, maxEdge = 1500, quality = 0.84) {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, w, h);

    let blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
    if (!blob || blob.size > 600 * 1024) {
      blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.72));
    }
    if (!blob) {
      blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
    }
    return {
      blob,
      width: w,
      height: h,
      previewUrl: URL.createObjectURL(blob),
    };
  } finally {
    bitmap.close?.();
  }
}

function InvitationBuilderApp() {
  const startedAtRef = useRef(Date.now());
  const fileInputRef = useRef(null);

  const [mobilePane, setMobilePane] = useState('edit'); // 'edit' | 'preview'
  const [previewEnvelope, setPreviewEnvelope] = useState(false);
  const [previewGuestName, setPreviewGuestName] = useState('Mr. Billy Regal');

  // Invitation fields
  const [mode, setMode] = useState('editorial'); // 'editorial' | 'poster'
  const [eventType, setEventType] = useState('birthday');
  const [themeId, setThemeId] = useState('korean-pastel');
  const [title, setTitle] = useState("Timothy's First Birthday");
  const [subtitle, setSubtitle] = useState('First Birthday Celebration');
  const [eventDate, setEventDate] = useState('');
  const [eventTime, setEventTime] = useState('12:00 PM WIB');
  const [venueName, setVenueName] = useState('');
  const [venueAddress, setVenueAddress] = useState('');
  const [mapsUrl, setMapsUrl] = useState('');
  const [content, setContent] = useState(() => createDefaultInvitationContent());

  // Local 0-byte images until final submit
  const [localImages, setLocalImages] = useState([]); // [{ id, blob, previewUrl, width, height, name }]
  const [imageBusy, setImageBusy] = useState(false);
  const [imageError, setImageError] = useState('');

  // Claim / Activate modal
  const [claimOpen, setClaimOpen] = useState(false);
  const [hostName, setHostName] = useState('');
  const [contactChannel, setContactChannel] = useState('whatsapp');
  const [contactValue, setContactValue] = useState('');
  const [customSlug, setCustomSlug] = useState('');
  const [isStarShotsClient, setIsStarShotsClient] = useState(false);
  const [honeypot, setHoneypot] = useState('');
  const [submitBusy, setSubmitBusy] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submittedResult, setSubmittedResult] = useState(null);
  const [copiedHostLink, setCopiedHostLink] = useState(false);

  useEffect(() => () => {
    for (const img of localImages) {
      if (img.previewUrl) URL.revokeObjectURL(img.previewUrl);
    }
  }, [localImages]);

  const effectiveSlug = useMemo(
    () => normalizeInvitationSlug(customSlug || title || 'my-celebration') || 'my-celebration',
    [customSlug, title],
  );

  const previewInvitation = useMemo(() => ({
    id: 'preview',
    slug: effectiveSlug,
    mode,
    eventType,
    themeId,
    title: title || 'Your Celebration Title',
    subtitle,
    eventDate,
    eventTime,
    venueName: venueName || 'Venue Name · Medan',
    venueAddress,
    mapsUrl,
    content,
    coverUrl: localImages[0]?.previewUrl || '',
    media: localImages.map((img, idx) => ({
      kind: mode === 'poster' ? 'poster' : (idx === 0 ? 'hero' : 'gallery'),
      url: img.previewUrl,
      width: img.width,
      height: img.height,
    })),
  }), [effectiveSlug, mode, eventType, themeId, title, subtitle, eventDate, eventTime, venueName, venueAddress, mapsUrl, content, localImages]);

  const handleFilesSelected = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    setImageError('');
    const remaining = Math.max(0, 4 - localImages.length);
    if (remaining === 0) {
      setImageError('Maximum 4 images allowed.');
      return;
    }
    setImageBusy(true);
    try {
      const added = [];
      for (const file of files.slice(0, remaining)) {
        if (!file.type.startsWith('image/')) {
          setImageError('Please select JPG, PNG, or WebP images.');
          continue;
        }
        const compressed = await compressImageToWebp(file);
        added.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: file.name,
          ...compressed,
        });
      }
      if (added.length) {
        setLocalImages((prev) => [...prev, ...added]);
      }
    } catch {
      setImageError('Could not read one of the selected images.');
    } finally {
      setImageBusy(false);
    }
  };

  const removeImage = (id) => {
    setLocalImages((prev) => {
      const target = prev.find((i) => i.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((i) => i.id !== id);
    });
  };

  const updateContent = (patch) => {
    setContent((prev) => ({ ...prev, ...patch }));
  };

  const handleFinalSubmit = async (e) => {
    e.preventDefault();
    if (submitBusy) return;
    setSubmitError('');

    if (hostName.trim().length < 2) {
      setSubmitError('Please enter your name.');
      return;
    }
    if (!contactValue.trim()) {
      setSubmitError(contactChannel === 'whatsapp' ? 'Please enter your WhatsApp number.' : 'Please enter your Instagram handle.');
      return;
    }

    setSubmitBusy(true);
    try {
      const payload = {
        hostName: hostName.trim(),
        contactChannel,
        contactValue: contactValue.trim(),
        slug: effectiveSlug,
        mode,
        eventType,
        themeId,
        title: title.trim() || 'Celebration',
        subtitle: subtitle.trim(),
        eventDate,
        eventTime: eventTime.trim(),
        venueName: venueName.trim(),
        venueAddress: venueAddress.trim(),
        mapsUrl: mapsUrl.trim(),
        content,
        isStarShotsClient,
        website: honeypot,
        startedAt: startedAtRef.current,
      };

      let res;
      if (localImages.length > 0) {
        const form = new FormData();
        form.append('payload', JSON.stringify(payload));
        localImages.forEach((img, idx) => {
          form.append(`file${idx}`, img.blob, `image-${idx + 1}.webp`);
        });
        res = await fetch('/api/public-invitation-submit', { method: 'POST', body: form });
      } else {
        res = await fetch('/api/public-invitation-submit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
      }

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Could not save your invitation right now.');
      }
      setSubmittedResult(data);
    } catch (err) {
      setSubmitError(err?.message || 'Could not save your invitation.');
    } finally {
      setSubmitBusy(false);
    }
  };

  const priorityWaUrl = useMemo(() => {
    if (!submittedResult?.slug) return '';
    const msg = [
      `Hi StarShots, I just created a digital invitation for "${title || submittedResult.slug}"`,
      eventDate ? `on ${eventDate}` : '',
      `(link: starshots.id/i/${submittedResult.slug}).`,
      'Could you help activate it please? Thank you!',
    ].filter(Boolean).join(' ');
    return `https://wa.me/${STUDIO_WA}?text=${encodeURIComponent(msg)}`;
  }, [submittedResult, title, eventDate]);

  return (
    <div className="ib-shell">
      <header className="ib-header">
        <div className="ib-header-left">
          <a href="/" className="ib-brand">StarShots</a>
          <span className="ib-divider">/</span>
          <span className="ib-page-name">Digital Invitations</span>
        </div>
        <div className="ib-header-right">
          <div className="ib-price-tag">
            <s>Rp 199.000</s>
            <strong>Free</strong>
            <span>Launch Offer</span>
          </div>
          <button
            type="button"
            className="ib-btn ib-btn--primary"
            onClick={() => {
              setSubmitError('');
              setClaimOpen(true);
            }}
          >
            Get Live Link
          </button>
        </div>
      </header>

      <div className="ib-mobile-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === 'edit'}
          className={mobilePane === 'edit' ? 'is-active' : ''}
          onClick={() => setMobilePane('edit')}
        >
          Customize
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === 'preview'}
          className={mobilePane === 'preview' ? 'is-active' : ''}
          onClick={() => setMobilePane('preview')}
        >
          Live Preview
        </button>
      </div>

      <main className="ib-main">
        {/* Left: Builder Form */}
        <section className={`ib-editor${mobilePane === 'preview' ? ' is-hidden-mobile' : ''}`}>
          <div className="ib-intro">
            <h1>Create your invitation in minutes</h1>
            <p>
              Try freely with instant live preview. Complimentary during Launch Offer — always free for StarShots Photography clients.
            </p>
          </div>

          {/* 1. Mode */}
          <div className="ib-block">
            <label className="ib-label">Invitation Style</label>
            <div className="ib-seg-row">
              <button
                type="button"
                className={`ib-seg${mode === 'editorial' ? ' is-active' : ''}`}
                onClick={() => setMode('editorial')}
              >
                Editorial Themes
              </button>
              <button
                type="button"
                className={`ib-seg${mode === 'poster' ? ' is-active' : ''}`}
                onClick={() => setMode('poster')}
              >
                Upload Own Poster
              </button>
            </div>
          </div>

          {/* 2. Event Type */}
          <div className="ib-block">
            <label className="ib-label">Occasion</label>
            <div className="ib-chip-grid">
              {EVENT_TYPE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`ib-chip${eventType === opt.id ? ' is-active' : ''}`}
                  onClick={() => {
                    setEventType(opt.id);
                    setSubtitle(opt.defaultSubtitle);
                    updateContent({ splitAdultsKids: opt.splitKids });
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* 3. Theme Picker */}
          <div className="ib-block">
            <label className="ib-label">Visual Theme</label>
            <div className="ib-theme-grid">
              {THEME_OPTIONS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`ib-theme-card${themeId === t.id ? ' is-active' : ''}`}
                  onClick={() => setThemeId(t.id)}
                >
                  <span className="ib-theme-swatches" aria-hidden="true">
                    <i style={{ background: t.swatch[0] }} />
                    <i style={{ background: t.swatch[1] }} />
                  </span>
                  <span>{t.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* 4. Photos / Poster Upload (0 bytes until submit) */}
          <div className="ib-block">
            <div className="ib-label-row">
              <label className="ib-label">
                {mode === 'poster' ? 'Poster Design (JPG / PNG · up to 4 pages)' : 'Photos (Cover + Optional Gallery · up to 4)'}
              </label>
              <span className="ib-subtle">{localImages.length} / 4</span>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              hidden
              onChange={handleFilesSelected}
            />
            <div className="ib-media-row">
              {localImages.map((img, idx) => (
                <div key={img.id} className="ib-thumb">
                  <img src={img.previewUrl} alt="" />
                  {idx === 0 ? <span className="ib-thumb-tag">{mode === 'poster' ? 'Page 1' : 'Cover'}</span> : null}
                  <button
                    type="button"
                    className="ib-thumb-del"
                    onClick={() => removeImage(img.id)}
                    aria-label="Remove image"
                  >×</button>
                </div>
              ))}
              {localImages.length < 4 ? (
                <button
                  type="button"
                  className="ib-upload-btn"
                  disabled={imageBusy}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {imageBusy ? 'Preparing…' : '+ Add Photo'}
                </button>
              ) : null}
            </div>
            {imageError ? <div className="ib-err">{imageError}</div> : null}
          </div>

          {/* 5. Event Details */}
          <div className="ib-block">
            <label className="ib-label">Event Details</label>
            <div className="ib-fields">
              <input
                type="text"
                className="ib-input"
                placeholder="Event title (e.g. Timothy's First Birthday)"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={120}
              />
              <input
                type="text"
                className="ib-input"
                placeholder="Subtitle (e.g. Celebrating One Wonderful Year)"
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
                maxLength={160}
              />
              <div className="ib-row-2">
                <input
                  type="date"
                  className="ib-input"
                  value={eventDate}
                  onChange={(e) => setEventDate(e.target.value)}
                />
                <input
                  type="text"
                  className="ib-input"
                  placeholder="Time (e.g. 12:00 PM WIB)"
                  value={eventTime}
                  onChange={(e) => setEventTime(e.target.value)}
                  maxLength={60}
                />
              </div>
              <input
                type="text"
                className="ib-input"
                placeholder="Venue name (e.g. JW Marriott Medan)"
                value={venueName}
                onChange={(e) => setVenueName(e.target.value)}
                maxLength={140}
              />
              <input
                type="text"
                className="ib-input"
                placeholder="Venue address (optional)"
                value={venueAddress}
                onChange={(e) => setVenueAddress(e.target.value)}
                maxLength={260}
              />
              <input
                type="url"
                className="ib-input"
                placeholder="Google Maps link (https://maps.app.goo.gl/...)"
                value={mapsUrl}
                onChange={(e) => setMapsUrl(e.target.value)}
                maxLength={500}
              />
              {mode === 'editorial' ? (
                <textarea
                  className="ib-textarea"
                  rows={2}
                  placeholder="Short welcome note (optional)"
                  value={content.customGreeting}
                  onChange={(e) => updateContent({ customGreeting: e.target.value })}
                  maxLength={320}
                />
              ) : null}
            </div>
          </div>

          {/* 6. RSVP & Feature Controls */}
          <div className="ib-block">
            <label className="ib-label">RSVP &amp; Guest Controls</label>
            <div className="ib-toggles">
              <label className="ib-toggle">
                <input
                  type="checkbox"
                  checked={content.rsvpEnabled}
                  onChange={(e) => updateContent({ rsvpEnabled: e.target.checked })}
                />
                <span>Enable RSVP Form</span>
              </label>
              <label className="ib-toggle">
                <input
                  type="checkbox"
                  checked={content.wishesEnabled}
                  onChange={(e) => updateContent({ wishesEnabled: e.target.checked })}
                />
                <span>Enable Guest Wishes Wall</span>
              </label>
              <label className="ib-toggle">
                <input
                  type="checkbox"
                  checked={content.splitAdultsKids}
                  onChange={(e) => updateContent({ splitAdultsKids: e.target.checked })}
                />
                <span>Count Adults &amp; Kids separately (for goodie bags)</span>
              </label>
              <label className="ib-toggle">
                <input
                  type="checkbox"
                  checked={content.relationPillEnabled}
                  onChange={(e) => updateContent({ relationPillEnabled: e.target.checked })}
                />
                <span>Show Relation selector (Family / Friends / School / Colleagues)</span>
              </label>
            </div>

            {content.rsvpEnabled ? (
              <div className="ib-pax-row">
                <span className="ib-subtle">Max guests per RSVP</span>
                <div className="ib-pax-btns">
                  {[1, 2, 4, 6, 10].map((n) => (
                    <button
                      key={n}
                      type="button"
                      className={`ib-chip${content.defaultMaxPax === n ? ' is-active' : ''}`}
                      onClick={() => updateContent({ defaultMaxPax: n })}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>

          {/* 7. Optional Dress Code */}
          <div className="ib-block">
            <label className="ib-toggle">
              <input
                type="checkbox"
                checked={content.dressCode.enabled}
                onChange={(e) => updateContent({
                  dressCode: { ...content.dressCode, enabled: e.target.checked },
                })}
              />
              <span className="ib-label" style={{ margin: 0 }}>Include Dress Code</span>
            </label>
            {content.dressCode.enabled ? (
              <div className="ib-fields" style={{ marginTop: 10 }}>
                <input
                  type="text"
                  className="ib-input"
                  placeholder="e.g. Soft Pastel, Cream, or Sage"
                  value={content.dressCode.label}
                  onChange={(e) => updateContent({
                    dressCode: { ...content.dressCode, label: e.target.value },
                  })}
                  maxLength={120}
                />
                <div className="ib-chip-grid">
                  {DRESS_CODE_PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      className="ib-chip"
                      onClick={() => updateContent({
                        dressCode: { enabled: true, label: p.label, colors: p.colors },
                      })}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>

          {/* 8. Optional Gift / Angpao */}
          <div className="ib-block">
            <label className="ib-toggle">
              <input
                type="checkbox"
                checked={content.giftInfo.enabled}
                onChange={(e) => updateContent({
                  giftInfo: { ...content.giftInfo, enabled: e.target.checked },
                })}
              />
              <span className="ib-label" style={{ margin: 0 }}>Include Digital Gift / Angpao Card</span>
            </label>
            {content.giftInfo.enabled ? (
              <div className="ib-fields" style={{ marginTop: 10 }}>
                <input
                  type="text"
                  className="ib-input"
                  placeholder="Bank name (e.g. BCA)"
                  value={content.giftInfo.bank}
                  onChange={(e) => updateContent({ giftInfo: { ...content.giftInfo, bank: e.target.value } })}
                  maxLength={60}
                />
                <input
                  type="text"
                  className="ib-input"
                  placeholder="Account number"
                  value={content.giftInfo.account}
                  onChange={(e) => updateContent({ giftInfo: { ...content.giftInfo, account: e.target.value } })}
                  maxLength={60}
                />
                <input
                  type="text"
                  className="ib-input"
                  placeholder="Account holder name"
                  value={content.giftInfo.holder}
                  onChange={(e) => updateContent({ giftInfo: { ...content.giftInfo, holder: e.target.value } })}
                  maxLength={100}
                />
              </div>
            ) : null}
          </div>

          <div className="ib-cta-bar">
            <button
              type="button"
              className="ib-btn ib-btn--primary ib-btn--lg"
              onClick={() => {
                setSubmitError('');
                setClaimOpen(true);
              }}
            >
              Get Live Link · Free Launch Offer
            </button>
          </div>
        </section>

        {/* Right: Live Watermarked Phone Preview */}
        <aside className={`ib-preview-pane${mobilePane === 'edit' ? ' is-hidden-mobile' : ''}`}>
          <div className="ib-preview-bar">
            <div className="ib-seg-row ib-seg-row--compact">
              <button
                type="button"
                className={`ib-seg${!previewEnvelope ? ' is-active' : ''}`}
                onClick={() => setPreviewEnvelope(false)}
              >
                Inside Page
              </button>
              <button
                type="button"
                className={`ib-seg${previewEnvelope ? ' is-active' : ''}`}
                onClick={() => setPreviewEnvelope(true)}
              >
                Envelope Cover
              </button>
            </div>
            <input
              type="text"
              className="ib-preview-guest"
              value={previewGuestName}
              onChange={(e) => setPreviewGuestName(e.target.value)}
              placeholder="Preview guest name"
              aria-label="Preview guest name"
            />
          </div>

          <div className="ib-phone-frame">
            <InvitationCanvas
              invitation={previewInvitation}
              guestTo={previewGuestName}
              previewWatermark
              skipEnvelope={!previewEnvelope}
            />
          </div>
        </aside>
      </main>

      {/* Smooth Concierge Lead Capture & Confirmation Modal */}
      {claimOpen ? (
        <div
          className="ib-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Activate your invitation link"
          onClick={(e) => {
            if (e.target === e.currentTarget && !submitBusy) setClaimOpen(false);
          }}
        >
          <div className="ib-modal">
            <button
              type="button"
              className="ib-modal-close"
              onClick={() => !submitBusy && setClaimOpen(false)}
              aria-label="Close"
            >×</button>

            {submittedResult ? (
              <div className="ib-success">
                <span className="ib-success-badge">Saved &amp; Ready to Activate</span>
                <h2>Your invitation is reserved</h2>
                <p>
                  We&apos;ll send your active link to your WhatsApp shortly — or tap below for priority activation.
                </p>

                <div className="ib-link-box">
                  <small>Your Event Link</small>
                  <strong>starshots.id/i/{submittedResult.slug}</strong>
                </div>

                {submittedResult.hostPortalUrl ? (
                  <div className="ib-link-box">
                    <small>Private Host RSVP Portal (save this link)</small>
                    <div className="ib-link-copy-row">
                      <span>{submittedResult.hostPortalUrl.replace(/^https?:\/\//, '')}</span>
                      <button
                        type="button"
                        className="ib-btn ib-btn--outline"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(submittedResult.hostPortalUrl);
                            setCopiedHostLink(true);
                            setTimeout(() => setCopiedHostLink(false), 2000);
                          } catch {}
                        }}
                      >
                        {copiedHostLink ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                  </div>
                ) : null}

                <div className="ib-success-actions">
                  {priorityWaUrl ? (
                    <a
                      href={priorityWaUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ib-btn ib-btn--primary ib-btn--lg"
                    >
                      Confirm via WhatsApp (Priority)
                    </a>
                  ) : null}
                  <button
                    type="button"
                    className="ib-btn ib-btn--outline"
                    onClick={() => setClaimOpen(false)}
                  >
                    Back to Editor
                  </button>
                </div>
              </div>
            ) : (
              <form className="ib-claim-form" onSubmit={handleFinalSubmit}>
                <input
                  type="text"
                  name="website"
                  value={honeypot}
                  onChange={(e) => setHoneypot(e.target.value)}
                  tabIndex={-1}
                  autoComplete="off"
                  className="ib-hp"
                  aria-hidden="true"
                />
                <div className="ib-price-tag ib-price-tag--modal">
                  <s>Rp 199.000</s>
                  <strong>Free</strong>
                  <span>Launch Offer</span>
                </div>
                <h2>Activate your live link</h2>
                <p>
                  Enter your contact details and we&apos;ll send your watermark-free <strong>starshots.id/i/{effectiveSlug}</strong> link right to you.
                </p>

                <div className="ib-fields">
                  <input
                    type="text"
                    className="ib-input"
                    placeholder="Your name"
                    value={hostName}
                    onChange={(e) => setHostName(e.target.value)}
                    maxLength={100}
                    required
                  />

                  <div className="ib-seg-row ib-seg-row--compact">
                    <button
                      type="button"
                      className={`ib-seg${contactChannel === 'whatsapp' ? ' is-active' : ''}`}
                      onClick={() => setContactChannel('whatsapp')}
                    >
                      WhatsApp
                    </button>
                    <button
                      type="button"
                      className={`ib-seg${contactChannel === 'instagram' ? ' is-active' : ''}`}
                      onClick={() => setContactChannel('instagram')}
                    >
                      Instagram
                    </button>
                  </div>

                  <input
                    type="text"
                    className="ib-input"
                    placeholder={contactChannel === 'whatsapp' ? 'WhatsApp number (e.g. 0812...)' : 'Instagram handle (e.g. @yourname)'}
                    value={contactValue}
                    onChange={(e) => setContactValue(e.target.value)}
                    maxLength={80}
                    required
                  />

                  <div className="ib-slug-input">
                    <span>starshots.id/i/</span>
                    <input
                      type="text"
                      placeholder={effectiveSlug}
                      value={customSlug}
                      onChange={(e) => setCustomSlug(e.target.value)}
                      maxLength={50}
                    />
                  </div>

                  <label className="ib-toggle">
                    <input
                      type="checkbox"
                      checked={isStarShotsClient}
                      onChange={(e) => setIsStarShotsClient(e.target.checked)}
                    />
                    <span>I booked StarShots Photography / Video</span>
                  </label>
                </div>

                {submitError ? <div className="ib-err">{submitError}</div> : null}

                <button
                  type="submit"
                  className="ib-btn ib-btn--primary ib-btn--lg"
                  disabled={submitBusy}
                >
                  {submitBusy ? 'Saving…' : 'Save & Activate Link'}
                </button>
              </form>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

createRoot(document.getElementById('root')).render(<InvitationBuilderApp />);
