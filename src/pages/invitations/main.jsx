import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { InvitationCanvas } from '../../components/invitations/InvitationCanvas.jsx';
import {
  createDefaultInvitationContent,
  normalizeInvitationContent,
  normalizeInvitationSlug,
  sanitizeInvitationMapsUrl,
} from '../../utils/invitationHelpers.js';
import './invitations.css';

const DRAFT_STORAGE_KEY = 'starshots_invitations_draft_v1';
const SAMPLE_COVER_URL = '/invitations-assets/sample-cover.webp';

const EVENT_TYPE_OPTIONS = [
  {
    id: 'fullmoon',
    label: 'Full Month',
    defaultSubtitle: 'Baby Fullmoon · Manyue',
    sampleTitle: "Chloe's Full Month",
    sampleVenue: 'Grand Ballroom, JW Marriott Medan',
    splitKids: true,
  },
  {
    id: 'four_months',
    label: '4th Month',
    defaultSubtitle: 'Four Months Celebration',
    sampleTitle: "Ethan's 4th Month",
    sampleVenue: 'The Pavilion, Cambridge Hotel',
    splitKids: true,
  },
  {
    id: 'birthday',
    label: 'Birthday',
    defaultSubtitle: 'First Birthday Celebration',
    sampleTitle: "Liem's First Birthday",
    sampleVenue: 'JW Marriott Medan',
    splitKids: true,
  },
  {
    id: 'intimate',
    label: 'Intimate Gathering',
    defaultSubtitle: 'An Intimate Celebration',
    sampleTitle: 'Dinner with the Hartono Family',
    sampleVenue: 'Private Dining, Hotel Adimulia',
    splitKids: false,
  },
];

const THEME_OPTIONS = [
  {
    id: 'korean-pastel',
    label: 'Korean Pastel',
    motif: 'Arch · Sage',
    bg: '#F6F2E9',
    surface: '#FAF8F2',
    ink: '#2E2C28',
    accent: '#667563',
    border: 'rgba(143, 158, 139, 0.35)',
    serif: true,
  },
  {
    id: 'pure-editorial',
    label: 'Pure Editorial',
    motif: 'Full-Bleed · Swiss',
    bg: '#F5F5F7',
    surface: '#FFFFFF',
    ink: '#1D1D1F',
    accent: '#1D1D1F',
    border: 'rgba(29, 29, 31, 0.14)',
    serif: false,
  },
  {
    id: 'botanical-watercolor',
    label: 'Botanical',
    motif: 'Watercolor · Linen',
    bg: '#F7F4EE',
    surface: '#FDFBF7',
    ink: '#2F2B28',
    accent: '#7A8B76',
    border: 'rgba(169, 147, 132, 0.32)',
    serif: true,
  },
  {
    id: 'modern-oriental',
    label: 'Oriental',
    motif: 'Heritage · Seal',
    bg: '#F6F0E8',
    surface: '#FCF9F4',
    ink: '#3B1818',
    accent: '#7A1C1C',
    border: 'rgba(184, 150, 90, 0.44)',
    serif: true,
  },
  {
    id: 'classic-champagne',
    label: 'Champagne',
    motif: 'Hairline · Foil',
    bg: '#F2EDE4',
    surface: '#FBF9F4',
    ink: '#2A2520',
    accent: '#8C6D3F',
    border: 'rgba(184, 150, 90, 0.42)',
    serif: true,
  },
];

const DRESS_CODE_PRESETS = [
  { label: 'Cream & Sage', colors: ['#FAF8F2', '#E5D5BF', '#A9B8A3', '#667563'] },
  { label: 'Warm Neutrals', colors: ['#FFFFFF', '#EDE7DD', '#C5B8A5', '#4A433B'] },
  { label: 'Soft Pastel', colors: ['#FDF5F5', '#F3D7DA', '#DCE6DF', '#F6E8C8'] },
  { label: 'Classic Monochrome', colors: ['#FFFFFF', '#D4D4D8', '#52525B', '#18181B'] },
];

const STUDIO_STEPS = [
  { id: 0, label: 'Style' },
  { id: 1, label: 'Details' },
  { id: 2, label: 'Photos' },
  { id: 3, label: 'Guests' },
];

const SAMPLE_WISHES = [
  {
    id: 'sample-w1',
    displayName: 'Ms. Claire Lin',
    attendance: 'yes',
    message: 'So excited to celebrate this milestone together! See you soon.',
    createdAt: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
  },
  {
    id: 'sample-w2',
    displayName: 'Mr. Daniel Chen & Family',
    attendance: 'yes',
    message: 'Wishing endless joy, health, and warm memories ahead.',
    createdAt: new Date(Date.now() - 26 * 3600 * 1000).toISOString(),
  },
];

