// WebGL real-time photo grading engine + pure state & LR slider helpers.
// Uses the exact same WebGL fragment shader for lightweight preview proxies
// and full-resolution JPEG Fine export (100% WYSIWYG, zero server cost).

export const HSL_CHANNELS = [
  { key: 'red', label: 'Red', swatch: '#ef4444', centerDeg: 0 },
  { key: 'orange', label: 'Orange', swatch: '#f97316', centerDeg: 30 },
  { key: 'yellow', label: 'Yellow', swatch: '#eab308', centerDeg: 60 },
  { key: 'green', label: 'Green', swatch: '#22c55e', centerDeg: 120 },
  { key: 'aqua', label: 'Aqua', swatch: '#06b6d4', centerDeg: 180 },
  { key: 'blue', label: 'Blue', swatch: '#3b82f6', centerDeg: 225 },
  { key: 'purple', label: 'Purple', swatch: '#a855f7', centerDeg: 275 },
  { key: 'magenta', label: 'Magenta', swatch: '#ec4899', centerDeg: 320 },
];

export const DEFAULT_TONE_CURVE = [
  [0, 0],
  [255, 255],
];

export const TONE_CURVE_PRESETS = [
  { id: 'linear', label: 'Linear', points: [[0, 0], [255, 255]] },
  { id: 'soft-s', label: 'Soft S', points: [[0, 0], [64, 54], [128, 128], [192, 202], [255, 255]] },
  { id: 'strong-s', label: 'Strong S', points: [[0, 0], [56, 38], [128, 128], [200, 218], [255, 255]] },
  { id: 'matte', label: 'Matte', points: [[0, 24], [52, 46], [128, 128], [200, 206], [255, 248]] },
  { id: 'bright', label: 'Bright', points: [[0, 0], [64, 78], [128, 146], [192, 206], [255, 255]] },
];

export const WB_PRESETS = [
  { id: 'as-shot', label: 'As Shot', temp: 0, tint: 0 },
  { id: 'daylight', label: 'Daylight', temp: 6, tint: 2 },
  { id: 'cloudy', label: 'Cloudy', temp: 16, tint: 4 },
  { id: 'tungsten', label: 'Tungsten', temp: -28, tint: 4 },
  { id: 'flash', label: 'Flash', temp: 10, tint: 3 },
];

/**
 * Exact closed-form inverse of the linear-light WebGL WB gain formula:
 *   wbGain = (1 + tWarm + 0.35*tTint, 1 - 0.55*tTint, 1 - tWarm + 0.35*tTint)
 * Given an sRGB 0..255 sample (r, g, b) that should appear neutral gray,
 * returns { temp, tint } in [-100, +100].
 */
export function solveWhiteBalanceFromRgb(r, g, b, strength = 1) {
  const rLin = Math.pow(Math.max(0.015, Math.min(1, Number(r) / 255)), 2.2);
  const gLin = Math.pow(Math.max(0.015, Math.min(1, Number(g) / 255)), 2.2);
  const bLin = Math.pow(Math.max(0.015, Math.min(1, Number(b) / 255)), 2.2);

  const gR = 1 / rLin;
  const gG = 1 / gLin;
  const gB = 1 / bLin;

  // Normalize gains so (0.55 * (gR + gB)/2 + 0.35 * gG) / 0.90 = 1
  const meanRB = (gR + gB) * 0.5;
  const denom = (0.55 * meanRB + 0.35 * gG) / 0.9;
  const scale = denom > 1e-6 ? 1 / denom : 1;

  const nR = gR * scale;
  const nG = gG * scale;
  const nB = gB * scale;

  const tWarm = ((nR - nB) * 0.5) * strength;
  const tTint = (((nR + nB) * 0.5 - nG) / 0.9) * strength;

  const temp = clampSliderValue(Math.round((tWarm / 0.24) * 100), -100, 100, 1);
  const tint = clampSliderValue(Math.round((tTint / 0.18) * 100), -100, 100, 1);
  return { temp, tint };
}

/**
 * Neutral-biased Gray-World Auto White Balance estimator.
 * Ignores clipped highlights, noisy deep shadows, and hyper-saturated pixels,
 * weighting near-neutral mid-to-bright tones with gentle damping (0.78).
 */
export function computeAutoWhiteBalanceFromPixels(rgbaBytes, width, height) {
  if (!rgbaBytes || !width || !height) return { temp: 0, tint: 0 };
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let weightSum = 0;

  const total = width * height;
  for (let i = 0; i < total; i += 1) {
    const off = i * 4;
    const r = rgbaBytes[off];
    const g = rgbaBytes[off + 1];
    const b = rgbaBytes[off + 2];
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    if (maxC > 246 || maxC < 32) continue;

    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    if (luma < 28) continue;

    const sat = (maxC - minC) / Math.max(1, maxC);
    if (sat > 0.55) continue;

    // Favor near-neutral, well-lit surfaces (dresses, walls, highlights)
    const neutralWeight = (1 - sat / 0.55) * (0.4 + 0.6 * (luma / 255));
    sumR += r * neutralWeight;
    sumG += g * neutralWeight;
    sumB += b * neutralWeight;
    weightSum += neutralWeight;
  }

  if (weightSum < 1) return { temp: 0, tint: 0 };
  return solveWhiteBalanceFromRgb(sumR / weightSum, sumG / weightSum, sumB / weightSum, 0.78);
}

export function computeAutoWhiteBalanceFromImage(img) {
  if (!img) return { temp: 0, tint: 0 };
  const w = img.naturalWidth || img.width || 0;
  const h = img.naturalHeight || img.height || 0;
  if (!w || !h) return { temp: 0, tint: 0 };

  const sampleEdge = 96;
  const scale = Math.min(1, sampleEdge / Math.max(w, h));
  const sw = Math.max(8, Math.round(w * scale));
  const sh = Math.max(8, Math.round(h * scale));

  const c = document.createElement('canvas');
  c.width = sw;
  c.height = sh;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, sw, sh);
  const data = ctx.getImageData(0, 0, sw, sh).data;
  return computeAutoWhiteBalanceFromPixels(data, sw, sh);
}

export function sampleImageWhiteBalanceAt(img, normX, normY) {
  if (!img) return null;
  const w = img.naturalWidth || img.width || 0;
  const h = img.naturalHeight || img.height || 0;
  if (!w || !h) return null;

  const cx = Math.min(w - 1, Math.max(0, Math.round(normX * (w - 1))));
  const cy = Math.min(h - 1, Math.max(0, Math.round(normY * (h - 1))));
  const radius = 2; // 5x5 average removes single-pixel chroma noise
  const sx = Math.max(0, cx - radius);
  const sy = Math.max(0, cy - radius);
  const sw = Math.min(w - sx, radius * 2 + 1);
  const sh = Math.min(h - sy, radius * 2 + 1);

  const c = document.createElement('canvas');
  c.width = sw;
  c.height = sh;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
  const data = ctx.getImageData(0, 0, sw, sh).data;

  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  const count = sw * sh;
  for (let i = 0; i < count; i += 1) {
    rSum += data[i * 4];
    gSum += data[i * 4 + 1];
    bSum += data[i * 4 + 2];
  }
  return solveWhiteBalanceFromRgb(rSum / count, gSum / count, bSum / count, 1);
}

function rgbToHslStats(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) * 0.5;
  const d = max - min;
  let h = 0;
  let s = 0;
  if (d > 1e-5) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { hDeg: h, sat: s, lum: l };
}

