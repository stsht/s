import { stripFileExtension } from './printSelection.js';

export const RAW_EXTENSIONS = new Set([
  'cr2', 'cr3', 'nef', 'nrw', 'arw', 'srf', 'sr2',
  'dng', 'raf', 'orf', 'rw2', 'pef', 'srw', 'x3f', '3fr', 'iiq',
]);

export const IMAGE_EXTENSIONS = new Set([
  'jpg', 'jpeg', 'png', 'webp', 'heic', 'heif', 'avif', 'bmp', 'tif', 'tiff',
]);

export const CULL_FILE_ACCEPT = [
  'image/*',
  ...Array.from(RAW_EXTENSIONS).map((ext) => `.${ext}`),
].join(',');

export const COLOR_LABELS = [
  { key: 'red', label: 'Red', hex: '#ef4444', shortcut: '6', xmp: 'Red' },
  { key: 'yellow', label: 'Yellow', hex: '#eab308', shortcut: '7', xmp: 'Yellow' },
  { key: 'green', label: 'Green', hex: '#22c55e', shortcut: '8', xmp: 'Green' },
  { key: 'blue', label: 'Blue', hex: '#3b82f6', shortcut: '9', xmp: 'Blue' },
  { key: 'purple', label: 'Purple', hex: '#a855f7', shortcut: '', xmp: 'Purple' },
];

export const SOFT_SHARPNESS_THRESHOLD = 32;

// Must match cleanPrintPhotoFilename() in _worker.js byte-for-byte
export function cleanCullFilename(name = '') {
  const base = String(name || '').trim().split(/[\\/]/).pop() || 'photo.jpg';
  return base.slice(0, 180);
}

export function getFileExtension(name = '') {
  const m = String(name || '').trim().match(/\.([a-z0-9]{2,5})$/i);
  return m ? m[1].toLowerCase() : '';
}

export function isRawFilename(name = '') {
  return RAW_EXTENSIONS.has(getFileExtension(name));
}

export function isSupportedCullFile(file) {
  if (!file) return false;
  const name = String(file.name || '').trim();
  if (!name || name.startsWith('.') || name.startsWith('._')) return false;
  const ext = getFileExtension(name);
  if (RAW_EXTENSIONS.has(ext) || IMAGE_EXTENSIONS.has(ext)) return true;
  if (typeof file.type === 'string' && file.type.startsWith('image/')) return true;
  return false;
}

/**
 * Inspect SOF0/SOF1/SOF2 marker inside a JPEG slice to read pixel dimensions.
 */
function readJpegDimensions(bytes, start, end) {
  let i = start + 2;
  const limit = Math.min(end, start + 65536);
  while (i + 4 < limit) {
    if (bytes[i] !== 0xff) {
      i += 1;
      continue;
    }
    while (i < limit && bytes[i] === 0xff) i += 1;
    if (i >= limit) break;
    const marker = bytes[i];
    i += 1;
    // Standalone markers
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue;
    }
    if (marker === 0xda) break; // SOS - image data starts
    if (i + 2 > limit) break;
    const segLen = (bytes[i] << 8) | bytes[i + 1];
    if (segLen < 2) break;
    if ((marker === 0xc0 || marker === 0xc1 || marker === 0xc2) && i + 7 <= limit) {
      const height = (bytes[i + 3] << 8) | bytes[i + 4];
      const width = (bytes[i + 5] << 8) | bytes[i + 6];
      if (width > 0 && height > 0) return { width, height };
    }
    i += segLen;
  }
  return null;
}

/**
 * Extract the largest embedded JPEG preview from a camera RAW buffer
 * (CR3, CR2, NEF, ARW, DNG, RAF, ORF, RW2, etc.) without full RAW decoding.
 */
