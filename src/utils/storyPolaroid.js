/**
 * 1-Tap Editorial Polaroid IG Story generator (1080x1920, 9:16).
 * - Collage mode (2-6 Hero photos): exact 16:10 tiles honoring focalX/focalY from /db.
 * - Single mode (1 photo): adapts to natural orientation (portrait or 16:10/landscape gallery print)
 *   so nothing is unexpectedly cropped.
 * - Clean Polaroid chin with client name only (editorial serif) + official inline black StarShots logo.
 */

const STORY_W = 1080;
const STORY_H = 1920;
const LOGO_PATH = '/logo.png';

let cachedLogoPromise = null;

/**
 * Extracts a clean display name (no YYMMDD date prefix, no parenthetical venue/occasion).
 * Example: "261030 Roselyn (Unico)" -> "Roselyn"
 */
export function extractStoryDisplayName(rawLabel = '') {
  let text = String(rawLabel || '').trim();
  if (!text || text.toUpperCase() === 'TBA') return '';
  text = text.replace(/^\d{6,8}[\s._-]+/, '').trim();
  text = text.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  text = text.replace(/\s+[—–-]\s+\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4}$/i, '').trim();
  return text;
}

/**
 * Computes source crop rectangle for CSS object-fit: cover + object-position (focalX%, focalY%).
 */
export function computeCoverCropRect(srcW, srcH, dstW, dstH, focalX = 50, focalY = 50) {
  const sw = Math.max(1, Number(srcW) || 1);
  const sh = Math.max(1, Number(srcH) || 1);
  const dw = Math.max(1, Number(dstW) || 1);
  const dh = Math.max(1, Number(dstH) || 1);
  const fx = Math.max(0, Math.min(100, Number.isFinite(Number(focalX)) ? Number(focalX) : 50)) / 100;
  const fy = Math.max(0, Math.min(100, Number.isFinite(Number(focalY)) ? Number(focalY) : 50)) / 100;

  const srcRatio = sw / sh;
  const dstRatio = dw / dh;

  if (srcRatio > dstRatio) {
    const cropW = sh * dstRatio;
    const sx = (sw - cropW) * fx;
    return { sx, sy: 0, sw: cropW, sh };
  }
  const cropH = sw / dstRatio;
  const sy = (sh - cropH) * fy;
  return { sx: 0, sy, sw, sh: cropH };
}

async function decodeBlobToImage(blob) {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(blob);
    } catch {
      // Fallback to HTMLImageElement
    }
  }
  return await new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err || new Error('Could not decode image.'));
    };
    img.src = url;
  });
}

async function fetchImageForCanvas(url) {
  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok) throw new Error('Could not load photo for story.');
  const blob = await res.blob();
  return await decodeBlobToImage(blob);
}

function getLogoBitmap() {
  if (!cachedLogoPromise) {
    cachedLogoPromise = fetchImageForCanvas(LOGO_PATH).catch((err) => {
      cachedLogoPromise = null;
      throw err;
    });
  }
  return cachedLogoPromise;
}

async function ensureEditorialFont() {
  if (typeof document === 'undefined' || !document.fonts) return;
  try {
    await Promise.race([
      Promise.all([
        document.fonts.load('400 78px "Cormorant Garamond"').catch(() => null),
        document.fonts.ready.catch(() => null),
      ]),
      new Promise((resolve) => setTimeout(resolve, 450)),
    ]);
  } catch {
    // Graceful fallback to Georgia / serif
  }
}

function drawCoverImage(ctx, bitmap, dx, dy, dw, dh, focalX = 50, focalY = 50) {
  const natW = bitmap.width || bitmap.naturalWidth || 1;
  const natH = bitmap.height || bitmap.naturalHeight || 1;
  const { sx, sy, sw, sh } = computeCoverCropRect(natW, natH, dw, dh, focalX, focalY);
  ctx.drawImage(bitmap, sx, sy, sw, sh, dx, dy, dw, dh);
}

function drawPolaroidChin(ctx, logoBitmap, displayName, chinTopY) {
  const safeName = extractStoryDisplayName(displayName);
  let cursorY = chinTopY;

  if (safeName) {
    let fontSize = 78;
    const maxTextW = STORY_W - 140;
    const family = '"Cormorant Garamond", Georgia, "Times New Roman", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#18181b';

    while (fontSize > 44) {
      ctx.font = `400 ${fontSize}px ${family}`;
      if (ctx.measureText(safeName).width <= maxTextW) break;
      fontSize -= 4;
    }
    ctx.fillText(safeName, STORY_W / 2, cursorY);
    cursorY += Math.round(fontSize * 1.08) + 34;

    // Subtle hairline divider
    ctx.strokeStyle = '#d4d4d8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(STORY_W / 2 - 28, cursorY);
    ctx.lineTo(STORY_W / 2 + 28, cursorY);
    ctx.stroke();
    cursorY += 36;
  } else {
    cursorY += 28;
  }

  if (logoBitmap) {
    const lw = 266;
    const natW = logoBitmap.width || logoBitmap.naturalWidth || 1;
    const natH = logoBitmap.height || logoBitmap.naturalHeight || 1;
    const lh = Math.round(lw * (natH / natW));
    ctx.drawImage(logoBitmap, Math.round((STORY_W - lw) / 2), cursorY, lw, lh);
  }
}

/**
 * Renders a 1080x1920 Polaroid Story JPEG Blob.
 * @param {{ photos: Array<{ imageUrl: string, focalX?: number, focalY?: number }>, name?: string, mode?: 'single' | 'collage' }} opts
 */
