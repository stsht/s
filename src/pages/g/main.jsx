import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { GlobalBackground } from '../../components/GlobalBackground.jsx';
import { SeasonalCelebration } from '../../components/SeasonalCelebration.jsx';
import { PublicPrintModal } from '../../components/PublicPrintModal.jsx';
import { HighlightLightbox } from '../../components/HighlightLightbox.jsx';
import { DriveGalleryModal } from './DriveGalleryModal.jsx';
import { buildExtraPhotosWhatsAppUrl } from '../../utils/printSelection.js';
import {
  normalizeHeroHighlights,
  shuffleArray,
} from '../../utils/highlights.js';
import {
  buildGalleryProgress,
  downloadEventCalendarIcs,
  parseEditorialFolderTitle,
  normalizeRecentGalleryCode,
  saveRecentGallery,
  shouldPrioritizeGalleryFirst,
  getDeliverySectionCopy,
} from '../../utils/galleryProgress.js';
import { toTitleCase } from '../../utils/titleCase.js';
import { normalizeInvoiceData } from '../invcs/invoiceLedger.js';
import '../../../animate.css';
import '../../styles/app-base.css';
import '../../components/PasswordGate.css';
import '../../components/InvoiceSheet.css';
import '../../components/PublicInvoiceViewer.css';
import './g.css';

/**
 * Gallery (public delivery) entrypoint.
 *
 * Routing/slug logic is owned by _worker.js — this page only handles
 * the unlock POST and the rendered links. Slug parsing here just reads
 * whatever path the worker delivered us; it does NOT regenerate or
 * normalize the short-code so existing links keep working unchanged.
 */
/**
 * Public delivery greetings use the client's first name for a warm,
 * boutique single-line salutation (matching the WhatsApp greeting).
 * Full client names remain intact in the database and formal invoice.
 */
function formatDeliveryGreetingName(value = '') {
  const words = String(value || '').trim().split(/\s+/).filter(Boolean);
  return words[0] || '';
}

/**
 * Shrink a greeting only when its complete text cannot fit its designed
 * line width. Measurement uses the browser's resolved font family/weight;
 * at the minimum size the heading wraps safely rather than overflowing.
 */
function useGreetingAutoFit(text, enabled = true) {
  const headingRef = useRef(null);

  useEffect(() => {
    if (!enabled) return undefined;
    const heading = headingRef.current;
    if (!heading) return undefined;

    let frame = 0;
    let alive = true;
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) return undefined;

    const fit = () => {
      if (!alive) return;
      const styles = window.getComputedStyle(heading);
      const availableWidth = Math.max(1, heading.clientWidth);
      const baseSize = Number(heading.dataset.baseGreetingSize)
        || Number.parseFloat(styles.fontSize)
        || 30;
      const minimumSize = 18;
      const fontWeight = styles.fontWeight || '500';
      const fontFamily = styles.fontFamily || 'sans-serif';
      const letterSpacing = Number.parseFloat(styles.letterSpacing) || 0;
      const cleanText = String(text || '').replace(/\s+/g, ' ').trim();
      const characterCount = Array.from(cleanText).length;

      const measure = (size) => {
        context.font = `${fontWeight} ${size}px ${fontFamily}`;
        return context.measureText(cleanText).width
          + Math.max(0, characterCount - 1) * letterSpacing;
      };

      if (!heading.dataset.baseGreetingSize) {
        heading.dataset.baseGreetingSize = String(baseSize);
      }
      let fittedSize = baseSize;
      if (measure(baseSize) > availableWidth) {
        let low = minimumSize;
        let high = baseSize;
        for (let iteration = 0; iteration < 12; iteration += 1) {
          const candidate = (low + high) / 2;
          if (measure(candidate) <= availableWidth) low = candidate;
          else high = candidate;
        }
        fittedSize = Math.max(minimumSize, low);
      }
      heading.style.fontSize = `${fittedSize.toFixed(2)}px`;
    };

    const scheduleFit = () => {
      if (!alive) return;
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(fit);
    };

    scheduleFit();
    const observer = typeof ResizeObserver === 'function'
      ? new ResizeObserver(scheduleFit)
      : null;
    observer?.observe(heading);
    window.addEventListener('resize', scheduleFit);
    if (document.fonts?.ready) document.fonts.ready.then(scheduleFit);

    return () => {
      alive = false;
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('resize', scheduleFit);
    };
  }, [text, enabled]);

  return headingRef;
}

function deliverySlug() {
  const parts = window.location.pathname.split('/').filter(Boolean);
  if (parts[0]?.toLowerCase() === 'g') return parts[1] || '';
  return parts[0] || '';
}

function guestShareCodeFromPath() {
  const parts = window.location.pathname.split('/').filter(Boolean);
  if (parts[0]?.toLowerCase() === 's' && parts[1]) return parts[1];
  return '';
}

function vaultCodeFromPath() {
  const parts = window.location.pathname.split('/').filter(Boolean);
  if (parts[0]?.toLowerCase() === 'v' && parts[1]) return parts[1];
  return '';
}

const BANK_DETAILS = {
  bank: 'Mandiri',
  accountNumber: '1050023197043',
  accountHolderLabel: 'BELLY',
};
const PAYMENT_QR_SRC = '/payment-qr.png';
const PAYMENT_METHODS = ['bank', 'qr'];

function cleanPaymentMethod(value) {
  return PAYMENT_METHODS.includes(String(value || '').toLowerCase())
    ? String(value || '').toLowerCase()
    : 'bank';
}

// Official StarShots contact channels surfaced in the public payment
// area so clients can send proof of payment after transferring. Subtle
// inline links only — never a popup/alert and never blocking.
const CONTACT = {
  whatsapp: '6282260882006',
  instagram: 'https://www.instagram.com/starshots.id/',
};

// Estimate the real byte size of a base64 data URL. The data-URL string
// is ~33% larger than the encoded bytes because of base64, so enforcing a
// size budget on the raw string length would be wrong — we decode the
// payload length back to bytes instead.
function dataUrlByteSize(dataUrl) {
  const payload = String(dataUrl || '').split(',')[1] || '';
  return Math.ceil((payload.length * 3) / 4);
}

// Trigger a client-side download for a data/asset URL without leaving
// the page. Used by the QR payment-card export and the direct-QR
// fallback.
function triggerImageDownload(href, filename) {
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
}