export function extractSkinStatsFromPixels(rgbaBytes, width, height) {
  if (!rgbaBytes || !width || !height) return null;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let wSum = 0;

  const total = width * height;
  for (let i = 0; i < total; i += 1) {
    const off = i * 4;
    const r = rgbaBytes[off];
    const g = rgbaBytes[off + 1];
    const b = rgbaBytes[off + 2];
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    if (luma < 42 || luma > 236) continue;

    const { hDeg, sat, lum } = rgbToHslStats(r, g, b);
    if (hDeg < 4 || hDeg > 50 || sat < 0.12 || sat > 0.68 || lum < 0.16 || lum > 0.90) continue;

    const hueW = 1 - Math.abs(hDeg - 24) / 28;
    const satW = 1 - Math.min(1, Math.abs(sat - 0.34) / 0.4);
    const w = Math.max(0.05, hueW * satW);
    sumR += r * w;
    sumG += g * w;
    sumB += b * w;
    wSum += w;
  }

  if (wSum < 1) return null;
  const avgR = sumR / wSum;
  const avgG = sumG / wSum;
  const avgB = sumB / wSum;
  const hsl = rgbToHslStats(avgR, avgG, avgB);
  return { r: avgR, g: avgG, b: avgB, ...hsl, source: 'auto' };
}

export function extractSkinStatsFromImage(img) {
  if (!img) return null;
  const w = img.naturalWidth || img.width || 0;
  const h = img.naturalHeight || img.height || 0;
  if (!w || !h) return null;

  const sampleEdge = 96;
  const scale = Math.min(1, sampleEdge / Math.max(w, h));
  const sw = Math.max(8, Math.round(w * scale));
  const sh = Math.max(8, Math.round(h * scale));

  const c = document.createElement('canvas');
  c.width = sw;
  c.height = sh;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, sw, sh);
  const data = ctx.getImageData(0, 0, sw, sh).data;
  return extractSkinStatsFromPixels(data, sw, sh);
}

export function sampleSkinStatsAt(img, normX, normY) {
  if (!img) return null;
  const w = img.naturalWidth || img.width || 0;
  const h = img.naturalHeight || img.height || 0;
  if (!w || !h) return null;

  const cx = Math.min(w - 1, Math.max(0, Math.round(normX * (w - 1))));
  const cy = Math.min(h - 1, Math.max(0, Math.round(normY * (h - 1))));
  const radius = 4;
  const sx = Math.max(0, cx - radius);
  const sy = Math.max(0, cy - radius);
  const sw = Math.min(w - sx, radius * 2 + 1);
  const sh = Math.min(h - sy, radius * 2 + 1);

  const c = document.createElement('canvas');
  c.width = sw;
  c.height = sh;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
  const data = ctx.getImageData(0, 0, sw, sh).data;

  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  const count = sw * sh;
  for (let i = 0; i < count; i += 1) {
    rSum += data[i * 4];
    gSum += data[i * 4 + 1];
    bSum += data[i * 4 + 2];
  }
  const avgR = rSum / count;
  const avgG = gSum / count;
  const avgB = bSum / count;
  const hsl = rgbToHslStats(avgR, avgG, avgB);
  return { r: avgR, g: avgG, b: avgB, ...hsl, source: 'sample' };
}

export function computeSkinMatchSettings(refStats, targetStats, baseSettings, mode = 'skin-only') {
  const next = cloneEditSettings(baseSettings);
  if (!refStats || !targetStats) return next;

  const dHue = refStats.hDeg - targetStats.hDeg;
  const dSat = refStats.sat - targetStats.sat;
  const dLum = refStats.lum - targetStats.lum;

  if (mode === 'hybrid') {
    const expShift = clampSliderValue(dLum * 2.2, -0.85, 0.85, 0.05);
    next.exposure = clampSliderValue((next.exposure || 0) + expShift, -4, 4, 0.05);

    const refWb = solveWhiteBalanceFromRgb(refStats.r, refStats.g, refStats.b, 0.45);
    const tgtWb = solveWhiteBalanceFromRgb(targetStats.r, targetStats.g, targetStats.b, 0.45);
    const dTemp = clampSliderValue(tgtWb.temp - refWb.temp, -28, 28, 1);
    const dTint = clampSliderValue(tgtWb.tint - refWb.tint, -22, 22, 1);
    next.temp = clampSliderValue((next.temp || 0) + dTemp, -100, 100, 1);
    next.tint = clampSliderValue((next.tint || 0) + dTint, -100, 100, 1);
  }

  const hueScale = mode === 'hybrid' ? 0.65 : 1.0;
  const lumScale = mode === 'hybrid' ? 0.45 : 1.0;

  const orangeH = clampSliderValue(Math.round(dHue * 1.9 * hueScale), -55, 55, 1);
  const orangeS = clampSliderValue(Math.round(dSat * 145), -50, 50, 1);
  const orangeL = clampSliderValue(Math.round(dLum * 140 * lumScale), -55, 55, 1);

  next.hsl.orange = {
    h: clampSliderValue((next.hsl.orange?.h || 0) + orangeH, -100, 100, 1),
    s: clampSliderValue((next.hsl.orange?.s || 0) + orangeS, -100, 100, 1),
    l: clampSliderValue((next.hsl.orange?.l || 0) + orangeL, -100, 100, 1),
  };

  next.hsl.red = {
    h: clampSliderValue((next.hsl.red?.h || 0) + Math.round(orangeH * 0.4), -100, 100, 1),
    s: clampSliderValue((next.hsl.red?.s || 0) + Math.round(orangeS * 0.35), -100, 100, 1),
    l: clampSliderValue((next.hsl.red?.l || 0) + Math.round(orangeL * 0.35), -100, 100, 1),
  };

  return next;
}

export function extractCenterSkinLuminanceFromPixels(pixels, width, height) {
  if (!pixels || !width || !height) return null;

  const collectRegion = (x0, x1, y0, y1) => {
    const samples = [];
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const idx = (y * width + x) * 4;
        if (pixels[idx + 3] < 200) continue;
        const r255 = pixels[idx];
        const g255 = pixels[idx + 1];
        const b255 = pixels[idx + 2];
        const { hDeg, sat, lum } = rgbToHslStats(r255, g255, b255);
        const r = r255 / 255;
        const g = g255 / 255;
        const b = b255 / 255;
        if (hDeg < 4 || hDeg > 50 || sat < 0.12 || sat > 0.68 || lum < 0.12 || lum > 0.90) continue;
        if (r <= g || g <= b * 0.85) continue;
        const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        samples.push(Math.pow(Math.max(0.004, luma), 2.2));
      }
    }
    return samples;
  };

  const cx0 = Math.floor(width * 0.20);
  const cx1 = Math.ceil(width * 0.80);
  const cy0 = Math.floor(height * 0.15);
  const cy1 = Math.ceil(height * 0.85);

  let region = 'center';
  let samples = collectRegion(cx0, cx1, cy0, cy1);
  if (samples.length < 18) {
    region = 'full';
    samples = collectRegion(0, width, 0, height);
  }
  if (samples.length < 12) return null;

  samples.sort((a, b) => a - b);
  const mid = Math.floor(samples.length / 2);
  const medianLinearLuma = samples.length % 2 === 1
    ? samples[mid]
    : (samples[mid - 1] + samples[mid]) * 0.5;

  return {
    medianLinearLuma,
    sampleCount: samples.length,
    region,
  };
}

