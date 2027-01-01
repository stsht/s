import React, { useEffect, useRef, useState } from 'react';

/**
 * ============================================================================
 * StarShots Temporary Seasonal / Occasion Celebration Overlay (Single File)
 * ============================================================================
 * How to turn OFF:
 *   Set `ACTIVE_OCCASION = null` (or let `endDate` pass — it auto-disables).
 *
 * How to reuse for future occasions:
 *   1. Switch `ACTIVE_OCCASION` to `'cny'`, `'eid'`, `'christmas'`, or add a
 *      new preset in `OCCASION_PRESETS` below.
 *   2. Update `label` & `endDate` (YYYY-MM-DD, inclusive, local WIB date).
 *   3. Preview anytime on any client gallery URL by adding `?celebrate=1`
 *      (or `?celebrate=cny` to preview a specific preset).
 * ============================================================================
 */
export const ACTIVE_OCCASION = 'new_year_2027';

export const OCCASION_PRESETS = {
  new_year_2027: {
    id: 'new_year_2027',
    label: 'Happy New Year 2027',
    effect: 'fireworks',
    durationMs: 3400,
    endDate: '2027-01-07',
    accent: '#B88A2E',
    colors: ['#C59B3B', '#B07D2B', '#D98A3C', '#D4746A', '#3A3A3C'],
  },
  cny: {
    id: 'cny',
    label: 'Happy Lunar New Year',
    effect: 'fireworks',
    durationMs: 3400,
    endDate: '2027-02-20',
    accent: '#B9382C',
    colors: ['#C93B3B', '#C59B3B', '#DF5E40', '#B07D2B', '#9E2A2B'],
  },
  eid: {
    id: 'eid',
    label: 'Eid Mubarak',
    effect: 'sparkles',
    durationMs: 3400,
    endDate: '2027-03-20',
    accent: '#2D6A4F',
    colors: ['#2D6A4F', '#C59B3B', '#40916C', '#C8A86B', '#1B4332'],
  },
  christmas: {
    id: 'christmas',
    label: 'Merry Christmas',
    effect: 'snow',
    durationMs: 3400,
    endDate: '2027-12-28',
    accent: '#7A8B99',
    colors: ['#8FA3B5', '#B0C4D4', '#C59B3B', '#6D8294', '#A8B8C6'],
  },
};

const STORAGE_PREFIX = 'starshots:occasion:';

function getLocalDateIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function resolveOccasion() {
  if (typeof window === 'undefined') return null;

  // Allow explicit preview override via ?celebrate=1 or ?celebrate=<presetId>
  try {
    const params = new URLSearchParams(window.location.search);
    const preview = params.get('celebrate');
    if (preview) {
      if (preview === '1' || preview === 'true') {
        const key = ACTIVE_OCCASION || 'new_year_2027';
        return { preset: OCCASION_PRESETS[key] || null, forced: true };
      }
      if (OCCASION_PRESETS[preview]) {
        return { preset: OCCASION_PRESETS[preview], forced: true };
      }
    }
  } catch {
    // Ignore malformed URLSearchParams
  }

  if (!ACTIVE_OCCASION) return null;
  const preset = OCCASION_PRESETS[ACTIVE_OCCASION];
  if (!preset) return null;

  // Auto-expire cleanly after preset.endDate (inclusive)
  if (preset.endDate && getLocalDateIso() > preset.endDate) {
    return null;
  }

  // Play at most once per browser session so repeat visits stay calm
  try {
    if (window.sessionStorage.getItem(`${STORAGE_PREFIX}${preset.id}`) === '1') {
      return null;
    }
  } catch {
    // Private browsing or blocked storage — still allow once
  }

  return { preset, forced: false };
}

function createFireworkBurst(x, y, colors, count = 34) {
  const particles = [];
  for (let i = 0; i < count; i += 1) {
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.22;
    const speed = 1.6 + Math.random() * 3.8;
    particles.push({
      x,
      y,
      px: x,
      py: y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 0.35,
      size: 1.4 + Math.random() * 1.6,
      alpha: 1,
      decay: 0.013 + Math.random() * 0.011,
      color: colors[i % colors.length],
      twinkle: Math.random() * Math.PI * 2,
    });
  }
  return particles;
}

function createAmbientParticles(width, height, colors, mode, count = 48) {
  const particles = [];
  for (let i = 0; i < count; i += 1) {
    const isSnow = mode === 'snow';
    particles.push({
      x: Math.random() * width,
      y: isSnow ? Math.random() * height * 0.45 : height * (0.25 + Math.random() * 0.55),
      vx: (Math.random() - 0.5) * (isSnow ? 0.8 : 0.5),
      vy: isSnow ? 0.8 + Math.random() * 1.2 : -(0.5 + Math.random() * 1.1),
      size: isSnow ? 1.8 + Math.random() * 2.4 : 1.4 + Math.random() * 2.0,
      alpha: 0.25 + Math.random() * 0.65,
      phase: Math.random() * Math.PI * 2,
      color: colors[i % colors.length],
    });
  }
  return particles;
}

function SparkleIcon({ color }) {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <path
        d="M12 2L14.3 9.2L21.5 11.5L14.3 13.8L12 21L9.7 13.8L2.5 11.5L9.7 9.2L12 2Z"
        fill={color}
      />
    </svg>
  );
}