// Small inline icons for the client-facing invoice toolbar. Kept as
// currentColor strokes so they inherit the button's primary/neutral
// colour. Icon + text labels (never icon-only) for client clarity.
function IconCopy() {
  return (
    <svg className="public-invoice-action-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="9" y="9" width="11" height="11" rx="2.5" stroke="currentColor" strokeWidth="2" />
      <path d="M5 15.5V6a2 2 0 0 1 2-2h8.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
function IconDownload() {
  return (
    <svg className="public-invoice-action-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 4v10m0 0 3.5-3.5M12 14l-3.5-3.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5 19h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
function IconClose() {
  return (
    <svg className="public-invoice-action-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M18 6L6 18M6 6l12 12" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function IconEye() {
  return (
    <svg className="public-invoice-action-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="2.2" />
    </svg>
  );
}
function IconShare() {
  return (
    <svg className="public-invoice-action-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 16V4m0 0-4 4m4-4 4 4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function IconCalendar() {
  return (
    <svg className="public-calendar-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3.5" y="5" width="17" height="15.5" rx="3" stroke="currentColor" strokeWidth="1.8" />
      <path d="M8 3.5V6.5M16 3.5V6.5M3.5 10h17" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}
function IconInvoice() {
  return (
    <svg className="public-row-line-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M6.5 3.5h11a1.5 1.5 0 0 1 1.5 1.5v15.5l-2.5-1.6-2.25 1.6-2.25-1.6-2.25 1.6-2.25-1.6L5 20.5V5a1.5 1.5 0 0 1 1.5-1.5Z" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M8.75 9h6.5M8.75 12.75h4.25" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  );
}
function IconPrint() {
  return (
    <svg className="public-row-line-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" stroke="currentColor" strokeWidth="1.75" />
      <circle cx="9" cy="9.5" r="1.4" stroke="currentColor" strokeWidth="1.6" />
      <path d="m20 15.5-4.3-4.3a1.2 1.2 0 0 0-1.7 0L6.5 18.7" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function IconDeliveryService({ service }) {
  if (service === 'db') {
    return (
      <svg className="public-row-line-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="m12 3.75 7 4-7 4-7-4 7-4Z" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" />
        <path d="m5 12 7 4 7-4" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
        <path d="m5 16.25 7 4 7-4" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (service === 'wt') {
    return (
      <svg className="public-row-line-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M12 4.5v10.5m0 0-3.75-3.75M12 15l3.75-3.75" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M4.5 15.5v2a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  return (
    <svg className="public-row-line-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M7.5 18.5h9.25a3.75 3.75 0 0 0 .55-7.46 5.25 5.25 0 0 0-10.1-1.3A3.5 3.5 0 0 0 7.5 18.5Z" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12 10.5v5.25m0 0-2.1-2.1m2.1 2.1 2.1-2.1" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const HERO_CROSSFADE_INTERVAL_MS = 3000;

function EditorialHeroShowcase({ items = [], titleText = '', paused = false, onOpen }) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [cycleKey, setCycleKey] = useState(0);
  const count = items.length;

  useEffect(() => {
    setActiveIndex(0);
    setCycleKey((k) => k + 1);
  }, [count]);

  useEffect(() => {
    if (count <= 1 || paused) return undefined;
    const reduced = typeof window !== 'undefined'
      && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (reduced) return undefined;
    const id = window.setTimeout(() => {
      setActiveIndex((prev) => (prev + 1) % count);
      setCycleKey((k) => k + 1);
    }, HERO_CROSSFADE_INTERVAL_MS);
    return () => window.clearTimeout(id);
  }, [count, paused, activeIndex, cycleKey]);

  if (!count) return null;
  const safeIndex = activeIndex % count;

  function handleHeroClick(event) {
    if (count > 1) {
      const rect = event.currentTarget.getBoundingClientRect();
      const relX = rect.width > 0 ? (event.clientX - rect.left) / rect.width : 0.5;
      if (relX < 0.28) {
        setActiveIndex((prev) => (prev - 1 + count) % count);
        setCycleKey((k) => k + 1);
        return;
      }
      if (relX > 0.72) {
        setActiveIndex((prev) => (prev + 1) % count);
        setCycleKey((k) => k + 1);
        return;
      }
    }
    onOpen?.(safeIndex);
  }

  return (
    <button
      type="button"
      className={`public-cover-hero${paused ? ' is-paused' : ''}`}
      style={{ '--hero-duration': `${HERO_CROSSFADE_INTERVAL_MS}ms` }}
      onClick={handleHeroClick}
      aria-label={
        count > 1
          ? `Highlights (${safeIndex + 1} of ${count}). Tap left or right to switch, center to expand.`
          : 'Open cover photo'
      }
    >
      {items.map((item, idx) => (
        <img
          key={item.id}
          src={item.imageUrl}
          alt={titleText ? `${titleText} highlight ${idx + 1}` : `Highlight ${idx + 1}`}
          className={`public-cover-hero-img${idx === safeIndex ? ' is-active' : ''}`}
          style={{ objectPosition: `${item.focalX ?? 50}% ${item.focalY ?? 50}%` }}
          loading={idx === 0 ? 'eager' : 'lazy'}
          decoding="async"
          fetchPriority={idx === 0 ? 'high' : undefined}
        />
      ))}
      {count > 1 ? (
        <span className="public-cover-hero-indicators" aria-hidden="true">
          {items.map((item, idx) => {
            const state = idx < safeIndex ? 'is-done' : idx === safeIndex ? 'is-active' : 'is-upcoming';
            return (
              <span key={item.id} className={`public-cover-hero-bar ${state}`}>
                <span
                  key={idx === safeIndex ? `fill-${cycleKey}` : 'fill-static'}
                  className="public-cover-hero-bar-fill"
                />
              </span>
            );
          })}
        </span>
      ) : null}
    </button>
  );
}

function rupiah(value) {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(Number(value || 0)).replace(/\s/g, ' ');
}

function prettyDate(value) {
  if (!value) return '-';
  const date = new Date(`${String(value).slice(0, 10)}T12:00:00`);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).format(date);
}

function prettyDateTime(date, time) {
  const base = prettyDate(date);
  const cleanTime = String(time || '').trim();
  return cleanTime ? `${base} ${cleanTime}` : base;
}

function isFullPayment(invoice) {
  const due = Math.max(0, Math.round(Number(invoice?.deposit_amount) || 0));
  const grand = Math.max(0, Math.round(Number(invoice?.grand_total) || 0));
  return grand > 0 && due >= grand;
}

function invoiceItems(invoice, normalizedData = normalizeInvoiceData(invoice)) {
  const items = Array.isArray(normalizedData.items) ? normalizedData.items : [];
  return items.length ? items : [{
    id: 'invoice-line',
    name: 'Package',
    note: '',
    qty: 1,
    price: Number(invoice?.grand_total) || 0,
    sessionId: normalizedData.sessions?.[0]?.id || 'legacy-session',
  }];
}

// Amount-due label + value for the payment area, mirroring the
// PublicInvoiceDocument payment box (full payment vs deposit). Totals
// logic is unchanged — this only reads the already-computed figures.
function paymentDueInfo(invoice) {
  const data = invoice?.invoice_data && typeof invoice.invoice_data === 'object' ? invoice.invoice_data : {};
  const grandTotal = Math.max(0, Math.round(Number(invoice?.grand_total) || 0));
  const amount = Math.max(0, Math.round(Number(invoice?.deposit_amount) || 0));
  const paidDeposits = (Array.isArray(data.depositPayments) ? data.depositPayments : []).filter((p) => p?.paid);
  const paidDepositTotal = paidDeposits.reduce(
    (sum, p) => sum + Math.max(0, Math.round(Number(p?.amount) || 0)),
    0,
  );
  const remainingBalance = Math.max(0, grandTotal - paidDepositTotal);
  const requestedFullPayment = String(data.depositMode || '') === '100'
    || Math.max(0, Math.round(Number(data.depositCustomAmount) || 0)) >= grandTotal
    || isFullPayment(invoice);
  const isFinalSettlementRequest = paidDepositTotal > 0 && amount > 0 && amount >= remainingBalance;
  return {
    label: requestedFullPayment
      ? 'Full Payment Due'
      : (isFinalSettlementRequest ? 'Final Payment Due' : 'Deposit Due'),
    amount,
  };
}

// Whether the public page should present the intermediate payment gate
// (QR/bank + amount due). This is the inverse of "open the viewer
// directly" and mirrors the payment-panel visibility rule exactly, so the
// gate and the panel can never disagree: it is shown only when an amount
// is actually outstanding. Fully paid invoices and deposit invoices whose
// deposit ask has been closed (depositAskOpen === false → "Deposit
// Received") have nothing currently due, so they skip the gate and the
// viewer opens directly. depositAskOpen defaults to open (true) when
// unset, matching PublicInvoiceDocument.
function paymentGateNeeded(invoice) {
  if (!invoice) return false;
  const data = invoice.invoice_data && typeof invoice.invoice_data === 'object' ? invoice.invoice_data : {};
  const status = String(invoice.status || 'invoice').toLowerCase();
  if (status === 'paid') return false;
  if (status === 'deposit' && data.depositAskOpen === false) return false;
  return true;
}

function PublicInvoiceDocument({ invoice }) {
  const normalizedData = normalizeInvoiceData(invoice);
  const data = normalizedData;
  const sessions = normalizedData.sessions;
  const items = invoiceItems(invoice, normalizedData);
  const hasMultipleSessions = sessions.length > 1;
  const renderInvoiceLine = (item, index) => (
    <div key={item.id || index} className="line-row">
      <div><strong>{toTitleCase(item.name || 'Package')}</strong><small>{toTitleCase(item.note || '')}</small></div>
      <span>{item.qty || 1}</span>
      <span>{rupiah((Number(item.qty) || 0) * (Number(item.price) || 0))}</span>
    </div>
  );
  const status = String(invoice?.status || 'invoice').toLowerCase();
  const subtotal = items.reduce((sum, item) => sum + ((Number(item.qty) || 0) * (Number(item.price) || 0)), 0);
  const grandTotal = Math.max(0, Math.round(Number(invoice?.grand_total) || 0));
  const discount = Math.max(0, Math.round(Number(data.discount) || (subtotal - grandTotal) || 0));
  const paidDeposits = (status === 'deposit' || status === 'paid')
    ? (Array.isArray(data.depositPayments) ? data.depositPayments : []).filter((payment) => payment?.paid)
    : [];
  // Remaining balance settled by the final payment = grand total minus
  // the deposits already paid. When there is no deposit this equals the
  // grand total, so a plain paid-in-full receipt is unchanged.
  const paidDepositTotal = paidDeposits.reduce(
    (sum, payment) => sum + Math.max(0, Math.round(Number(payment?.amount) || 0)),
    0,
  );
  const remainingPaid = Math.max(0, grandTotal - paidDepositTotal);
  const paidReceipt = data.paidReceipt && typeof data.paidReceipt === 'object' ? data.paidReceipt : {};
  const paymentMethod = cleanPaymentMethod(data.paymentMethod);
  const invoiceType = String(invoice?.invoice_type || data.invoiceType || '').trim().toLowerCase() === 'vendor' ? 'vendor' : 'client';
  const displayName = invoice?.client_name ? toTitleCase(invoice.client_name) : 'Client';
  const billToName = invoiceType === 'vendor'
    ? displayName
    : `${invoice?.client_title || 'Ms.'} ${displayName}`.trim();
  const depositAmount = Math.max(0, Math.round(Number(invoice?.deposit_amount) || 0));
  const isFinalSettlementRequest = paidDepositTotal > 0 && depositAmount > 0 && depositAmount >= remainingPaid;
  const requestedFullPayment = String(data.depositMode || '') === '100'
    || Math.max(0, Math.round(Number(data.depositCustomAmount) || 0)) >= grandTotal
    || isFullPayment(invoice);
  const dueLabel = requestedFullPayment
    ? 'Full Payment Due'
    : (isFinalSettlementRequest ? 'Final Payment Due' : 'Deposit Due');
  const depositAskOpen = data.depositAskOpen !== false;

  return (
    <article className="invoice-sheet">
      <header className="sheet-top"><img src="/logo-hero.png" alt="StarShots" /></header>
      <section className="sheet-grid">
        <div className="sheet-box">
          <p className="eyebrow">Bill To</p>
          <dl className="meta-list">
            <div className="meta-row"><dt>Client</dt><dd>{billToName}</dd></div>
            <div className="meta-row"><dt>Contact</dt><dd>{invoice?.client_contact || '-'}</dd></div>
          </dl>
        </div>
        {hasMultipleSessions ? (
          <div className="sheet-box">
            <p className="eyebrow">Sessions</p>
            <dl className="meta-list">
              {sessions.map((session, index) => (
                <div className="meta-row" key={session.id}>
                  <dt>{toTitleCase(session.title || 'Session ' + (index + 1))}</dt>
                  <dd>{[session.date ? prettyDateTime(session.date, session.startTime) : String(session.startTime || ''), session.endTime ? 'Until ' + session.endTime : '', session.venue ? toTitleCase(session.venue) : ''].filter(Boolean).join(' · ') || 'Schedule TBA'}</dd>
                </div>
              ))}
              <div className="meta-row"><dt>Issued</dt><dd>{prettyDate(invoice?.invoice_date)}</dd></div>
            </dl>
          </div>
        ) : (
          <div className="sheet-box">
            <p className="eyebrow">Details</p>
            <dl className="meta-list">
              <div className="meta-row"><dt>Venue</dt><dd>{invoice?.venue ? toTitleCase(invoice.venue) : 'TBA'}</dd></div>
              <div className="meta-row"><dt>Event Date</dt><dd>{prettyDateTime(invoice?.event_date, invoice?.event_time || data.eventTime)}</dd></div>
              <div className="meta-row"><dt>Issued</dt><dd>{prettyDate(invoice?.invoice_date)}</dd></div>
            </dl>
          </div>
        )}
      </section>
      <section className="sheet-box line-table">
        <div className="line-head"><span>Package</span><span>Qty</span><span>Amount</span></div>
        {hasMultipleSessions ? (
          <>
            {sessions.map((session, index) => {
              const sessionItems = items.filter((item) => (item.sessionId || sessions[0]?.id) === session.id);
              const sessionMeta = [session.date ? prettyDateTime(session.date, session.startTime) : String(session.startTime || ''), session.endTime ? 'Until ' + session.endTime : '', session.venue ? toTitleCase(session.venue) : ''].filter(Boolean).join(' · ');
              return (
                <div className="line-session-group" key={session.id}>
                  <div className="line-session-heading">
                    <strong>{toTitleCase(session.title || 'Session ' + (index + 1))}</strong>
                    {sessionMeta ? <small>{sessionMeta}</small> : null}
                  </div>
                  {sessionItems.length
                    ? sessionItems.map(renderInvoiceLine)
                    : <div className="line-session-empty">No packages assigned</div>}
                </div>
              );
            })}
            {items.filter((item) => !sessions.some((session) => session.id === (item.sessionId || sessions[0]?.id))).length ? (
              <div className="line-session-group">
                <div className="line-session-heading"><strong>Other Packages</strong></div>
                {items.filter((item) => !sessions.some((session) => session.id === (item.sessionId || sessions[0]?.id))).map(renderInvoiceLine)}
              </div>
            ) : null}
          </>
        ) : items.map(renderInvoiceLine)}
      </section>
      <section className="summary-box">
        <p><span>Subtotal</span><strong>{rupiah(subtotal)}</strong></p>
        {Number(discount) > 0 ? (
          <p><span>Discount</span><strong>-{rupiah(discount)}</strong></p>
        ) : null}
        <p className="grand"><span>Grand Total</span><strong>{rupiah(grandTotal)}</strong></p>
        {paidDeposits.map((payment, index) => (
          <p className="deposit-paid" key={payment.id || index}>
            <span>Deposit · {payment.paidAtTime ? `${prettyDate(payment.paidAtDate)}, ${String(payment.paidAtTime).trim()}` : prettyDate(payment.paidAtDate)}</span>
            <strong>{rupiah(payment.amount)}</strong>
          </p>
        ))}
        {status === 'paid' && paidReceipt.paid !== false ? (
          <p className="paid-in-full-row"><span>{String(paidReceipt.method || '').toLowerCase() === 'cash' ? 'Cash' : 'Transfer'} · {paidReceipt.paidAtDate && paidReceipt.paidAtTime ? `${prettyDate(paidReceipt.paidAtDate)}, ${String(paidReceipt.paidAtTime).trim()}` : prettyDate(paidReceipt.paidAtDate || invoice?.invoice_date)}</span><strong>{rupiah(paidDeposits.length ? remainingPaid : grandTotal)}</strong></p>
        ) : null}
        {status === 'deposit' ? (
          <p className="balance-due"><span>Balance Due</span><strong>{rupiah(invoice?.balance_due)}</strong></p>
        ) : null}
        {status === 'paid' ? (
          <p className="balance-due"><span>Balance Due</span><strong>{rupiah(0)}</strong></p>
        ) : null}
      </section>
      <section className="bottom-grid">
        <div className="sheet-box payment-box">
          {status !== 'paid' ? <p className="eyebrow">Payment</p> : null}
          {status === 'paid' ? (
            <div className="paid-stamp">
              <span className="paid-stamp-badge">PAID</span>
              <p className="paid-stamp-note">Thank You!<br />Your Invoice has been Paid in Full</p>
            </div>
          ) : status === 'deposit' && !depositAskOpen ? (
            <div className="deposit-received-stamp">
              <span>Deposit</span>
              <span>Received</span>
            </div>
          ) : (
            <>
              {paymentMethod === 'qr' ? (
                <img src={PAYMENT_QR_SRC} alt="Payment QR" />
              ) : (
                <div className="bank-details">
                  <p className="bank-details-heading">Bank Transfer</p>
                  <dl className="bank-details-list">
                    <div className="bank-details-row"><dt>Bank</dt><dd>{BANK_DETAILS.bank}</dd></div>
                    <div className="bank-details-row"><dt>Account No.</dt><dd>{BANK_DETAILS.accountNumber}</dd></div>
                    <div className="bank-details-row"><dt>Account Name</dt><dd>{BANK_DETAILS.accountHolderLabel}</dd></div>
                  </dl>
                </div>
              )}
              <div className="deposit-due">
                <span>{dueLabel}</span>
                <strong>{rupiah(invoice?.deposit_amount)}</strong>
              </div>
            </>
          )}
        </div>
        <div className="sheet-box terms-box">
          <p className="eyebrow">Terms & Conditions</p>
          <p>All final edited files will be uploaded to <strong>Google Drive</strong> or <strong>Dropbox</strong> and shared via a secure link within 2 to 5 working days after session</p>
          <p>Physical deliverables such as <strong>albums</strong> or <strong>USB</strong> flash drives are optional and available upon request at an additional cost</p>
          <p>For rescheduling, notice must be given <strong>at least 7 days (H-7)</strong> prior to the original session date, and rescheduled sessions must take place <strong>within 30 days</strong></p>
          <p>In the event of <strong>late arrival</strong>, the session may only be extended by a maximum of 10 minutes</p>
        </div>
      </section>
      <footer>This invoice is automatically generated and valid without signature. <strong>@starshots.id</strong></footer>
    </article>
  );
}

function GalleryLinks({ payload }) {
  const slug = useMemo(() => deliverySlug(), []);
  const delivery = payload?.delivery || {};
  const invoiceRenderRef = useRef(null);
  const copyResetRef = useRef(null);
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [invoice, setInvoice] = useState(null);
  const [invoiceImage, setInvoiceImage] = useState('');
  const [invoiceStatus, setInvoiceStatus] = useState('');
  const [printOpen, setPrintOpen] = useState(false);
  const [printPhotos, setPrintPhotos] = useState([]);
  const [printLimit, setPrintLimit] = useState(null);
  const [printSubmittedAt, setPrintSubmittedAt] = useState(null);
  const [highlightLightboxIndex, setHighlightLightboxIndex] = useState(-1);
  const [driveGalleryPhotos, setDriveGalleryPhotos] = useState([]);
  const [driveGalleryVideos, setDriveGalleryVideos] = useState([]);
  const [driveGalleryLoading, setDriveGalleryLoading] = useState(Boolean(delivery?.id));
  const [driveGalleryOpen, setDriveGalleryOpen] = useState(false);
  const [driveGalleryInitialTab, setDriveGalleryInitialTab] = useState('photos');

  useEffect(() => {
    if (!delivery?.id) {
      setDriveGalleryPhotos([]);
      setDriveGalleryVideos([]);
      setDriveGalleryLoading(false);
      return undefined;
    }
    let active = true;
    setDriveGalleryLoading(true);
    fetch(`/api/public-drive-gallery?deliveryId=${encodeURIComponent(delivery.id)}`, {
      credentials: 'same-origin',
    })
      .then((res) => res.json())
      .then((data) => {
        if (!active || !data?.ok) return;
        setDriveGalleryPhotos(Array.isArray(data.photos) ? data.photos : []);
        setDriveGalleryVideos(Array.isArray(data.videos) ? data.videos : []);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setDriveGalleryLoading(false);
      });
    return () => { active = false; };
  }, [delivery?.id]);
  const [guestShare, setGuestShare] = useState(() => (
    delivery?.guestShare && typeof delivery.guestShare === 'object'
      ? delivery.guestShare
      : { enabled: false, code: '', path: '' }
  ));
  const [guestShareBusy, setGuestShareBusy] = useState(false);
  const [guestShareFeedback, setGuestShareFeedback] = useState('');
  const [extraRequestBusy, setExtraRequestBusy] = useState(false);
  const [extraRequestSent, setExtraRequestSent] = useState(false);
  const [extraQuotaUpdated, setExtraQuotaUpdated] = useState(null);
  const [passwordSetByClient, setPasswordSetByClient] = useState(Boolean(delivery?.passwordSetByClient));
  const [pwdModalOpen, setPwdModalOpen] = useState(false);
  const [privacyView, setPrivacyView] = useState('key');
  const [pwdCurrent, setPwdCurrent] = useState('');
  const [pwdNext, setPwdNext] = useState('');
  const [pwdConfirm, setPwdConfirm] = useState('');
  const [pwdShow, setPwdShow] = useState(false);
  const [pwdBusy, setPwdBusy] = useState(false);
  const [pwdError, setPwdError] = useState('');
  const [pwdSuccess, setPwdSuccess] = useState('');

  useEffect(() => {
    setPasswordSetByClient(Boolean(delivery?.passwordSetByClient));
  }, [delivery?.passwordSetByClient]);

  useEffect(() => {
    if (delivery?.guestShare && typeof delivery.guestShare === 'object') {
      setGuestShare(delivery.guestShare);
    }
  }, [delivery?.guestShare?.enabled, delivery?.guestShare?.code, delivery?.guestShare?.path]);

  const heroHighlights = useMemo(
    () => shuffleArray(normalizeHeroHighlights(payload?.highlights || [])),
    [payload?.highlights],
  );
  const coverHighlight = null;
  const peekHighlights = heroHighlights;
  const lightboxHighlights = heroHighlights;

  useEffect(() => {
    if (!slug) return undefined;
    let active = true;
    fetch(`/api/public-print-photos?slug=${encodeURIComponent(slug)}`, { credentials: 'same-origin' })
      .then((res) => res.json())
      .then((data) => {
        if (!active || !data?.ok) return;
        setPrintPhotos(Array.isArray(data.photos) ? data.photos : []);
        setPrintLimit(data.printLimit ?? null);
        setPrintSubmittedAt(data.printSubmittedAt || null);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [slug]);
  // Brief "Copied" confirmation shown on the adaptive Bank action.
  const [bankCopied, setBankCopied] = useState(false);
  const [amountCopied, setAmountCopied] = useState(false);
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState(null);
  const amountCopyResetRef = useRef(null);

  const [fullScreenPreviewOpen, setFullScreenPreviewOpen] = useState(false);
  // Invoices with nothing currently due (fully paid, or a deposit invoice
  // whose deposit is already received) skip the intermediate "View Full
  // Invoice" payment gate and open the full viewer directly. This flag
  // remembers that we entered the viewer that way so closing it returns
  // straight to the delivery page (instead of revealing the unused
  // intermediate card behind it).
  const [paidDirectView, setPaidDirectView] = useState(false);
  // Deposit invoices need invoice_data.depositAskOpen (only on the fetched
  // record, not the card summary) to know whether the deposit is still
  // due. While that fetch is in flight we cannot tell whether to skip the
  // gate, so we show the small loading state — never the gate — until the
  // invoice resolves and the decision is made.
  const [gateDeciding, setGateDeciding] = useState(false);
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  // Live transform refs. Gesture handlers read/write these so the
  // listeners never need rebinding on scale/pan changes (which used to
  // destabilise mid-pinch). React state mirrors them only for rendering.
  const scaleRef = useRef(1);
  const panRef = useRef({ x: 0, y: 0 });
  const gestureStartScaleRef = useRef(1);
  const pinchPrevDistRef = useRef(0);
  const pinchPrevMidRef = useRef(null);
  const touchLastPointRef = useRef(null);
  const pointerLastPointRef = useRef(null);
  const previewContainerRef = useRef(null);
  const fullscreenImgRef = useRef(null);

  // Reset scale when invoice preview surfaces close
  useEffect(() => {
    if (!fullScreenPreviewOpen && !invoiceOpen) {
      setScale(1);
      setPan({ x: 0, y: 0 });
      setPaidDirectView(false);
      setGateDeciding(false);
      setSelectedPaymentMethod(null);
    }
  }, [fullScreenPreviewOpen, invoiceOpen]);

  // Lock background page scrolling while the fullscreen invoice viewer is
  // open so drag/pan gestures never bleed through into body scroll.
  useEffect(() => {
    if (!fullScreenPreviewOpen) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, [fullScreenPreviewOpen]);

  // Keep the transform refs in sync with state for any update that does not
  // go through the gesture handlers (Fit button, open/close reset).
  useEffect(() => { scaleRef.current = scale; }, [scale]);
  useEffect(() => { panRef.current = pan; }, [pan]);

  // Cached, stable sizing for pan bounds. Measured from layout ONLY when
  // it can actually change (image load, viewer open, resize/orientation) —
  // never during a gesture. Reading layout (offsetWidth / getBoundingClientRect)
  // every move is what made Safari stutter and snap back.
  // Bounds for the current scale are derived from these cached numbers
  // with no DOM access, so a drag can never feed back into a reflow.
  const baseSizeRef = useRef({ imgW: 0, imgH: 0, contW: 0, contH: 0, cx: 0, cy: 0 });
  const boundsRef = useRef({ maxX: 0, maxY: 0 });

  const recomputeBounds = useCallback(() => {
    const { imgW, imgH, contW, contH } = baseSizeRef.current;
    const s = scaleRef.current;
    boundsRef.current = {
      maxX: Math.max(0, (imgW * s - contW) / 2),
      maxY: Math.max(0, (imgH * s - contH) / 2),
    };
  }, []);

  const measureBase = useCallback(() => {
    const el = previewContainerRef.current;
    const img = fullscreenImgRef.current;
    if (!el || !img) return;
    const rect = el.getBoundingClientRect();
    baseSizeRef.current = {
      imgW: img.offsetWidth,
      imgH: img.offsetHeight,
      contW: el.clientWidth,
      contH: el.clientHeight,
      cx: rect.left + rect.width / 2,
      cy: rect.top + rect.height / 2,
    };
    recomputeBounds();
  }, [recomputeBounds]);

  // Clamp against the cached bounds only (no layout). Stops exactly at the
  // real edges; inside the bounds the pan is passed through untouched, so
  // dragging never feels resisted.
  const clampPan = useCallback((p) => {
    const { maxX, maxY } = boundsRef.current;
    return {
      x: Math.min(maxX, Math.max(-maxX, p.x)),
      y: Math.min(maxY, Math.max(-maxY, p.y)),
    };
  }, []);

  // Imperative transform write. Bypasses React during gestures so a full
  // re-render of this (large) component never lands between frames — that
  // per-frame setState was the core desktop-stutter cause. React state is
  // reconciled only when the gesture settles (syncTransformState).
  const applyDOM = useCallback(() => {
    const img = fullscreenImgRef.current;
    if (!img) return;
    img.style.setProperty('--scale', String(scaleRef.current));
    img.style.setProperty('--pan-x', `${panRef.current.x}px`);
    img.style.setProperty('--pan-y', `${panRef.current.y}px`);
  }, []);

  const syncTransformState = useCallback(() => {
    setScale(scaleRef.current);
    setPan({ x: panRef.current.x, y: panRef.current.y });
  }, []);

  // Fit / reset: recentre and rescale to 1, syncing both DOM and state.
  const resetTransform = useCallback(() => {
    scaleRef.current = 1;
    panRef.current = { x: 0, y: 0 };
    recomputeBounds();
    applyDOM();
    syncTransformState();
  }, [recomputeBounds, applyDOM, syncTransformState]);

  // Re-measure + re-clamp after a layout change (image load, resize,
  // orientation) so the zoomed invoice stays inside the new bounds.
  const reclampTransform = useCallback(() => {
    measureBase();
    panRef.current = clampPan(panRef.current);
    applyDOM();
    syncTransformState();
  }, [measureBase, clampPan, applyDOM, syncTransformState]);

  // Pointer / touch / wheel zoom + pan for the fullscreen invoice. Bound
  // once per open (handlers read refs, never component state) so a gesture
  // is never interrupted by a listener rebind. During a gesture the
  // transform is written straight to the DOM via requestAnimationFrame and
  // React state is reconciled only after the gesture settles, so Safari /
  // Firefox no longer drop frames or snap back. Zoom is focal-point based.
  useEffect(() => {
    if (!fullScreenPreviewOpen) return undefined;
    const el = previewContainerRef.current;
    if (!el) return undefined;

    const MIN_SCALE = 1;
    const MAX_SCALE = 4;
    const distance = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    const midpoint = (a, b) => ({ x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 });

    // Measure now in case the image was already decoded before this effect
    // ran (cached JPG → onLoad may have fired earlier).
    measureBase();

    let rafId = 0;
    const draw = () => { rafId = 0; applyDOM(); };
    const schedule = () => { if (!rafId) rafId = requestAnimationFrame(draw); };

    let syncId = 0;
    const scheduleSync = () => {
      if (syncId) clearTimeout(syncId);
      syncId = setTimeout(() => { syncId = 0; syncTransformState(); }, 90);
    };

    const panTo = (p) => { panRef.current = clampPan(p); schedule(); scheduleSync(); };
    const panBy = (dx, dy) => panTo({ x: panRef.current.x + dx, y: panRef.current.y + dy });

    // Focal zoom: keep the image point under (fx, fy) fixed while scaling.
    const zoomTo = (rawScale, fx, fy, extraPan) => {
      const s0 = scaleRef.current || 1;
      const s1 = Math.max(MIN_SCALE, Math.min(MAX_SCALE, rawScale));
      if (s1 === s0 && !extraPan) return;
      const { cx, cy } = baseSizeRef.current;
      const p0 = panRef.current;
      const k = (s1 - s0) / s0;
      let nx = p0.x - k * (fx - cx - p0.x);
      let ny = p0.y - k * (fy - cy - p0.y);
      if (extraPan) { nx += extraPan.x; ny += extraPan.y; }
      scaleRef.current = s1;
      recomputeBounds();
      panRef.current = clampPan({ x: nx, y: ny });
      schedule();
      scheduleSync();
    };

    const handleTouchStart = (e) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        pinchPrevDistRef.current = distance(e.touches[0], e.touches[1]);
        pinchPrevMidRef.current = midpoint(e.touches[0], e.touches[1]);
        touchLastPointRef.current = null;
      } else if (e.touches.length === 1 && scaleRef.current > 1) {
        e.preventDefault();
        touchLastPointRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      }
    };

    const handleTouchMove = (e) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        const prevDist = pinchPrevDistRef.current || 1;
        const dist = distance(e.touches[0], e.touches[1]);
        const mid = midpoint(e.touches[0], e.touches[1]);
        const prevMid = pinchPrevMidRef.current || mid;
        zoomTo(
          scaleRef.current * (dist / prevDist),
          mid.x,
          mid.y,
          { x: mid.x - prevMid.x, y: mid.y - prevMid.y },
        );
        pinchPrevDistRef.current = dist;
        pinchPrevMidRef.current = mid;
      } else if (e.touches.length === 1 && scaleRef.current > 1 && touchLastPointRef.current) {
        e.preventDefault();
        const p = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        panBy(p.x - touchLastPointRef.current.x, p.y - touchLastPointRef.current.y);
        touchLastPointRef.current = p;
      }
    };

    const handleTouchEnd = (e) => {
      if (e.touches.length === 1) {
        pinchPrevDistRef.current = 0;
        pinchPrevMidRef.current = null;
        touchLastPointRef.current = scaleRef.current > 1
          ? { x: e.touches[0].clientX, y: e.touches[0].clientY }
          : null;
      } else if (e.touches.length === 0) {
        pinchPrevDistRef.current = 0;
        pinchPrevMidRef.current = null;
        touchLastPointRef.current = null;
        if (scaleRef.current <= 1) { scaleRef.current = 1; panTo({ x: 0, y: 0 }); }
        syncTransformState();
      }
    };

    const handleWheel = (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomTo(scaleRef.current * Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
    };

    const handleGestureStart = (e) => {
      e.preventDefault();
      gestureStartScaleRef.current = scaleRef.current;
    };

    const handleGestureChange = (e) => {
      e.preventDefault();
      const { cx, cy } = baseSizeRef.current;
      zoomTo(gestureStartScaleRef.current * Number(e.scale || 1), cx, cy);
    };

    const handlePointerDown = (e) => {
      if (e.pointerType === 'touch' || scaleRef.current <= 1) return;
      e.preventDefault();
      el.setPointerCapture?.(e.pointerId);
      pointerLastPointRef.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
      el.classList.add('is-grabbing');
    };

    const handlePointerMove = (e) => {
      const last = pointerLastPointRef.current;
      if (!last || last.id !== e.pointerId || scaleRef.current <= 1) return;
      e.preventDefault();
      panBy(e.clientX - last.x, e.clientY - last.y);
      pointerLastPointRef.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
    };

    const handlePointerEnd = (e) => {
      if (pointerLastPointRef.current?.id === e.pointerId) {
        pointerLastPointRef.current = null;
        el.classList.remove('is-grabbing');
        syncTransformState();
      }
    };

    const handleResize = () => {
      measureBase();
      panRef.current = clampPan(panRef.current);
      schedule();
      scheduleSync();
    };

    el.addEventListener('touchstart', handleTouchStart, { passive: false });
    el.addEventListener('touchmove', handleTouchMove, { passive: false });
    el.addEventListener('touchend', handleTouchEnd, { passive: false });
    el.addEventListener('touchcancel', handleTouchEnd, { passive: false });
    el.addEventListener('wheel', handleWheel, { passive: false });
    el.addEventListener('gesturestart', handleGestureStart, { passive: false });
    el.addEventListener('gesturechange', handleGestureChange, { passive: false });
    el.addEventListener('pointerdown', handlePointerDown);
    el.addEventListener('pointermove', handlePointerMove);
    el.addEventListener('pointerup', handlePointerEnd);
    el.addEventListener('pointercancel', handlePointerEnd);
    el.addEventListener('lostpointercapture', handlePointerEnd);
    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      if (syncId) clearTimeout(syncId);
      el.removeEventListener('touchstart', handleTouchStart);
      el.removeEventListener('touchmove', handleTouchMove);
      el.removeEventListener('touchend', handleTouchEnd);
      el.removeEventListener('touchcancel', handleTouchEnd);
      el.removeEventListener('wheel', handleWheel);
      el.removeEventListener('gesturestart', handleGestureStart);
      el.removeEventListener('gesturechange', handleGestureChange);
      el.removeEventListener('pointerdown', handlePointerDown);
      el.removeEventListener('pointermove', handlePointerMove);
      el.removeEventListener('pointerup', handlePointerEnd);
      el.removeEventListener('pointercancel', handlePointerEnd);
      el.removeEventListener('lostpointercapture', handlePointerEnd);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
      el.classList.remove('is-grabbing');
    };
  }, [fullScreenPreviewOpen, measureBase, recomputeBounds, clampPan, applyDOM, syncTransformState]);

  // Pressing Esc closes the invoice viewer
  useEffect(() => {
    function handleKeyDown(e) {
      if (e.key === 'Escape') {
        if (fullScreenPreviewOpen) {
          setFullScreenPreviewOpen(false);
          if (paidDirectView) setInvoiceOpen(false);
        } else if (invoiceOpen) {
          setInvoiceOpen(false);
        }
      }
    }
    if (invoiceOpen || fullScreenPreviewOpen) {
      document.addEventListener('keydown', handleKeyDown);
      return () => document.removeEventListener('keydown', handleKeyDown);
    }
  }, [invoiceOpen, fullScreenPreviewOpen, paidDirectView]);

  const links = (payload?.links || []).filter((item) => item?.url);
  const linkMap = new Map(links.map((link) => [String(link.service || '').toLowerCase(), link]));
  const services = [
    { key: 'gd', aliases: ['gd', 'drive', 'google drive'], fallback: 'Google Drive', icon: 'GD' },
    { key: 'db', aliases: ['db', 'dropbox'], fallback: 'Dropbox', icon: 'DB' },
    { key: 'wt', aliases: ['wt', 'wetransfer', 'we transfer'], fallback: 'WeTransfer', icon: 'WT' },
  ];

  async function track(service, eventType = 'button_click') {
    if (!delivery.id || !service) return;
    fetch('/api/click', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deliveryId: delivery.id, service, eventType }),
    }).catch(() => {});
  }

  async function openInvoice(event) {
    event.preventDefault();
    track('invoice', 'invoice_view');
    // Decide whether the intermediate payment gate is needed. We open the
    // full viewer directly whenever nothing is currently due:
    //   - PAID invoices: never anything due.
    //   - DEPOSIT invoices: only direct when the deposit is already
    //     received, which depends on invoice_data.depositAskOpen — a field
    //     present only on the fetched record, not the card summary. So we
    //     defer that decision (gateDeciding) and show the loading state
    //     until the fetch resolves, never flashing the gate.
    //   - Everything else (unpaid full invoice): keep the gate.
    // Until the JPG is ready a small loading state shows — never a
    // premature "Invoice not found" (errors surface only after the fetch).
    const status = String(payload?.invoice?.status || '').toLowerCase();
    const directNow = status === 'paid';
    const deciding = status === 'deposit';
    setInvoiceOpen(true);
    setFullScreenPreviewOpen(false);
    setScale(1);
    setPan({ x: 0, y: 0 });
    setInvoiceImage('');
    setInvoiceStatus('Opening invoice...');
    setPaidDirectView(directNow);
    setGateDeciding(deciding);
    try {
      const response = await fetch(`/api/public-invoice?slug=${encodeURIComponent(slug)}`, {
        credentials: 'same-origin',
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || 'Invoice not found.');
      setInvoice(data.invoice);
      setInvoiceStatus('Rendering invoice...');
    } catch (error) {
      setInvoice(null);
      setInvoiceStatus(error.message || 'Invoice unavailable.');
    }
  }

  function openFullInvoice() {
    track('invoice', 'invoice_fullscreen');
    setScale(1);
    setPan({ x: 0, y: 0 });
    setFullScreenPreviewOpen(true);
  }

  // Close the full viewer. When it was opened directly for a PAID
  // invoice (paidDirectView), also close the intermediate gate so the
  // client lands back on the delivery page rather than the skipped card.
  function closeFullPreview() {
    setFullScreenPreviewOpen(false);
    if (paidDirectView) {
      setInvoiceOpen(false);
      setPaidDirectView(false);
    }
  }

  // Paid-direct auto-open: once the invoice JPG has actually rendered,
  // open the full viewer directly. Gating on `invoiceImage` guarantees
  // the invoice was fetched AND the sheet rendered, so we never flash the
  // intermediate gate and never open onto a premature "not found"/empty
  // state. If the fetch fails the image never renders, the viewer stays
  // closed, and the loading card shows the real error instead.
  useEffect(() => {
    if (paidDirectView && invoiceImage && !fullScreenPreviewOpen) {
      track('invoice', 'invoice_fullscreen');
      setScale(1);
      setPan({ x: 0, y: 0 });
      setFullScreenPreviewOpen(true);
    }
  }, [paidDirectView, invoiceImage, fullScreenPreviewOpen]);

  // Deferred gate decision for deposit invoices. Once the invoice record
  // is fetched we know depositAskOpen: if a payment is genuinely due we
  // drop the loading state and reveal the intermediate gate; otherwise the
  // deposit is already received, so we mark it direct-view and let the
  // auto-open effect above open the full viewer once the JPG renders.
  useEffect(() => {
    if (!gateDeciding || !invoice) return;
    if (paymentGateNeeded(invoice)) {
      setGateDeciding(false);
    } else {
      setPaidDirectView(true);
      setGateDeciding(false);
    }
  }, [gateDeciding, invoice]);

  useEffect(() => {
    let alive = true;
    if (!invoiceOpen || !invoice || !invoiceRenderRef.current) return undefined;

    async function renderInvoiceImage() {
      if (document.fonts?.ready) {
        try { await document.fonts.ready; } catch {}
      }
      try {
        // Render the invoice toward a ~4K long edge so the downloaded JPG
        // stays crisp when the client zooms in the fullscreen viewer. The
        // export host renders the sheet at a large fixed CSS width (3000px),
        // so a blind 3x multiplier would create an enormous canvas that
        // mobile Safari refuses to allocate. Instead we scale toward a 4K
        // long edge, never below the previous output, and cap by both a hard
        // 3x ceiling and a safe canvas-area budget for device safety. Output
        // stays JPEG (PNG would be far larger for this mostly-white sheet).
        const TARGET_LONG_EDGE = 4096; // 4K-ish long edge target
        const MAX_CANVAS_AREA = 24 * 1024 * 1024; // ~24M px allocation cap
        const host = invoiceRenderRef.current;
        const baseW = host.offsetWidth || 3000;
        const baseH = host.offsetHeight || 2121;
        const baseLongEdge = Math.max(baseW, baseH);
        const legacyScale = Math.min(2, window.devicePixelRatio || 1.5);
        const fourKScale = TARGET_LONG_EDGE / baseLongEdge;
        const areaScale = Math.sqrt(MAX_CANVAS_AREA / (baseW * baseH));
        const exportScale = Math.min(3, areaScale, Math.max(legacyScale, fourKScale));
        // html2canvas is a heavy dependency only needed when the client
        // actually opens the invoice viewer. Load it on demand so it
        // stays out of the public delivery page's initial bundle (faster
        // first paint, less memory on mobile Safari / tablet Firefox).
        const { default: html2canvas } = await import('html2canvas');
        const canvas = await html2canvas(invoiceRenderRef.current, {
          backgroundColor: '#ffffff',
          scale: exportScale,
          useCORS: true,
          allowTaint: true,
          imageTimeout: 0,
          logging: false,
          windowWidth: 3000,
          windowHeight: 9000,
        });
        if (!alive) return;
        // Encode as JPEG starting at high quality, stepping quality down only
        // if the encoded file would exceed the ~4MB cap. Size is measured
        // from the decoded base64 payload, not the data-URL string length.
        const MAX_INVOICE_JPG_BYTES = 4 * 1024 * 1024;
        const QUALITY_FLOOR = 0.82;
        let jpegQuality = 0.92;
        let dataUrl = canvas.toDataURL('image/jpeg', jpegQuality);
        while (dataUrlByteSize(dataUrl) > MAX_INVOICE_JPG_BYTES && jpegQuality > QUALITY_FLOOR) {
          jpegQuality = Math.max(QUALITY_FLOOR, Math.round((jpegQuality - 0.03) * 100) / 100);
          dataUrl = canvas.toDataURL('image/jpeg', jpegQuality);
        }
        setInvoiceImage(dataUrl);
        setInvoiceStatus('');
      } catch (error) {
        if (alive) setInvoiceStatus(error.message || 'Could not render invoice.');
      }
    }

    renderInvoiceImage();
    return () => { alive = false; };
  }, [invoiceOpen, invoice]);

  // Clear any pending "Copied" reset timer on unmount so we never set
  // state on an unmounted component.
  useEffect(() => () => {
    if (copyResetRef.current) clearTimeout(copyResetRef.current);
    if (amountCopyResetRef.current) clearTimeout(amountCopyResetRef.current);
  }, []);

  // Bank action: copy ONLY the account number (BANK_DETAILS.accountNumber),
  // then flash a brief "Copied" confirmation on the button. Uses the
  // async Clipboard API with a hidden-textarea fallback for older
  // browsers. Never alerts — failures fail quietly.
  async function copyBankAccount() {
    const value = String(BANK_DETAILS.accountNumber || '');
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = value;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        textarea.remove();
      }
      setBankCopied(true);
      if (copyResetRef.current) clearTimeout(copyResetRef.current);
      copyResetRef.current = setTimeout(() => setBankCopied(false), 1800);
    } catch {
      // Clipboard may be blocked (insecure context / permissions).
      // Stay silent per spec — no alert, payment flow is never blocked.
    }
  }

  async function copyPaymentAmount(amountValue) {
    const cleanAmount = Math.max(0, Math.round(Number(amountValue) || 0));
    if (!cleanAmount) return;
    const value = String(cleanAmount);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = value;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        textarea.remove();
      }
      setAmountCopied(true);
      if (amountCopyResetRef.current) clearTimeout(amountCopyResetRef.current);
      amountCopyResetRef.current = setTimeout(() => setAmountCopied(false), 1800);
    } catch {
      // Fail quietly if clipboard permissions are blocked.
    }
  }

  const honorific = String(delivery.title || '').trim();
  const displayClientName = formatDeliveryGreetingName(delivery.clientName);
  // The public greeting uses a compact display form only; the original
  // full client name remains untouched in the database and invoice.
  const greetingPrefix = displayClientName
    ? `Hello, ${honorific ? `${honorific} ` : ''}`
    : '';
  const heading = displayClientName
    ? `${greetingPrefix}${displayClientName}`
    : 'Your files are ready';
  const greetingHeadingRef = useGreetingAutoFit(heading);
  const folderLabel = String(delivery.folderName || '').trim();
  const selectedPrintCount = useMemo(
    () => printPhotos.filter((p) => p.selected).length,
    [printPhotos],
  );
  const extraPhotosWhatsAppUrl = useMemo(() => buildExtraPhotosWhatsAppUrl({
    whatsapp: CONTACT.whatsapp,
    clientTitle: honorific,
    clientName: delivery.clientName,
    folderName: folderLabel || slug,
    printLimit,
    selectedCount: selectedPrintCount,
  }), [honorific, delivery.clientName, folderLabel, slug, printLimit, selectedPrintCount]);
  useEffect(() => {
    if (!slug || typeof window === 'undefined') return;
    try {
      const raw = window.localStorage.getItem(`ss_extra_req:${slug}`);
      if (!raw) {
        setExtraRequestSent(false);
        setExtraQuotaUpdated(null);
        return;
      }
      const parsed = JSON.parse(raw);
      const requestedLimit = Number(parsed?.requestedLimit || 0);
      const currentLimit = Number(printLimit || 0);
      if (currentLimit > 0 && currentLimit > requestedLimit) {
        window.localStorage.removeItem(`ss_extra_req:${slug}`);
        setExtraRequestSent(false);
        setExtraQuotaUpdated(currentLimit);
      } else {
        setExtraRequestSent(true);
        setExtraQuotaUpdated(null);
      }
    } catch {
      setExtraRequestSent(false);
    }
  }, [slug, printLimit]);

  const notifyExtraPhotosRequest = useCallback(async () => {
    if (!slug || extraRequestBusy || extraRequestSent) return;
    setExtraRequestBusy(true);
    try {
      const res = await fetch('/api/public-print-extra-request', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug }),
      });
      if (!res.ok) throw new Error('Request failed');
      try {
        window.localStorage.setItem(
          `ss_extra_req:${slug}`,
          JSON.stringify({ requestedLimit: Number(printLimit || 0), at: Date.now() }),
        );
      } catch {
        // Ignore private browsing storage errors.
      }
      setExtraRequestSent(true);
      setExtraQuotaUpdated(null);
    } catch {
      // Keep button interactive so client can retry.
    } finally {
      setExtraRequestBusy(false);
    }
  }, [slug, printLimit, extraRequestBusy, extraRequestSent]);

  // Only render services that actually have an active link so clients
  // never have to scroll past dead UNAVAILABLE placeholders.
  const resolvedServices = services.map((service) => ({
    ...service,
    link: service.aliases.map((alias) => linkMap.get(alias)).find(Boolean),
  }));
  const activeServices = resolvedServices.filter((service) => !!service.link?.url);
  const hasAnyDeliveryLink = activeServices.length > 0;
  const isDeliveryDone = Boolean(delivery.delivery_done || delivery.deliveryDone);
  const prioritizeGalleryFirst = shouldPrioritizeGalleryFirst({
    hasAnyDeliveryLink,
    invoice: payload?.invoice || null,
  });
  const deliverySectionCopy = getDeliverySectionCopy({
    activeLinkCount: activeServices.length,
    deliveryDone: isDeliveryDone,
  });
  const resolvedEventDate = String(delivery.eventDate || payload?.invoice?.event_date || '').trim();
  const recentCode = useMemo(
    () => normalizeRecentGalleryCode(delivery.shortCode || slug),
    [delivery.shortCode, slug],
  );

  useEffect(() => {
    if (!recentCode) return;
    saveRecentGallery({
      code: recentCode,
      label: folderLabel || displayClientName || recentCode,
    });
  }, [recentCode, folderLabel, displayClientName]);

  const progress = useMemo(() => buildGalleryProgress({
    eventDate: resolvedEventDate,
    hasEditingSession: Boolean(delivery.hasEditingSession),
    hasAnyDeliveryLink,
    deliveryDone: Boolean(delivery.delivery_done || delivery.deliveryDone),
    hasPrintPhotos: printPhotos.length > 0,
    printSubmittedAt,
  }), [
    resolvedEventDate,
    delivery.hasEditingSession,
    hasAnyDeliveryLink,
    delivery.delivery_done,
    delivery.deliveryDone,
    printPhotos.length,
    printSubmittedAt,
  ]);

  const handleAddToCalendar = useCallback(() => {
    if (!resolvedEventDate) return;
    const galleryUrl = typeof window !== 'undefined'
      ? `${window.location.origin}/${encodeURIComponent(recentCode || slug)}`
      : '';
    downloadEventCalendarIcs({
      eventDate: resolvedEventDate,
      title: folderLabel || displayClientName || 'Photo Session',
      galleryUrl,
      filenameBase: folderLabel || displayClientName || 'starshots-session',
    });
  }, [resolvedEventDate, recentCode, slug, folderLabel, displayClientName]);

  // Client-facing payment area (unpaid invoices only). Shows Bank
  // Transfer details for the client. Totals are unchanged — we only
  // read the already-computed deposit / full payment due. A `paid`
  // invoice never shows this panel (the JPG keeps its PAID
  // stamp/receipt instead).
  const invoiceStatusValue = String(invoice?.status || 'invoice').toLowerCase();
  const invoiceData = invoice?.invoice_data && typeof invoice.invoice_data === 'object' ? invoice.invoice_data : {};
  // Mirror the invoice JPG's payment box. A deposit invoice whose deposit
  // ask has been closed (depositAskOpen === false) renders as "Deposit
  // Received" with NO payment instructions, so the public payment panel
  // must not contradict it by prompting the client to pay an already
  // received deposit. depositAskOpen defaults to open (true) when unset,
  // matching PublicInvoiceDocument.
  const depositReceived = invoiceStatusValue === 'deposit' && invoiceData.depositAskOpen === false;
  // The panel collects an OUTSTANDING amount only: skip it for fully paid
  // invoices (PAID stamp) and for deposit-received invoices (the deposit
  // is already in — there is no separate public balance-collection flow,
  // and the JPG itself shows no balance instructions in this state).
  const showPaymentPanel = !!invoice && invoiceStatusValue !== 'paid' && !depositReceived;
  const paymentDue = paymentDueInfo(invoice);
  const defaultPaymentMethod = cleanPaymentMethod(invoiceData.paymentMethod);
  const paymentMethod = cleanPaymentMethod(selectedPaymentMethod || defaultPaymentMethod);
  const paymentActionLabel = paymentMethod === 'qr' ? 'Download QR' : (bankCopied ? 'Copied' : 'Copy Bank Account');
  const PaymentActionIcon = paymentMethod === 'qr' ? IconDownload : IconCopy;
  const downloadSafeName = String(delivery.clientName || 'client').replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '') || 'client';
  const isPaidInvoice = invoiceStatusValue === 'paid';
  const invoiceDocTitle = isPaidInvoice ? 'Receipt' : 'Invoice';
  const invoiceSaveLabel = isPaidInvoice ? 'Save Receipt' : 'Save Invoice';
  const invoiceDownloadFileName = `${downloadSafeName}-${isPaidInvoice ? 'receipt' : 'invoice'}.jpg`;
  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  async function handleShareInvoice() {
    if (!canNativeShare) return;
    const shareTitle = `StarShots ${invoiceDocTitle}`;
    try {
      if (invoiceImage) {
        const res = await fetch(invoiceImage);
        const blob = await res.blob();
        const file = new File([blob], invoiceDownloadFileName, { type: blob.type || 'image/jpeg' });
        if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
          await navigator.share({ title: shareTitle, files: [file] });
          track('invoice', 'invoice_share');
          return;
        }
      }
      await navigator.share({ title: shareTitle, url: window.location.href });
      track('invoice', 'invoice_share');
    } catch (err) {
      if (err && err.name === 'AbortError') return;
    }
  }
  const handlePaymentAction = paymentMethod === 'qr'
    ? () => {
        track('payment_qr', 'payment_qr_download');
        triggerImageDownload(PAYMENT_QR_SRC, `${downloadSafeName}-payment-qr.png`);
      }
    : () => {
        track('payment_bank', 'payment_bank_copy');
        copyBankAccount();
      };

  return (
    <main className="public-delivery-page">
      <GlobalBackground />
      <section className="public-delivery-card" aria-label="Private delivery links">
        {/* Brand header: logo + folder name share a centered column
            above the divider line. The divider replaces the older
            kicker's border-top so the visual hierarchy reads as
            (logo → folder → line → greeting → invoice → links). */}
        <header className="public-delivery-header">
          <picture>
            <source media="(prefers-color-scheme: dark)" srcSet="/logo-hero-white.png" />
            <img className="public-delivery-logo" src="/logo-hero.png" alt="StarShots" />
          </picture>
          {folderLabel ? (() => {
            const parsed = parseEditorialFolderTitle(folderLabel);
            const cleanFolder = [parsed.title, parsed.subtitle].filter(Boolean).join(' · ') || folderLabel;
            return (
              <p className="public-delivery-folder">
                {cleanFolder}{parsed.dateLabel ? ` — ${parsed.dateLabel}` : ''}
              </p>
            );
          })() : null}
        </header>
        <div className="public-delivery-divider" role="presentation" />
        <EditorialHeroShowcase
          items={lightboxHighlights}
          titleText={folderLabel}
          paused={highlightLightboxIndex >= 0}
          onOpen={(idx) => setHighlightLightboxIndex(idx)}
        />
        <h1 ref={greetingHeadingRef} className="public-delivery-greeting">
          {displayClientName ? (
            <>
              {greetingPrefix}
              <span className="public-delivery-greeting-name">{displayClientName}</span>
            </>
          ) : heading}
        </h1>

        <section
          className={`public-progress${progress.steps.every((s) => s.state === 'done') ? ' is-complete' : ''}`}
          aria-label="Delivery progress"
        >
          <div className="public-progress-head">
            <span className="public-progress-summary">{progress.summary}</span>
            <span className="public-progress-badge">
              {progress.steps.every((s) => s.state === 'done') ? 'Ready' : 'In Progress'}
            </span>
          </div>
          <ol className="public-progress-steps" style={{ '--step-count': progress.steps.length }}>
            {progress.steps.map((step) => (
              <li
                key={step.id}
                className={`public-progress-step is-${step.state}`}
                aria-current={step.state === 'active' ? 'step' : undefined}
              >
                <span className="public-progress-bar" aria-hidden="true" />
                <span className="public-progress-label">{step.label}</span>
              </li>
            ))}
          </ol>
          {progress.countdown ? (
            <div className="public-countdown-bar">
              <div className="public-countdown-meta">
                <span className="public-countdown-pill">{progress.countdown.label}</span>
                {progress.countdown.formattedDate ? (
                  <span className="public-countdown-date">{progress.countdown.formattedDate}</span>
                ) : null}
              </div>
              <button
                type="button"
                className="public-calendar-btn"
                onClick={handleAddToCalendar}
              >
                <IconCalendar />
                <span>Add to Calendar</span>
              </button>
            </div>
          ) : null}
        </section>

        {(() => {
          const invoiceSection = payload?.invoice ? (
            <a
              className={`public-delivery-invoice${String(payload?.invoice?.status || '').toLowerCase() === 'paid' ? ' is-paid' : ''}`}
              data-delivery-invoice="1"
              href="#invoice"
              onClick={openInvoice}
            >
              <span className="public-delivery-invoice-icon" aria-hidden="true"><IconInvoice /></span>
              <span className="public-delivery-invoice-label">Invoice</span>
              <span className="public-delivery-invoice-cta">{String(payload?.invoice?.status || '').toLowerCase() === 'paid' ? 'Paid' : 'View'}</span>
            </a>
          ) : null;

          const printSection = printPhotos.length ? (
            <div className="public-print-entry-wrap">
              <button
                type="button"
                className={`public-delivery-invoice${printSubmittedAt ? ' is-paid' : ''}`}
                onClick={() => setPrintOpen(true)}
              >
                <span className="public-delivery-invoice-icon" aria-hidden="true"><IconPrint /></span>
                <span className="public-delivery-invoice-label">Print Selection</span>
                <span className="public-delivery-invoice-cta">
                  {printSubmittedAt
                    ? 'Submitted'
                    : `${selectedPrintCount}${printLimit ? `/${printLimit}` : ''} Picked`}
                </span>
              </button>
              {extraPhotosWhatsAppUrl ? (
                <button
                  type="button"
                  className={`public-delivery-extra-link${extraRequestSent ? ' is-sent' : ''}${extraQuotaUpdated ? ' is-updated' : ''}`}
                  disabled={extraRequestBusy || extraRequestSent}
                  onClick={notifyExtraPhotosRequest}
                >
                  <span className="public-delivery-extra-copy">
                    {extraRequestSent ? (
                      <>
                        <span className="public-delivery-extra-dot" aria-hidden="true" />
                        <span>Extra photos requested</span>
                      </>
                    ) : extraQuotaUpdated ? (
                      <>
                        <span className="public-delivery-extra-dot is-updated" aria-hidden="true" />
                        <span>Updated · {extraQuotaUpdated} photos ready</span>
                      </>
                    ) : (
                      'Need more prints?'
                    )}
                  </span>
                  <span className="public-delivery-extra-cta">
                    {extraRequestBusy
                      ? 'Sending…'
                      : (extraRequestSent ? 'Request Sent' : 'Request Extra')}
                  </span>
                </button>
              ) : null}
            </div>
          ) : null;

          const hasBuiltInDrivePhotos = driveGalleryPhotos.length > 0;
          const hasBuiltInDriveVideos = driveGalleryVideos.length > 0;
          const hasBuiltInDriveGallery = hasBuiltInDrivePhotos || hasBuiltInDriveVideos;
          const hideExternalGd = hasBuiltInDriveGallery || driveGalleryLoading;
          const visibleServices = hideExternalGd
            ? activeServices.filter((item) => item.key !== 'gd')
            : activeServices;

          const deliverySection = (hasBuiltInDriveGallery || driveGalleryLoading || hasAnyDeliveryLink) ? (
            <div className="public-delivery-section">
              {deliverySectionCopy ? (
                <p className="public-delivery-subcopy">{deliverySectionCopy}</p>
              ) : null}
              <div className="public-delivery-list">
                {hasBuiltInDrivePhotos ? (
                  <button
                    type="button"
                    className={`public-delivery-row is-active${isDeliveryDone ? '' : ' is-preview'}`}
                    onClick={() => {
                      track('gd', 'button_click');
                      setDriveGalleryInitialTab('photos');
                      setDriveGalleryOpen(true);
                    }}
                  >
                    <span className="public-delivery-icon" aria-hidden="true">✦</span>
                    <span className="public-delivery-name">
                      Full Photo Gallery · {driveGalleryPhotos.length} {driveGalleryPhotos.length === 1 ? 'Photo' : 'Photos'}
                    </span>
                    <span className="public-delivery-state">{isDeliveryDone ? 'View' : 'PREVIEW'}</span>
                  </button>
                ) : null}
                {hasBuiltInDriveVideos ? (
                  <button
                    type="button"
                    className={`public-delivery-row is-active${isDeliveryDone ? '' : ' is-preview'}`}
                    onClick={() => {
                      track('gd', 'button_click');
                      setDriveGalleryInitialTab('videos');
                      setDriveGalleryOpen(true);
                    }}
                  >
                    <span className="public-delivery-icon" aria-hidden="true">▶</span>
                    <span className="public-delivery-name">
                      Event Videos · {driveGalleryVideos.length} {driveGalleryVideos.length === 1 ? 'Video' : 'Videos'}
                    </span>
                    <span className="public-delivery-state">{isDeliveryDone ? 'Watch' : 'PREVIEW'}</span>
                  </button>
                ) : null}
                {!hasBuiltInDriveGallery && driveGalleryLoading ? (
                  <div
                    className="public-delivery-row is-loading"
                    aria-busy="true"
                  >
                    <span className="public-delivery-icon" aria-hidden="true">✦</span>
                    <span className="public-delivery-name">Full Photo Gallery</span>
                    <span className="public-delivery-state">Loading…</span>
                  </div>
                ) : null}
                {visibleServices.map(({ key, fallback, link }) => {
                  const url = link?.url || '';
                  const openUrl = link?.openUrl || url;
                  const name = link?.label || fallback;
                  return (
                    <a
                      key={fallback}
                      className={`public-delivery-row is-active${isDeliveryDone ? '' : ' is-preview'}`}
                      href={openUrl}
                      rel="noopener"
                      target="_blank"
                    >
                      <span className="public-delivery-icon" aria-hidden="true"><IconDeliveryService service={key} /></span>
                      <span className="public-delivery-name">{name}</span>
                      <span className="public-delivery-state">{isDeliveryDone ? 'Open' : 'PREVIEW'}</span>
                    </a>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="public-delivery-preparing" role="status" aria-live="polite">
              <span className="public-delivery-preparing-dot" aria-hidden="true" />
              <strong className="public-delivery-preparing-title">Your gallery is being prepared...</strong>
              <p className="public-delivery-preparing-copy">
                We&apos;ll update this page as soon as your photos are ready to view and download.
              </p>
            </div>
          );

          if (prioritizeGalleryFirst) {
            return (
              <>
                {deliverySection}
                {printSection}
                {invoiceSection}
              </>
            );
          }

          return (
            <>
              {invoiceSection}
              {printSection}
              {deliverySection}
            </>
          );
        })()}
        {hasAnyDeliveryLink || coverHighlight || peekHighlights.length > 0 ? (
          <div className="public-family-share">
            <button
              type="button"
              className="public-family-share-btn"
              disabled={guestShareBusy}
              onClick={async () => {
                if (guestShareBusy) return;
                const origin = typeof window !== 'undefined' && window.location?.origin
                  ? window.location.origin
                  : 'https://starshots.id';
                const copyText = async (text) => {
                  if (navigator.clipboard?.writeText) {
                    await navigator.clipboard.writeText(text);
                  } else {
                    const ta = document.createElement('textarea');
                    ta.value = text;
                    ta.setAttribute('readonly', '');
                    ta.style.position = 'fixed';
                    ta.style.opacity = '0';
                    document.body.appendChild(ta);
                    ta.select();
                    document.execCommand('copy');
                    ta.remove();
                  }
                };
                const flashMsg = (msg) => {
                  setGuestShareFeedback(msg);
                  setTimeout(() => setGuestShareFeedback((cur) => (cur === msg ? '' : cur)), 2200);
                };

                let activePath = guestShare?.enabled && guestShare?.path ? guestShare.path : '';
                if (!activePath) {
                  setGuestShareBusy(true);
                  try {
                    const res = await fetch('/api/public-guest-share', {
                      method: 'POST',
                      credentials: 'same-origin',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ slug, enabled: true }),
                    });
                    const data = await res.json().catch(() => ({}));
                    if (!res.ok || !data?.ok || !data?.guestShare?.path) {
                      throw new Error(data?.error || 'Could not create family link.');
                    }
                    setGuestShare(data.guestShare);
                    activePath = data.guestShare.path;
                  } catch (err) {
                    flashMsg(err?.message || 'Could not create family link.');
                    setGuestShareBusy(false);
                    return;
                  }
                  setGuestShareBusy(false);
                }

                const shareUrl = `${origin}${activePath}`;
                const title = folderLabel ? `${folderLabel} — StarShots` : 'StarShots Photo Gallery';
                if (canNativeShare) {
                  try {
                    await navigator.share({
                      title,
                      text: 'View our photo highlights & gallery:',
                      url: shareUrl,
                    });
                    return;
                  } catch (err) {
                    if (err && err.name === 'AbortError') return;
                  }
                }
                try {
                  await copyText(shareUrl);
                  flashMsg('Family Link Copied');
                } catch {
                  flashMsg('Family link ready');
                }
              }}
            >
              <span className="public-family-share-icon" aria-hidden="true">
                <IconShare />
              </span>
              <span className="public-family-share-copy">
                <span className="public-family-share-title">
                  {guestShareBusy
                    ? 'Preparing link…'
                    : (guestShareFeedback || 'Share with Family & Friends')}
                </span>
                <span className="public-family-share-sub">
                  Read-only gallery · no invoice or pricing
                </span>
              </span>
              <span className="public-family-share-cta">
                {guestShareBusy ? 'WAIT' : 'SHARE'}
              </span>
            </button>
          </div>
        ) : null}
        {(!payload?.unlockedViaVault || ((hasAnyDeliveryLink || coverHighlight || peekHighlights.length > 0) && guestShare?.enabled && guestShare?.path)) ? (
          <div className="public-utility-footer">
            <div className="public-utility-links">
              <button
                type="button"
                className="public-utility-link public-pwd-trigger is-security"
                onClick={() => {
                  const hasGuestLink = Boolean(
                    (hasAnyDeliveryLink || coverHighlight || peekHighlights.length > 0)
                    && guestShare?.enabled
                    && guestShare?.path,
                  );
                  setPwdCurrent('');
                  setPwdNext('');
                  setPwdConfirm('');
                  setPwdShow(false);
                  setPwdError('');
                  setPwdSuccess('');
                  setPrivacyView(hasGuestLink ? 'overview' : 'key');
                  setPwdModalOpen(true);
                }}
              >
                <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <rect x="4" y="11" width="16" height="9" rx="2.2" stroke="currentColor" strokeWidth="1.9" />
                  <path d="M8 11V8a4 4 0 1 1 8 0v3" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
                </svg>
                <span>
                  {(hasAnyDeliveryLink || coverHighlight || peekHighlights.length > 0) && guestShare?.enabled && guestShare?.path
                    ? 'Privacy & Access'
                    : (passwordSetByClient ? 'Change Private Access Key' : 'Change Access Key')}
                </span>
              </button>
            </div>
            {pwdSuccess ? <span className="public-pwd-toast" role="status">{pwdSuccess}</span> : null}
          </div>
        ) : null}
        <p className="public-delivery-signoff">With Love, StarShots ID</p>
      </section>

      {pwdModalOpen ? (
        <div
          className="public-pwd-overlay"
          role="dialog"
          aria-modal="true"
          aria-label={privacyView === 'overview' ? 'Privacy & Access' : 'Change Access Key'}
          onClick={() => { if (!pwdBusy && !guestShareBusy) setPwdModalOpen(false); }}
        >
          {privacyView === 'overview' ? (
            <div className="public-pwd-card" onClick={(e) => e.stopPropagation()}>
              <div className="public-pwd-head">
                <h3>Privacy &amp; Access</h3>
                <button
                  type="button"
                  className="public-pwd-close"
                  disabled={guestShareBusy}
                  onClick={() => setPwdModalOpen(false)}
                  aria-label="Close"
                >
                  <IconClose />
                </button>
              </div>
              {payload?.unlockedViaVault ? (
                <div className="public-privacy-section">
                  <div className="public-privacy-info">
                    <strong>Personal Vault Access</strong>
                    <span>Your access key is managed in your Personal Vault.</span>
                  </div>
                  {payload?.vaultPath ? (
                    <div className="public-privacy-actions">
                      <a
                        className="public-pwd-btn is-ghost"
                        href={payload.vaultPath}
                      >
                        Open Vault
                      </a>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="public-privacy-section">
                  <div className="public-privacy-info">
                    <strong>Private Access Key</strong>
                    <span>Change the passcode used to unlock this full gallery.</span>
                  </div>
                  <div className="public-privacy-actions">
                    <button
                      type="button"
                      className="public-pwd-btn is-danger"
                      onClick={() => setPrivacyView('key')}
                    >
                      Change Access Key
                    </button>
                  </div>
                </div>
              )}
              {guestShare?.enabled && guestShare?.path ? (
                <div className="public-privacy-section">
                  <div className="public-privacy-info">
                    <strong>Family &amp; Friends Link</strong>
                    <span>
                      Anyone with this link can view highlights &amp; photos without seeing your invoice. Generating a new link immediately turns off the old one.
                    </span>
                  </div>
                  <div className="public-privacy-actions">
                    <button
                      type="button"
                      className="public-pwd-btn is-ghost"
                      disabled={guestShareBusy}
                      onClick={async () => {
                        if (guestShareBusy) return;
                        setGuestShareBusy(true);
                        try {
                          const res = await fetch('/api/public-guest-share', {
                            method: 'POST',
                            credentials: 'same-origin',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ slug, regenerate: true, enabled: true }),
                          });
                          const data = await res.json().catch(() => ({}));
                          if (!res.ok || !data?.ok) throw new Error(data?.error || 'Reset failed.');
                          setGuestShare(data.guestShare || { enabled: false, code: '', path: '' });
                          setGuestShareFeedback('New link generated');
                          setTimeout(() => setGuestShareFeedback((cur) => (cur === 'New link generated' ? '' : cur)), 2200);
                          setPwdModalOpen(false);
                        } catch (err) {
                          setGuestShareFeedback(err?.message || 'Could not reset link.');
                          setTimeout(() => setGuestShareFeedback(''), 2200);
                        } finally {
                          setGuestShareBusy(false);
                        }
                      }}
                    >
                      {guestShareBusy ? 'Updating…' : 'New Link'}
                    </button>
                    <button
                      type="button"
                      className="public-pwd-btn is-danger"
                      disabled={guestShareBusy}
                      onClick={async () => {
                        if (guestShareBusy) return;
                        setGuestShareBusy(true);
                        try {
                          const res = await fetch('/api/public-guest-share', {
                            method: 'POST',
                            credentials: 'same-origin',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ slug, enabled: false }),
                          });
                          const data = await res.json().catch(() => ({}));
                          if (!res.ok || !data?.ok) throw new Error(data?.error || 'Disable failed.');
                          setGuestShare({ enabled: false, code: '', path: '' });
                          setGuestShareFeedback('Family link turned off');
                          setTimeout(() => setGuestShareFeedback((cur) => (cur === 'Family link turned off' ? '' : cur)), 2200);
                          setPwdModalOpen(false);
                        } catch (err) {
                          setGuestShareFeedback(err?.message || 'Could not turn off link.');
                          setTimeout(() => setGuestShareFeedback(''), 2200);
                        } finally {
                          setGuestShareBusy(false);
                        }
                      }}
                    >
                      Turn Off
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : (
            <form
              className="public-pwd-card"
              onClick={(e) => e.stopPropagation()}
              onSubmit={async (e) => {
                e.preventDefault();
                if (pwdBusy) return;
                const cur = pwdCurrent.trim();
                const next = pwdNext.trim();
                const conf = pwdConfirm.trim();
                if (!cur) {
                  setPwdError('Enter your current access key.');
                  return;
                }
                if (next.length < 6) {
                  setPwdError('New access key must be at least 6 characters.');
                  return;
                }
                if (next.length > 72) {
                  setPwdError('Use 72 characters or fewer.');
                  return;
                }
                if (next !== conf) {
                  setPwdError('New access keys do not match.');
                  return;
                }
                if (next === cur) {
                  setPwdError('Choose a different access key from your current one.');
                  return;
                }
                setPwdBusy(true);
                setPwdError('');
                try {
                  const res = await fetch('/api/public-password-change', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ slug, currentPassword: cur, newPassword: next }),
                  });
                  const data = await res.json().catch(() => ({}));
                  if (!res.ok || !data?.ok) {
                    throw new Error(data?.error || 'Could not update access key.');
                  }
                  setPasswordSetByClient(true);
                  setPwdModalOpen(false);
                  setPwdSuccess('Access key updated');
                  setTimeout(() => setPwdSuccess((val) => (val === 'Access key updated' ? '' : val)), 3000);
                } catch (err) {
                  setPwdError(err?.message || 'Could not update access key.');
                } finally {
                  setPwdBusy(false);
                }
              }}
            >
              <div className="public-pwd-head">
                <h3>Change Access Key</h3>
                <button
                  type="button"
                  className="public-pwd-close"
                  disabled={pwdBusy}
                  onClick={() => setPwdModalOpen(false)}
                  aria-label="Close"
                >
                  <IconClose />
                </button>
              </div>
              <p className="public-pwd-copy">
                Set your own private access key (min. 6 characters). Other signed-in devices will be signed out automatically.
              </p>
              <label className="public-pwd-field">
                <span>Current Access Key</span>
                <input
                  type={pwdShow ? 'text' : 'password'}
                  value={pwdCurrent}
                  onChange={(e) => setPwdCurrent(e.target.value)}
                  autoComplete="current-password"
                  autoFocus
                  disabled={pwdBusy}
                />
              </label>
              <label className="public-pwd-field">
                <span>New Access Key</span>
                <input
                  type={pwdShow ? 'text' : 'password'}
                  value={pwdNext}
                  onChange={(e) => setPwdNext(e.target.value)}
                  autoComplete="new-password"
                  placeholder="At least 6 characters"
                  disabled={pwdBusy}
                />
              </label>
              <label className="public-pwd-field">
                <span>Confirm New Access Key</span>
                <input
                  type={pwdShow ? 'text' : 'password'}
                  value={pwdConfirm}
                  onChange={(e) => setPwdConfirm(e.target.value)}
                  autoComplete="new-password"
                  disabled={pwdBusy}
                />
              </label>
              <label className="public-pwd-toggle">
                <input
                  type="checkbox"
                  checked={pwdShow}
                  onChange={(e) => setPwdShow(e.target.checked)}
                  disabled={pwdBusy}
                />
                <span>Show access keys</span>
              </label>
              {pwdError ? <p className="public-pwd-error" role="alert">{pwdError}</p> : null}
              <div className="public-pwd-actions">
                <button
                  type="button"
                  className="public-pwd-btn is-ghost"
                  disabled={pwdBusy}
                  onClick={() => {
                    if ((hasAnyDeliveryLink || coverHighlight || peekHighlights.length > 0) && guestShare?.enabled && guestShare?.path) {
                      setPrivacyView('overview');
                    } else {
                      setPwdModalOpen(false);
                    }
                  }}
                >
                  {(hasAnyDeliveryLink || coverHighlight || peekHighlights.length > 0) && guestShare?.enabled && guestShare?.path ? 'Back' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  className="public-pwd-btn is-primary"
                  disabled={pwdBusy}
                >
                  {pwdBusy ? 'Saving…' : 'Save Access Key'}
                </button>
              </div>
            </form>
          )}
        </div>
      ) : null}

      {invoiceOpen ? (
        <div className="public-invoice-viewer" role="dialog" aria-modal="true" aria-label="Invoice preview">
          {(paidDirectView || gateDeciding) && !fullScreenPreviewOpen ? (
            // Direct-open / deciding loading state. For invoices that skip
            // the gate (paid or deposit-received) and for deposit invoices
            // still being classified (gateDeciding), we show a small status
            // note (and a Close affordance) instead of the gate while the
            // invoice fetches/renders. The full viewer opens automatically
            // once ready; any fetch error surfaces here only after the
            // request resolves.
            <div className="public-invoice-viewer-card">
              <header className="public-invoice-viewer-toolbar desktop-only-header">
                <button
                  type="button"
                  className="public-invoice-close-btn"
                  onClick={() => setInvoiceOpen(false)}
                  aria-label="Close"
                >
                  <IconClose />
                </button>
                <strong>{invoiceDocTitle}</strong>
              </header>
              <header className="public-invoice-viewer-header-mobile mobile-only-header">
                <button
                  type="button"
                  className="public-invoice-close-btn"
                  onClick={() => setInvoiceOpen(false)}
                  aria-label="Close"
                >
                  <IconClose />
                </button>
                <strong>{invoiceDocTitle}</strong>
              </header>
              <div className="public-invoice-viewer-body">
                <p style={{ padding: '28px 4px', textAlign: 'center', opacity: 0.7 }}>
                  {invoiceStatus || 'Loading invoice…'}
                </p>
              </div>
            </div>
          ) : (
          <div className="public-invoice-viewer-card">
            {/* Desktop Toolbar (hidden on mobile) */}
            <header className="public-invoice-viewer-toolbar desktop-only-header">
                <button
                  type="button"
                  className="public-invoice-close-btn"
                  onClick={() => setInvoiceOpen(false)}
                  aria-label="Close"
                >
                  <IconClose />
                </button>
                <strong>{invoiceDocTitle}</strong>
              </header>

            {/* Mobile Header (hidden on desktop) */}
            <header className="public-invoice-viewer-header-mobile mobile-only-header">
                <button
                  type="button"
                  className="public-invoice-close-btn"
                  onClick={() => setInvoiceOpen(false)}
                  aria-label="Close"
                >
                  <IconClose />
                </button>
                <strong>{invoiceDocTitle}</strong>
              </header>

            {/* Scrollable Body container for mobile, standard flow for desktop */}
            <div className="public-invoice-viewer-body">
              {/* Invoice gate / trigger. The actual JPG opens in the black fullscreen viewer. */}
              <div className="public-invoice-mobile-preview-container public-invoice-gate">
                <button
                  type="button"
                  className="public-invoice-mobile-preview-trigger"
                  onClick={openFullInvoice}
                >
                  <div className="public-invoice-mobile-preview-thumbnail">
                    {invoiceImage ? (
                      <img src={invoiceImage} alt="Invoice Thumbnail" />
                    ) : (
                      <div className="thumbnail-placeholder">📄</div>
                    )}
                  </div>
                  <div className="public-invoice-mobile-preview-info">
                    <strong>Preview {invoiceDocTitle}</strong>
                    <span>Open to view, zoom, and pan the full sheet</span>
                  </div>
                  <div className="public-invoice-mobile-preview-arrow">
                    <IconEye />
                  </div>
                </button>

                {/* Mobile actions (payment method action and Download Invoice) */}
                <div className="public-invoice-mobile-actions">
                  {showPaymentPanel ? (
                    <button
                      type="button"
                      className="public-invoice-action public-invoice-action--primary"
                      onClick={handlePaymentAction}
                    >
                      <PaymentActionIcon />
                      <span>{paymentActionLabel}</span>
                    </button>
                  ) : null}

                  {invoiceImage ? (
                    <a
                      className="public-invoice-action public-invoice-action--small"
                      href={invoiceImage}
                      download={invoiceDownloadFileName}
                      onClick={() => track('invoice', 'invoice_download')}
                    >
                      <IconDownload />
                      <span>{invoiceSaveLabel}</span>
                    </a>
                  ) : null}
                </div>
              </div>

              {/* Payment Details (visible on both, scrolls naturally on mobile) */}
              {showPaymentPanel ? (
                <div className="public-pay" aria-label="Payment options">
                  <div className="public-pay-head">
                    <span className="public-pay-title">Payment</span>
                    <span className="public-pay-due">
                      <span className="public-pay-due-label">{paymentDue.label}</span>
                      <strong className="public-pay-due-amount">{rupiah(paymentDue.amount)}</strong>
                      {paymentDue.amount > 0 ? (
                        <button
                          type="button"
                          className={`public-pay-copy-amount${amountCopied ? ' is-copied' : ''}`}
                          onClick={() => {
                            track('payment_amount', 'payment_amount_copy');
                            copyPaymentAmount(paymentDue.amount);
                          }}
                        >
                          {amountCopied ? 'Copied' : 'Copy Amount'}
                        </button>
                      ) : null}
                    </span>
                  </div>
                  <div className="public-pay-switch" role="tablist" aria-label="Payment method">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={paymentMethod === 'bank'}
                      className={paymentMethod === 'bank' ? 'is-active' : ''}
                      onClick={() => setSelectedPaymentMethod('bank')}
                    >
                      Bank Transfer
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={paymentMethod === 'qr'}
                      className={paymentMethod === 'qr' ? 'is-active' : ''}
                      onClick={() => setSelectedPaymentMethod('qr')}
                    >
                      QRIS
                    </button>
                  </div>
                  <div className="public-pay-body">
                    {paymentMethod === 'qr' ? (
                      <img className="public-pay-qr" src={PAYMENT_QR_SRC} alt="Payment QR" />
                    ) : (
                      <dl className="public-pay-bank">
                        <div className="public-pay-bank-row"><dt>Bank</dt><dd>{BANK_DETAILS.bank}</dd></div>
                        <div className="public-pay-bank-row"><dt>Account No.</dt><dd>{BANK_DETAILS.accountNumber}</dd></div>
                        <div className="public-pay-bank-row"><dt>Account Name</dt><dd>{BANK_DETAILS.accountHolderLabel}</dd></div>
                      </dl>
                    )}
                  </div>
                  <p className="public-pay-note">
                    Kindly send your payment confirmation to StarShots via{' '}
                    <a href={`https://wa.me/${CONTACT.whatsapp}`} target="_blank" rel="noopener noreferrer">WhatsApp</a>
                    {' '}or{' '}
                    <a href={CONTACT.instagram} target="_blank" rel="noopener noreferrer">Instagram</a>
                    {' '}once the transfer has been completed.
                  </p>
                </div>
              ) : null}
            </div>
          </div>
          )}
          {invoice ? (
            <div className="invoice-export-host public-invoice-render-host" aria-hidden="true">
              <div ref={invoiceRenderRef}>
                <PublicInvoiceDocument invoice={invoice} />
              </div>
            </div>
          ) : null}
          
        </div>
      ) : null}

      <PublicPrintModal
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        slug={slug}
        photos={printPhotos}
        setPhotos={setPrintPhotos}
        printLimit={printLimit}
        submittedAt={printSubmittedAt}
        setSubmittedAt={setPrintSubmittedAt}
        extraPhotosUrl={extraPhotosWhatsAppUrl}
        extraRequestBusy={extraRequestBusy}
        extraRequestSent={extraRequestSent}
        onRequestExtraPhotos={notifyExtraPhotosRequest}
      />

      <HighlightLightbox
        open={highlightLightboxIndex >= 0}
        items={lightboxHighlights}
        index={Math.max(0, highlightLightboxIndex)}
        onIndexChange={setHighlightLightboxIndex}
        onClose={() => setHighlightLightboxIndex(-1)}
        folderLabel={folderLabel || displayClientName}
      />
      <DriveGalleryModal
        open={driveGalleryOpen}
        onClose={() => setDriveGalleryOpen(false)}
        photos={driveGalleryPhotos}
        videos={driveGalleryVideos}
        initialTab={driveGalleryInitialTab}
        folderLabel={folderLabel || displayClientName}
      />

      {/* Fullscreen Zoomable Invoice / Receipt Preview Modal */}
      {fullScreenPreviewOpen ? (
        <div className="public-invoice-fullscreen" role="dialog" aria-modal="true" aria-label={`Fullscreen ${invoiceDocTitle.toLowerCase()} preview`}>
          <header className="public-invoice-fullscreen-header">
            <strong className="public-invoice-fullscreen-title">{invoiceDocTitle}</strong>
            <div className="public-invoice-fullscreen-actions">
              {canNativeShare && invoiceImage ? (
                <button
                  type="button"
                  className="public-invoice-fullscreen-btn public-invoice-fullscreen-btn--ghost"
                  onClick={handleShareInvoice}
                  aria-label={`Share ${invoiceDocTitle}`}
                  title={`Share ${invoiceDocTitle}`}
                >
                  <IconShare />
                </button>
              ) : null}
              {invoiceImage ? (
                <a
                  className="public-invoice-fullscreen-btn public-invoice-fullscreen-btn--primary"
                  href={invoiceImage}
                  download={invoiceDownloadFileName}
                  aria-label={invoiceSaveLabel}
                  title={invoiceSaveLabel}
                  onClick={() => track('invoice', 'invoice_download')}
                >
                  <IconDownload />
                </a>
              ) : null}
              <button type="button" className="public-invoice-fullscreen-close" onClick={closeFullPreview} aria-label={`Close ${invoiceDocTitle.toLowerCase()} preview`}>
                <IconClose />
              </button>
            </div>
          </header>
          <div className="public-invoice-fullscreen-body" ref={previewContainerRef}>
            {invoiceImage ? (
              <img
                src={invoiceImage}
                alt={`${invoiceDocTitle} Preview`}
                ref={fullscreenImgRef}
                decoding="sync"
                onLoad={reclampTransform}
                className={`public-invoice-fullscreen-img${scale > 1 ? ' is-zoomed' : ''}`}
                style={{
                  '--scale': scale,
                  '--pan-x': `${pan.x}px`,
                  '--pan-y': `${pan.y}px`,
                }}
              />
            ) : (
              <p>{invoiceStatus || 'Rendering invoice...'}</p>
            )}
          </div>
          {scale > 1.05 ? (
            <button
              type="button"
              className="public-invoice-reset-zoom"
              onClick={() => {
                resetTransform();
                if (previewContainerRef.current) {
                  previewContainerRef.current.scrollTop = 0;
                  previewContainerRef.current.scrollLeft = 0;
                }
              }}
            >
              Reset zoom
            </button>
          ) : null}
        </div>
      ) : null}
    </main>
  );
}

function GalleryGate() {
  const slug = useMemo(() => deliverySlug(), []);
  const [payload, setPayload] = useState(null);
  // Safe public-facing metadata returned by the empty-password
  // probe (worker handleUnlock). Holds { title, clientName } so the
  // gate can render "Hello, <Title> <Client Name>" before the
  // visitor types the access key. Empty when the metadata could
  // not be loaded — the gate then falls back to a bare "Hello".
  const [gateInfo, setGateInfo] = useState(null);
  // checking = the one-shot admin-bypass / metadata probe is still
  // in flight. While true we render nothing so an authenticated
  // admin (cookie already set by /db) never sees the password gate
  // flash before the auto-unlock resolves. A public visitor's
  // probe returns gate metadata quickly and the gate then renders.
  const [checking, setChecking] = useState(true);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  // ---- Apple-style splash → form reveal stage ----
  // Mirrors the private PasswordGate so /g visitors see the same
  // calm two-stage entry. None of the unlock fetch / payload /
  // slug behavior is touched.
  const inputRef = useRef(null);
  const logoRef = useRef(null);
  const [revealed, setRevealed] = useState(false);
  const [isPageLoaded, setIsPageLoaded] = useState(false);
  const [isLogoLoaded, setIsLogoLoaded] = useState(false);

  const markSplashLogoReady = useCallback(() => {
    const logo = logoRef.current;
    if (!logo || typeof logo.decode !== 'function') {
      setIsLogoLoaded(true);
      return;
    }
    logo.decode()
      .catch(() => {})
      .finally(() => setIsLogoLoaded(true));
  }, []);

  useEffect(() => {
    if (logoRef.current && logoRef.current.complete) {
      if (logoRef.current.naturalWidth > 0) {
        markSplashLogoReady();
      } else {
        setIsLogoLoaded(true);
      }
    }
  }, [markSplashLogoReady]);

  useEffect(() => {
    if (document.readyState === 'complete') {
      setIsPageLoaded(true);
    } else {
      const handleLoad = () => setIsPageLoaded(true);
      window.addEventListener('load', handleLoad);
      return () => window.removeEventListener('load', handleLoad);
    }
  }, []);

  // Auto-continue to the password gate exactly after 1 logo bounce cycle (2.2s)
  // only after both the page layout is ready AND the high-res logo has downloaded.
  useEffect(() => {
    if (isPageLoaded && isLogoLoaded && !revealed) {
      const timer = setTimeout(() => {
        handleReveal();
      }, 3050);
      return () => clearTimeout(timer);
    }
  }, [isPageLoaded, isLogoLoaded, revealed]);

  // Splash choreography is driven purely by GPU-accelerated CSS keyframes in PasswordGate.css.

  // Keyboard skip for the intro splash. While the intro is still
  // showing (!revealed), pressing ANY key (Enter, Space, Escape, a
  // letter, etc.) dismisses it straight to the password gate — the
  // keyboard equivalent of the click/tap-to-skip already wired on
  // .gate-page. The listener is attached ONLY during the intro and
  // is torn down the instant the gate is revealed, so it never
  // intercepts keystrokes typed into the access-key input once the
  // gate is visible. (The input is hidden + non-focusable behind the
  // splash until reveal, so there is no input to type into while this
  // listener is live.)
  useEffect(() => {
    if (revealed) return undefined;
    const handleKeyDown = () => { handleReveal(); };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [revealed]);

  function handleReveal() {
    if (revealed) return;
    setRevealed(true);
    // Sync focus inside the user-gesture task (so iOS / Android can
    // raise the soft keyboard) plus a deferred re-focus after the
    // card's fade/scale transition completes (380 ms ≈ a hair after
    // the 0.5 s opacity transition lands).
    inputRef.current?.focus();
    setTimeout(() => { inputRef.current?.focus(); }, 380);
  }

  // A gallery session is fixed at unlock time and never slides forward.
  // The server remains authoritative; this timer clears already-rendered
  // client data, while focus/visibility checks catch expiry in background tabs.
  useEffect(() => {
    const expiresAt = Number(payload?.sessionExpiresAt || 0);
    if (!payload || !Number.isSafeInteger(expiresAt) || expiresAt <= 0) return undefined;

    let locked = false;
    let checkingSession = false;
    const channel = typeof BroadcastChannel !== 'undefined'
      ? new BroadcastChannel('ss-gallery-session')
      : null;

    const lockGallery = () => {
      if (locked) return;
      locked = true;
      setPayload(null);
      setPassword('');
      setStatus('Your session has expired. Please enter the access key again.');
      setChecking(false);
      try {
        localStorage.setItem('ss-gallery-session-expired', JSON.stringify({
          slug,
          at: Date.now(),
        }));
      } catch {}
      channel?.postMessage({ type: 'expired', slug });
    };

    const validateSession = async () => {
      if (locked || checkingSession) return;
      if (Date.now() >= expiresAt) {
        lockGallery();
        return;
      }
      checkingSession = true;
      try {
        const response = await fetch(
          `/api/gallery-session-check?slug=${encodeURIComponent(slug)}`,
          { method: 'GET', credentials: 'same-origin', cache: 'no-store' }
        );
        if (response.status === 401 || response.status === 403) {
          lockGallery();
          return;
        }
        if (response.ok) {
          const data = await response.json().catch(() => ({}));
          if (data?.ok && Number(data.sessionExpiresAt) !== expiresAt) {
            // Never extend the browser deadline from a revalidation response.
            if (Number(data.sessionExpiresAt) < expiresAt) {
              setPayload((current) => current
                ? { ...current, sessionExpiresAt: Number(data.sessionExpiresAt) }
                : current);
            }
          }
        }
      } catch {
        // A transient network issue must not log a client out prematurely.
        // Protected API requests still enforce the signed cookie server-side.
      } finally {
        checkingSession = false;
      }
    };

    const handleFocus = () => { void validateSession(); };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') void validateSession();
    };
    const handleStorage = (event) => {
      if (event.key !== 'ss-gallery-session-expired' || !event.newValue) return;
      try {
        const notice = JSON.parse(event.newValue);
        if (notice?.slug === slug) lockGallery();
      } catch {}
    };
    const handleBroadcast = (event) => {
      if (event.data?.type === 'expired' && event.data.slug === slug) lockGallery();
    };

    const timer = window.setTimeout(
      lockGallery,
      Math.max(0, expiresAt - Date.now())
    );
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('storage', handleStorage);
    channel?.addEventListener('message', handleBroadcast);
    void validateSession();

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('storage', handleStorage);
      channel?.removeEventListener('message', handleBroadcast);
      channel?.close();
    };
  }, [payload?.sessionExpiresAt, slug]);

  // Admin auto-unlock + public gate metadata probe.
  //
  // POSTs an empty-password unlock with credentials so the worker
  // can read the HttpOnly admin session cookie. The cookie is never
  // exposed to JS — only the server can verify it. The worker
  // responds in three shapes:
  //   - { ok: true, delivery, links }  -> admin bypass: jump to UI
  //   - { ok: false, gate: { title, clientName } }
  //         -> public visitor: render the gate with a personalised
  //            "Hello, <Title> <Client Name>" greeting
  //   - 4xx error                      -> render the bare gate
  //
  // Empty-password probes do not count toward the gallery 12/min
  // rate limit (see handleUnlock in _worker.js), so this single
  // mount-time call never burns a public visitor's password budget
  // and never writes a password_failed log.
  useEffect(() => {
    let alive = true;
    if (!slug) {
      setChecking(false);
      return undefined;
    }
    if (import.meta.env.DEV) {
      setChecking(false);
      return undefined;
    }
    fetch('/api/unlock', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug, password: '' }),
    })
      .then(async (response) => {
        if (!alive) return;
        if (!response.ok) return;
        const data = await response.json().catch(() => ({}));
        if (data?.ok) {
          setPayload(data);
          return;
        }
        const gate = data?.gate;
        if (gate && (gate.title || gate.clientName)) {
          setGateInfo({
            title: String(gate.title || '').trim(),
            clientName: String(gate.clientName || '').trim(),
          });
        }
      })
      .catch(() => {})
      .finally(() => { if (alive) setChecking(false); });
    return () => { alive = false; };
  }, [slug]);

  async function unlock(event) {
    event.preventDefault();
    const value = password.trim();
    if (!slug) {
      setStatus('Delivery link not found.');
      return;
    }
    if (!value) {
      setStatus('Access key required.');
      return;
    }

    setBusy(true);
    setStatus('Checking...');
    try {
      const response = await fetch('/api/unlock', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug, password: value }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || 'Wrong password.');
      setStatus('');
      setPayload(data);
    } catch (error) {
      if (import.meta.env.DEV) {
        setPayload({
          ok: true,
          delivery: { clientName: 'Client', title: 'Local preview delivery' },
          links: [
            { service: 'drive', label: 'Google Drive', url: 'https://drive.google.com/' },
            { service: 'dropbox', label: 'Dropbox', url: 'https://dropbox.com/' },
          ],
        });
        return;
      }
      setStatus(error.message || 'Wrong password.');
    } finally {
      setBusy(false);
    }
  }

  // Admin probe still in flight — instead of returning null (which
  // produced a brief blank /g flash for both admins and public
  // visitors after PR #56), render the normal gate shell with a
  // subtle "Opening..." status. The form is disabled until the
  // probe resolves so a public visitor doesn't accidentally submit
  // an empty unlock; once `checking` flips off, the probe has
  // either set `payload` (admin auto-unlock) or left it null
  // (public visitor — gate stays visible and editable).
  const honorific = String(gateInfo?.title || '').trim();
  const clientName = formatDeliveryGreetingName(gateInfo?.clientName || '');
  const greetingPrefix = clientName
    ? `Hello, ${honorific ? `${honorific} ` : ''}`
    : '';
  const greeting = clientName
    ? `${greetingPrefix}${clientName}`
    : 'Hello';
  const greetingHeadingRef = useGreetingAutoFit(greeting, !payload);

  if (payload) return <GalleryLinks payload={payload} />;

  const gateBusy = busy || checking;
  const gateStatus = checking ? 'Opening...' : status;
  const gateStatusClass = status && !checking ? 'error' : '';

  // Personalised greeting derived from the safe public metadata
  // returned by the empty-password probe. If the probe didn't
  // resolve (network error, missing record, dev mode) we fall
  // back to a bare "Hello" — never to the old "Private Delivery"
  // chrome.

  return (
    <main
      className={`gate-page ${revealed ? 'is-revealed' : 'is-splash'}`}
      onClick={handleReveal}
    >
      <GlobalBackground />

      {/* Stage 1: Cinematic 2-layer stacked splash (aperture symbol + wordmark). */}
      <div className="gate-splash" aria-hidden={revealed ? 'true' : undefined}>
        <div className={`gate-splash-lockup ${(isPageLoaded && isLogoLoaded) ? 'is-loaded' : ''}`}>
          <span className="gate-splash-aura" aria-hidden="true" />
          <div className="gate-splash-symbol-wrap">
            <picture>
              <source media="(prefers-color-scheme: dark)" srcSet="/logo-symbol-white.png" />
            <img
              ref={logoRef}
              className="gate-splash-symbol"
              src="/logo-symbol.png"
              alt="StarShots"
              width="512"
              height="512"
              decoding="async"
              fetchPriority="high"
              loading="eager"
              onLoad={markSplashLogoReady}
              onError={() => setIsLogoLoaded(true)}
            />
            </picture>
          </div>
          <picture className="gate-splash-wordmark-wrap">
            <source media="(prefers-color-scheme: dark)" srcSet="/logo-wordmark-white.png" />
            <img
              className="gate-splash-wordmark"
              src="/logo-wordmark.png"
              alt=""
              width="1024"
              height="128"
              decoding="async"
              fetchPriority="high"
              loading="eager"
            />
          </picture>
          <span className="gate-splash-sheen" aria-hidden="true" />
        </div>
      </div>

      {/* Stage 2: the actual access-key form. Identical inner
        * markup and behavior to the previous /g gate; only
        * stopPropagation on the form's onClick is added so a click
        * inside the card never re-triggers the page-level reveal. */}
      <form
        className="gate-card"
        onSubmit={unlock}
        onClick={(event) => event.stopPropagation()}
      >
        {/* Real white-on-transparent asset for dark mode (no filter). */}
        <picture>
          <source media="(prefers-color-scheme: dark)" srcSet="/logo-hero-white.png" />
          <img className="gate-logo" src="/logo-hero.png" alt="StarShots" />
        </picture>
        <h1 ref={greetingHeadingRef} className="client-delivery-greeting">
          <span className="client-delivery-greeting-text">
            {clientName ? (
              <>
                {'Hello, '}
                <span className="gate-greeting-name">{honorific ? `${honorific} ${clientName}` : clientName}</span>
              </>
            ) : greeting}
          </span>
        </h1>
        <label htmlFor="galleryPassword">Access key</label>
        <div className="gate-input">
          <input
            id="galleryPassword"
            ref={inputRef}
            type={showPassword ? 'text' : 'password'}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck="false"
            disabled={checking}
          />
          <button type="button" aria-label="Toggle password visibility" onClick={() => setShowPassword((value) => !value)}>
            {showPassword ? 'Hide' : 'Show'}
          </button>
        </div>
        <button className="gate-submit" type="submit" disabled={gateBusy}>
          {gateBusy ? 'Opening...' : 'Sign In'}
        </button>
        <p className={`gate-status ${gateStatusClass}`}>{gateStatus}</p>
      </form>
    </main>
  );
}