export function extractCenterSkinLuminanceFromImage(imageSource) {
  if (!imageSource || typeof document === 'undefined') return null;
  const sw = imageSource.naturalWidth || imageSource.videoWidth || imageSource.width || 0;
  const sh = imageSource.naturalHeight || imageSource.videoHeight || imageSource.height || 0;
  if (!sw || !sh) return null;
  const scale = Math.min(1, 96 / Math.max(sw, sh));
  const w = Math.max(16, Math.round(sw * scale));
  const h = Math.max(16, Math.round(sh * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(imageSource, 0, 0, w, h);
  try {
    const { data } = ctx.getImageData(0, 0, w, h);
    return extractCenterSkinLuminanceFromPixels(data, w, h);
  } catch {
    return null;
  }
}

export function computeSmartPasteSettings(copiedSettings, sourceSkin, targetSkin) {
  const next = cloneEditSettings(copiedSettings);
  const srcLuma = Number(sourceSkin?.medianLinearLuma);
  const dstLuma = Number(targetSkin?.medianLinearLuma);
  if (!Number.isFinite(srcLuma) || !Number.isFinite(dstLuma) || srcLuma <= 0.002 || dstLuma <= 0.002) {
    return { settings: next, adjusted: false, deltaEv: 0 };
  }

  const rawEv = Math.log2(srcLuma / dstLuma);
  // 85% damping keeps natural skin variation across subjects while matching lighting shifts
  const dampedEv = Math.max(-1.2, Math.min(1.2, rawEv * 0.85));
  const deltaEv = Math.round(dampedEv * 100) / 100;
  if (Math.abs(deltaEv) < 0.03) {
    return { settings: next, adjusted: false, deltaEv: 0 };
  }

  next.exposure = Math.round(Math.max(-3, Math.min(3, (Number(next.exposure) || 0) + deltaEv)) * 100) / 100;
  return { settings: next, adjusted: true, deltaEv };
}


export function normalizeToneCurvePoints(points) {
  if (!Array.isArray(points) || points.length < 2) {
    return DEFAULT_TONE_CURVE.map(([x, y]) => [x, y]);
  }
  const cleaned = [];
  for (const pt of points) {
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const x = Math.round(Math.min(255, Math.max(0, Number(pt[0]))));
    const y = Math.round(Math.min(255, Math.max(0, Number(pt[1]))));
    if (Number.isFinite(x) && Number.isFinite(y)) cleaned.push([x, y]);
  }
  if (cleaned.length < 2) return DEFAULT_TONE_CURVE.map(([x, y]) => [x, y]);
  cleaned.sort((a, b) => a[0] - b[0]);
  const deduped = [];
  for (const pt of cleaned) {
    if (deduped.length && deduped[deduped.length - 1][0] === pt[0]) {
      deduped[deduped.length - 1][1] = pt[1];
    } else {
      deduped.push(pt);
    }
  }
  if (deduped.length < 2) return DEFAULT_TONE_CURVE.map(([x, y]) => [x, y]);
  return deduped;
}

/**
 * Fritsch-Carlson monotone cubic Hermite spline -> 256-entry 0..255 LUT.
 * Matches Lightroom / Photoshop Tone Curve interpolation (zero overshoot/ringing).
 */
export function buildToneCurveLut(points) {
  const pts = normalizeToneCurvePoints(points);
  const n = pts.length;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);

  const dxs = new Array(n - 1);
  const dys = new Array(n - 1);
  const ms = new Array(n - 1);
  for (let i = 0; i < n - 1; i += 1) {
    dxs[i] = Math.max(1e-6, xs[i + 1] - xs[i]);
    dys[i] = ys[i + 1] - ys[i];
    ms[i] = dys[i] / dxs[i];
  }

  const c1s = new Array(n).fill(0);
  c1s[0] = ms[0];
  c1s[n - 1] = ms[n - 2];
  for (let i = 1; i < n - 1; i += 1) {
    const mPrev = ms[i - 1];
    const mNext = ms[i];
    if (mPrev * mNext <= 0) {
      c1s[i] = 0;
    } else {
      const common = dxs[i - 1] + dxs[i];
      c1s[i] = (3 * common) / ((common + dxs[i]) / mPrev + (common + dxs[i - 1]) / mNext);
    }
  }

  const lut = new Uint8Array(256);
  for (let x = 0; x < 256; x += 1) {
    if (x <= xs[0]) {
      lut[x] = Math.round(Math.min(255, Math.max(0, ys[0])));
      continue;
    }
    if (x >= xs[n - 1]) {
      lut[x] = Math.round(Math.min(255, Math.max(0, ys[n - 1])));
      continue;
    }
    let idx = 0;
    while (idx < n - 2 && x > xs[idx + 1]) idx += 1;
    const h = dxs[idx];
    const t = (x - xs[idx]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1;
    const h10 = t3 - 2 * t2 + t;
    const h01 = -2 * t3 + 3 * t2;
    const h11 = t3 - t2;
    const y = h00 * ys[idx] + h10 * h * c1s[idx] + h01 * ys[idx + 1] + h11 * h * c1s[idx + 1];
    lut[x] = Math.round(Math.min(255, Math.max(0, y)));
  }
  return lut;
}

const _toneCurveActiveCache = new WeakMap();

export function isToneCurveActive(points) {
  if (!Array.isArray(points) || points.length === 0) return false;
  if (
    points.length === 2
    && Array.isArray(points[0]) && Array.isArray(points[1])
    && points[0][0] === 0 && points[0][1] === 0
    && points[1][0] === 255 && points[1][1] === 255
  ) {
    return false;
  }
  const cached = _toneCurveActiveCache.get(points);
  if (cached !== undefined) return cached;

  const pts = normalizeToneCurvePoints(points);
  let active = false;
  if (!(pts.length === 2 && pts[0][0] === 0 && pts[0][1] === 0 && pts[1][0] === 255 && pts[1][1] === 255)) {
    const lut = buildToneCurveLut(pts);
    for (let i = 0; i < 256; i += 1) {
      if (Math.abs(lut[i] - i) >= 1) {
        active = true;
        break;
      }
    }
  }
  _toneCurveActiveCache.set(points, active);
  return active;
}


export function computeStraightenCropScale(angleDeg, width = 3, height = 2) {
  const rad = Math.abs(Number(angleDeg) || 0) * (Math.PI / 180);
  if (rad < 1e-6) return 1;
  const w = Math.max(1, Number(width) || 1);
  const h = Math.max(1, Number(height) || 1);
  const aspect = w / h;
  const maxAspect = Math.max(aspect, 1 / aspect);
  return Math.cos(rad) + maxAspect * Math.sin(rad);
}

export function computeAutoStraightenFromPixels(pixels, width, height) {
  if (!pixels || width < 16 || height < 16) {
    return { angle: 0, confidence: 0, detected: false };
  }

  const lum = new Float32Array(width * height);
  for (let i = 0; i < width * height; i += 1) {
    const idx = i * 4;
    lum[i] = 0.2126 * pixels[idx] + 0.7152 * pixels[idx + 1] + 0.0722 * pixels[idx + 2];
  }

  const cx = width * 0.5;
  const cy = height * 0.5;
  const hEdges = [];
  const vEdges = [];

  for (let y = 1; y < height - 1; y += 1) {
    const rowUp = (y - 1) * width;
    const rowMid = y * width;
    const rowDn = (y + 1) * width;
    for (let x = 1; x < width - 1; x += 1) {
      const gx = -lum[rowUp + x - 1] + lum[rowUp + x + 1]
        - 2 * lum[rowMid + x - 1] + 2 * lum[rowMid + x + 1]
        - lum[rowDn + x - 1] + lum[rowDn + x + 1];
      const gy = -lum[rowUp + x - 1] - 2 * lum[rowUp + x] - lum[rowUp + x + 1]
        + lum[rowDn + x - 1] + 2 * lum[rowDn + x] + lum[rowDn + x + 1];
      const mag = Math.hypot(gx, gy);
      if (mag < 40) continue;

      const absGx = Math.abs(gx);
      const absGy = Math.abs(gy);
      if (absGy > absGx * 1.8) {
        hEdges.push(x - cx, y - cy, mag);
      } else if (absGx > absGy * 1.8) {
        vEdges.push(x - cx, y - cy, mag);
      }
    }
  }

  const totalEdges = (hEdges.length + vEdges.length) / 3;
  if (totalEdges < 20) {
    return { angle: 0, confidence: 0, detected: false };
  }

  const maxDim = Math.ceil(Math.hypot(width, height)) + 4;
  const offset = Math.floor(maxDim / 2);
  const rowBins = new Float64Array(maxDim);
  const colBins = new Float64Array(maxDim);

  // Evaluate Radon/Hough projection energy for candidate straighten angle (deg: + tilts CW, - tilts CCW)
  const evalAngle = (deg) => {
    const rad = deg * (Math.PI / 180);
    const c = Math.cos(rad);
    const sn = Math.sin(rad);
    rowBins.fill(0);
    colBins.fill(0);

    for (let i = 0; i < hEdges.length; i += 3) {
      const x = hEdges[i];
      const y = hEdges[i + 1];
      const w = hEdges[i + 2];
      // After rotating image by +deg CW: y' = x*sin + y*cos
      const b = Math.round(x * sn + y * c) + offset;
      if (b >= 0 && b < maxDim) rowBins[b] += w;
    }
    for (let i = 0; i < vEdges.length; i += 3) {
      const x = vEdges[i];
      const y = vEdges[i + 1];
      const w = vEdges[i + 2];
      // After rotating image by +deg CW: x' = x*cos - y*sin
      const b = Math.round(x * c - y * sn) + offset;
      if (b >= 0 && b < maxDim) colBins[b] += w;
    }

    let energy = 0;
    for (let i = 0; i < maxDim; i += 1) {
      const rv = rowBins[i];
      const cv = colBins[i];
      energy += rv * rv + cv * cv;
    }
    return energy;
  };

  let bestDeg = 0;
  let bestEnergy = -1;
  const energies = [];
  for (let d10 = -80; d10 <= 80; d10 += 2) {
    const deg = d10 / 10;
    const e = evalAngle(deg);
    energies.push(e);
    if (e > bestEnergy) {
      bestEnergy = e;
      bestDeg = deg;
    }
  }

  energies.sort((a, b) => a - b);
  const medianEnergy = energies[Math.floor(energies.length / 2)] || 1;
  const confidence = bestEnergy / medianEnergy;
  if (confidence < 1.12) {
    return { angle: 0, confidence, detected: false };
  }

  // Fine 0.1 deg refinement around bestDeg
  let fineDeg = bestDeg;
  let fineEnergy = bestEnergy;
  const start10 = Math.max(-80, Math.round(bestDeg * 10) - 3);
  const end10 = Math.min(80, Math.round(bestDeg * 10) + 3);
  for (let d10 = start10; d10 <= end10; d10 += 1) {
    const deg = d10 / 10;
    const e = evalAngle(deg);
    if (e > fineEnergy) {
      fineEnergy = e;
      fineDeg = deg;
    }
  }

  const angle = Math.round(fineDeg * 10) / 10;
  return {
    angle: Math.abs(angle) < 0.1 ? 0 : angle,
    confidence,
    detected: true,
  };
}

export function computeAutoStraightenFromImage(imageSource) {
  if (!imageSource || typeof document === 'undefined') {
    return { angle: 0, confidence: 0, detected: false };
  }
  const sw = imageSource.naturalWidth || imageSource.videoWidth || imageSource.width || 0;
  const sh = imageSource.naturalHeight || imageSource.videoHeight || imageSource.height || 0;
  if (!sw || !sh) return { angle: 0, confidence: 0, detected: false };
  const scale = Math.min(1, 180 / Math.max(sw, sh));
  const w = Math.max(24, Math.round(sw * scale));
  const h = Math.max(24, Math.round(sh * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { angle: 0, confidence: 0, detected: false };
  ctx.drawImage(imageSource, 0, 0, w, h);
  try {
    const { data } = ctx.getImageData(0, 0, w, h);
    return computeAutoStraightenFromPixels(data, w, h);
  } catch {
    return { angle: 0, confidence: 0, detected: false };
  }
}

export const COLOR_GRADING_ZONES = [
  { key: 'shadows', label: 'Shadows' },
  { key: 'midtones', label: 'Midtones' },
  { key: 'highlights', label: 'Highlights' },
];

export function createDefaultColorGrading() {
  return {
    shadows: { h: 0, s: 0, l: 0 },
    midtones: { h: 0, s: 0, l: 0 },
    highlights: { h: 0, s: 0, l: 0 },
    blending: 50,
    balance: 0,
  };
}

export function normalizeColorGrading(raw) {
  const base = createDefaultColorGrading();
  if (!raw || typeof raw !== 'object') return base;
  for (const { key } of COLOR_GRADING_ZONES) {
    const z = raw[key];
    if (!z || typeof z !== 'object') continue;
    const hRaw = Number(z.h);
    const sRaw = Number(z.s);
    const lRaw = Number(z.l);
    base[key] = {
      h: Number.isFinite(hRaw) ? Math.round(((hRaw % 360) + 360) % 360) : 0,
      s: Number.isFinite(sRaw) ? Math.round(Math.min(100, Math.max(0, sRaw))) : 0,
      l: Number.isFinite(lRaw) ? Math.round(Math.min(100, Math.max(-100, lRaw))) : 0,
    };
  }
  if (raw.blending !== undefined && Number.isFinite(Number(raw.blending))) {
    base.blending = Math.round(Math.min(100, Math.max(0, Number(raw.blending))));
  }
  if (raw.balance !== undefined && Number.isFinite(Number(raw.balance))) {
    base.balance = Math.round(Math.min(100, Math.max(-100, Number(raw.balance))));
  }
  return base;
}

export function isColorGradingActive(cg) {
  if (!cg || typeof cg !== 'object') return false;
  for (const { key } of COLOR_GRADING_ZONES) {
    const z = cg[key];
    if (!z || typeof z !== 'object') continue;
    if (Math.abs(Number(z.s || 0)) > 0.0001) return true;
    if (Math.abs(Number(z.l || 0)) > 0.0001) return true;
  }
  return false;
}

export function createDefaultEditSettings() {
  const hsl = {};
  for (const ch of HSL_CHANNELS) {
    hsl[ch.key] = { h: 0, s: 0, l: 0 };
  }
  return {
    exposure: 0,    // -4.00 .. +4.00 EV
    contrast: 0,    // -100 .. +100
    highlights: 0,  // -100 .. +100
    shadows: 0,     // -100 .. +100
    whites: 0,      // -100 .. +100
    blacks: 0,      // -100 .. +100
    temp: 0,        // -100 .. +100
    tint: 0,        // -100 .. +100
    vibrance: 0,    // -100 .. +100
    saturation: 0,  // -100 .. +100
    texture: 0,     // -100 .. +100
    clarity: 0,     // -100 .. +100
    dehaze: 0,      // -100 .. +100
    grain: 0,       // 0 .. 100 (Amount)
    grainSize: 25,  // 0 .. 100 (Size, Lightroom default 25)
    grainRoughness: 50, // 0 .. 100 (Roughness, Lightroom default 50)
    straighten: 0,  // -15.0 .. +15.0 deg (auto-cropped)
    toneCurve: DEFAULT_TONE_CURVE.map(([x, y]) => [x, y]),
    hsl,
    colorGrading: createDefaultColorGrading(),
  };
}

export function cloneEditSettings(settings) {
  const base = createDefaultEditSettings();
  if (!settings || typeof settings !== 'object') return base;
  for (const key of Object.keys(base)) {
    if (key === 'hsl' || key === 'toneCurve' || key === 'colorGrading') continue;
    const val = Number(settings[key]);
    if (Number.isFinite(val)) base[key] = val;
  }
  if (settings.hsl && typeof settings.hsl === 'object') {
    for (const ch of HSL_CHANNELS) {
      const src = settings.hsl[ch.key];
      if (!src || typeof src !== 'object') continue;
      base.hsl[ch.key] = {
        h: Number.isFinite(Number(src.h)) ? Number(src.h) : 0,
        s: Number.isFinite(Number(src.s)) ? Number(src.s) : 0,
        l: Number.isFinite(Number(src.l)) ? Number(src.l) : 0,
      };
    }
  }
  if (Array.isArray(settings.toneCurve)) {
    base.toneCurve = normalizeToneCurvePoints(settings.toneCurve);
  }
  if (settings.colorGrading && typeof settings.colorGrading === 'object') {
    base.colorGrading = normalizeColorGrading(settings.colorGrading);
  }
  return base;
}

const EDIT_SCALAR_KEYS = [
  'exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks',
  'temp', 'tint', 'vibrance', 'saturation', 'texture', 'clarity', 'dehaze', 'grain', 'straighten',
];

export function hasActiveEdits(settings) {
  if (!settings || typeof settings !== 'object') return false;
  for (let i = 0; i < EDIT_SCALAR_KEYS.length; i += 1) {
    const k = EDIT_SCALAR_KEYS[i];
    if (Math.abs(Number(settings[k] || 0)) > 0.0001) return true;
  }
  if (settings.hsl && typeof settings.hsl === 'object') {
    for (const ch of HSL_CHANNELS) {
      const c = settings.hsl[ch.key];
      if (!c) continue;
      if (Math.abs(Number(c.h || 0)) > 0.0001) return true;
      if (Math.abs(Number(c.s || 0)) > 0.0001) return true;
      if (Math.abs(Number(c.l || 0)) > 0.0001) return true;
    }
  }
  if (isToneCurveActive(settings.toneCurve)) return true;
  if (isColorGradingActive(settings.colorGrading)) return true;
  return false;
}

export function clampSliderValue(value, min, max, step = 1) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  const clamped = Math.min(max, Math.max(min, num));
  if (!step || step <= 0) return clamped;
  const inv = Math.round(1 / step);
  if (inv > 1 && Math.abs(inv * step - 1) < 1e-6) {
    return Math.round(clamped * inv) / inv;
  }
  return Math.round(clamped / step) * step;
}

/**
 * Lightroom-style tap-step behavior (works identically for touch, stylus, and mouse):
 * Quick click/tap to the right of the thumb increments by +tapStep (default +5);
 * quick click/tap to the left of the thumb decrements by -tapStep (default -5).
 */
export function computeLrSliderTapValue({
  currentValue,
  tapRatio,
  min,
  max,
  step = 1,
  tapStep = 5,
}) {
  const span = max - min;
  if (span <= 0) return min;
  const thumbRatio = (currentValue - min) / span;
  const delta = tapRatio >= thumbRatio ? Math.abs(tapStep) : -Math.abs(tapStep);
  return clampSliderValue(currentValue + delta, min, max, step);
}

const VERTEX_SHADER_SRC = `
attribute vec2 a_pos;
attribute vec2 a_uv;
varying vec2 v_uv;
void main() {
  v_uv = a_uv;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER_SRC = `
precision highp float;

uniform sampler2D u_tex;
uniform vec2 u_texelSize;
uniform float u_exposure;
uniform float u_contrast;
uniform float u_highlights;
uniform float u_shadows;
uniform float u_whites;
uniform float u_blacks;
uniform float u_temp;
uniform float u_tint;
uniform float u_vibrance;
uniform float u_saturation;
uniform float u_texture;
uniform float u_clarity;
uniform float u_dehaze;
uniform vec3 u_grain;
uniform vec3 u_hsl[8]; // x=hue(-1..1), y=sat(-1..1), z=lum(-1..1)
uniform sampler2D u_curveLut;
uniform float u_hasCurve;
uniform float u_hasCg;
uniform vec3 u_cgShadows;
uniform vec3 u_cgMidtones;
uniform vec3 u_cgHighlights;
uniform vec2 u_cgBlendBal;
uniform float u_straightenRad;
uniform float u_straightenScale;
uniform float u_aspect;

varying vec2 v_uv;

vec3 srgbToLinear(vec3 c) {
  return pow(max(c, 0.0), vec3(2.2));
}

vec3 linearToSrgb(vec3 c) {
  return pow(max(c, 0.0), vec3(1.0 / 2.2));
}

float luma(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

vec3 rgbToHsl(vec3 c) {
  float maxC = max(max(c.r, c.g), c.b);
  float minC = min(min(c.r, c.g), c.b);
  float h = 0.0;
  float s = 0.0;
  float l = 0.5 * (maxC + minC);
  float d = maxC - minC;
  if (d > 1e-5) {
    s = l > 0.5 ? d / (2.0 - maxC - minC) : d / (maxC + minC);
    if (maxC == c.r) {
      h = (c.g - c.b) / d + (c.g < c.b ? 6.0 : 0.0);
    } else if (maxC == c.g) {
      h = (c.b - c.r) / d + 2.0;
    } else {
      h = (c.r - c.g) / d + 4.0;
    }
    h /= 6.0;
  }
  return vec3(h, s, l);
}

float hue2rgb(float p, float q, float t) {
  if (t < 0.0) t += 1.0;
  if (t > 1.0) t -= 1.0;
  if (t < 1.0 / 6.0) return p + (q - p) * 6.0 * t;
  if (t < 0.5) return q;
  if (t < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - t) * 6.0;
  return p;
}

vec3 hslToRgb(vec3 hsl) {
  float h = hsl.x;
  float s = hsl.y;
  float l = hsl.z;
  if (s <= 1e-5) return vec3(l);
  float q = l < 0.5 ? l * (1.0 + s) : l + s - l * s;
  float p = 2.0 * l - q;
  return vec3(
    hue2rgb(p, q, h + 1.0 / 3.0),
    hue2rgb(p, q, h),
    hue2rgb(p, q, h - 1.0 / 3.0)
  );
}

float hueWeight(float hDeg, float centerDeg, float widthDeg) {
  float diff = abs(hDeg - centerDeg);
  diff = min(diff, 360.0 - diff);
  float t = clamp(1.0 - diff / widthDeg, 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

vec3 sampleBlur(vec2 uv, float radius) {
  vec2 d = u_texelSize * radius;
  vec3 sum = texture2D(u_tex, uv).rgb * 0.25;
  sum += texture2D(u_tex, uv + vec2(d.x, 0.0)).rgb * 0.125;
  sum += texture2D(u_tex, uv - vec2(d.x, 0.0)).rgb * 0.125;
  sum += texture2D(u_tex, uv + vec2(0.0, d.y)).rgb * 0.125;
  sum += texture2D(u_tex, uv - vec2(0.0, d.y)).rgb * 0.125;
  sum += texture2D(u_tex, uv + vec2(d.x, d.y)).rgb * 0.0625;
  sum += texture2D(u_tex, uv + vec2(-d.x, d.y)).rgb * 0.0625;
  sum += texture2D(u_tex, uv + vec2(d.x, -d.y)).rgb * 0.0625;
  sum += texture2D(u_tex, uv + vec2(-d.x, -d.y)).rgb * 0.0625;
  return sum;
}

void main() {
  vec2 uv = v_uv;
  if (abs(u_straightenRad) > 0.0001) {
    vec2 p = vec2((v_uv.x - 0.5) * u_aspect, v_uv.y - 0.5);
    float c = cos(u_straightenRad);
    float s = sin(u_straightenRad);
    vec2 r = vec2(p.x * c + p.y * s, -p.x * s + p.y * c) / max(u_straightenScale, 1.0);
    uv = vec2(r.x / u_aspect + 0.5, r.y + 0.5);
  }
  vec3 col = texture2D(u_tex, uv).rgb;

  // 1. Presence pre-pass in sRGB space (Texture = fine micro-contrast, Clarity = midtone local contrast)
  if (abs(u_texture) > 0.001) {
    vec3 fineBlur = sampleBlur(uv, 1.25);
    vec3 detail = col - fineBlur;
    col = clamp(col + detail * (u_texture * 0.55), 0.0, 1.0);
  }
  if (abs(u_clarity) > 0.001) {
    vec3 midBlur = sampleBlur(uv, 4.5);
    float y = luma(col);
    float midMask = clamp(1.0 - abs(y - 0.5) * 1.8, 0.15, 1.0);
    col = clamp(col + (col - midBlur) * (u_clarity * 0.45 * midMask), 0.0, 1.0);
  }

  // 2. Linear-light Exposure + White Balance (Temp / Tint)
  vec3 lin = srgbToLinear(col);
  lin *= pow(2.0, u_exposure);

  // Smooth warm/cool + green/magenta channel gains
  float tWarm = u_temp * 0.24;
  float tTint = u_tint * 0.18;
  vec3 wbGain = vec3(
    1.0 + tWarm + tTint * 0.35,
    1.0 - tTint * 0.55,
    1.0 - tWarm + tTint * 0.35
  );
  lin *= max(wbGain, vec3(0.2));

  // Soft highlight rolloff before returning to perceptual space
  col = linearToSrgb(clamp(lin, 0.0, 4.0));
  col = clamp(col, 0.0, 1.0);

  // 3. Dehaze (atmospheric dark-channel lift / cut + subtle contrast)
  if (abs(u_dehaze) > 0.001) {
    float minCh = min(min(col.r, col.g), col.b);
    float dh = u_dehaze * 0.38;
    if (dh > 0.0) {
      float t = max(1.0 - dh * minCh, 0.35);
      col = clamp((col - dh * 0.32 * minCh) / t, 0.0, 1.0);
    } else {
      col = mix(col, vec3(0.86, 0.89, 0.94), -dh * 0.45);
    }
  }

  // 4. Tonal Regions: Shadows, Highlights, Blacks, Whites
  float y = luma(col);
  float shadowMask = pow(1.0 - y, 2.2);
  float highlightMask = pow(y, 2.2);
  float blackMask = pow(1.0 - y, 4.5);
  float whiteMask = pow(y, 4.5);

  float toneDelta =
    u_shadows * 0.38 * shadowMask +
    u_highlights * 0.34 * highlightMask +
    u_blacks * 0.22 * blackMask +
    u_whites * 0.22 * whiteMask;

  col = clamp(col + toneDelta, 0.0, 1.0);

  // 5. Contrast (smooth S-curve around 0.5)
  if (abs(u_contrast) > 0.001) {
    float c = u_contrast * 0.55;
    vec3 sCurve = col * col * (3.0 - 2.0 * col);
    col = clamp(mix(col, sCurve, c), 0.0, 1.0);
  }

  // 6. 8-Channel HSL (Red, Orange, Yellow, Green, Aqua, Blue, Purple, Magenta)
  vec3 hsl = rgbToHsl(col);
  if (hsl.y > 0.01) {
    float hDeg = hsl.x * 360.0;
    float w0 = hueWeight(hDeg, 0.0, 35.0);
    float w1 = hueWeight(hDeg, 30.0, 35.0);
    float w2 = hueWeight(hDeg, 60.0, 40.0);
    float w3 = hueWeight(hDeg, 120.0, 55.0);
    float w4 = hueWeight(hDeg, 180.0, 45.0);
    float w5 = hueWeight(hDeg, 225.0, 48.0);
    float w6 = hueWeight(hDeg, 275.0, 45.0);
    float w7 = hueWeight(hDeg, 320.0, 42.0);

    vec3 adj =
      u_hsl[0] * w0 +
      u_hsl[1] * w1 +
      u_hsl[2] * w2 +
      u_hsl[3] * w3 +
      u_hsl[4] * w4 +
      u_hsl[5] * w5 +
      u_hsl[6] * w6 +
      u_hsl[7] * w7;

    hsl.x = fract(hsl.x + adj.x * (30.0 / 360.0));
    hsl.y = clamp(hsl.y * (1.0 + adj.y * 0.85), 0.0, 1.0);
    hsl.z = clamp(hsl.z + adj.z * 0.28 * hsl.y, 0.0, 1.0);
    col = hslToRgb(hsl);
  }

  // 7. Vibrance (skin-tone-aware saturation boost) & Saturation
  float gray = luma(col);
  if (abs(u_vibrance) > 0.001) {
    float maxC = max(max(col.r, col.g), col.b);
    float minC = min(min(col.r, col.g), col.b);
    float sat = maxC - minC;
    // Gently protect warm skin-tone oranges from over-saturation
    float skinProtect = 1.0 - 0.35 * clamp((col.r - col.b) * 2.0, 0.0, 1.0);
    float vibAmt = u_vibrance * 0.65 * (1.0 - sat) * skinProtect;
    col = clamp(mix(vec3(gray), col, 1.0 + vibAmt), 0.0, 1.0);
  }
  if (abs(u_saturation) > 0.001) {
    col = clamp(mix(vec3(gray), col, 1.0 + u_saturation * 0.85), 0.0, 1.0);
  }

  // 8. 3-Way Color Grading (Shadows / Midtones / Highlights + Luminance, Blending, Balance)
  if (u_hasCg > 0.5) {
    float cgY = luma(col);
    float balShift = u_cgBlendBal.y * 0.28;
    float shiftedY = clamp(cgY - balShift, 0.0, 1.0);
    float blendExp = mix(3.4, 1.35, clamp(u_cgBlendBal.x, 0.0, 1.0));
    float wShad = pow(1.0 - shiftedY, blendExp);
    float wHigh = pow(shiftedY, blendExp);
    float wMid = pow(clamp(4.0 * shiftedY * (1.0 - shiftedY), 0.0, 1.0), mix(2.2, 0.9, clamp(u_cgBlendBal.x, 0.0, 1.0)));

    vec3 tintShad = (hslToRgb(vec3(u_cgShadows.x, 1.0, 0.5)) - vec3(0.5)) * u_cgShadows.y;
    vec3 tintMid  = (hslToRgb(vec3(u_cgMidtones.x, 1.0, 0.5)) - vec3(0.5)) * u_cgMidtones.y;
    vec3 tintHigh = (hslToRgb(vec3(u_cgHighlights.x, 1.0, 0.5)) - vec3(0.5)) * u_cgHighlights.y;

    // Gentle tonal rolloff so pure blacks and clipped whites stay clean
    float chromaProtect = smoothstep(0.0, 0.08, cgY) * (1.0 - smoothstep(0.92, 1.0, cgY) * 0.55);
    vec3 cgTint = (tintShad * wShad + tintMid * wMid + tintHigh * wHigh) * (0.42 * chromaProtect);
    float cgLum = (u_cgShadows.z * wShad + u_cgMidtones.z * wMid + u_cgHighlights.z * wHigh) * 0.22;
    col = clamp(col + cgTint + vec3(cgLum), 0.0, 1.0);
  }

  if (u_hasCurve > 0.5) {
    vec3 c = clamp(col, 0.0, 1.0);
    col.r = texture2D(u_curveLut, vec2((c.r * 255.0 + 0.5) / 256.0, 0.5)).r;
    col.g = texture2D(u_curveLut, vec2((c.g * 255.0 + 0.5) / 256.0, 0.5)).r;
    col.b = texture2D(u_curveLut, vec2((c.b * 255.0 + 0.5) / 256.0, 0.5)).r;
  }

  // 9. Organic Film Grain (Amount, Size, Roughness — luminance-weighted)
  if (u_grain.x > 0.001) {
    float gAmt = u_grain.x;
    float gSize = mix(0.65, 3.2, u_grain.y);
    float gRough = u_grain.z;
    vec2 px = v_uv / max(u_texelSize, vec2(0.00001));
    vec2 cell = floor(px / gSize);
    vec2 cellFine = floor(px / max(0.6, gSize * 0.55));
    float h1 = fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453123);
    float h2 = fract(sin(dot(cell + vec2(19.19, 73.73), vec2(269.5, 183.3))) * 43758.5453123);
    float hFine = fract(sin(dot(cellFine, vec2(419.2, 371.9))) * 43758.5453123);
    float smoothNoise = (h1 + h2) - 1.0;
    float coarseClump = (hFine * 2.0 - 1.0) * (0.45 + 0.75 * abs(smoothNoise));
    float n = mix(smoothNoise * 0.75, coarseClump, gRough);
    float gy = luma(col);
    float lumaMask = smoothstep(0.0, 0.14, gy) * (1.0 - smoothstep(0.78, 1.0, gy) * 0.72);
    float strength = gAmt * (0.14 + 0.06 * gRough) * (0.35 + 0.65 * lumaMask);
    col = clamp(col + vec3(n * strength), 0.0, 1.0);
  }

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) || 'Shader compile error';
    gl.deleteShader(shader);
    throw new Error(info);
  }
  return shader;
}

function createProgram(gl) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(prog) || 'Program link error';
    gl.deleteProgram(prog);
    throw new Error(info);
  }
  return prog;
}

export class WebGLPhotoRenderer {
  constructor(canvas, options = {}) {
    const { preserveDrawingBuffer = true } = options;
    const gl = canvas.getContext('webgl', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer,
      powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('WebGL is not supported on this browser.');
    this.canvas = canvas;
    this.gl = gl;
    this.program = createProgram(gl);
    this.texture = null;
    this.imageWidth = 0;
    this.imageHeight = 0;
    this._hslFlat = new Float32Array(24);
    this._curveRgba = new Uint8Array(256 * 4);

    // Full-screen quad (pos + flipped UV for top-left image origin)
    const quad = new Float32Array([
      -1, -1, 0, 1,
       1, -1, 1, 1,
      -1,  1, 0, 0,
       1,  1, 1, 0,
    ]);
    this.buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);

    const aPos = gl.getAttribLocation(this.program, 'a_pos');
    const aUv = gl.getAttribLocation(this.program, 'a_uv');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(aUv);
    gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 16, 8);

    this.uniforms = {
      tex: gl.getUniformLocation(this.program, 'u_tex'),
      texelSize: gl.getUniformLocation(this.program, 'u_texelSize'),
      exposure: gl.getUniformLocation(this.program, 'u_exposure'),
      contrast: gl.getUniformLocation(this.program, 'u_contrast'),
      highlights: gl.getUniformLocation(this.program, 'u_highlights'),
      shadows: gl.getUniformLocation(this.program, 'u_shadows'),
      whites: gl.getUniformLocation(this.program, 'u_whites'),
      blacks: gl.getUniformLocation(this.program, 'u_blacks'),
      temp: gl.getUniformLocation(this.program, 'u_temp'),
      tint: gl.getUniformLocation(this.program, 'u_tint'),
      vibrance: gl.getUniformLocation(this.program, 'u_vibrance'),
      saturation: gl.getUniformLocation(this.program, 'u_saturation'),
      texture: gl.getUniformLocation(this.program, 'u_texture'),
      clarity: gl.getUniformLocation(this.program, 'u_clarity'),
      dehaze: gl.getUniformLocation(this.program, 'u_dehaze'),
      grain: gl.getUniformLocation(this.program, 'u_grain'),
      hsl: gl.getUniformLocation(this.program, 'u_hsl[0]'),
      curveLut: gl.getUniformLocation(this.program, 'u_curveLut'),
      hasCurve: gl.getUniformLocation(this.program, 'u_hasCurve'),
      hasCg: gl.getUniformLocation(this.program, 'u_hasCg'),
      cgShadows: gl.getUniformLocation(this.program, 'u_cgShadows'),
      cgMidtones: gl.getUniformLocation(this.program, 'u_cgMidtones'),
      cgHighlights: gl.getUniformLocation(this.program, 'u_cgHighlights'),
      cgBlendBal: gl.getUniformLocation(this.program, 'u_cgBlendBal'),
      straightenRad: gl.getUniformLocation(this.program, 'u_straightenRad'),
      straightenScale: gl.getUniformLocation(this.program, 'u_straightenScale'),
      aspect: gl.getUniformLocation(this.program, 'u_aspect'),
    };

    this.curveTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.curveTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const identityRgba = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i += 1) {
      identityRgba[i * 4] = i;
      identityRgba[i * 4 + 1] = i;
      identityRgba[i * 4 + 2] = i;
      identityRgba[i * 4 + 3] = 255;
    }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, identityRgba);
    this._lastCurveKey = '';
  }

  get maxTextureSize() {
    return this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) || 4096;
  }

  setImage(source) {
    const gl = this.gl;
    if (this.texture) {
      gl.deleteTexture(this.texture);
      this.texture = null;
    }
    const w = source.naturalWidth || source.width;
    const h = source.naturalHeight || source.height;
    this.imageWidth = w;
    this.imageHeight = h;

    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    this.texture = tex;
  }

  render(settings) {
    if (!this.texture || !this.imageWidth || !this.imageHeight) return;
    const gl = this.gl;
    const u = this.uniforms;
    const s = settings || createDefaultEditSettings();

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.uniform1i(u.tex, 0);
    gl.uniform2f(u.texelSize, 1 / this.imageWidth, 1 / this.imageHeight);

    gl.uniform1f(u.exposure, Number(s.exposure || 0));
    gl.uniform1f(u.contrast, Number(s.contrast || 0) / 100);
    gl.uniform1f(u.highlights, Number(s.highlights || 0) / 100);
    gl.uniform1f(u.shadows, Number(s.shadows || 0) / 100);
    gl.uniform1f(u.whites, Number(s.whites || 0) / 100);
    gl.uniform1f(u.blacks, Number(s.blacks || 0) / 100);
    gl.uniform1f(u.temp, Number(s.temp || 0) / 100);
    gl.uniform1f(u.tint, Number(s.tint || 0) / 100);
    gl.uniform1f(u.vibrance, Number(s.vibrance || 0) / 100);
    gl.uniform1f(u.saturation, Number(s.saturation || 0) / 100);
    gl.uniform1f(u.texture, Number(s.texture || 0) / 100);
    gl.uniform1f(u.clarity, Number(s.clarity || 0) / 100);
    gl.uniform1f(u.dehaze, Number(s.dehaze || 0) / 100);
    gl.uniform3f(
      u.grain,
      Math.max(0, Math.min(100, Number(s.grain || 0))) / 100,
      Math.max(0, Math.min(100, Number(s.grainSize ?? 25))) / 100,
      Math.max(0, Math.min(100, Number(s.grainRoughness ?? 50))) / 100,
    );
    const straightenDeg = Math.max(-15, Math.min(15, Number(s.straighten || 0)));
    gl.uniform1f(u.straightenRad, straightenDeg * (Math.PI / 180));
    gl.uniform1f(u.straightenScale, computeStraightenCropScale(straightenDeg, this.imageWidth, this.imageHeight));
    gl.uniform1f(u.aspect, this.imageWidth / Math.max(1, this.imageHeight));

    const hslFlat = this._hslFlat;
    for (let i = 0; i < HSL_CHANNELS.length; i += 1) {
      const ch = s.hsl?.[HSL_CHANNELS[i].key];
      hslFlat[i * 3] = Number(ch?.h || 0) / 100;
      hslFlat[i * 3 + 1] = Number(ch?.s || 0) / 100;
      hslFlat[i * 3 + 2] = Number(ch?.l || 0) / 100;
    }
    gl.uniform3fv(u.hsl, hslFlat);

    const cgActive = isColorGradingActive(s.colorGrading);
    gl.uniform1f(u.hasCg, cgActive ? 1.0 : 0.0);
    if (cgActive) {
      const cg = normalizeColorGrading(s.colorGrading);
      gl.uniform3f(u.cgShadows, cg.shadows.h / 360, cg.shadows.s / 100, cg.shadows.l / 100);
      gl.uniform3f(u.cgMidtones, cg.midtones.h / 360, cg.midtones.s / 100, cg.midtones.l / 100);
      gl.uniform3f(u.cgHighlights, cg.highlights.h / 360, cg.highlights.s / 100, cg.highlights.l / 100);
      gl.uniform2f(u.cgBlendBal, cg.blending / 100, cg.balance / 100);
    }

    const activeCurve = isToneCurveActive(s.toneCurve);
    gl.uniform1f(u.hasCurve, activeCurve ? 1.0 : 0.0);
    if (activeCurve && this.curveTexture) {
      const normPts = normalizeToneCurvePoints(s.toneCurve);
      const key = normPts.map((pt) => `${pt[0]}:${pt[1]}`).join(',');
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.curveTexture);
      if (key !== this._lastCurveKey) {
        const lut = buildToneCurveLut(normPts);
        const rgba = this._curveRgba;
        for (let i = 0; i < 256; i += 1) {
          const v = lut[i];
          rgba[i * 4] = v;
          rgba[i * 4 + 1] = v;
          rgba[i * 4 + 2] = v;
          rgba[i * 4 + 3] = 255;
        }
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
        this._lastCurveKey = key;
      }
      gl.uniform1i(u.curveLut, 1);
      gl.activeTexture(gl.TEXTURE0);
    }

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  destroy() {
    const gl = this.gl;
    if (this.texture) {
      gl.deleteTexture(this.texture);
      this.texture = null;
    }
    if (this.curveTexture) {
      gl.deleteTexture(this.curveTexture);
      this.curveTexture = null;
    }
    if (this.buffer) gl.deleteBuffer(this.buffer);
    if (this.program) gl.deleteProgram(this.program);
    try {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      // Ignore browsers that block manual context loss
    }
  }
}