export function SeasonalCelebration() {
  const [resolved] = useState(() => resolveOccasion());
  const [mounted, setMounted] = useState(() => Boolean(resolved?.preset));
  const [entered, setEntered] = useState(false);
  const [fading, setFading] = useState(false);
  const canvasRef = useRef(null);

  const preset = resolved?.preset || null;
  const forced = Boolean(resolved?.forced);

  useEffect(() => {
    if (!preset || !mounted) return undefined;

    if (!forced) {
      try {
        window.sessionStorage.setItem(`${STORAGE_PREFIX}${preset.id}`, '1');
      } catch {
        // Ignore storage errors
      }
    }

    const enterRaf = window.requestAnimationFrame(() => setEntered(true));
    const durationMs = preset.durationMs || 3400;
    const fadeLeadMs = 700;
    const fadeTimer = window.setTimeout(() => setFading(true), Math.max(400, durationMs - fadeLeadMs));
    const doneTimer = window.setTimeout(() => setMounted(false), durationMs);

    const reducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const canvas = canvasRef.current;
    if (reducedMotion || !canvas) {
      return () => {
        window.cancelAnimationFrame(enterRaf);
      window.clearTimeout(fadeTimer);
        window.clearTimeout(doneTimer);
      };
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return () => {
        window.cancelAnimationFrame(enterRaf);
      window.clearTimeout(fadeTimer);
        window.clearTimeout(doneTimer);
      };
    }

    let width = window.innerWidth;
    let height = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize, { passive: true });

    const startTime = performance.now();
    let rafId = 0;

    let particles = [];
    const burstSchedule =
      preset.effect === 'fireworks'
        ? [
            { at: 60, rx: 0.24, ry: 0.24, count: 32, fired: false },
            { at: 320, rx: 0.76, ry: 0.21, count: 34, fired: false },
            { at: 680, rx: 0.5, ry: 0.17, count: 40, fired: false },
            { at: 1080, rx: 0.3, ry: 0.32, count: 28, fired: false },
            { at: 1420, rx: 0.72, ry: 0.3, count: 30, fired: false },
          ]
        : [];

    if (preset.effect !== 'fireworks') {
      particles = createAmbientParticles(width, height, preset.colors, preset.effect, 48);
    }

    const tick = (now) => {
      const elapsed = now - startTime;
      ctx.clearRect(0, 0, width, height);

      const globalFade =
        elapsed > durationMs - fadeLeadMs
          ? Math.max(0, 1 - (elapsed - (durationMs - fadeLeadMs)) / fadeLeadMs)
          : 1;

      if (preset.effect === 'fireworks') {
        for (const burst of burstSchedule) {
          if (!burst.fired && elapsed >= burst.at) {
            burst.fired = true;
            const bx = width * burst.rx + (Math.random() - 0.5) * 32;
            const by = Math.min(height * burst.ry, 260) + (Math.random() - 0.5) * 20;
            particles.push(...createFireworkBurst(bx, by, preset.colors, burst.count));
          }
        }

        const next = [];
        for (const p of particles) {
          p.px = p.x;
          p.py = p.y;
          p.vx *= 0.968;
          p.vy = p.vy * 0.968 + 0.042;
          p.x += p.vx;
          p.y += p.vy;
          p.alpha -= p.decay;
          p.twinkle += 0.25;

          if (p.alpha <= 0.02) continue;
          const shimmer = 0.75 + 0.25 * Math.sin(p.twinkle);
          const a = Math.max(0, p.alpha * shimmer * globalFade);

          // Delicate trailing streak
          ctx.save();
          ctx.globalAlpha = a * 0.55;
          ctx.strokeStyle = p.color;
          ctx.lineWidth = p.size * 0.85;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(p.px, p.py);
          ctx.lineTo(p.x, p.y);
          ctx.stroke();

          // Crisp spark head
          ctx.globalAlpha = a;
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();

          next.push(p);
        }
        particles = next;
      } else {
        for (const p of particles) {
          p.phase += 0.04;
          p.x += p.vx + Math.sin(p.phase) * 0.25;
          p.y += p.vy;
          const a = Math.max(0, p.alpha * (0.65 + 0.35 * Math.sin(p.phase * 1.4)) * globalFade);
          ctx.save();
          ctx.globalAlpha = a;
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      if (elapsed < durationMs) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(enterRaf);
      window.clearTimeout(fadeTimer);
      window.clearTimeout(doneTimer);
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, [preset, forced, mounted]);

  if (!preset || !mounted) return null;

  return (
    <div
      aria-hidden="true"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        pointerEvents: 'none',
        overflow: 'hidden',
      }}
    >
      <canvas
        ref={canvasRef}
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          display: 'block',
        }}
      />
      <div
        style={{
          position: 'fixed',
          top: 'max(18px, env(safe-area-inset-top, 18px))',
          left: '50%',
          transform: !entered || fading
            ? 'translate(-50%, -6px) scale(0.98)'
            : 'translate(-50%, 0) scale(1)',
          opacity: !entered || fading ? 0 : 1,
          transition: 'opacity 650ms cubic-bezier(0.22, 1, 0.36, 1), transform 650ms cubic-bezier(0.22, 1, 0.36, 1)',
          display: 'inline-flex',
          alignItems: 'center',
          gap: '7px',
          padding: '7px 14px',
          borderRadius: '10px',
          background: 'rgba(255, 255, 255, 0.9)',
          backdropFilter: 'blur(14px)',
          WebkitBackdropFilter: 'blur(14px)',
          border: '1px solid rgba(197, 155, 59, 0.28)',
          boxShadow: '0 8px 24px rgba(29, 29, 31, 0.08)',
          color: '#1D1D1F',
          fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", sans-serif',
          fontSize: '12.5px',
          fontWeight: 500,
          letterSpacing: '0.02em',
          lineHeight: 1,
          whiteSpace: 'nowrap',
        }}
      >
        <SparkleIcon color={preset.accent} />
        <span>{preset.label}</span>
      </div>
    </div>
  );
}
