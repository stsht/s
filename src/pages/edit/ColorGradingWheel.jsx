import React, { useEffect, useRef, useState } from 'react';

const DOUBLE_TAP_MS = 320;
const DOUBLE_TAP_DIST_PX = 24;
const DRAG_THRESHOLD_PX = 4;

function polarFromPointer(clientX, clientY, rect) {
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const radius = Math.max(1, rect.width / 2 - 4);
  const dx = clientX - cx;
  const dy = clientY - cy;
  const dist = Math.hypot(dx, dy);
  const sat = Math.round(Math.min(100, (dist / radius) * 100));
  // 0° = Red at top (12 o'clock), matching CSS conic-gradient(from 0deg, ...)
  let deg = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
  if (deg < 0) deg += 360;
  const hue = sat === 0 ? 0 : Math.round(deg) % 360;
  return { h: hue, s: sat };
}

function pointFromHueSat(hue, sat) {
  const rad = ((Number(hue || 0) - 90) * Math.PI) / 180;
  const rPct = (Math.min(100, Math.max(0, Number(sat || 0))) / 100) * 46;
  return {
    xPct: 50 + Math.cos(rad) * rPct,
    yPct: 50 + Math.sin(rad) * rPct,
  };
}

export function ColorGradingWheel({
  label = 'Shadows',
  hue = 0,
  sat = 0,
  onInput,
  onCommit,
}) {
  const wheelRef = useRef(null);
  const gestureRef = useRef(null);
  const rafRef = useRef(0);
  const pendingRef = useRef(null);
  const lastTapRef = useRef({ at: 0, x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [draft, setDraft] = useState(null);

  const cancelPendingRaf = () => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    pendingRef.current = null;
  };

  useEffect(() => () => cancelPendingRaf(), []);

  const scheduleInput = (next) => {
    setDraft(next);
    pendingRef.current = next;
    if (!rafRef.current) {
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = 0;
        const val = pendingRef.current;
        pendingRef.current = null;
        if (val && onInput) onInput(val);
      });
    }
  };

  const handlePointerDown = (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    const el = wheelRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer capture errors
    }
    gestureRef.current = {
      pointerId: e.pointerId,
      rect,
      startX: e.clientX,
      startY: e.clientY,
      startVal: { h: hue, s: sat },
      lastVal: { h: hue, s: sat },
      moved: false,
    };
  };

  const handlePointerMove = (e) => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    const dist = Math.hypot(e.clientX - g.startX, e.clientY - g.startY);
    if (!g.moved && dist >= DRAG_THRESHOLD_PX) {
      g.moved = true;
      setDragging(true);
    }
    if (g.moved) {
      const next = polarFromPointer(e.clientX, e.clientY, g.rect);
      if (next.h !== g.lastVal.h || next.s !== g.lastVal.s) {
        g.lastVal = next;
        scheduleInput(next);
      }
    }
  };

  const finishGesture = (e, cancelled = false) => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    cancelPendingRaf();
    gestureRef.current = null;
    setDragging(false);
    setDraft(null);
    try {
      wheelRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }

    if (cancelled) {
      if (g.moved && onInput) onInput(g.startVal);
      return;
    }

    if (g.moved) {
      if (onCommit && (g.lastVal.h !== g.startVal.h || g.lastVal.s !== g.startVal.s)) {
        onCommit(g.lastVal);
      }
      return;
    }

    // Tap (no drag): detect double-tap to reset to 0, otherwise move dot to tapped point
    const now = Date.now();
    const prev = lastTapRef.current;
    const isDoubleTap = (
      prev.at > 0
      && (now - prev.at) < DOUBLE_TAP_MS
      && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) <= DOUBLE_TAP_DIST_PX
    );
    if (isDoubleTap) {
      lastTapRef.current = { at: 0, x: 0, y: 0 };
      if (onCommit) onCommit({ h: 0, s: 0 });
    } else {
      lastTapRef.current = { at: now, x: e.clientX, y: e.clientY };
      const next = polarFromPointer(e.clientX, e.clientY, g.rect);
      if (onCommit) onCommit(next);
    }
  };

  const shownHue = draft ? draft.h : hue;
  const shownSat = draft ? draft.s : sat;
  const pos = pointFromHueSat(shownHue, shownSat);
  const activeColor = shownSat > 0
    ? `hsl(${shownHue}deg, ${Math.min(100, 35 + shownSat * 0.65)}%, 56%)`
    : '#f4f4f5';

  return (
    <div className="edit-cg-wheel-wrap">
      <div
        ref={wheelRef}
        className={`edit-cg-wheel${dragging ? ' is-dragging' : ''}`}
        role="application"
        aria-label={`${label} color wheel (Hue ${shownHue}°, Saturation ${shownSat}, double-tap to reset)`}
        title="Drag to grade · Double-tap to reset"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishGesture(e, false)}
        onPointerCancel={(e) => finishGesture(e, true)}
        onDoubleClick={() => {
          if (onCommit) onCommit({ h: 0, s: 0 });
        }}
      >
        <div className="edit-cg-wheel-center" aria-hidden="true" />
        <div
          className="edit-cg-wheel-handle"
          style={{
            left: `${pos.xPct}%`,
            top: `${pos.yPct}%`,
            backgroundColor: activeColor,
          }}
          aria-hidden="true"
        />
      </div>
      <span className="edit-cg-wheel-hint">Drag wheel · Double-tap to reset</span>
    </div>
  );
}