export async function createPreviewProxy(file, maxEdge = 1600) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const w = bitmap.width;
    const h = bitmap.height;
    const scale = Math.min(1, maxEdge / Math.max(w, h));
    const pw = Math.max(1, Math.round(w * scale));
    const ph = Math.max(1, Math.round(h * scale));

    const canvas = document.createElement('canvas');
    canvas.width = pw;
    canvas.height = ph;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, pw, ph);

    const blob = await new Promise((resolve) => {
      canvas.toBlob((b) => resolve(b), 'image/webp', 0.86);
    });
    const finalBlob = blob || await new Promise((resolve) => {
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.88);
    });
    const thumbScale = Math.min(1, 220 / Math.max(w, h));
    const tw = Math.max(1, Math.round(w * thumbScale));
    const th = Math.max(1, Math.round(h * thumbScale));
    const tCanvas = document.createElement('canvas');
    tCanvas.width = tw;
    tCanvas.height = th;
    tCanvas.getContext('2d').drawImage(bitmap, 0, 0, tw, th);
    const thumbBlob = await new Promise((resolve) => {
      tCanvas.toBlob((b) => resolve(b), 'image/webp', 0.72);
    });

    return {
      proxyUrl: URL.createObjectURL(finalBlob),
      thumbUrl: URL.createObjectURL(thumbBlob || finalBlob),
      width: w,
      height: h,
      proxyBytes: finalBlob?.size || 0,
    };
  } finally {
    bitmap.close();
  }
}

