import React, { useEffect, useRef, useState } from 'react';
import { clampSliderValue, computeLrSliderTapValue } from '../../utils/webglPhotoEngine.js';

const DRAG_THRESHOLD_PX = 6;
const HOLD_THRESHOLD_MS = 220;
const FINE_MODE_VERTICAL_PX = 40;
const FINE_MODE_SCALE = 0.25;

export function LrSlider({
  label,
  value,
  min = -100,
  max = 100,
  step = 1,
  tapStep = 5,
  defaultValue = 0,
  formatValue,
  trackGradient,
  onChange,
  onInput,
  onCommit,
}) {
  const trackRef = useRef(null);
  const gestureRef = useRef(null);
  const holdTimerRef = useRef(null);
  const rafRef = useRef(0);
  const pendingValRef = useRef(null);
  const lastTapResetRef = useRef(0);
  const lastTrackTapRef = useRef({ at: 0, x: 0, y: 0, onThumb: false });
  const [dragging, setDragging] = useState(false);
  const [fineMode, setFineMode] = useState(false);
  const [draftValue, setDraftValue] = useState(null);

  const emitInput = onInput || onChange;
  const emitCommit = onCommit || onChange;

  const clearHoldTimer = () => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };

  const cancelPendingRaf = () => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    pendingValRef.current = null;
  };

  useEffect(() => () => {
    clearHoldTimer();
    cancelPendingRaf();
  }, []);

  const scheduleLiveInput = (nextVal) => {
    setDraftValue(nextVal);
    pendingValRef.current = nextVal;
    if (!rafRef.current) {
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = 0;
        const val = pendingValRef.current;
        pendingValRef.current = null;
        if (val !== null && emitInput) {
          emitInput(val);
        }
      });
    }
  };

  const valueFromDelta = (g, clientX, clientY) => {
    const width = g.rect?.width || 1;
    const dy = Math.abs(clientY - g.startY);
    const isFine = dy > FINE_MODE_VERTICAL_PX;
    if (isFine !== g.isFine) {
      // Re-anchor smoothly when entering/leaving fine mode so value never jumps
      g.anchorX = clientX;
      g.anchorValue = g.lastValue;
      g.isFine = isFine;
      setFineMode(isFine);
    }
    const dx = clientX - g.anchorX;
    const scale = isFine ? FINE_MODE_SCALE : 1;
    const deltaVal = (dx / width) * (max - min) * scale;
    return clampSliderValue(g.anchorValue + deltaVal, min, max, step);
  };

  const handlePointerDown = (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    const track = trackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;

    try {
      track.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer capture errors
    }

    const gesture = {
      pointerId: e.pointerId,
      startX,
      startY,
      anchorX: startX,
      anchorValue: value,
      rect,
      isScrubbing: false,
      isFine: false,
      startValue: value,
      lastValue: value,
    };
    gestureRef.current = gesture;

    clearHoldTimer();
    holdTimerRef.current = setTimeout(() => {
      if (gestureRef.current && gestureRef.current.pointerId === e.pointerId) {
        gestureRef.current.isScrubbing = true;
        gestureRef.current.anchorX = gestureRef.current.lastX ?? startX;
        gestureRef.current.anchorValue = gestureRef.current.startValue;
        setDragging(true);
      }
    }, HOLD_THRESHOLD_MS);
  };

  const handlePointerMove = (e) => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    g.lastX = e.clientX;
    const dist = Math.hypot(e.clientX - g.startX, e.clientY - g.startY);
    if (!g.isScrubbing && dist >= DRAG_THRESHOLD_PX) {
      clearHoldTimer();
      g.isScrubbing = true;
      g.anchorX = e.clientX;
      g.anchorValue = g.startValue;
      setDragging(true);
    }
    if (g.isScrubbing) {
      const nextVal = valueFromDelta(g, e.clientX, e.clientY);
      if (nextVal !== g.lastValue) {
        g.lastValue = nextVal;
        scheduleLiveInput(nextVal);
      }
    }
  };

  const finishGesture = (e, cancelled = false) => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    clearHoldTimer();
    cancelPendingRaf();
    gestureRef.current = null;
    setDragging(false);
    setFineMode(false);
    setDraftValue(null);

    try {
      trackRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }

    if (cancelled) {
      if (g.isScrubbing && onInput) {
        onInput(g.startValue);
      }
      return;
    }

    if (g.isScrubbing) {
      if (emitCommit && g.lastValue !== g.startValue) {
        emitCommit(g.lastValue);
      }
    } else {
      const now = Date.now();
      const rect = g.rect;
      const span = max - min || 1;
      const thumbX = rect.left + (((g.startValue - min) / span) * rect.width);
      const tappedThumb = Math.abs(e.clientX - thumbX) <= 18;
      const prevTap = lastTrackTapRef.current;
      const isThumbDoubleTap = (
        tappedThumb
        && prevTap.onThumb
        && prevTap.at > 0
        && (now - prevTap.at) < 320
        && Math.hypot(e.clientX - prevTap.x, e.clientY - prevTap.y) <= 24
      );
      if (isThumbDoubleTap) {
        lastTrackTapRef.current = { at: 0, x: 0, y: 0, onThumb: false };
        if (emitCommit) emitCommit(defaultValue);
      } else if (tappedThumb) {
        // First tap directly on the thumb dot: arm double-tap reset without nudging
        lastTrackTapRef.current = { at: now, x: e.clientX, y: e.clientY, onThumb: true };
      } else {
        // Rapid taps to the left or right of the thumb always step +/- tapStep and never reset
        lastTrackTapRef.current = { at: 0, x: 0, y: 0, onThumb: false };
        const tapRatio = rect.width > 0
          ? Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width))
          : 0.5;
        const next = computeLrSliderTapValue({
          currentValue: g.startValue,
          tapRatio,
          min,
          max,
          step,
          tapStep,
        });
        if (emitCommit) emitCommit(next);
      }
    }
  };

  const handleHeaderTap = () => {
    const now = Date.now();
    if (now - lastTapResetRef.current < 320) {
      lastTapResetRef.current = 0;
      if (emitCommit) emitCommit(defaultValue);
    } else {
      lastTapResetRef.current = now;
    }
  };

  const shownValue = draftValue !== null ? draftValue : value;
  const span = max - min || 1;
  const pct = Math.min(100, Math.max(0, ((shownValue - min) / span) * 100));
  const zeroPct = Math.min(100, Math.max(0, ((defaultValue - min) / span) * 100));
  const fillLeft = Math.min(pct, zeroPct);
  const fillWidth = Math.abs(pct - zeroPct);
  const isModified = Math.abs(shownValue - defaultValue) > 0.0001;

  const displayVal = formatValue
    ? formatValue(shownValue)
    : (shownValue > 0 ? `+${shownValue}` : `${shownValue}`);

  return (
    <div className={`edit-slider ${dragging ? 'is-dragging' : ''} ${fineMode ? 'is-fine' : ''} ${isModified ? 'is-modified' : ''}`}>
      <div
        className="edit-slider-head"
        onClick={handleHeaderTap}
        onDoubleClick={() => emitCommit && emitCommit(defaultValue)}
        title="Double-tap or double-click to reset to 0"
      >
        <span className="edit-slider-label">
          {label}
          {fineMode ? <span className="edit-slider-fine-tag">0.25×</span> : null}
        </span>
        <span className="edit-slider-value">{displayVal}</span>
      </div>
      <div
        ref={trackRef}
        className="edit-slider-track-hit"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={shownValue}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishGesture(e, false)}
        onPointerCancel={(e) => finishGesture(e, true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (emitCommit) emitCommit(clampSliderValue(shownValue + tapStep, min, max, step));
          } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
            e.preventDefault();
            if (emitCommit) emitCommit(clampSliderValue(shownValue - tapStep, min, max, step));
          } else if (e.key === '0' || e.key === 'Backspace') {
            e.preventDefault();
            if (emitCommit) emitCommit(defaultValue);
          }
        }}
      >
        <div
          className="edit-slider-rail"
          style={trackGradient ? { background: trackGradient } : undefined}
        >
          {!trackGradient ? (
            <div
              className="edit-slider-fill"
              style={{ left: `${fillLeft}%`, width: `${fillWidth}%` }}
            />
          ) : null}
          <div className="edit-slider-zero" style={{ left: `${zeroPct}%` }} />
          <div className="edit-slider-thumb" style={{ left: `${pct}%` }} />
        </div>
      </div>
    </div>
  );
}