function getSampleFutureIsoDate(daysAhead = 30) {
  const dt = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function loadDraftFromStorage() {
  try {
    const raw = window.localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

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

function StudioSwitch({ checked, onChange, label, description }) {
  return (
    <label className="ib-switch-row">
      <div className="ib-switch-copy">
        <strong>{label}</strong>
        {description ? <span>{description}</span> : null}
      </div>
      <span className={`ib-switch${checked ? ' is-on' : ''}`}>
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span className="ib-switch-thumb" aria-hidden="true" />
      </span>
    </label>
  );
}

function InvitationBuilderApp() {
  const startedAtRef = useRef(Date.now());
  const fileInputRef = useRef(null);
  const blobUrlsRef = useRef(new Set());
  const initialDraft = useMemo(() => loadDraftFromStorage(), []);

  const [activeStep, setActiveStep] = useState(0);
  const [mobilePane, setMobilePane] = useState('edit'); // 'edit' | 'preview'
  const [previewEnvelope, setPreviewEnvelope] = useState(false);
  const [previewGuestName, setPreviewGuestName] = useState('Mr. Julian Hart');
  const [draftRestored, setDraftRestored] = useState(Boolean(initialDraft && (
    initialDraft.title || initialDraft.venueName || initialDraft.eventDate || initialDraft.customSlug
  )));

  // Invitation fields
  const [mode, setMode] = useState(initialDraft?.mode === 'poster' ? 'poster' : 'editorial');
  const [eventType, setEventType] = useState(
    EVENT_TYPE_OPTIONS.some((o) => o.id === initialDraft?.eventType) ? initialDraft.eventType : 'birthday',
  );
  const [themeId, setThemeId] = useState(
    THEME_OPTIONS.some((t) => t.id === initialDraft?.themeId) ? initialDraft.themeId : 'korean-pastel',
  );
  const [title, setTitle] = useState(String(initialDraft?.title || ''));
  const [subtitle, setSubtitle] = useState(String(initialDraft?.subtitle || ''));
  const [eventDate, setEventDate] = useState(String(initialDraft?.eventDate || ''));
  const [eventTime, setEventTime] = useState(String(initialDraft?.eventTime || ''));
  const [venueName, setVenueName] = useState(String(initialDraft?.venueName || ''));
  const [venueAddress, setVenueAddress] = useState(String(initialDraft?.venueAddress || ''));
  const [mapsUrl, setMapsUrl] = useState(String(initialDraft?.mapsUrl || ''));
  const [content, setContent] = useState(() => (
    initialDraft?.content ? normalizeInvitationContent(initialDraft.content) : createDefaultInvitationContent()
  ));

  // Local 0-byte images until final submit
  const [localImages, setLocalImages] = useState([]); // [{ id, blob, previewUrl, width, height, name }]
  const [imageBusy, setImageBusy] = useState(false);
  const [imageError, setImageError] = useState('');
  const [dragActive, setDragActive] = useState(false);

  // Sessions editor expand
  const [sessionsOpen, setSessionsOpen] = useState(() => Boolean(initialDraft?.content?.sessions?.length));

  // Claim / Activate modal
  const [claimOpen, setClaimOpen] = useState(false);
  const [hostName, setHostName] = useState('');
  const [contactChannel, setContactChannel] = useState('whatsapp');
  const [contactValue, setContactValue] = useState('');
  const [customSlug, setCustomSlug] = useState(String(initialDraft?.customSlug || ''));
  const [isStarShotsClient, setIsStarShotsClient] = useState(false);
  const [honeypot, setHoneypot] = useState('');
  const [submitBusy, setSubmitBusy] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submittedResult, setSubmittedResult] = useState(null);
  const [copiedHostLink, setCopiedHostLink] = useState(false);

  // Revoke all created blob URLs strictly on unmount (fixes multi-photo revoke bug)
  useEffect(() => () => {
    for (const url of blobUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    blobUrlsRef.current.clear();
  }, []);

  // Autosave draft to localStorage
  useEffect(() => {
    try {
      const payload = {
        mode,
        eventType,
        themeId,
        title,
        subtitle,
        eventDate,
        eventTime,
        venueName,
        venueAddress,
        mapsUrl,
        content,
        customSlug,
      };
      window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [mode, eventType, themeId, title, subtitle, eventDate, eventTime, venueName, venueAddress, mapsUrl, content, customSlug]);

  const effectiveSlug = useMemo(
    () => normalizeInvitationSlug(customSlug || title || 'my-celebration') || 'my-celebration',
    [customSlug, title],
  );

  const selectedEventOption = EVENT_TYPE_OPTIONS.find((o) => o.id === eventType) || EVENT_TYPE_OPTIONS[2];
  const selectedThemeOption = THEME_OPTIONS.find((t) => t.id === themeId) || THEME_OPTIONS[0];
  const sampleDate = useMemo(() => getSampleFutureIsoDate(30), []);

  const sanitizedMapsUrl = useMemo(() => sanitizeInvitationMapsUrl(mapsUrl), [mapsUrl]);
  const mapsUrlInvalid = Boolean(mapsUrl.trim() && !sanitizedMapsUrl);

  const usingSamplePhoto = mode === 'editorial' && localImages.length === 0;

  const previewInvitation = useMemo(() => {
    const resolvedCover = localImages[0]?.previewUrl || (mode === 'editorial' ? SAMPLE_COVER_URL : '');
    const resolvedMedia = localImages.length > 0
      ? localImages.map((img, idx) => ({
          kind: mode === 'poster' ? 'poster' : (idx === 0 ? 'hero' : 'gallery'),
          url: img.previewUrl,
          width: img.width,
          height: img.height,
        }))
      : (mode === 'editorial'
          ? [{ kind: 'hero', url: SAMPLE_COVER_URL, width: 1200, height: 1500 }]
          : []);

    return {
      id: 'preview',
      slug: effectiveSlug,
      mode,
      eventType,
      themeId,
      title: title || selectedEventOption.sampleTitle,
      subtitle: subtitle || selectedEventOption.defaultSubtitle,
      eventDate: eventDate || sampleDate,
      eventTime: eventTime || '12:00 PM WIB',
      venueName: venueName || selectedEventOption.sampleVenue,
      venueAddress,
      mapsUrl: sanitizedMapsUrl,
      content,
      coverUrl: resolvedCover,
      media: resolvedMedia,
      posterEmptyPlaceholder: mode === 'poster' && localImages.length === 0,
    };
  }, [
    effectiveSlug,
    mode,
    eventType,
    themeId,
    title,
    subtitle,
    selectedEventOption,
    eventDate,
    sampleDate,
    eventTime,
    venueName,
    venueAddress,
    sanitizedMapsUrl,
    content,
    localImages,
  ]);

  const readinessWarnings = useMemo(() => {
    const items = [];
    if (!eventDate) items.push('Event date not set yet');
    if (!venueName.trim()) items.push('Venue name is empty');
    if (localImages.length === 0) {
      items.push(mode === 'poster' ? 'No poster image uploaded yet' : 'No cover photo uploaded yet');
    }
    return items;
  }, [eventDate, venueName, localImages.length, mode]);

  const processFiles = async (fileList) => {
    const files = Array.from(fileList || []);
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
        blobUrlsRef.current.add(compressed.previewUrl);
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

  const handleFilesSelected = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    await processFiles(files);
  };

  const handleDrop = async (e) => {
    e.preventDefault();
    setDragActive(false);
    await processFiles(e.dataTransfer?.files);
  };

  const removeImage = (id) => {
    setLocalImages((prev) => {
      const target = prev.find((i) => i.id === id);
      if (target?.previewUrl) {
        URL.revokeObjectURL(target.previewUrl);
        blobUrlsRef.current.delete(target.previewUrl);
      }
      return prev.filter((i) => i.id !== id);
    });
  };

  const moveImageLeft = (idx) => {
    if (idx <= 0) return;
    setLocalImages((prev) => {
      const next = [...prev];
      const [moved] = next.splice(idx, 1);
      next.splice(idx - 1, 0, moved);
      return next;
    });
  };

  const makeCoverImage = (idx) => {
    if (idx <= 0) return;
    setLocalImages((prev) => {
      const next = [...prev];
      const [moved] = next.splice(idx, 1);
      next.unshift(moved);
      return next;
    });
  };

  const updateContent = (patch) => {
    setContent((prev) => ({ ...prev, ...patch }));
  };

  const addSession = () => {
    if ((content.sessions || []).length >= 5) return;
    updateContent({
      sessions: [...(content.sessions || []), { title: '', time: '', venue: '' }],
    });
    setSessionsOpen(true);
  };

  const updateSession = (idx, field, val) => {
    const next = [...(content.sessions || [])];
    next[idx] = { ...next[idx], [field]: val };
    updateContent({ sessions: next });
  };

  const removeSession = (idx) => {
    updateContent({
      sessions: (content.sessions || []).filter((_, i) => i !== idx),
    });
  };

  const resetDraft = () => {
    try {
      window.localStorage.removeItem(DRAFT_STORAGE_KEY);
    } catch {}
    for (const img of localImages) {
      if (img.previewUrl) {
        URL.revokeObjectURL(img.previewUrl);
        blobUrlsRef.current.delete(img.previewUrl);
      }
    }
    setLocalImages([]);
    setMode('editorial');
    setEventType('birthday');
    setThemeId('korean-pastel');
    setTitle('');
    setSubtitle('');
    setEventDate('');
    setEventTime('');
    setVenueName('');
    setVenueAddress('');
    setMapsUrl('');
    setCustomSlug('');
    setContent(createDefaultInvitationContent());
    setSessionsOpen(false);
    setDraftRestored(false);
    setActiveStep(0);
  };

  const handleFinalSubmit = async (e) => {
    e.preventDefault();
    if (submitBusy) return;
    setSubmitError('');

    if (title.trim().length < 2) {
      setSubmitError('Please enter your event title before activating.');
      return;
    }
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
      const cleanedSessions = (content.sessions || []).filter((s) => s.title.trim() || s.time.trim());
      const payload = {
        hostName: hostName.trim(),
        contactChannel,
        contactValue: contactValue.trim(),
        slug: effectiveSlug,
        mode,
        eventType,
        themeId,
        title: title.trim(),
        subtitle: subtitle.trim(),
        eventDate,
        eventTime: eventTime.trim(),
        venueName: venueName.trim(),
        venueAddress: venueAddress.trim(),
        mapsUrl: sanitizedMapsUrl,
        content: { ...content, sessions: cleanedSessions },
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
      try {
        window.localStorage.removeItem(DRAFT_STORAGE_KEY);
      } catch {}
    } catch (err) {
      setSubmitError(err?.message || 'Could not save your invitation.');
    } finally {
      setSubmitBusy(false);
    }
  };

  const selfWhatsappUrl = submittedResult
    ? `https://wa.me/?text=${encodeURIComponent(
        [
          `StarShots Digital Invitation Links (${title.trim() || submittedResult.slug})`,
          '',
          `Reserved Event Link (pending activation):`,
          submittedResult.liveUrl || `https://starshots.id/i/${submittedResult.slug}`,
          '',
          submittedResult.hostPortalUrl ? `Private Host RSVP Portal (save this link):` : '',
          submittedResult.hostPortalUrl || '',
        ].filter(Boolean).join('\n'),
      )}`
    : '';

  return (
    <div className="ib-shell">
      <header className="ib-header">
        <div className="ib-header-left">
          <a href="/" className="ib-brand">StarShots</a>
          <span className="ib-divider">/</span>
          <span className="ib-page-name">Digital Invitations</span>
        </div>
        <div className="ib-header-right">
          <span className="ib-offer-note">Complimentary · Launch Offer</span>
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
        {/* Left: Guided 4-Step Editorial Studio */}
        <section className={`ib-editor${mobilePane === 'preview' ? ' is-hidden-mobile' : ''}`}>
          <div className="ib-intro">
            <h1>Design your invitation</h1>
            <p>
              Build freely with an instant live preview. Complimentary during our Launch Offer — always free for StarShots clients.
            </p>
            {draftRestored ? (
              <div className="ib-draft-bar">
                <span>Draft restored automatically</span>
                <button type="button" className="ib-text-btn" onClick={resetDraft}>Reset</button>
              </div>
            ) : null}
          </div>

          <nav className="ib-steps" aria-label="Builder steps">
            {STUDIO_STEPS.map((s) => (
              <button
                key={s.id}
                type="button"
                className={`ib-step-pill${activeStep === s.id ? ' is-active' : ''}${activeStep > s.id ? ' is-done' : ''}`}
                onClick={() => setActiveStep(s.id)}
              >
                <span className="ib-step-num">{s.id + 1}</span>
                <span>{s.label}</span>
              </button>
            ))}
          </nav>

          {/* Step 1: Style */}
          {activeStep === 0 ? (
            <div className="ib-step-body">
              <div className="ib-block">
                <span className="ib-label">Invitation Style</span>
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
                <span className="ib-hint">
                  {mode === 'poster'
                    ? 'Showcase your own designed JPG/PNG poster with built-in RSVP, maps, and host tracking.'
                    : 'Choose one of five curated boutique stationery layouts and customize every detail.'}
                </span>
              </div>

              <div className="ib-block">
                <span className="ib-label">Occasion</span>
                <div className="ib-chip-grid">
                  {EVENT_TYPE_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`ib-chip${eventType === opt.id ? ' is-active' : ''}`}
                      onClick={() => {
                        setEventType(opt.id);
                        updateContent({ splitAdultsKids: opt.splitKids });
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="ib-block">
                <span className="ib-label">Visual Theme</span>
                <div className="ib-theme-grid">
                  {THEME_OPTIONS.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      className={`ib-theme-card${themeId === t.id ? ' is-active' : ''}`}
                      onClick={() => setThemeId(t.id)}
                    >
                      <div
                        className={`ib-theme-thumb${t.id === 'korean-pastel' ? ' is-arch' : ''}${t.id === 'pure-editorial' ? ' is-bleed' : ''}${t.id === 'modern-oriental' ? ' is-seal' : ''}`}
                        style={{ background: t.bg, borderColor: t.border }}
                        aria-hidden="true"
                      >
                        <div className="ib-theme-sheet" style={{ background: t.surface, borderColor: t.border }}>
                          <span
                            className="ib-theme-specimen"
                            style={{
                              color: t.ink,
                              fontFamily: t.serif ? "'Cormorant Garamond', Georgia, serif" : "'Plus Jakarta Sans', sans-serif",
                              fontStyle: t.id === 'classic-champagne' ? 'italic' : 'normal',
                            }}
                          >
                            Aa
                          </span>
                          <i className="ib-theme-bar" style={{ background: t.accent }} />
                        </div>
                      </div>
                      <div className="ib-theme-meta">
                        <strong>{t.label}</strong>
                        <span>{t.motif}</span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : null}

          {/* Step 2: Event Details */}
          {activeStep === 1 ? (
            <div className="ib-step-body">
              <div className="ib-field">
                <label htmlFor="ib-title">Event Title</label>
                <input
                  id="ib-title"
                  type="text"
                  className="ib-input"
                  placeholder={selectedEventOption.sampleTitle}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={120}
                />
              </div>

              <div className="ib-field">
                <label htmlFor="ib-subtitle">Subtitle <span className="ib-opt">Optional</span></label>
                <input
                  id="ib-subtitle"
                  type="text"
                  className="ib-input"
                  placeholder={selectedEventOption.defaultSubtitle}
                  value={subtitle}
                  onChange={(e) => setSubtitle(e.target.value)}
                  maxLength={160}
                />
              </div>

              <div className="ib-row-2">
                <div className="ib-field">
                  <label htmlFor="ib-date">Event Date</label>
                  <input
                    id="ib-date"
                    type="date"
                    className="ib-input"
                    value={eventDate}
                    onChange={(e) => setEventDate(e.target.value)}
                  />
                </div>
                <div className="ib-field">
                  <label htmlFor="ib-time">Event Time</label>
                  <input
                    id="ib-time"
                    type="text"
                    className="ib-input"
                    placeholder="e.g. 12:00 PM WIB"
                    value={eventTime}
                    onChange={(e) => setEventTime(e.target.value)}
                    maxLength={60}
                  />
                </div>
              </div>

              <div className="ib-field">
                <label htmlFor="ib-venue">Venue Name</label>
                <input
                  id="ib-venue"
                  type="text"
                  className="ib-input"
                  placeholder={selectedEventOption.sampleVenue}
                  value={venueName}
                  onChange={(e) => setVenueName(e.target.value)}
                  maxLength={140}
                />
              </div>

              <div className="ib-field">
                <label htmlFor="ib-addr">Venue Address <span className="ib-opt">Optional</span></label>
                <input
                  id="ib-addr"
                  type="text"
                  className="ib-input"
                  placeholder="Street, Ballroom / Floor, City"
                  value={venueAddress}
                  onChange={(e) => setVenueAddress(e.target.value)}
                  maxLength={260}
                />
              </div>

              <div className="ib-field">
                <label htmlFor="ib-maps">Google Maps Link <span className="ib-opt">Optional</span></label>
                <input
                  id="ib-maps"
                  type="url"
                  className={`ib-input${mapsUrlInvalid ? ' is-invalid' : ''}`}
                  placeholder="https://maps.app.goo.gl/..."
                  value={mapsUrl}
                  onChange={(e) => setMapsUrl(e.target.value)}
                  maxLength={500}
                />
                {mapsUrlInvalid ? (
                  <span className="ib-hint is-warn">
                    Use a Google Maps or Waze https:// link — otherwise the Maps button won&apos;t appear on your invitation.
                  </span>
                ) : null}
              </div>

              {mode === 'editorial' ? (
                <div className="ib-field">
                  <label htmlFor="ib-greeting">Welcome Note <span className="ib-opt">Optional</span></label>
                  <textarea
                    id="ib-greeting"
                    className="ib-textarea"
                    rows={3}
                    placeholder="A short warm message shown beneath the cover photo..."
                    value={content.customGreeting}
                    onChange={(e) => updateContent({ customGreeting: e.target.value })}
                    maxLength={320}
                  />
                </div>
              ) : null}

              {/* Multi-Session Schedule (already supported in DB & InvitationCanvas) */}
              <div className="ib-block ib-accordion">
                <div className="ib-label-row">
                  <button
                    type="button"
                    className="ib-acc-toggle"
                    onClick={() => setSessionsOpen((v) => !v)}
                  >
                    <span className="ib-label">Event Schedule / Rundown</span>
                    <span className="ib-subtle">
                      {(content.sessions || []).length > 0 ? `${content.sessions.length} added` : 'Optional'} {sessionsOpen ? '▾' : '▸'}
                    </span>
                  </button>
                </div>
                {sessionsOpen ? (
                  <div className="ib-sessions-editor">
                    {(content.sessions || []).map((s, idx) => (
                      <div key={idx} className="ib-session-card">
                        <div className="ib-session-card-head">
                          <span>Session {idx + 1}</span>
                          <button type="button" className="ib-text-btn" onClick={() => removeSession(idx)}>Remove</button>
                        </div>
                        <input
                          type="text"
                          className="ib-input"
                          placeholder="Session Title (e.g. Tea Ceremony / Cake Cutting)"
                          value={s.title}
                          onChange={(e) => updateSession(idx, 'title', e.target.value)}
                          maxLength={80}
                        />
                        <div className="ib-row-2">
                          <input
                            type="text"
                            className="ib-input"
                            placeholder="Time (e.g. 11:00 AM)"
                            value={s.time}
                            onChange={(e) => updateSession(idx, 'time', e.target.value)}
                            maxLength={60}
                          />
                          <input
                            type="text"
                            className="ib-input"
                            placeholder="Room / Hall (Optional)"
                            value={s.venue}
                            onChange={(e) => updateSession(idx, 'venue', e.target.value)}
                            maxLength={120}
                          />
                        </div>
                      </div>
                    ))}
                    {(content.sessions || []).length < 5 ? (
                      <button type="button" className="ib-btn ib-btn--outline" onClick={addSession}>
                        + Add Schedule Session
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* Step 3: Photos / Poster */}
          {activeStep === 2 ? (
            <div className="ib-step-body">
              <div className="ib-block">
                <div className="ib-label-row">
                  <span className="ib-label">
                    {mode === 'poster' ? 'Poster Pages' : 'Cover & Moments Gallery'}
                  </span>
                  <span className="ib-subtle">{localImages.length} / 4 images</span>
                </div>
                <span className="ib-hint">
                  {mode === 'poster'
                    ? 'Upload up to 4 poster pages (JPG, PNG, or WebP). Page 1 is used as your WhatsApp link preview.'
                    : 'Your first photo becomes the cover portrait. Add up to 3 extra photos for the Moments gallery.'}
                </span>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  multiple
                  hidden
                  onChange={handleFilesSelected}
                />

                {localImages.length < 4 ? (
                  <button
                    type="button"
                    className={`ib-dropzone${dragActive ? ' is-drag' : ''}`}
                    disabled={imageBusy}
                    onClick={() => fileInputRef.current?.click()}
                    onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
                    onDragLeave={() => setDragActive(false)}
                    onDrop={handleDrop}
                  >
                    <strong>{imageBusy ? 'Optimizing images…' : (mode === 'poster' ? 'Drop poster image(s) or click to browse' : 'Drop photos or click to browse')}</strong>
                    <span>JPG, PNG, or WebP · Auto-compressed privately in your browser</span>
                  </button>
                ) : null}

                {imageError ? <div className="ib-err">{imageError}</div> : null}

                {localImages.length > 0 ? (
                  <div className="ib-media-grid">
                    {localImages.map((img, idx) => (
                      <div key={img.id} className="ib-thumb-card">
                        <div className="ib-thumb">
                          <img src={img.previewUrl} alt={img.name || `Image ${idx + 1}`} />
                          <span className="ib-thumb-tag">
                            {idx === 0 ? (mode === 'poster' ? 'Page 1' : 'Cover') : (mode === 'poster' ? `Page ${idx + 1}` : `Photo ${idx + 1}`)}
                          </span>
                          <button
                            type="button"
                            className="ib-thumb-del"
                            onClick={() => removeImage(img.id)}
                            aria-label="Remove image"
                          >×</button>
                        </div>
                        <div className="ib-thumb-actions">
                          {idx > 0 ? (
                            <>
                              <button type="button" onClick={() => moveImageLeft(idx)} title="Move left">←</button>
                              <button type="button" onClick={() => makeCoverImage(idx)}>
                                {mode === 'poster' ? 'Set P1' : 'Cover'}
                              </button>
                            </>
                          ) : (
                            <span className="ib-thumb-primary">Primary</span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* Step 4: Guest Controls */}
          {activeStep === 3 ? (
            <div className="ib-step-body">
              <div className="ib-switch-group">
                <StudioSwitch
                  checked={content.rsvpEnabled}
                  onChange={(val) => updateContent({ rsvpEnabled: val })}
                  label="RSVP Form"
                  description="Collect guest attendance and headcounts directly on your page."
                />
                {content.rsvpEnabled ? (
                  <div className="ib-pax-row">
                    <span className="ib-subtle">Max Guests per RSVP</span>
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

                <StudioSwitch
                  checked={content.wishesEnabled}
                  onChange={(val) => updateContent({ wishesEnabled: val })}
                  label="Guest Wishes Wall"
                  description="Let guests share warm messages and display them publicly."
                />
                <StudioSwitch
                  checked={content.splitAdultsKids}
                  onChange={(val) => updateContent({ splitAdultsKids: val })}
                  label="Split Adults & Kids Count"
                  description="Helpful for planning kids meals, seating, and goodie bags."
                />
                <StudioSwitch
                  checked={content.relationPillEnabled}
                  onChange={(val) => updateContent({ relationPillEnabled: val })}
                  label="Relation Group Selector"
                  description="Tag RSVPs by Family, Friends, School, or Colleagues."
                />
              </div>

              <div className="ib-card-panel">
                <StudioSwitch
                  checked={content.dressCode.enabled}
                  onChange={(val) => updateContent({ dressCode: { ...content.dressCode, enabled: val } })}
                  label="Dress Code Guide"
                  description="Share a color palette so guest photos look cohesive."
                />
                {content.dressCode.enabled ? (
                  <div className="ib-subfields">
                    <div className="ib-field">
                      <label htmlFor="ib-dress-label">Dress Code Note</label>
                      <input
                        id="ib-dress-label"
                        type="text"
                        className="ib-input"
                        placeholder="e.g. Soft Pastel, Cream, or Sage"
                        value={content.dressCode.label}
                        onChange={(e) => updateContent({ dressCode: { ...content.dressCode, label: e.target.value } })}
                        maxLength={120}
                      />
                    </div>
                    <div className="ib-chip-grid">
                      {DRESS_CODE_PRESETS.map((p) => (
                        <button
                          key={p.label}
                          type="button"
                          className={`ib-chip ib-preset-chip${content.dressCode.label === p.label ? ' is-active' : ''}`}
                          onClick={() => updateContent({ dressCode: { enabled: true, label: p.label, colors: p.colors } })}
                        >
                          <span className="ib-preset-dots" aria-hidden="true">
                            {p.colors.slice(0, 3).map((c) => <i key={c} style={{ background: c }} />)}
                          </span>
                          <span>{p.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>

              <div className="ib-card-panel">
                <StudioSwitch
                  checked={content.giftInfo.enabled}
                  onChange={(val) => updateContent({ giftInfo: { ...content.giftInfo, enabled: val } })}
                  label="Digital Gift / Angpao Card"
                  description="Tasteful one-tap copy bank card near the bottom of your invite."
                />
                {content.giftInfo.enabled ? (
                  <div className="ib-subfields">
                    <div className="ib-field">
                      <label htmlFor="ib-gift-bank">Bank Name</label>
                      <input
                        id="ib-gift-bank"
                        type="text"
                        className="ib-input"
                        placeholder="e.g. BCA"
                        value={content.giftInfo.bank}
                        onChange={(e) => updateContent({ giftInfo: { ...content.giftInfo, bank: e.target.value } })}
                        maxLength={60}
                      />
                    </div>
                    <div className="ib-field">
                      <label htmlFor="ib-gift-acc">Account Number</label>
                      <input
                        id="ib-gift-acc"
                        type="text"
                        className="ib-input"
                        placeholder="e.g. 1234567890"
                        value={content.giftInfo.account}
                        onChange={(e) => updateContent({ giftInfo: { ...content.giftInfo, account: e.target.value } })}
                        maxLength={60}
                      />
                    </div>
                    <div className="ib-field">
                      <label htmlFor="ib-gift-holder">Account Holder Name</label>
                      <input
                        id="ib-gift-holder"
                        type="text"
                        className="ib-input"
                        placeholder="Name on account"
                        value={content.giftInfo.holder}
                        onChange={(e) => updateContent({ giftInfo: { ...content.giftInfo, holder: e.target.value } })}
                        maxLength={100}
                      />
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="ib-step-nav">
            {activeStep > 0 ? (
              <button type="button" className="ib-btn ib-btn--outline" onClick={() => setActiveStep((s) => s - 1)}>
                ← Back
              </button>
            ) : <span />}
            {activeStep < STUDIO_STEPS.length - 1 ? (
              <button type="button" className="ib-btn ib-btn--primary" onClick={() => setActiveStep((s) => s + 1)}>
                Continue →
              </button>
            ) : (
              <button
                type="button"
                className="ib-btn ib-btn--primary"
                onClick={() => {
                  setSubmitError('');
                  setClaimOpen(true);
                }}
              >
                Review &amp; Get Live Link
              </button>
            )}
          </div>
        </section>

        {/* Right: Sticky Live Phone Stage */}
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
                Envelope
              </button>
            </div>
            <div className="ib-preview-meta">
              {usingSamplePhoto ? <span className="ib-sample-pill">Sample photo</span> : null}
              <input
                type="text"
                className="ib-preview-guest"
                value={previewGuestName}
                onChange={(e) => setPreviewGuestName(e.target.value)}
                placeholder="Preview Guest Name"
                aria-label="Preview guest name"
              />
            </div>
          </div>

          <div className="ib-phone-bezel">
            <div className="ib-phone-notch" aria-hidden="true" />
            <div className="ib-phone-frame">
              <InvitationCanvas
                invitation={previewInvitation}
                wishes={content.wishesEnabled ? SAMPLE_WISHES : []}
                guestTo={previewGuestName}
                previewWatermark
                skipEnvelope={!previewEnvelope}
              />
            </div>
          </div>
        </aside>
      </main>

      {/* Mobile Persistent Bottom Action Bar */}
      <div className="ib-mobile-dock">
        <button
          type="button"
          className="ib-btn ib-btn--outline ib-dock-preview"
          onClick={() => setMobilePane((p) => (p === 'edit' ? 'preview' : 'edit'))}
        >
          <span className="ib-dock-swatch" style={{ background: selectedThemeOption.accent }} aria-hidden="true" />
          <span>{mobilePane === 'edit' ? 'Preview' : 'Customize'}</span>
        </button>
        <button
          type="button"
          className="ib-btn ib-btn--primary ib-dock-cta"
          onClick={() => {
            setSubmitError('');
            setClaimOpen(true);
          }}
        >
          Get Live Link
        </button>
      </div>

      {/* Activation Modal & Receipt */}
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
                <span className="ib-success-badge">Pending Activation</span>
                <h2>Your invitation is reserved</h2>
                <p>
                  We&apos;ve received your draft and will reach out via {contactChannel === 'whatsapp' ? 'WhatsApp' : 'Instagram'} shortly to confirm and publish your live link.
                </p>

                <div className="ib-link-box">
                  <small>Reserved Event Link (goes live once confirmed)</small>
                  <strong>starshots.id/i/{submittedResult.slug}</strong>
                </div>

                {submittedResult.hostPortalUrl ? (
                  <div className="ib-link-box">
                    <small>Private Host Portal (ready now — save this link)</small>
                    <div className="ib-link-copy-row">
                      <span>{submittedResult.hostPortalUrl.replace(/^https?:\/\//, '')}</span>
                      <button
                        type="button"
                        className="ib-btn ib-btn--outline ib-btn--sm"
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
                  {submittedResult.hostPortalUrl ? (
                    <a
                      href={submittedResult.hostPortalUrl}
                      className="ib-btn ib-btn--primary ib-btn--lg"
                    >
                      Open Host Portal
                    </a>
                  ) : null}
                  {selfWhatsappUrl ? (
                    <a
                      href={selfWhatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ib-btn ib-btn--outline ib-btn--lg"
                    >
                      Save Links to My WhatsApp
                    </a>
                  ) : null}
                  <button
                    type="button"
                    className="ib-text-btn ib-text-btn--center"
                    onClick={() => setClaimOpen(false)}
                  >
                    Back to Studio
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
                <span className="ib-modal-eyebrow">Complimentary · Launch Offer</span>
                <h2>Reserve your live link</h2>
                <p>
                  Enter your contact details and we&apos;ll activate <strong>starshots.id/i/{effectiveSlug}</strong> — always free for StarShots clients.
                </p>

                {readinessWarnings.length > 0 ? (
                  <div className="ib-readiness">
                    <strong>Quick heads-up before submitting:</strong>
                    <ul>
                      {readinessWarnings.map((w) => <li key={w}>{w}</li>)}
                    </ul>
                  </div>
                ) : null}

                <div className="ib-fields">
                  {title.trim().length < 2 ? (
                    <div className="ib-field">
                      <label htmlFor="ib-modal-title">Event Title (required)</label>
                      <input
                        id="ib-modal-title"
                        type="text"
                        className="ib-input"
                        placeholder={selectedEventOption.sampleTitle}
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        maxLength={120}
                        required
                      />
                    </div>
                  ) : null}

                  <div className="ib-field">
                    <label htmlFor="ib-host-name">Your Name</label>
                    <input
                      id="ib-host-name"
                      type="text"
                      className="ib-input"
                      placeholder="Full name"
                      value={hostName}
                      onChange={(e) => setHostName(e.target.value)}
                      maxLength={100}
                      required
                    />
                  </div>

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

                  <div className="ib-field">
                    <label htmlFor="ib-contact-val">
                      {contactChannel === 'whatsapp' ? 'WhatsApp Number' : 'Instagram Handle'}
                    </label>
                    <input
                      id="ib-contact-val"
                      type="text"
                      className="ib-input"
                      placeholder={contactChannel === 'whatsapp' ? 'e.g. 0812...' : 'e.g. @yourname'}
                      value={contactValue}
                      onChange={(e) => setContactValue(e.target.value)}
                      maxLength={80}
                      required
                    />
                  </div>

                  <div className="ib-field">
                    <label htmlFor="ib-slug">Custom Link</label>
                    <div className="ib-slug-input">
                      <span>starshots.id/i/</span>
                      <input
                        id="ib-slug"
                        type="text"
                        placeholder={effectiveSlug}
                        value={customSlug}
                        onChange={(e) => setCustomSlug(e.target.value)}
                        maxLength={50}
                      />
                    </div>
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
                  {submitBusy ? 'Saving…' : 'Reserve & Request Activation'}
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