export async function renderEditedImageBlob(
  file,
  settings,
  { format = 'jpeg', quality = 0.9, maxEdge = 0 } = {},
) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const canvas = document.createElement('canvas');
  let renderer = null;
  try {
    renderer = new WebGLPhotoRenderer(canvas);
    const maxTex = renderer.maxTextureSize;
    const targetLimit = maxEdge > 0 ? Math.min(maxEdge, maxTex) : maxTex;
    let source = bitmap;
    let downscaledCanvas = null;

    if (bitmap.width > targetLimit || bitmap.height > targetLimit) {
      const scale = targetLimit / Math.max(bitmap.width, bitmap.height);
      downscaledCanvas = document.createElement('canvas');
      downscaledCanvas.width = Math.max(1, Math.round(bitmap.width * scale));
      downscaledCanvas.height = Math.max(1, Math.round(bitmap.height * scale));
      downscaledCanvas.getContext('2d').drawImage(bitmap, 0, 0, downscaledCanvas.width, downscaledCanvas.height);
      source = downscaledCanvas;
    }

    renderer.setImage(source);
    renderer.render(settings);

    const mime = format === 'webp' ? 'image/webp' : 'image/jpeg';
    const clampedQuality = Math.min(1, Math.max(0.1, Number(quality) || 0.9));

    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error(`Could not encode ${format.toUpperCase()} output.`))),
        mime,
        clampedQuality,
      );
    });
    return blob;
  } finally {
    if (renderer) renderer.destroy();
    canvas.width = 1;
    canvas.height = 1;
    bitmap.close();
  }
}

export async function renderFullResJpegBlob(file, settings, quality = 0.9) {
  return renderEditedImageBlob(file, settings, { format: 'jpeg', quality, maxEdge: 0 });
}
