import React, { useEffect, useMemo, useState } from 'react';
import {
  buildInvitationCalendarIcs,
  formatGuestBaseName,
  formatInvitationDisplayName,
  normalizeHonorific,
  normalizeInvitationContent,
} from '../../utils/invitationHelpers.js';
import './InvitationCanvas.css';

const EVENT_TYPE_EYEBROWS = {
  fullmoon: 'Baby Fullmoon · Manyue',
  four_months: 'Four Months Celebration',
  birthday: 'Birthday Celebration',
  intimate: 'Intimate Gathering',
  celebration: 'You Are Invited',
};

function formatDisplayDate(isoDate = '') {
  const m = String(isoDate || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (Number.isNaN(dt.getTime())) return isoDate;
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

function computeCountdown(isoDate = '') {
  const m = String(isoDate || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const targetMs = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 5, 0, 0); // ~12:00 WIB
  const diff = targetMs - Date.now();
  if (diff <= -18 * 3600 * 1000) return { state: 'past' };
  if (diff <= 0) return { state: 'today' };
  const days = Math.floor(diff / (24 * 3600 * 1000));
  const hours = Math.floor((diff % (24 * 3600 * 1000)) / (3600 * 1000));
  const mins = Math.floor((diff % (3600 * 1000)) / (60 * 1000));
  return { state: 'upcoming', days, hours, mins };
}

function triggerIcsDownload(icsContent, slug) {
  if (!icsContent) return;
  const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${slug || 'starshots-event'}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function KoreanCornerSvg({ className = '' }) {
  return (
    <svg className={className} viewBox="0 0 120 120" fill="none" aria-hidden="true">
      <path d="M22 24C44 26 68 18 96 14" stroke="#8F9E8B" strokeWidth="1.2" strokeLinecap="round" />
      <path d="M22 24C24 46 18 70 14 96" stroke="#8F9E8B" strokeWidth="1.2" strokeLinecap="round" />
      <ellipse cx="48" cy="18" rx="6" ry="2.6" transform="rotate(-14 48 18)" fill="#A9B8A3" />
      <ellipse cx="66" cy="15" rx="6" ry="2.5" transform="rotate(-8 66 15)" fill="#8F9E8B" />
      <ellipse cx="83" cy="13" rx="5.5" ry="2.3" transform="rotate(-10 83 13)" fill="#B6C3B1" />
      <ellipse cx="18" cy="48" rx="2.6" ry="6" transform="rotate(14 18 48)" fill="#A9B8A3" />
      <ellipse cx="15" cy="66" rx="2.5" ry="6" transform="rotate(8 15 66)" fill="#8F9E8B" />
      <ellipse cx="13" cy="83" rx="2.3" ry="5.5" transform="rotate(10 13 83)" fill="#B6C3B1" />
      <path d="M18 22C13 15 19 10 25 18C32 11 36 18 28 24C34 31 28 36 23 28C16 34 11 28 18 22Z" fill="#E5D5BF" stroke="#CBB59B" strokeWidth="0.9" />
    </svg>
  );
}

function OrientalCornerSvg({ className = '' }) {
  return (
    <svg className={className} viewBox="0 0 80 80" fill="none" aria-hidden="true">
      <path d="M6 6H74M6 6V74" stroke="currentColor" strokeWidth="1.2" opacity="0.65" />
      <path d="M14 14H56M14 14V56" stroke="currentColor" strokeWidth="0.9" opacity="0.45" />
      <rect x="14" y="14" width="12" height="12" stroke="currentColor" strokeWidth="1" opacity="0.65" />
    </svg>
  );
}

export function InvitationCanvas({
  invitation,
  wishes = [],
  guestTo = '',
  guestGroup = '',
  guestPax = 0,
  guestPass = null,
  previewWatermark = false,
  skipEnvelope = false,
  onSubmitRsvp,
}) {
  const inv = invitation || {};
  const content = useMemo(() => normalizeInvitationContent(inv.content || inv.content_json), [inv.content, inv.content_json]);
  const themeId = inv.themeId || inv.theme_id || 'korean-pastel';
  const mode = inv.mode === 'poster' ? 'poster' : 'editorial';
  const eventType = inv.eventType || inv.event_type || 'birthday';

  const resolvedGuestName = useMemo(() => {
    if (guestPass?.guestName) {
      return formatInvitationDisplayName({
        honorific: guestPass.honorific || '',
        name: guestPass.guestName,
        adultsCount: 1,
        kidsCount: 0,
        autoSuffix: false,
      });
    }
    return guestTo ? formatGuestBaseName(guestTo) : '';
  }, [guestPass, guestTo]);

  const effectiveMaxPax = useMemo(() => {
    if (guestPass?.maxPax) return Math.max(1, Math.min(20, Number(guestPass.maxPax)));
    if (guestPax >= 1 && guestPax <= 10) return Math.min(guestPax, content.defaultMaxPax || 10);
    return Math.max(1, Math.min(10, Number(content.defaultMaxPax || 4)));
  }, [guestPass, guestPax, content.defaultMaxPax]);

  const [envelopeOpen, setEnvelopeOpen] = useState(Boolean(skipEnvelope));
  const [countdown, setCountdown] = useState(() => computeCountdown(inv.eventDate || inv.event_date));
  const [copiedBank, setCopiedBank] = useState(false);

  // RSVP state
  const initialHonorific = useMemo(() => {
    if (guestPass?.honorific) return normalizeHonorific(guestPass.honorific);
    const m = String(resolvedGuestName || '').match(/^(Mr\.|Ms\.|Mrs\.)\s+/);
    return m ? m[1] : 'Mr.';
  }, [guestPass, resolvedGuestName]);

  const initialCleanName = useMemo(() => {
    const raw = guestPass?.guestName || resolvedGuestName || '';
    return raw.replace(/^(Mr\.|Ms\.|Mrs\.)\s+/i, '').trim();
  }, [guestPass, resolvedGuestName]);

  const [honorific, setHonorific] = useState(initialHonorific);
  const [rsvpName, setRsvpName] = useState(initialCleanName);
  const [attendance, setAttendance] = useState('yes');
  const [adultsCount, setAdultsCount] = useState(1);
  const [kidsCount, setKidsCount] = useState(0);
  const [relationGroup, setRelationGroup] = useState('');
  const [wishText, setWishText] = useState('');
  const [honeypot, setHoneypot] = useState('');
  const [rsvpBusy, setRsvpBusy] = useState(false);
  const [rsvpError, setRsvpError] = useState('');
  const [rsvpSubmitted, setRsvpSubmitted] = useState(null);

  useEffect(() => {
    setEnvelopeOpen(Boolean(skipEnvelope));
  }, [skipEnvelope]);

  useEffect(() => {
    setCountdown(computeCountdown(inv.eventDate || inv.event_date));
    const timer = setInterval(() => {
      setCountdown(computeCountdown(inv.eventDate || inv.event_date));
    }, 60_000);
    return () => clearInterval(timer);
  }, [inv.eventDate, inv.event_date]);

  const liveDisplayNamePreview = useMemo(() => (
    formatInvitationDisplayName({
      honorific,
      name: rsvpName,
      adultsCount: attendance === 'no' ? 1 : adultsCount,
      kidsCount: attendance === 'no' ? 0 : kidsCount,
      autoSuffix: attendance !== 'no',
    })
  ), [honorific, rsvpName, attendance, adultsCount, kidsCount]);

  const mediaList = useMemo(() => (Array.isArray(inv.media) ? inv.media : []), [inv.media]);
  const coverUrl = inv.coverUrl || mediaList[0]?.url || '';
  const galleryMedia = useMemo(() => mediaList.filter((m) => m?.url && m.url !== coverUrl), [mediaList, coverUrl]);
  const formattedDate = formatDisplayDate(inv.eventDate || inv.event_date);
  const eyebrow = inv.subtitle || EVENT_TYPE_EYEBROWS[eventType] || EVENT_TYPE_EYEBROWS.celebration;

  const handleRsvpSubmit = async (e) => {
    e.preventDefault();
    if (previewWatermark || !onSubmitRsvp || rsvpBusy) return;
    setRsvpError('');
    if (!formatGuestBaseName(rsvpName)) {
      setRsvpError('Please enter your name.');
      return;
    }
    setRsvpBusy(true);
    try {
      const res = await onSubmitRsvp({
        honorific,
        guestName: rsvpName,
        guestGroup: guestGroup || relationGroup,
        attendance,
        adultsCount: attendance === 'no' ? 0 : adultsCount,
        kidsCount: attendance === 'no' || !content.splitAdultsKids ? 0 : kidsCount,
        wishMessage: wishText,
        website: honeypot,
      });
      if (res?.ok) {
        setRsvpSubmitted(res.rsvp || { displayName: liveDisplayNamePreview, attendance });
        setWishText('');
      } else {
        setRsvpError(res?.error || 'Could not submit RSVP. Please try again.');
      }
    } catch (err) {
      setRsvpError(err?.message || 'Could not submit RSVP.');
    } finally {
      setRsvpBusy(false);
    }
  };

  const renderCornerOrnaments = () => {
    if (themeId === 'korean-pastel') {
      return (
        <>
          <KoreanCornerSvg className="inv-orn inv-orn--tl" />
          <KoreanCornerSvg className="inv-orn inv-orn--tr" />
          <KoreanCornerSvg className="inv-orn inv-orn--bl" />
          <KoreanCornerSvg className="inv-orn inv-orn--br" />
        </>
      );
    }
    if (themeId === 'botanical-watercolor') {
      return (
        <>
          <img src="/invitations-assets/botanical-corner.webp" alt="" aria-hidden="true" className="inv-botanical inv-botanical--tl" />
          <img src="/invitations-assets/botanical-corner.webp" alt="" aria-hidden="true" className="inv-botanical inv-botanical--br" />
        </>
      );
    }
    if (themeId === 'modern-oriental' || themeId === 'classic-champagne') {
      return (
        <>
          <OrientalCornerSvg className="inv-orn-geo inv-orn-geo--tl" />
          <OrientalCornerSvg className="inv-orn-geo inv-orn-geo--tr" />
          <OrientalCornerSvg className="inv-orn-geo inv-orn-geo--bl" />
          <OrientalCornerSvg className="inv-orn-geo inv-orn-geo--br" />
        </>
      );
    }
    return null;
  };

  return (
    <div className={`inv-root inv-theme--${themeId}${previewWatermark ? ' is-preview' : ''}`}>
      {previewWatermark && (
        <div className="inv-watermark" aria-hidden="true">
          <div className="inv-watermark-grid">
            {Array.from({ length: 12 }).map((_, idx) => (
              <span key={idx}>STARSHOTS PREVIEW</span>
            ))}
          </div>
          <div className="inv-watermark-pill">Preview Mode · Activate to remove watermark</div>
        </div>
      )}

      {!envelopeOpen ? (
        <section className="inv-envelope">
          <div className="inv-envelope-card">
            {renderCornerOrnaments()}
            <div className="inv-envelope-inner">
              <span className="inv-eyebrow">{eyebrow}</span>
              <h1 className="inv-title">{inv.title || 'Untitled Celebration'}</h1>
              {coverUrl ? (
                <div className={`inv-hero-frame${themeId === 'korean-pastel' ? ' is-arch' : ''}`}>
                  <img src={coverUrl} alt={inv.title || 'Event cover'} />
                </div>
              ) : null}
              {resolvedGuestName ? (
                <div className="inv-dear-box">
                  <span className="inv-dear-label">Dear</span>
                  <strong className="inv-dear-name">{resolvedGuestName}</strong>
                  {guestPass?.tableLabel ? (
                    <span className="inv-dear-meta">Table {guestPass.tableLabel}</span>
                  ) : null}
                  {(guestPass?.maxPax || guestPax > 0) ? (
                    <span className="inv-dear-meta">
                      Reserved for {effectiveMaxPax === 1 ? '1 guest' : `up to ${effectiveMaxPax} guests`}
                    </span>
                  ) : null}
                </div>
              ) : null}
              <button
                type="button"
                className="inv-btn inv-btn--primary inv-open-btn"
                onClick={() => setEnvelopeOpen(true)}
              >
                Open Invitation
              </button>
            </div>
          </div>
        </section>
      ) : (
        <article className="inv-page">
          {/* 1. Hero / Poster Card */}
          <section className="inv-card inv-hero-card">
            {renderCornerOrnaments()}
            <div className="inv-hero-content">
              {resolvedGuestName ? (
                <p className="inv-top-greeting">Dear <strong>{resolvedGuestName}</strong></p>
              ) : null}

              {mode === 'poster' && mediaList.length > 0 ? (
                <div className="inv-poster-stack">
                  {mediaList.map((m, idx) => (
                    <img
                      key={m.url || idx}
                      src={m.url}
                      alt={`${inv.title || 'Invitation'} page ${idx + 1}`}
                      className="inv-poster-img"
                    />
                  ))}
                </div>
              ) : (
                <>
                  <span className="inv-eyebrow">{eyebrow}</span>
                  <h1 className="inv-title">{inv.title || 'Untitled Celebration'}</h1>
                  {coverUrl ? (
                    <div className={`inv-hero-frame${themeId === 'korean-pastel' ? ' is-arch' : ''}`}>
                      <img src={coverUrl} alt={inv.title || 'Event hero'} />
                    </div>
                  ) : null}
                  {content.customGreeting ? (
                    <p className="inv-greeting-copy">{content.customGreeting}</p>
                  ) : null}
                </>
              )}

              <div className="inv-details-block">
                {formattedDate ? <div className="inv-detail-date">{formattedDate}</div> : null}
                {inv.eventTime ? <div className="inv-detail-time">{inv.eventTime}</div> : null}
                {inv.venueName ? <div className="inv-detail-venue">{inv.venueName}</div> : null}
                {inv.venueAddress ? <div className="inv-detail-addr">{inv.venueAddress}</div> : null}
              </div>

              {countdown ? (
                <div className="inv-countdown" aria-label="Event countdown">
                  {countdown.state === 'upcoming' ? (
                    <>
                      <div className="inv-cd-box"><strong>{countdown.days}</strong><span>Days</span></div>
                      <div className="inv-cd-box"><strong>{countdown.hours}</strong><span>Hours</span></div>
                      <div className="inv-cd-box"><strong>{countdown.mins}</strong><span>Mins</span></div>
                    </>
                  ) : countdown.state === 'today' ? (
                    <span className="inv-cd-note">Today is the celebration</span>
                  ) : (
                    <span className="inv-cd-note">Thank you for celebrating with us</span>
                  )}
                </div>
              ) : null}

              <div className="inv-action-row">
                {content.rsvpEnabled ? (
                  <a href="#inv-rsvp" className="inv-btn inv-btn--primary">RSVP</a>
                ) : null}
                {inv.mapsUrl ? (
                  <a href={inv.mapsUrl} target="_blank" rel="noopener noreferrer" className="inv-btn inv-btn--outline">
                    Google Maps
                  </a>
                ) : null}
                {inv.eventDate ? (
                  <button
                    type="button"
                    className="inv-btn inv-btn--outline"
                    onClick={() => triggerIcsDownload(
                      buildInvitationCalendarIcs({
                        title: inv.title,
                        eventDate: inv.eventDate,
                        eventTime: inv.eventTime,
                        venueName: inv.venueName,
                        venueAddress: inv.venueAddress,
                        mapsUrl: inv.mapsUrl,
                        slug: inv.slug,
                      }),
                      inv.slug,
                    )}
                  >
                    Save Date
                  </button>
                ) : null}
              </div>
            </div>
          </section>

          {/* 2. Optional Multi-Session Schedule */}
          {content.sessions.length > 0 ? (
            <section className="inv-card inv-section-card">
              <h2 className="inv-section-title">Schedule</h2>
              <div className="inv-sessions">
                {content.sessions.map((s, idx) => (
                  <div key={idx} className="inv-session-row">
                    <strong>{s.title}</strong>
                    {s.time ? <span>{s.time}</span> : null}
                    {s.venue ? <small>{s.venue}</small> : null}
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {/* 3. Optional Additional Editorial Gallery Photos */}
          {mode === 'editorial' && galleryMedia.length > 0 ? (
            <section className="inv-card inv-section-card">
              <h2 className="inv-section-title">Moments</h2>
              <div className="inv-photo-grid">
                {galleryMedia.map((m, idx) => (
                  <img key={m.url || idx} src={m.url} alt="" loading="lazy" className="inv-photo-item" />
                ))}
              </div>
            </section>
          ) : null}

          {/* 4. Optional Dress Code */}
          {content.dressCode.enabled && (content.dressCode.label || content.dressCode.colors.length > 0) ? (
            <section className="inv-card inv-section-card">
              <h2 className="inv-section-title">Dress Code</h2>
              {content.dressCode.label ? <p className="inv-body-copy">{content.dressCode.label}</p> : null}
              {content.dressCode.colors.length > 0 ? (
                <div className="inv-swatches">
                  {content.dressCode.colors.map((hex) => (
                    <span key={hex} className="inv-swatch" style={{ backgroundColor: hex }} title={hex} />
                  ))}
                </div>
              ) : null}
            </section>
          ) : null}

          {/* 5. Smart RSVP & Wishes Form */}
          {content.rsvpEnabled ? (
            <section id="inv-rsvp" className="inv-card inv-section-card">
              <h2 className="inv-section-title">RSVP{content.wishesEnabled ? ' & Wishes' : ''}</h2>

              {rsvpSubmitted ? (
                <div className="inv-rsvp-done">
                  <strong>Thank you, {rsvpSubmitted.displayName}</strong>
                  <p>
                    {rsvpSubmitted.attendance === 'no'
                      ? 'We appreciate you letting us know and will miss you there.'
                      : 'Your attendance has been confirmed. We look forward to celebrating together.'}
                  </p>
                </div>
              ) : (
                <form className="inv-rsvp-form" onSubmit={handleRsvpSubmit}>
                  <input
                    type="text"
                    name="website"
                    value={honeypot}
                    onChange={(e) => setHoneypot(e.target.value)}
                    tabIndex={-1}
                    autoComplete="off"
                    className="inv-hp"
                    aria-hidden="true"
                  />

                  <div className="inv-field-row">
                    <div className="inv-honorific-group" role="group" aria-label="Honorific">
                      {['Mr.', 'Ms.', 'Mrs.'].map((h) => (
                        <button
                          key={h}
                          type="button"
                          disabled={Boolean(guestPass?.honorific)}
                          className={`inv-seg-btn${honorific === h ? ' is-active' : ''}`}
                          onClick={() => setHonorific(h)}
                        >
                          {h}
                        </button>
                      ))}
                    </div>
                    <input
                      type="text"
                      className="inv-input"
                      placeholder="Your full name"
                      value={rsvpName}
                      disabled={Boolean(guestPass?.guestName)}
                      onChange={(e) => setRsvpName(e.target.value)}
                      maxLength={80}
                      required
                    />
                  </div>

                  <div className="inv-attendance-row" role="group" aria-label="Attendance">
                    <button
                      type="button"
                      className={`inv-seg-btn${attendance === 'yes' ? ' is-active' : ''}`}
                      onClick={() => setAttendance('yes')}
                    >
                      Joyfully Attending
                    </button>
                    <button
                      type="button"
                      className={`inv-seg-btn${attendance === 'no' ? ' is-active' : ''}`}
                      onClick={() => setAttendance('no')}
                    >
                      Unable to Attend
                    </button>
                  </div>

                  {attendance === 'yes' ? (
                    <div className="inv-pax-box">
                      <div className="inv-stepper">
                        <span>{content.splitAdultsKids ? 'Adults' : 'Guests'}</span>
                        <div className="inv-stepper-ctrl">
                          <button
                            type="button"
                            onClick={() => setAdultsCount((v) => Math.max(1, v - 1))}
                            disabled={adultsCount <= 1}
                          >−</button>
                          <strong>{adultsCount}</strong>
                          <button
                            type="button"
                            onClick={() => setAdultsCount((v) => (v + kidsCount < effectiveMaxPax ? v + 1 : v))}
                            disabled={adultsCount + kidsCount >= effectiveMaxPax}
                          >+</button>
                        </div>
                      </div>

                      {content.splitAdultsKids ? (
                        <div className="inv-stepper">
                          <span>Kids</span>
                          <div className="inv-stepper-ctrl">
                            <button
                              type="button"
                              onClick={() => setKidsCount((v) => Math.max(0, v - 1))}
                              disabled={kidsCount <= 0}
                            >−</button>
                            <strong>{kidsCount}</strong>
                            <button
                              type="button"
                              onClick={() => setKidsCount((v) => (adultsCount + v < effectiveMaxPax ? v + 1 : v))}
                              disabled={adultsCount + kidsCount >= effectiveMaxPax}
                            >+</button>
                          </div>
                        </div>
                      ) : null}

                      <div className="inv-pax-hint">
                        Max {effectiveMaxPax} {effectiveMaxPax === 1 ? 'guest' : 'guests'}
                        {liveDisplayNamePreview ? <> · Listed as <strong>{liveDisplayNamePreview}</strong></> : null}
                      </div>
                    </div>
                  ) : null}

                  {content.relationPillEnabled && !guestGroup && !guestPass ? (
                    <div className="inv-relation-wrap">
                      <span className="inv-field-label">From</span>
                      <div className="inv-relation-pills">
                        {content.relationOptions.map((opt) => (
                          <button
                            key={opt}
                            type="button"
                            className={`inv-seg-btn${relationGroup === opt ? ' is-active' : ''}`}
                            onClick={() => setRelationGroup((prev) => (prev === opt ? '' : opt))}
                          >
                            {opt}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {content.wishesEnabled ? (
                    <textarea
                      className="inv-textarea"
                      rows={3}
                      maxLength={400}
                      placeholder="Leave a warm wish or note (optional)"
                      value={wishText}
                      onChange={(e) => setWishText(e.target.value)}
                    />
                  ) : null}

                  {rsvpError ? <div className="inv-error">{rsvpError}</div> : null}

                  <button
                    type="submit"
                    className="inv-btn inv-btn--primary inv-submit-btn"
                    disabled={previewWatermark || rsvpBusy}
                  >
                    {previewWatermark
                      ? 'RSVP Locked in Preview'
                      : (rsvpBusy ? 'Confirming…' : 'Confirm RSVP')}
                  </button>
                </form>
              )}
            </section>
          ) : null}

          {/* 6. Wishes Wall */}
          {content.wishesEnabled && wishes.length > 0 ? (
            <section className="inv-card inv-section-card">
              <h2 className="inv-section-title">Warm Wishes</h2>
              <div className="inv-wishes-list">
                {wishes.map((w) => (
                  <div key={w.id} className="inv-wish-item">
                    <div className="inv-wish-head">
                      <strong>{w.displayName}</strong>
                      <span className="inv-wish-badge">
                        {w.attendance === 'yes' ? 'Attending' : (w.attendance === 'no' ? 'Sending Wishes' : 'Maybe')}
                      </span>
                    </div>
                    <p>{w.message}</p>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {/* 7. Optional Gift / Angpao Card */}
          {content.giftInfo.enabled && content.giftInfo.account ? (
            <section className="inv-card inv-section-card">
              <h2 className="inv-section-title">Gift &amp; Blessing</h2>
              <p className="inv-body-copy">Your presence is the greatest gift. For those who wish to send a blessing:</p>
              <div className="inv-gift-box">
                <div>
                  <strong>{content.giftInfo.bank || 'Bank Transfer'}</strong>
                  <span className="inv-gift-acc">{content.giftInfo.account}</span>
                  {content.giftInfo.holder ? <small>{content.giftInfo.holder}</small> : null}
                </div>
                <button
                  type="button"
                  className="inv-btn inv-btn--outline"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(content.giftInfo.account);
                      setCopiedBank(true);
                      setTimeout(() => setCopiedBank(false), 2000);
                    } catch {
                      // Ignore clipboard failures
                    }
                  }}
                >
                  {copiedBank ? 'Copied' : 'Copy'}
                </button>
              </div>
            </section>
          ) : null}

          {/* 8. Tasteful StarShots Footer */}
          <footer className="inv-footer">
            <span>Digital Invitation by </span>
            <a href="https://starshots.id" target="_blank" rel="noopener noreferrer">StarShots</a>
          </footer>
        </article>
      )}
    </div>
  );
}