const GUEST_SERVICE_META = [
  { key: 'gd', fallback: 'Google Drive', icon: 'GD' },
  { key: 'db', fallback: 'Dropbox', icon: 'DB' },
  { key: 'wt', fallback: 'WeTransfer', icon: 'WT' },
];

function GuestGalleryView({ guestCode }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [payload, setPayload] = useState(null);
  const [lightboxIndex, setLightboxIndex] = useState(-1);
  const [driveGalleryPhotos, setDriveGalleryPhotos] = useState([]);
  const [driveGalleryVideos, setDriveGalleryVideos] = useState([]);
  const [driveGalleryLoading, setDriveGalleryLoading] = useState(true);
  const [driveGalleryOpen, setDriveGalleryOpen] = useState(false);
  const [driveGalleryInitialTab, setDriveGalleryInitialTab] = useState('photos');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    fetch(`/api/guest-gallery?code=${encodeURIComponent(guestCode)}`, {
      credentials: 'same-origin',
      cache: 'no-store',
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.ok) {
          throw new Error(data?.error || 'This shared gallery link is unavailable.');
        }
        return data;
      })
      .then((data) => {
        if (!active) return;
        setPayload(data);
      })
      .catch((err) => {
        if (!active) return;
        setError(err?.message || 'This shared gallery link is unavailable.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [guestCode]);

  const delivery = payload?.delivery || {};

  useEffect(() => {
    if (!delivery?.id || !guestCode) {
      setDriveGalleryPhotos([]);
      setDriveGalleryVideos([]);
      setDriveGalleryLoading(false);
      return undefined;
    }
    let active = true;
    setDriveGalleryLoading(true);
    fetch(
      `/api/public-drive-gallery?deliveryId=${encodeURIComponent(delivery.id)}&guestCode=${encodeURIComponent(guestCode)}`,
      { credentials: 'same-origin' },
    )
      .then((res) => res.json())
      .then((data) => {
        if (!active || !data?.ok) return;
        setDriveGalleryPhotos(Array.isArray(data.photos) ? data.photos : []);
        setDriveGalleryVideos(Array.isArray(data.videos) ? data.videos : []);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setDriveGalleryLoading(false);
      });
    return () => { active = false; };
  }, [delivery?.id, guestCode]);

  const folderLabel = String(delivery.folderName || '').trim();
  const displayClientName = formatDeliveryGreetingName(delivery.clientName);
  const titleText = folderLabel || (displayClientName ? `${displayClientName}'s Gallery` : 'Photo Gallery');
  const heroHighlights = useMemo(
    () => shuffleArray(normalizeHeroHighlights(payload?.highlights || [])),
    [payload?.highlights],
  );
  const coverHighlight = null;
  const peekHighlights = heroHighlights;
  const lightboxHighlights = heroHighlights;
  const availableLinks = useMemo(() => {
    const incoming = Array.isArray(payload?.links) ? payload.links : [];
    return GUEST_SERVICE_META
      .map((meta) => {
        const found = incoming.find((item) => item?.service === meta.key);
        const url = found?.openUrl || found?.url || '';
        return url ? { ...meta, label: found?.label || meta.fallback, url } : null;
      })
      .filter(Boolean);
  }, [payload?.links]);

  if (loading) {
    return (
      <main className="public-delivery-page">
        <GlobalBackground />
        <section className="public-delivery-card public-guest-card" aria-busy="true">
          <header className="public-delivery-header">
            <picture>
              <source media="(prefers-color-scheme: dark)" srcSet="/logo-hero-white.png" />
              <img className="public-delivery-logo" src="/logo-hero.png" alt="StarShots" />
            </picture>
          </header>
          <p className="public-delivery-subcopy">Opening shared gallery…</p>
        </section>
      </main>
    );
  }

  if (error || !payload) {
    return (
      <main className="public-delivery-page">
        <GlobalBackground />
        <section className="public-delivery-card public-guest-card" role="status">
          <header className="public-delivery-header">
            <picture>
              <source media="(prefers-color-scheme: dark)" srcSet="/logo-hero-white.png" />
              <img className="public-delivery-logo" src="/logo-hero.png" alt="StarShots" />
            </picture>
          </header>
          <div className="public-delivery-divider" role="presentation" />
          <h1 className="public-delivery-greeting">Link Unavailable</h1>
          <p className="public-delivery-subcopy">{error || 'This shared gallery link has expired or been turned off.'}</p>
          <p className="public-delivery-signoff">With Love, StarShots ID</p>
        </section>
      </main>
    );
  }

  const isDone = Boolean(delivery.delivery_done || delivery.deliveryDone);
  const editorial = parseEditorialFolderTitle(titleText);

  return (
    <main className="public-delivery-page">
      <GlobalBackground />
      <section className="public-delivery-card public-guest-card" aria-label="Shared photo gallery">
        <header className="public-delivery-header">
          <picture>
            <source media="(prefers-color-scheme: dark)" srcSet="/logo-hero-white.png" />
            <img className="public-delivery-logo" src="/logo-hero.png" alt="StarShots" />
          </picture>
          <p className="public-guest-kicker">
            <span>Guest Gallery</span>
            {editorial.dateLabel ? (
              <>
                <span className="public-guest-kicker-sep" aria-hidden="true">·</span>
                <span>{editorial.dateLabel}</span>
              </>
            ) : null}
          </p>
        </header>
        <div className="public-delivery-divider" role="presentation" />

        <EditorialHeroShowcase
          items={lightboxHighlights}
          titleText={editorial.title || titleText}
          paused={lightboxIndex >= 0}
          onOpen={(idx) => setLightboxIndex(idx)}
        />

        <div className="public-guest-title-block">
          <h1 className="public-guest-title">{editorial.title || titleText}</h1>
          {editorial.subtitle ? (
            <p className="public-guest-subtitle">{editorial.subtitle}</p>
          ) : null}
        </div>

        {(driveGalleryPhotos.length > 0 || driveGalleryVideos.length > 0 || driveGalleryLoading || availableLinks.length > 0) ? (
          <>
            <p className="public-delivery-subcopy">View &amp; download the full gallery</p>
            <div className="public-delivery-list">
              {driveGalleryPhotos.length > 0 ? (
                <button
                  type="button"
                  className={`public-delivery-row is-active${isDone ? '' : ' is-preview'}`}
                  onClick={() => {
                    setDriveGalleryInitialTab('photos');
                    setDriveGalleryOpen(true);
                  }}
                >
                  <span className="public-delivery-icon" aria-hidden="true">✦</span>
                  <span className="public-delivery-name">
                    Full Photo Gallery · {driveGalleryPhotos.length} {driveGalleryPhotos.length === 1 ? 'Photo' : 'Photos'}
                  </span>
                  <span className="public-delivery-state">{isDone ? 'View' : 'PREVIEW'}</span>
                </button>
              ) : null}
              {driveGalleryVideos.length > 0 ? (
                <button
                  type="button"
                  className={`public-delivery-row is-active${isDone ? '' : ' is-preview'}`}
                  onClick={() => {
                    setDriveGalleryInitialTab('videos');
                    setDriveGalleryOpen(true);
                  }}
                >
                  <span className="public-delivery-icon" aria-hidden="true">▶</span>
                  <span className="public-delivery-name">
                    Event Videos · {driveGalleryVideos.length} {driveGalleryVideos.length === 1 ? 'Video' : 'Videos'}
                  </span>
                  <span className="public-delivery-state">{isDone ? 'Watch' : 'PREVIEW'}</span>
                </button>
              ) : null}
              {(driveGalleryPhotos.length === 0 && driveGalleryVideos.length === 0 && driveGalleryLoading) ? (
                <div className="public-delivery-row is-loading" aria-busy="true">
                  <span className="public-delivery-icon" aria-hidden="true">✦</span>
                  <span className="public-delivery-name">Full Photo Gallery</span>
                  <span className="public-delivery-state">Loading…</span>
                </div>
              ) : null}
              {((driveGalleryPhotos.length > 0 || driveGalleryVideos.length > 0 || driveGalleryLoading)
                ? availableLinks.filter((item) => item.key !== 'gd')
                : availableLinks
              ).map((item) => (
                <a
                  key={item.key}
                  className={`public-delivery-row is-active${isDone ? '' : ' is-preview'}`}
                  href={item.url}
                  rel="noopener"
                  target="_blank"
                >
                  <span className="public-delivery-icon" aria-hidden="true"><IconDeliveryService service={item.key} /></span>
                  <span className="public-delivery-name">{item.label}</span>
                  <span className="public-delivery-state">{isDone ? 'Open' : 'PREVIEW'}</span>
                </a>
              ))}
            </div>
          </>
        ) : !coverHighlight && !peekHighlights.length ? (
          <div className="public-delivery-preparing" role="status">
            <span className="public-delivery-preparing-dot" aria-hidden="true" />
            <strong className="public-delivery-preparing-title">Photos are being prepared…</strong>
            <p className="public-delivery-preparing-copy">
              Please check back soon once the gallery highlights are ready.
            </p>
          </div>
        ) : null}

        <p className="public-delivery-signoff">With Love, StarShots ID</p>
      </section>

      <HighlightLightbox
        open={lightboxIndex >= 0}
        items={lightboxHighlights}
        index={Math.max(0, lightboxIndex)}
        onIndexChange={setLightboxIndex}
        onClose={() => setLightboxIndex(-1)}
        folderLabel={titleText}
      />
      <DriveGalleryModal
        open={driveGalleryOpen}
        onClose={() => setDriveGalleryOpen(false)}
        photos={driveGalleryPhotos}
        videos={driveGalleryVideos}
        initialTab={driveGalleryInitialTab}
        folderLabel={titleText}
      />
    </main>
  );
}

function formatVaultEventDate(value = '') {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) {
    const dt = new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])));
    if (!Number.isNaN(dt.getTime())) {
      return new Intl.DateTimeFormat('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(dt);
    }
  }
  return raw;
}

