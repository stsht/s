import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_TONE_CURVE,
  TONE_CURVE_PRESETS,
  buildToneCurveLut,
  isToneCurveActive,
  normalizeToneCurvePoints,
} from '../../utils/webglPhotoEngine.js';

function pointsMatchPreset(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (Math.abs(a[i][0] - b[i][0]) > 1 || Math.abs(a[i][1] - b[i][1]) > 1) return false;
  }
  return true;
}

export function ToneCurveEditor({ points, onChange, onInput, onCommit }) {
  const [open, setOpen] = useState(false);
  const svgRef = useRef(null);
  const dragIdxRef = useRef(-1);
  const draftPtsRef = useRef(null);
  const rafRef = useRef(0);
  const pendingPtsRef = useRef(null);
  const lastTapRef = useRef({ idx: -1, time: 0 });
  const [draggingIdx, setDraggingIdx] = useState(-1);
  const [draftPoints, setDraftPoints] = useState(null);

  const emitInput = onInput || onChange;
  const emitCommit = onCommit || onChange;

  const cancelPendingRaf = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    pendingPtsRef.current = null;
  }, []);

  useEffect(() => () => cancelPendingRaf(), [cancelPendingRaf]);

  const scheduleLiveInput = useCallback((nextPts) => {
    draftPtsRef.current = nextPts;
    setDraftPoints(nextPts);
    pendingPtsRef.current = nextPts;
    if (!rafRef.current) {
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = 0;
        const pts = pendingPtsRef.current;
        pendingPtsRef.current = null;
        if (pts && emitInput) {
          emitInput(pts);
        }
      });
    }
  }, [emitInput]);

  const propNormPoints = useMemo(() => normalizeToneCurvePoints(points), [points]);
  const normPoints = draftPoints || propNormPoints;
  const active = useMemo(() => isToneCurveActive(normPoints), [normPoints]);

  const activePresetId = useMemo(() => {
    for (const preset of TONE_CURVE_PRESETS) {
      if (pointsMatchPreset(normPoints, preset.points)) return preset.id;
    }
    return '';
  }, [normPoints]);

  const curvePath = useMemo(() => {
    const lut = buildToneCurveLut(normPoints);
    const cmds = [];
    for (let x = 0; x <= 255; x += 3) {
      const y = 255 - lut[x];
      cmds.push(`${x === 0 ? 'M' : 'L'}${x},${y}`);
    }
    cmds.push(`L255,${255 - lut[255]}`);
    return cmds.join(' ');
  }, [normPoints]);

  const clientToCurveCoords = useCallback((clientX, clientY) => {
    const svg = svgRef.current;
    if (!svg) return [128, 128];
    const rect = svg.getBoundingClientRect();
    const rx = (clientX - rect.left) / Math.max(1, rect.width);
    const ry = (clientY - rect.top) / Math.max(1, rect.height);
    const x = Math.round(Math.min(255, Math.max(0, rx * 255)));
    const y = Math.round(Math.min(255, Math.max(0, (1 - ry) * 255)));
    return [x, y];
  }, []);

  const handleSvgPointerDown = useCallback((e) => {
    e.preventDefault();
    const [cx, cy] = clientToCurveCoords(e.clientX, e.clientY);
    const currentPts = draftPtsRef.current || propNormPoints;

    // Hit-test existing control points (generous 24-unit radius for touch)
    let hitIdx = -1;
    let bestDist = 24;
    for (let i = 0; i < currentPts.length; i += 1) {
      const dx = currentPts[i][0] - cx;
      const dy = currentPts[i][1] - cy;
      const dist = Math.hypot(dx, dy);
      if (dist < bestDist) {
        bestDist = dist;
        hitIdx = i;
      }
    }

    const now = Date.now();
    if (hitIdx > 0 && hitIdx < currentPts.length - 1) {
      // Double-tap/double-click interior point deletes it
      if (lastTapRef.current.idx === hitIdx && now - lastTapRef.current.time < 320) {
        lastTapRef.current = { idx: -1, time: 0 };
        const next = currentPts.filter((_, idx) => idx !== hitIdx);
        cancelPendingRaf();
        draftPtsRef.current = null;
        setDraftPoints(null);
        if (emitCommit) emitCommit(next);
        return;
      }
      lastTapRef.current = { idx: hitIdx, time: now };
    } else {
      lastTapRef.current = { idx: -1, time: 0 };
    }

    if (hitIdx >= 0) {
      dragIdxRef.current = hitIdx;
      draftPtsRef.current = currentPts;
      setDraggingIdx(hitIdx);
    } else {
      // Insert new point sorted by X (capped at 12 points for smooth control)
      if (currentPts.length >= 12) return;
      const clampedX = Math.min(252, Math.max(3, cx));
      const next = [...currentPts, [clampedX, cy]].sort((a, b) => a[0] - b[0]);
      const insertedIdx = next.findIndex((pt) => pt[0] === clampedX && pt[1] === cy);
      dragIdxRef.current = insertedIdx;
      setDraggingIdx(insertedIdx);
      scheduleLiveInput(next);
    }

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture unavailable
    }
  }, [clientToCurveCoords, propNormPoints, cancelPendingRaf, emitCommit, scheduleLiveInput]);

  const handleSvgPointerMove = useCallback((e) => {
    const idx = dragIdxRef.current;
    const currentPts = draftPtsRef.current || propNormPoints;
    if (idx < 0 || idx >= currentPts.length) return;
    e.preventDefault();
    const [cx, cy] = clientToCurveCoords(e.clientX, e.clientY);

    const next = currentPts.map((pt) => [pt[0], pt[1]]);
    if (idx === 0) {
      // Black point: keep x=0 (or allow slight horizontal crush up to neighbor - 6)
      const maxX = Math.max(0, next[1][0] - 6);
      next[0] = [cx < 10 ? 0 : Math.min(maxX, cx), cy];
    } else if (idx === next.length - 1) {
      // White point: keep x=255 (or allow slight horizontal pull down to neighbor + 6)
      const minX = Math.min(255, next[next.length - 2][0] + 6);
      next[idx] = [cx > 245 ? 255 : Math.max(minX, cx), cy];
    } else {
      const minX = next[idx - 1][0] + 4;
      const maxX = next[idx + 1][0] - 4;
      next[idx] = [Math.min(maxX, Math.max(minX, cx)), cy];
    }
    scheduleLiveInput(next);
  }, [clientToCurveCoords, propNormPoints, scheduleLiveInput]);

  const handleSvgPointerUp = useCallback((e) => {
    if (dragIdxRef.current >= 0) {
      dragIdxRef.current = -1;
      setDraggingIdx(-1);
      cancelPendingRaf();
      const finalPts = draftPtsRef.current;
      draftPtsRef.current = null;
      setDraftPoints(null);
      if (finalPts && emitCommit) {
        emitCommit(finalPts);
      }
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    }
  }, [cancelPendingRaf, emitCommit]);

  return (
    <div className="edit-curve-section">
      <div className="edit-curve-head">
        <button
          type="button"
          className="edit-curve-toggle"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
        >
          <span className="edit-curve-title">
            Tone Curve
            {active ? <span className="edit-curve-dot" aria-hidden="true" /> : null}
          </span>
          <span className="edit-curve-caret">{open ? '▾' : '▸'}</span>
        </button>
        {active ? (
          <button
            type="button"
            className="edit-curve-reset"
            onClick={() => emitCommit && emitCommit(DEFAULT_TONE_CURVE.map(([x, y]) => [x, y]))}
          >
            Reset
          </button>
        ) : null}
      </div>

      {open ? (
        <div className="edit-curve-body">
          <div className="edit-curve-presets" role="group" aria-label="Tone curve presets">
            {TONE_CURVE_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={`edit-curve-preset-btn ${activePresetId === preset.id ? 'is-active' : ''}`}
                onClick={() => emitCommit && emitCommit(preset.points.map(([x, y]) => [x, y]))}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="edit-curve-canvas-wrap">
            <svg
              ref={svgRef}
              className="edit-curve-svg"
              viewBox="0 0 255 255"
              onPointerDown={handleSvgPointerDown}
              onPointerMove={handleSvgPointerMove}
              onPointerUp={handleSvgPointerUp}
              onPointerCancel={handleSvgPointerUp}
            >
              {/* 4x4 Lightroom grid */}
              {[63.75, 127.5, 191.25].map((pos) => (
                <g key={pos}>
                  <line x1={pos} y1={0} x2={pos} y2={255} className="edit-curve-grid" />
                  <line x1={0} y1={pos} x2={255} y2={pos} className="edit-curve-grid" />
                </g>
              ))}
              {/* Linear diagonal reference */}
              <line x1={0} y1={255} x2={255} y2={0} className="edit-curve-diag" />
              {/* Spline curve */}
              <path d={curvePath} className="edit-curve-line" />
              {/* Draggable control points */}
              {normPoints.map(([x, y], idx) => (
                <circle
                  key={`${idx}-${x}`}
                  cx={x}
                  cy={255 - y}
                  r={draggingIdx === idx ? 7.5 : 5.5}
                  className={`edit-curve-pt ${draggingIdx === idx ? 'is-dragging' : ''}`}
                />
              ))}
            </svg>
          </div>
          <p className="edit-curve-hint">Tap curve to add point · Drag to shape · Double-tap point to remove</p>
        </div>
      ) : null}
    </div>
  );
}