export function extractEmbeddedJpegFromRaw(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const len = bytes.length;
  const candidates = [];

  for (let i = 0; i < len - 4; i += 1) {
    // Look for JPEG SOI (FF D8) followed by a valid marker (FF E0..EF, FF DB, FF C0, FF C4)
    if (bytes[i] !== 0xff || bytes[i + 1] !== 0xd8 || bytes[i + 2] !== 0xff) continue;
    const m = bytes[i + 3];
    if (!((m >= 0xe0 && m <= 0xef) || m === 0xdb || m === 0xc0 || m === 0xc4)) continue;

    // Walk JPEG segments cleanly to find the true EOI (FF D9)
    let pos = i + 2;
    let foundEnd = -1;
    let width = 0;
    let height = 0;
    let valid = true;

    while (pos + 2 < len) {
      if (bytes[pos] !== 0xff) {
        valid = false;
        break;
      }
      while (pos < len && bytes[pos] === 0xff) pos += 1;
      if (pos >= len) {
        valid = false;
        break;
      }
      const marker = bytes[pos];
      pos += 1;

      if (marker === 0xd9) {
        foundEnd = pos;
        break;
      }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        continue;
      }
      if (marker === 0xda) {
        // Start of Scan: skip SOS header then scan entropy-coded data for unescaped FF D9
        if (pos + 2 > len) { valid = false; break; }
        const sosLen = (bytes[pos] << 8) | bytes[pos + 1];
        pos += sosLen;
        while (pos + 1 < len) {
          if (bytes[pos] === 0xff) {
            const next = bytes[pos + 1];
            if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
              pos += 2;
              continue;
            }
            if (next === 0xd9) {
              foundEnd = pos + 2;
              break;
            }
            if (next === 0xff) {
              pos += 1;
              continue;
            }
          }
          pos += 1;
        }
        break;
      }

      if (pos + 2 > len) { valid = false; break; }
      const segLen = (bytes[pos] << 8) | bytes[pos + 1];
      if (segLen < 2 || pos + segLen > len) { valid = false; break; }
      if ((marker === 0xc0 || marker === 0xc1 || marker === 0xc2) && segLen >= 7) {
        height = (bytes[pos + 3] << 8) | bytes[pos + 4];
        width = (bytes[pos + 5] << 8) | bytes[pos + 6];
      }
      pos += segLen;
    }

    if (valid && foundEnd > i + 1024) {
      const byteLen = foundEnd - i;
      if (!width || !height) {
        const dims = readJpegDimensions(bytes, i, foundEnd);
        if (dims) {
          width = dims.width;
          height = dims.height;
        }
      }
      const pixels = width * height;
      // Ignore tiny EXIF thumbnails (< 320px wide) unless nothing else exists
      candidates.push({ start: i, end: foundEnd, byteLen, width, height, pixels });
      i = foundEnd - 1;
    }
  }

  if (!candidates.length) return null;
  candidates.sort((a, b) => (b.pixels - a.pixels) || (b.byteLen - a.byteLen));
  const best = candidates[0];
  return bytes.slice(best.start, best.end);
}

/**
 * Parse a compact set of EXIF tags (DateTimeOriginal, ISO, ExposureTime,
 * FNumber, FocalLength, Model, Orientation) from a JPEG or TIFF/RAW buffer.
 */