function VaultGalleryView({ vaultCode }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [locked, setLocked] = useState(true);
  const [clientName, setClientName] = useState('');
  const [sessions, setSessions] = useState([]);
  const [passcode, setPasscode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [unlockError, setUnlockError] = useState('');
  const [pwdModalOpen, setPwdModalOpen] = useState(false);
  const [pwdCurrent, setPwdCurrent] = useState('');
  const [pwdNext, setPwdNext] = useState('');
  const [pwdConfirm, setPwdConfirm] = useState('');
  const [pwdShow, setPwdShow] = useState(false);
  const [pwdBusy, setPwdBusy] = useState(false);
  const [pwdError, setPwdError] = useState('');
  const [pwdSuccess, setPwdSuccess] = useState('');
  const [viewMode, setViewMode] = useState(() => {
    try {
      return window.localStorage.getItem('ss_vault_view_mode_v2') === 'grid' ? 'grid' : 'list';
    } catch {
      return 'list';
    }
  });
  const inputRef = useRef(null);

  function selectViewMode(mode) {
    const next = mode === 'grid' ? 'grid' : 'list';
    setViewMode(next);
    try { window.localStorage.setItem('ss_vault_view_mode_v2', next); } catch {}
  }

  useEffect(() => {
    document.title = 'Personal Vault — StarShots';
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setUnlockError('');
    fetch(`/api/vault?code=${encodeURIComponent(vaultCode)}`, {
      credentials: 'same-origin',
      cache: 'no-store',
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.ok) {
          throw new Error(data?.error || 'This personal vault link is unavailable.');
        }
        return data;
      })
      .then((data) => {
        if (!active) return;
        setClientName(String(data.clientName || 'Client').trim());
        setLocked(Boolean(data.locked));
        setSessions(Array.isArray(data.sessions) ? data.sessions : []);
      })
      .catch((err) => {
        if (!active) return;
        setError(err?.message || 'This personal vault link is unavailable.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [vaultCode]);

  useEffect(() => {
    if (!loading && !error && locked) {
      inputRef.current?.focus();
    }
  }, [loading, error, locked]);

  async function handleUnlock(event) {
    event.preventDefault();
    const trimmed = passcode.trim();
    if (!trimmed) {
      setUnlockError('Enter your vault passcode.');
      return;
    }
    setSubmitting(true);
    setUnlockError('');
    try {
      const res = await fetch('/api/vault-unlock', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: vaultCode, passcode: trimmed }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Incorrect passcode.');
      }
      setClientName(String(data.clientName || clientName || 'Client').trim());
      setSessions(Array.isArray(data.sessions) ? data.sessions : []);
      setLocked(false);
      setPasscode('');
    } catch (err) {
      setUnlockError(err?.message || 'Could not unlock vault.');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <main className="public-delivery-page">
        <GlobalBackground />
        <section className="public-delivery-card public-vault-card" aria-busy="true">
          <header className="public-delivery-header">
            <picture>
              <source media="(prefers-color-scheme: dark)" srcSet="/logo-hero-white.png" />
              <img className="public-delivery-logo" src="/logo-hero.png" alt="StarShots" />
            </picture>
            <span className="public-vault-badge">Personal Vault</span>
          </header>
          <p className="public-delivery-subcopy">Opening personal vault…</p>
        </section>
      </main>
    );
  }

  if (error) {
    return (
      <main className="public-delivery-page">
        <GlobalBackground />
        <section className="public-delivery-card public-vault-card" role="status">
          <header className="public-delivery-header">
            <picture>
              <source media="(prefers-color-scheme: dark)" srcSet="/logo-hero-white.png" />
              <img className="public-delivery-logo" src="/logo-hero.png" alt="StarShots" />
            </picture>
            <span className="public-vault-badge">Personal Vault</span>
          </header>
          <div className="public-delivery-divider" role="presentation" />
          <h1 className="public-delivery-greeting">Vault Unavailable</h1>
          <p className="public-delivery-subcopy">{error}</p>
          <p className="public-delivery-signoff">With Love, StarShots ID</p>
        </section>
      </main>
    );
  }

  if (locked) {
    return (
      <main className="public-delivery-page">
        <GlobalBackground />
        <section className="public-delivery-card public-vault-card is-locked" aria-label="Personal vault unlock">
          <header className="public-delivery-header">
            <picture>
              <source media="(prefers-color-scheme: dark)" srcSet="/logo-hero-white.png" />
              <img className="public-delivery-logo" src="/logo-hero.png" alt="StarShots" />
            </picture>
            <span className="public-vault-badge">Personal Vault</span>
          </header>
          <div className="public-delivery-divider" role="presentation" />
          <h1 className="public-delivery-greeting">{clientName || 'Personal Vault'}</h1>
          <form className="public-vault-form" onSubmit={handleUnlock}>
            <label htmlFor="vaultPasscode">Vault passcode</label>
            <div className="gate-input">
              <input
                id="vaultPasscode"
                ref={inputRef}
                type={showPasscode ? 'text' : 'password'}
                value={passcode}
                onChange={(event) => setPasscode(event.target.value)}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck="false"
                disabled={submitting}
              />
              <button
                type="button"
                aria-label="Toggle passcode visibility"
                onClick={() => setShowPasscode((value) => !value)}
              >
                {showPasscode ? 'Hide' : 'Show'}
              </button>
            </div>
            <button className="gate-submit" type="submit" disabled={submitting}>
              {submitting ? 'Unlocking…' : 'Unlock Vault'}
            </button>
            <p className={`gate-status${unlockError ? ' error' : ''}`}>{unlockError}</p>
          </form>
          <p className="public-delivery-signoff">With Love, StarShots ID</p>
        </section>
      </main>
    );
  }

  return (
    <main className="public-delivery-page">
      <GlobalBackground />
      <section className="public-delivery-card public-vault-card is-unlocked" aria-label="Personal photo vault">
        <header className="public-delivery-header">
          <picture>
            <source media="(prefers-color-scheme: dark)" srcSet="/logo-hero-white.png" />
            <img className="public-delivery-logo" src="/logo-hero.png" alt="StarShots" />
          </picture>
          <span className="public-vault-badge">Personal Vault</span>
        </header>
        <div className="public-delivery-divider" role="presentation" />
        <h1 className="public-delivery-greeting">{clientName || 'Your Photo Vault'}</h1>
        {sessions.length > 0 ? (
          <div className="public-vault-toolbar">
            <div className="public-vault-view-toggle" role="group" aria-label="Layout view">
              <button
                type="button"
                className={`public-vault-view-btn${viewMode === 'list' ? ' is-active' : ''}`}
                aria-pressed={viewMode === 'list'}
                onClick={() => selectViewMode('list')}
                title="List view"
              >
                <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M2.5 4h11M2.5 8h11M2.5 12h11" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                </svg>
                <span>List</span>
              </button>
              <button
                type="button"
                className={`public-vault-view-btn${viewMode === 'grid' ? ' is-active' : ''}`}
                aria-pressed={viewMode === 'grid'}
                onClick={() => selectViewMode('grid')}
                title="Grid view"
              >
                <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <rect x="2" y="2" width="5" height="5" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
                  <rect x="9" y="2" width="5" height="5" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
                  <rect x="2" y="9" width="5" height="5" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
                  <rect x="9" y="9" width="5" height="5" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
                </svg>
                <span>Grid</span>
              </button>
            </div>
          </div>
        ) : null}

        {sessions.length ? (
          <div className={`public-vault-grid${viewMode === 'list' ? ' is-list' : ''}`}>
            {sessions.map((session) => {
              const isDelivered = session.status === 'Delivered';
              const formattedDate = formatVaultEventDate(session.eventDate);
              const parsed = parseEditorialFolderTitle(session.folder);
              const displayTitle = parsed.title || session.folder;
              const cleanSubtitle = parsed.subtitle ? parsed.subtitle.replace(/^\s+|\s+$/g, '') : '';
              const metaLine = [cleanSubtitle, formattedDate].filter(Boolean).join(' · ');
              const inner = (
                <>
                  <div className="public-vault-cover">
                    {session.coverImageUrl ? (
                      <img
                        src={session.coverImageUrl}
                        alt={displayTitle}
                        style={{ objectPosition: `${session.coverFocalX ?? 50}% ${session.coverFocalY ?? 50}%` }}
                        loading="lazy"
                        decoding="async"
                      />
                    ) : (
                      <div className="public-vault-placeholder" aria-hidden="true">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                          <rect x="3" y="5" width="18" height="14" rx="2" />
                          <circle cx="9" cy="10" r="1.5" />
                          <path d="M21 15l-4.5-4.5L7 19" />
                        </svg>
                      </div>
                    )}
                    {!isDelivered ? (
                      <span className="public-vault-status is-progress">
                        {session.status}
                      </span>
                    ) : null}
                  </div>
                  <div className="public-vault-session-body">
                    <h2 className="public-vault-session-title">{displayTitle}</h2>
                    {metaLine ? (
                      <p className="public-vault-session-date">{metaLine}</p>
                    ) : null}
                    {!session.galleryPath ? (
                      <span className="public-vault-preparing-tag">Preparing Link</span>
                    ) : null}
                  </div>
                  {viewMode === 'list' ? (
                    !isDelivered ? (
                      <span className="public-vault-list-status is-progress">
                        {session.status}
                      </span>
                    ) : session.galleryPath ? (
                      <span className="public-vault-list-chevron" aria-hidden="true">
                        <svg viewBox="0 0 16 16" fill="none">
                          <path d="M6 3.5 10.5 8 6 12.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      </span>
                    ) : null
                  ) : null}
                </>
              );

              return session.galleryPath ? (
                <a
                  key={session.id}
                  className="public-vault-session is-clickable"
                  href={session.galleryPath}
                >
                  {inner}
                </a>
              ) : (
                <article key={session.id} className="public-vault-session is-disabled">
                  {inner}
                </article>
              );
            })}
          </div>
        ) : (
          <div className="public-delivery-preparing" role="status">
            <span className="public-delivery-preparing-dot" aria-hidden="true" />
            <strong className="public-delivery-preparing-title">No sessions yet</strong>
            <p className="public-delivery-preparing-copy">
              Your photo sessions will appear here as soon as they are ready.
            </p>
          </div>
        )}

        <div className="public-utility-footer">
          <div className="public-utility-links">
            <button
              type="button"
              className="public-utility-link public-pwd-trigger is-security"
              onClick={() => {
                setPwdCurrent('');
                setPwdNext('');
                setPwdConfirm('');
                setPwdShow(false);
                setPwdError('');
                setPwdSuccess('');
                setPwdModalOpen(true);
              }}
            >
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <rect x="4" y="11" width="16" height="9" rx="2.2" stroke="currentColor" strokeWidth="1.9" />
                <path d="M8 11V8a4 4 0 1 1 8 0v3" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
              </svg>
              <span>Change Passcode</span>
            </button>
          </div>
          {pwdSuccess ? <span className="public-pwd-toast" role="status">{pwdSuccess}</span> : null}
        </div>
        <p className="public-delivery-signoff">With Love, StarShots ID</p>
      </section>

      {pwdModalOpen ? (
        <div
          className="public-pwd-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Change Vault Passcode"
          onClick={() => { if (!pwdBusy) setPwdModalOpen(false); }}
        >
          <form
            className="public-pwd-card"
            onClick={(e) => e.stopPropagation()}
            onSubmit={async (e) => {
              e.preventDefault();
              if (pwdBusy) return;
              const cur = pwdCurrent.trim();
              const next = pwdNext.trim();
              const conf = pwdConfirm.trim();
              if (!cur) { setPwdError('Enter your current passcode.'); return; }
              if (next.length < 6) { setPwdError('New passcode must be at least 6 characters.'); return; }
              if (next.length > 72) { setPwdError('Use 72 characters or fewer.'); return; }
              if (next !== conf) { setPwdError('New passcodes do not match.'); return; }
              if (next === cur) { setPwdError('New passcode must be different from your current passcode.'); return; }
              setPwdBusy(true);
              setPwdError('');
              try {
                const res = await fetch('/api/vault-password-change', {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ code: vaultCode, currentPasscode: cur, newPasscode: next }),
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok || !data?.ok) throw new Error(data?.error || 'Could not update passcode.');
                setPwdModalOpen(false);
                setPwdCurrent('');
                setPwdNext('');
                setPwdConfirm('');
                setPwdSuccess('Vault passcode updated. Other devices were signed out.');
              } catch (err) {
                setPwdError(err?.message || 'Could not update passcode.');
              } finally {
                setPwdBusy(false);
              }
            }}
          >
            <div className="public-pwd-head">
              <h3>Change Passcode</h3>
              <button
                type="button"
                className="public-pwd-close"
                disabled={pwdBusy}
                onClick={() => setPwdModalOpen(false)}
                aria-label="Close"
              >
                <IconClose />
              </button>
            </div>
            <p className="public-pwd-copy">
              Set your own private vault passcode (min. 6 characters). Other signed-in devices will be signed out automatically.
            </p>
            <label className="public-pwd-field">
              <span>Current Passcode</span>
              <input
                type={pwdShow ? 'text' : 'password'}
                value={pwdCurrent}
                onChange={(e) => setPwdCurrent(e.target.value)}
                autoComplete="current-password"
                autoFocus
                disabled={pwdBusy}
              />
            </label>
            <label className="public-pwd-field">
              <span>New Passcode</span>
              <input
                type={pwdShow ? 'text' : 'password'}
                value={pwdNext}
                onChange={(e) => setPwdNext(e.target.value)}
                autoComplete="new-password"
                placeholder="At least 6 characters"
                disabled={pwdBusy}
              />
            </label>
            <label className="public-pwd-field">
              <span>Confirm New Passcode</span>
              <input
                type={pwdShow ? 'text' : 'password'}
                value={pwdConfirm}
                onChange={(e) => setPwdConfirm(e.target.value)}
                autoComplete="new-password"
                disabled={pwdBusy}
              />
            </label>
            <label className="public-pwd-toggle">
              <input
                type="checkbox"
                checked={pwdShow}
                onChange={(e) => setPwdShow(e.target.checked)}
                disabled={pwdBusy}
              />
              <span>Show passcodes</span>
            </label>
            {pwdError ? <p className="public-pwd-error" role="alert">{pwdError}</p> : null}
            <div className="public-pwd-actions">
              <button
                type="button"
                className="public-pwd-btn is-ghost"
                disabled={pwdBusy}
                onClick={() => setPwdModalOpen(false)}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="public-pwd-btn is-primary"
                disabled={pwdBusy}
              >
                {pwdBusy ? 'Saving…' : 'Save'}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </main>
  );
}

function GalleryEntry() {
  const vaultCode = useMemo(() => vaultCodeFromPath(), []);
  const guestCode = useMemo(() => guestShareCodeFromPath(), []);
  return (
    <>
      <SeasonalCelebration />
      {vaultCode ? (
        <VaultGalleryView vaultCode={vaultCode} />
      ) : guestCode ? (
        <GuestGalleryView guestCode={guestCode} />
      ) : (
        <GalleryGate />
      )}
    </>
  );
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <GalleryEntry />
  </React.StrictMode>,
);