export async function renderPolaroidStoryBlob({ photos = [], name = '', mode = 'single' } = {}) {
  const validPhotos = (Array.isArray(photos) ? photos : []).filter((p) => p?.imageUrl);
  if (!validPhotos.length) throw new Error('No photo available for story.');

  const resolvedMode = mode === 'collage' && validPhotos.length >= 2 ? 'collage' : 'single';
  const targetList = resolvedMode === 'collage' ? validPhotos.slice(0, 6) : [validPhotos[0]];

  await ensureEditorialFont();
  const [logoBitmap, ...bitmaps] = await Promise.all([
    getLogoBitmap().catch(() => null),
    ...targetList.map((p) => fetchImageForCanvas(p.imageUrl)),
  ]);

  const canvas = document.createElement('canvas');
  canvas.width = STORY_W;
  canvas.height = STORY_H;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  // Pure white editorial Polaroid paper
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, STORY_W, STORY_H);

  try {
    if (resolvedMode === 'collage') {
      const mx = 64;
      const gap = 16;
      const cols = 2;
      const rows = Math.ceil(bitmaps.length / cols);
      const cellW = Math.floor((STORY_W - mx * 2 - gap * (cols - 1)) / cols);
      // Exact 16:10 ratio matching /db live preview & /g Hero Slideshow
      const cellH = Math.round(cellW * (10 / 16));
      const gridH = rows * cellH + (rows - 1) * gap;
      // Keep cleanly inside IG Story safe zones (top >= 170, bottom chin above reply bar)
      const topY = rows === 3 ? 270 : rows === 2 ? 410 : 540;

      for (let i = 0; i < bitmaps.length; i += 1) {
        const r = Math.floor(i / cols);
        const c = i % cols;
        // Center single orphan tile on the last row if odd photo count (e.g., 3 or 5)
        const isLastOrphan = bitmaps.length % 2 === 1 && i === bitmaps.length - 1;
        const x = isLastOrphan ? Math.round((STORY_W - cellW) / 2) : mx + c * (cellW + gap);
        const y = topY + r * (cellH + gap);
        const meta = targetList[i];
        drawCoverImage(ctx, bitmaps[i], x, y, cellW, cellH, meta?.focalX ?? 50, meta?.focalY ?? 50);
      }

      drawPolaroidChin(ctx, logoBitmap, name, topY + gridH + 104);
    } else {
      const bm = bitmaps[0];
      const meta = targetList[0];
      const natW = bm.width || bm.naturalWidth || 1;
      const natH = bm.height || bm.naturalHeight || 1;
      const mx = 72;
      const frameW = STORY_W - mx * 2;
      const hasCustomFocal =
        (Number.isFinite(Number(meta?.focalX)) && Math.round(Number(meta.focalX)) !== 50)
        || (Number.isFinite(Number(meta?.focalY)) && Math.round(Number(meta.focalY)) !== 50);

      let frameH;
      let topY;
      if (natH >= natW) {
        // Portrait or square: honor natural aspect up to classic 4:5.1 Polaroid height
        frameH = Math.min(1160, Math.max(760, Math.round(frameW * (natH / natW))));
        topY = Math.max(176, Math.round((1340 - frameH) / 2) + 90);
      } else if (hasCustomFocal) {
        // Landscape Hero photo with explicit /db 16:10 framing
        frameH = Math.round(frameW * (10 / 16));
        topY = 440;
      } else {
        // Natural landscape gallery print (no horizontal slicing!)
        frameH = Math.min(820, Math.max(540, Math.round(frameW * (natH / natW))));
        topY = Math.round((1280 - frameH) / 2) + 120;
      }

      drawCoverImage(ctx, bm, mx, topY, frameW, frameH, meta?.focalX ?? 50, meta?.focalY ?? 50);
      drawPolaroidChin(ctx, logoBitmap, name, topY + frameH + 104);
    }
  } finally {
    for (const bm of bitmaps) {
      if (bm && typeof bm.close === 'function') bm.close();
    }
  }

  return await new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Could not generate Story image.'))),
      'image/jpeg',
      0.94,
    );
  });
}

function buildStoryFilename(name = '', mode = 'single') {
  const clean = extractStoryDisplayName(name)
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const suffix = mode === 'collage' ? 'Story-Collage' : 'Story';
  return clean ? `StarShots-${clean}-${suffix}.jpg` : `StarShots-${suffix}.jpg`;
}

/**
 * Generates and shares (1-tap Web Share API on mobile/tablet) or downloads the Polaroid Story.
 */
export async function shareOrDownloadStoryPolaroid({ photos = [], name = '', mode = 'single' } = {}) {
  const resolvedMode = mode === 'collage' && photos.length >= 2 ? 'collage' : 'single';
  const blob = await renderPolaroidStoryBlob({ photos, name, mode: resolvedMode });
  const filename = buildStoryFilename(name, resolvedMode);
  const file = new File([blob], filename, { type: 'image/jpeg' });
  const cleanName = extractStoryDisplayName(name);
  const title = cleanName ? `StarShots — ${cleanName}` : 'StarShots';

  if (
    typeof navigator !== 'undefined'
    && typeof navigator.share === 'function'
    && typeof navigator.canShare === 'function'
    && navigator.canShare({ files: [file] })
  ) {
    try {
      await navigator.share({ title, files: [file] });
      return { method: 'share', filename };
    } catch (err) {
      if (err && err.name === 'AbortError') return { method: 'cancelled', filename };
      // Fall through to direct download if OS share fails
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return { method: 'download', filename };
}