export function parseExifFromBuffer(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 16) return null;

  const parseTiffAt = (tiffStart) => {
    if (tiffStart < 0 || tiffStart + 8 > bytes.length) return null;
    const b0 = bytes[tiffStart];
    const b1 = bytes[tiffStart + 1];
    let little = false;
    if (b0 === 0x49 && b1 === 0x49) little = true;
    else if (b0 === 0x4d && b1 === 0x4d) little = false;
    else return null;

    const magic = view.getUint16(tiffStart + 2, little);
    if (magic !== 42) return null;

    const firstIfd = view.getUint32(tiffStart + 4, little);
    const result = {};

    const readAscii = (offset, count) => {
      const abs = tiffStart + offset;
      if (abs < 0 || abs + count > bytes.length) return '';
      let out = '';
      for (let k = 0; k < count; k += 1) {
        const ch = bytes[abs + k];
        if (ch === 0) break;
        if (ch >= 32 && ch <= 126) out += String.fromCharCode(ch);
      }
      return out.trim();
    };

    const readRational = (offset) => {
      const abs = tiffStart + offset;
      if (abs < 0 || abs + 8 > bytes.length) return null;
      const num = view.getUint32(abs, little);
      const den = view.getUint32(abs + 4, little);
      if (!den) return null;
      return { num, den, value: num / den };
    };

    const readIfd = (relOffset, depth = 0) => {
      if (depth > 3 || relOffset <= 0) return;
      const abs = tiffStart + relOffset;
      if (abs + 2 > bytes.length) return;
      const count = view.getUint16(abs, little);
      if (count > 512) return;
      for (let idx = 0; idx < count; idx += 1) {
        const entry = abs + 2 + idx * 12;
        if (entry + 12 > bytes.length) break;
        const tag = view.getUint16(entry, little);
        const type = view.getUint16(entry + 2, little);
        const numValues = view.getUint32(entry + 4, little);
        const valueOrOffset = view.getUint32(entry + 8, little);

        if (tag === 0x8769) {
          // ExifIFD pointer
          readIfd(valueOrOffset, depth + 1);
        } else if (tag === 0x0110 && type === 2) {
          // Model
          const str = numValues <= 4
            ? readAscii(entry + 8 - tiffStart, numValues)
            : readAscii(valueOrOffset, numValues);
          if (str) result.camera = str.slice(0, 60);
        } else if (tag === 0x0112 && type === 3) {
          // Orientation
          result.orientation = view.getUint16(entry + 8, little);
        } else if ((tag === 0x9003 || tag === 0x9004 || tag === 0x0132) && type === 2) {
          // DateTimeOriginal (preferred), CreateDate, ModifyDate
          const raw = numValues <= 4
            ? readAscii(entry + 8 - tiffStart, numValues)
            : readAscii(valueOrOffset, numValues);
          const iso = parseExifDateString(raw);
          if (iso && (!result.capturedAt || tag === 0x9003)) {
            result.capturedAt = iso;
          }
        } else if (tag === 0x8827 && (type === 3 || type === 4)) {
          // ISOSpeedRatings
          const isoVal = type === 3
            ? view.getUint16(entry + 8, little)
            : view.getUint32(entry + 8, little);
          if (isoVal > 0 && isoVal < 2000000) result.iso = isoVal;
        } else if (tag === 0x829a && type === 5) {
          // ExposureTime
          const rat = readRational(valueOrOffset);
          if (rat && rat.value > 0) result.shutter = formatShutter(rat.value);
        } else if (tag === 0x829d && type === 5) {
          // FNumber
          const rat = readRational(valueOrOffset);
          if (rat && rat.value > 0 && rat.value < 128) {
            result.aperture = `f/${Number(rat.value.toFixed(1))}`;
          }
        } else if (tag === 0x920a && type === 5) {
          // FocalLength
          const rat = readRational(valueOrOffset);
          if (rat && rat.value > 0 && rat.value < 5000) {
            result.focal = `${Math.round(rat.value)}mm`;
          }
        }
      }
    };

    readIfd(firstIfd, 0);
    return Object.keys(result).length ? result : null;
  };

  // Case 1: Standard JPEG -> find APP1 Exif header
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let pos = 2;
    const scanLimit = Math.min(bytes.length, 262144);
    while (pos + 4 < scanLimit) {
      if (bytes[pos] !== 0xff) break;
      const marker = bytes[pos + 1];
      if (marker === 0xda || marker === 0xd9) break;
      const segLen = view.getUint16(pos + 2, false);
      if (segLen < 2 || pos + 2 + segLen > bytes.length) break;
      if (
        marker === 0xe1
        && segLen > 8
        && bytes[pos + 4] === 0x45 // E
        && bytes[pos + 5] === 0x78 // x
        && bytes[pos + 6] === 0x69 // i
        && bytes[pos + 7] === 0x66 // f
        && bytes[pos + 8] === 0x00
        && bytes[pos + 9] === 0x00
      ) {
        const parsed = parseTiffAt(pos + 10);
        if (parsed) return parsed;
      }
      pos += 2 + segLen;
    }
  }

  // Case 2: TIFF-based RAW (CR2, NEF, ARW, DNG, PEF, etc.) starts directly with II*\0 or MM\0*
  if ((bytes[0] === 0x49 && bytes[1] === 0x49) || (bytes[0] === 0x4d && bytes[1] === 0x4d)) {
    const parsed = parseTiffAt(0);
    if (parsed) return parsed;
  }

  return null;
}

export function parseExifDateString(raw = '') {
  const m = String(raw || '').trim().match(/^(\d{4}):(\d{2}):(\d{2})\s+(\d{2}):(\d{2}):(\d{2})$/);
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m;
  if (y === '0000') return null;
  const dt = new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}Z`);
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toISOString();
}

function formatShutter(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  if (seconds >= 0.4) return `${Number(seconds.toFixed(1))}s`;
  const denom = Math.round(1 / seconds);
  return denom > 0 ? `1/${denom}` : '';
}

/**
 * Fast focus sharpness estimator: computes Laplacian variance on a centered
 * 256x256 grayscale crop (returns integer score; lower = softer/blurry).
 */
export function computeSharpnessFromBitmap(source) {
  try {
    const srcW = source.width || source.naturalWidth || 0;
    const srcH = source.height || source.naturalHeight || 0;
    if (!srcW || !srcH) return null;

    const patch = 256;
    const canvas = document.createElement('canvas');
    canvas.width = patch;
    canvas.height = patch;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    // Sample the central 55% of the frame where subjects normally sit
    const cropSize = Math.max(16, Math.round(Math.min(srcW, srcH) * 0.55));
    const sx = Math.max(0, Math.round((srcW - cropSize) / 2));
    const sy = Math.max(0, Math.round((srcH - cropSize) / 2));
    ctx.drawImage(source, sx, sy, cropSize, cropSize, 0, 0, patch, patch);

    const data = ctx.getImageData(0, 0, patch, patch).data;
    const gray = new Float32Array(patch * patch);
    for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
      gray[p] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    }

    let sum = 0;
    let sumSq = 0;
    let count = 0;
    for (let y = 1; y < patch - 1; y += 1) {
      const row = y * patch;
      for (let x = 1; x < patch - 1; x += 1) {
        const idx = row + x;
        const lap = (4 * gray[idx]) - gray[idx - 1] - gray[idx + 1] - gray[idx - patch] - gray[idx + patch];
        sum += lap;
        sumSq += lap * lap;
        count += 1;
      }
    }
    if (!count) return null;
    const mean = sum / count;
    const variance = Math.max(0, (sumSq / count) - (mean * mean));
    return Math.round(Math.sqrt(variance) * 10) / 10;
  } catch {
    return null;
  }
}

async function decodeToBitmap(blob) {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(blob, { imageOrientation: 'from-image' });
    } catch {
      return await createImageBitmap(blob);
    }
  }
  return await new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = (err) => { URL.revokeObjectURL(url); reject(err); };
    img.src = url;
  });
}

async function encodeBitmapToWebp(bitmap, maxDim, quality) {
  const w = bitmap.width || bitmap.naturalWidth || 1;
  const h = bitmap.height || bitmap.naturalHeight || 1;
  const scale = Math.min(1, maxDim / Math.max(w, h));
  const targetW = Math.max(1, Math.round(w * scale));
  const targetH = Math.max(1, Math.round(h * scale));
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, targetW, targetH);

  const webp = await new Promise((resolve) => canvas.toBlob((out) => resolve(out), 'image/webp', quality));
  if (webp && webp.type === 'image/webp') return webp;
  return await new Promise((resolve, reject) => {
    canvas.toBlob(
      (out) => (out ? resolve(out) : reject(new Error('Could not encode image.'))),
      'image/jpeg',
      Math.min(0.92, quality + 0.04)
    );
  });
}

/**
 * Full client-side upload preprocessing:
 * - Extracts embedded JPEG from RAW files (CR3/CR2/NEF/ARW/DNG/RAF/etc.)
 * - Parses EXIF metadata + capture timestamp
 * - Encodes sharp 2400px WebP preview (for crisp 2x focus check) + 420px WebP thumb (instant grid/filmstrip)
 * - Estimates center-frame sharpness score
 */
export async function processCullUploadFile(file) {
  const rawMode = isRawFilename(file?.name || '');
  let sourceBlob = file;
  let exif = null;

  if (rawMode) {
    const buf = await file.arrayBuffer();
    const rawExif = parseExifFromBuffer(buf);
    const jpegBytes = extractEmbeddedJpegFromRaw(buf);
    if (!jpegBytes) {
      throw new Error(`No embedded JPEG preview found in ${file.name}`);
    }
    const jpegExif = parseExifFromBuffer(jpegBytes);
    exif = { ...(jpegExif || {}), ...(rawExif || {}) };
    sourceBlob = new Blob([jpegBytes], { type: 'image/jpeg' });
  } else {
    // Read only first 256 KB for EXIF to avoid double-allocating huge files
    try {
      const headBuf = await file.slice(0, 262144).arrayBuffer();
      exif = parseExifFromBuffer(headBuf);
    } catch {
      exif = null;
    }
  }

  let bitmap;
  try {
    bitmap = await decodeToBitmap(sourceBlob);
  } catch {
    throw new Error(`Unsupported or unreadable image: ${file.name}`);
  }

  try {
    const sharpness = computeSharpnessFromBitmap(bitmap);
    const [previewBlob, thumbBlob] = await Promise.all([
      encodeBitmapToWebp(bitmap, 2400, 0.84),
      encodeBitmapToWebp(bitmap, 420, 0.72),
    ]);

    const capturedAt = exif?.capturedAt
      || (Number.isFinite(file.lastModified) && file.lastModified > 0
        ? new Date(file.lastModified).toISOString()
        : null);

    const cleanExif = exif
      ? {
          ...(exif.camera ? { camera: exif.camera } : {}),
          ...(exif.focal ? { focal: exif.focal } : {}),
          ...(exif.aperture ? { aperture: exif.aperture } : {}),
          ...(exif.shutter ? { shutter: exif.shutter } : {}),
          ...(exif.iso ? { iso: exif.iso } : {}),
        }
      : null;

    return {
      previewBlob,
      thumbBlob,
      capturedAt,
      exif: cleanExif && Object.keys(cleanExif).length ? cleanExif : null,
      sharpness,
      isRaw: rawMode,
      bytes: (previewBlob?.size || 0) + (thumbBlob?.size || 0),
    };
  } finally {
    if (typeof bitmap?.close === 'function') bitmap.close();
  }
}

/**
 * Group chronologically adjacent shots taken within `windowSec` seconds into Burst clusters.
 * Returns a Map<photoId, { burstId, index, size, photoIds }>.
 */
export function buildBurstMap(photos = [], windowSec = 2.5) {
  const map = new Map();
  if (!Array.isArray(photos) || photos.length < 2) return map;

  const timed = photos
    .map((p) => ({
      photo: p,
      ts: p?.captured_at ? Date.parse(p.captured_at) : Number.NaN,
    }))
    .filter((item) => Number.isFinite(item.ts));

  if (timed.length < 2) return map;
  timed.sort((a, b) => a.ts - b.ts);

  const windowMs = Math.max(250, windowSec * 1000);
  let cluster = [timed[0]];
  let burstCounter = 0;

  const flush = () => {
    if (cluster.length >= 2) {
      burstCounter += 1;
      const burstId = `burst-${burstCounter}`;
      const ids = cluster.map((c) => c.photo.id);
      cluster.forEach((c, idx) => {
        map.set(c.photo.id, {
          burstId,
          index: idx + 1,
          size: cluster.length,
          photoIds: ids,
        });
      });
    }
  };

  for (let i = 1; i < timed.length; i += 1) {
    if (timed[i].ts - timed[i - 1].ts <= windowMs) {
      cluster.push(timed[i]);
    } else {
      flush();
      cluster = [timed[i]];
    }
  }
  flush();
  return map;
}

function escapeXml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Generate a standards-compliant Adobe XMP sidecar file readable by
 * Lightroom Classic, Adobe Bridge, Capture One, and Photo Mechanic.
 */
export function buildXmpSidecar(photo) {
  const rawRating = Number(photo?.rating || 0);
  const status = String(photo?.status || 'unflagged');
  // In Lightroom/Bridge XMP: -1 = Rejected, 0..5 = star rating
  const xmpRating = status === 'rejected' ? -1 : Math.min(5, Math.max(0, rawRating));
  const colorObj = COLOR_LABELS.find((c) => c.key === photo?.color_label);
  const labelAttr = colorObj ? `\n      xmp:Label="${escapeXml(colorObj.xmp)}"` : '';
  const goodAttr = status === 'picked' ? '\n      xmpDM:good="True"' : '';
  const taggedAttr = status === 'picked' ? '\n      photomechanic:Tagged="True"' : '';

  return `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="StarShots Culling">
  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
    <rdf:Description rdf:about=""
      xmlns:xmp="http://ns.adobe.com/xap/1.0/"
      xmlns:xmpDM="http://ns.adobe.com/xmp/1.0/DynamicMedia/"
      xmlns:photomechanic="http://ns.camerabits.com/photomechanic/1.0/"
      xmp:Rating="${xmpRating}"${labelAttr}${goodAttr}${taggedAttr}/>
  </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>\n`;
}

// Pure-JS CRC32 table for zero-dependency ZIP archive generation
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Pack an array of `{ name: string, content: string | Uint8Array }` entries
 * into a standard uncompressed (STORE) ZIP Uint8Array.
 */
export function buildZipArchive(entries = []) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(String(entry.name || 'file.txt'));
    const dataBytes = entry.content instanceof Uint8Array
      ? entry.content
      : encoder.encode(String(entry.content || ''));
    const crc = crc32(dataBytes);
    const size = dataBytes.length;

    // Local file header (30 bytes + name)
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);       // version needed
    lv.setUint16(6, 0x0800, true);   // UTF-8 filename flag
    lv.setUint16(8, 0, true);        // STORE (no compression)
    lv.setUint16(10, 0, true);       // time
    lv.setUint16(12, 0x5421, true);  // date
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);

    localParts.push(local, dataBytes);

    // Central directory header (46 bytes + name)
    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centralParts.push(central);

    offset += local.length + size;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalSize);
  let cursor = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}

export function buildXmpZipBlob(photos = []) {
  const seen = new Set();
  const entries = [];
  for (const photo of photos) {
    const stem = stripFileExtension(photo?.filename || '').trim();
    if (!stem) continue;
    const key = stem.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({
      name: `${stem}.xmp`,
      content: buildXmpSidecar(photo),
    });
  }
  const bytes = buildZipArchive(entries);
  return new Blob([bytes], { type: 'application/zip' });
}

function csvCell(val) {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function buildCullCsv(photos = []) {
  const header = ['filename', 'stem', 'status', 'rating', 'color_label', 'captured_at', 'camera', 'focal', 'aperture', 'shutter', 'iso', 'sharpness'];
  const lines = [header.join(',')];
  for (const p of photos) {
    const ex = p?.exif && typeof p.exif === 'object' ? p.exif : {};
    lines.push([
      p?.filename || '',
      stripFileExtension(p?.filename || ''),
      p?.status || 'unflagged',
      Number(p?.rating || 0),
      p?.color_label || '',
      p?.captured_at || '',
      ex.camera || '',
      ex.focal || '',
      ex.aperture || '',
      ex.shutter || '',
      ex.iso || '',
      p?.sharpness ?? '',
    ].map(csvCell).join(','));
  }
  return lines.join('\n');
}

export function formatBytes(bytes = 0) {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return '0 MB';
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatExifSummary(exif, capturedAt) {
  const parts = [];
  if (exif?.camera) parts.push(exif.camera);
  if (exif?.focal) parts.push(exif.focal);
  if (exif?.aperture) parts.push(exif.aperture);
  if (exif?.shutter) parts.push(exif.shutter);
  if (exif?.iso) parts.push(`ISO ${exif.iso}`);
  if (capturedAt) {
    const dt = new Date(capturedAt);
    if (!Number.isNaN(dt.getTime())) {
      parts.push(dt.toISOString().slice(11, 19));
    }
  }
  return parts.join(' · ');
}

export function daysUntilExpiry(isoDate) {
  if (!isoDate) return null;
  const ms = Date.parse(isoDate) - Date.now();
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, Math.ceil(ms / (24 * 60 * 60 * 1000)));
}

/**
 * Recursively collect dropped files (supports dragging entire folders).
 */
export async function collectDroppedFiles(dataTransfer) {
  const items = Array.from(dataTransfer?.items || []);
  const entries = items
    .map((item) => (typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null))
    .filter(Boolean);

  if (!entries.length) {
    return Array.from(dataTransfer?.files || []);
  }

  const out = [];
  const walk = async (entry) => {
    if (entry.isFile) {
      const file = await new Promise((resolve) => entry.file(resolve, () => resolve(null)));
      if (file) out.push(file);
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      let batch;
      do {
        batch = await new Promise((resolve) => reader.readEntries(resolve, () => resolve([])));
        for (const child of batch) {
          await walk(child);
        }
      } while (batch.length > 0);
    }
  };

  for (const entry of entries) {
    await walk(entry);
  }
  return out;
}

export const CULL_ZOOM_LEVELS = [
  { key: 'fit', label: 'Fit', scale: 1 },
  { key: '100', label: '100%', scale: 2 },
  { key: '200', label: '200%', scale: 3 },
  { key: '400', label: '400%', scale: 4 },
];

export function clampCullZoom(scale = 1) {
  const n = Number(scale);
  if (!Number.isFinite(n) || n <= 1.01) return 1;
  return Math.min(4, Math.round(n * 100) / 100);
}

export function getNextCullZoomScale(currentScale = 1) {
  const cur = clampCullZoom(currentScale);
  const next = CULL_ZOOM_LEVELS.find((lvl) => lvl.scale > cur + 0.05);
  return next ? next.scale : 1;
}

export function rotateCullAngle(current = 0, delta = 90) {
  const base = Number(current) || 0;
  const step = Number(delta) || 0;
  return (((base + step) % 360) + 360) % 360;
}
