import { HSL_CHANNELS, clampSliderValue, createDefaultEditSettings, isToneCurveActive, normalizeColorGrading, normalizeToneCurvePoints } from './webglPhotoEngine.js';

const HSL_XMP_NAMES = {
  red: 'Red',
  orange: 'Orange',
  yellow: 'Yellow',
  green: 'Green',
  aqua: 'Aqua',
  blue: 'Blue',
  purple: 'Purple',
  magenta: 'Magenta',
};

function readXmpNumber(xml, tagName) {
  // Matches either XML attribute `crs:Exposure2012="+0.35"` or element `<crs:Exposure2012>+0.35</crs:Exposure2012>`
  const attrRe = new RegExp(`(?:^|[\\s<])${tagName}\\s*=\\s*["']([^"']+)["']`, 'i');
  const attrMatch = xml.match(attrRe);
  if (attrMatch) {
    const num = Number(attrMatch[1].trim());
    if (Number.isFinite(num)) return num;
  }
  const elRe = new RegExp(`<${tagName}[^>]*>\\s*([^<]+?)\\s*</${tagName}>`, 'i');
  const elMatch = xml.match(elRe);
  if (elMatch) {
    const num = Number(elMatch[1].trim());
    if (Number.isFinite(num)) return num;
  }
  return null;
}

function readXmpString(xml, tagName) {
  const attrRe = new RegExp(`(?:^|[\\s<])${tagName}\\s*=\\s*["']([^"']*)["']`, 'i');
  const attrMatch = xml.match(attrRe);
  if (attrMatch) return attrMatch[1].trim();
  const elRe = new RegExp(`<${tagName}[^>]*>\\s*([^<]*?)\\s*</${tagName}>`, 'i');
  const elMatch = xml.match(elRe);
  if (elMatch) return elMatch[1].trim();
  return null;
}

function escapeXmlAttr(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function parseXmpToEditSettings(xmlText = '') {
  const xml = String(xmlText || '');
  const settings = createDefaultEditSettings();

  const exposure = readXmpNumber(xml, 'crs:Exposure2012');
  if (exposure !== null) settings.exposure = clampSliderValue(exposure, -4, 4, 0.05);

  const contrast = readXmpNumber(xml, 'crs:Contrast2012');
  if (contrast !== null) settings.contrast = clampSliderValue(contrast, -100, 100, 1);

  const highlights = readXmpNumber(xml, 'crs:Highlights2012');
  if (highlights !== null) settings.highlights = clampSliderValue(highlights, -100, 100, 1);

  const shadows = readXmpNumber(xml, 'crs:Shadows2012');
  if (shadows !== null) settings.shadows = clampSliderValue(shadows, -100, 100, 1);

  const whites = readXmpNumber(xml, 'crs:Whites2012');
  if (whites !== null) settings.whites = clampSliderValue(whites, -100, 100, 1);

  const blacks = readXmpNumber(xml, 'crs:Blacks2012');
  if (blacks !== null) settings.blacks = clampSliderValue(blacks, -100, 100, 1);

  const incTemp = readXmpNumber(xml, 'crs:IncrementalTemperature');
  if (incTemp !== null) {
    settings.temp = clampSliderValue(incTemp, -100, 100, 1);
  } else {
    const absTemp = readXmpNumber(xml, 'crs:Temperature');
    if (absTemp !== null && absTemp >= 2000 && absTemp <= 50000) {
      // Map Kelvin offset relative to daylight 5500K onto -100..+100
      settings.temp = clampSliderValue(Math.round((absTemp - 5500) / 35), -100, 100, 1);
    } else if (absTemp !== null && absTemp >= -100 && absTemp <= 100) {
      settings.temp = clampSliderValue(absTemp, -100, 100, 1);
    }
  }

  const incTint = readXmpNumber(xml, 'crs:IncrementalTint');
  if (incTint !== null) {
    settings.tint = clampSliderValue(incTint, -100, 100, 1);
  } else {
    const tint = readXmpNumber(xml, 'crs:Tint');
    if (tint !== null) settings.tint = clampSliderValue(tint, -100, 100, 1);
  }

  const vibrance = readXmpNumber(xml, 'crs:Vibrance');
  if (vibrance !== null) settings.vibrance = clampSliderValue(vibrance, -100, 100, 1);

  const saturation = readXmpNumber(xml, 'crs:Saturation');
  if (saturation !== null) settings.saturation = clampSliderValue(saturation, -100, 100, 1);

  const texture = readXmpNumber(xml, 'crs:Texture');
  if (texture !== null) settings.texture = clampSliderValue(texture, -100, 100, 1);

  const clarity = readXmpNumber(xml, 'crs:Clarity2012');
  if (clarity !== null) settings.clarity = clampSliderValue(clarity, -100, 100, 1);

  const dehaze = readXmpNumber(xml, 'crs:Dehaze');
  if (dehaze !== null) settings.dehaze = clampSliderValue(dehaze, -100, 100, 1);

  const grainAmount = readXmpNumber(xml, 'crs:GrainAmount');
  if (grainAmount !== null) settings.grain = clampSliderValue(grainAmount, 0, 100, 1);

  const grainSize = readXmpNumber(xml, 'crs:GrainSize');
  if (grainSize !== null) settings.grainSize = clampSliderValue(grainSize, 0, 100, 1);

  const grainFrequency = readXmpNumber(xml, 'crs:GrainFrequency');
  if (grainFrequency !== null) settings.grainRoughness = clampSliderValue(grainFrequency, 0, 100, 1);

  const straighten = readXmpNumber(xml, 'crs:StraightenAngle');
  if (straighten !== null) settings.straighten = clampSliderValue(straighten, -15, 15, 0.1);

  for (const ch of HSL_CHANNELS) {
    const xmpName = HSL_XMP_NAMES[ch.key];
    const h = readXmpNumber(xml, `crs:HueAdjustment${xmpName}`);
    const s = readXmpNumber(xml, `crs:SaturationAdjustment${xmpName}`);
    const l = readXmpNumber(xml, `crs:LuminanceAdjustment${xmpName}`);
    if (h !== null) settings.hsl[ch.key].h = clampSliderValue(h, -100, 100, 1);
    if (s !== null) settings.hsl[ch.key].s = clampSliderValue(s, -100, 100, 1);
    if (l !== null) settings.hsl[ch.key].l = clampSliderValue(l, -100, 100, 1);
  }

  const cgShadowHue = readXmpNumber(xml, 'crs:ColorGradeShadowHue') ?? readXmpNumber(xml, 'crs:SplitToningShadowHue');
  const cgShadowSat = readXmpNumber(xml, 'crs:ColorGradeShadowSat') ?? readXmpNumber(xml, 'crs:SplitToningShadowSaturation');
  const cgShadowLum = readXmpNumber(xml, 'crs:ColorGradeShadowLum');
  const cgMidHue = readXmpNumber(xml, 'crs:ColorGradeMidtoneHue');
  const cgMidSat = readXmpNumber(xml, 'crs:ColorGradeMidtoneSat');
  const cgMidLum = readXmpNumber(xml, 'crs:ColorGradeMidtoneLum');
  const cgHighHue = readXmpNumber(xml, 'crs:ColorGradeHighlightHue') ?? readXmpNumber(xml, 'crs:SplitToningHighlightHue');
  const cgHighSat = readXmpNumber(xml, 'crs:ColorGradeHighlightSat') ?? readXmpNumber(xml, 'crs:SplitToningHighlightSaturation');
  const cgHighLum = readXmpNumber(xml, 'crs:ColorGradeHighlightLum');
  const cgBlending = readXmpNumber(xml, 'crs:ColorGradeBlending');
  const cgBalance = readXmpNumber(xml, 'crs:ColorGradeBalance') ?? readXmpNumber(xml, 'crs:SplitToningBalance');

  if (cgShadowHue !== null) settings.colorGrading.shadows.h = clampSliderValue(Math.round(((cgShadowHue % 360) + 360) % 360), 0, 360, 1);
  if (cgShadowSat !== null) settings.colorGrading.shadows.s = clampSliderValue(cgShadowSat, 0, 100, 1);
  if (cgShadowLum !== null) settings.colorGrading.shadows.l = clampSliderValue(cgShadowLum, -100, 100, 1);
  if (cgMidHue !== null) settings.colorGrading.midtones.h = clampSliderValue(Math.round(((cgMidHue % 360) + 360) % 360), 0, 360, 1);
  if (cgMidSat !== null) settings.colorGrading.midtones.s = clampSliderValue(cgMidSat, 0, 100, 1);
  if (cgMidLum !== null) settings.colorGrading.midtones.l = clampSliderValue(cgMidLum, -100, 100, 1);
  if (cgHighHue !== null) settings.colorGrading.highlights.h = clampSliderValue(Math.round(((cgHighHue % 360) + 360) % 360), 0, 360, 1);
  if (cgHighSat !== null) settings.colorGrading.highlights.s = clampSliderValue(cgHighSat, 0, 100, 1);
  if (cgHighLum !== null) settings.colorGrading.highlights.l = clampSliderValue(cgHighLum, -100, 100, 1);
  if (cgBlending !== null) settings.colorGrading.blending = clampSliderValue(cgBlending, 0, 100, 1);
  if (cgBalance !== null) settings.colorGrading.balance = clampSliderValue(cgBalance, -100, 100, 1);

  const rawRating = readXmpNumber(xml, 'xmp:Rating');
  const rating = rawRating !== null && rawRating >= 0 && rawRating <= 5 ? Math.round(rawRating) : null;
  const label = readXmpString(xml, 'xmp:Label') || null;

  const curveBlockMatch = xml.match(/<crs:ToneCurvePV2012[^>]*>([\s\S]*?)<\/crs:ToneCurvePV2012>/i);
  if (curveBlockMatch) {
    const parsedPts = [];
    const liRe = /<rdf:li[^>]*>\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*<\/rdf:li>/gi;
    let m;
    while ((m = liRe.exec(curveBlockMatch[1])) !== null) {
      parsedPts.push([Number(m[1]), Number(m[2])]);
    }
    if (parsedPts.length >= 2) {
      settings.toneCurve = normalizeToneCurvePoints(parsedPts);
    }
  }

  return { settings, rating, label };
}

function fmtSignedInt(val) {
  const n = Math.round(Number(val || 0));
  return n > 0 ? `+${n}` : `${n}`;
}

function fmtSignedFloat(val) {
  const n = Number(val || 0);
  const fixed = n.toFixed(2);
  return n > 0 ? `+${fixed}` : fixed;
}

export function buildXmpFromEditSettings(settings, options = {}) {
  const s = settings || createDefaultEditSettings();
  const rating = Number.isInteger(options.rating) && options.rating >= 0 && options.rating <= 5
    ? options.rating
    : 0;
  const presetName = String(options.name || 'StarShots Preset').trim() || 'StarShots Preset';

  const hslAttrs = [];
  for (const ch of HSL_CHANNELS) {
    const xmpName = HSL_XMP_NAMES[ch.key];
    const c = s.hsl?.[ch.key] || { h: 0, s: 0, l: 0 };
    hslAttrs.push(`   crs:HueAdjustment${xmpName}="${fmtSignedInt(c.h)}"`);
    hslAttrs.push(`   crs:SaturationAdjustment${xmpName}="${fmtSignedInt(c.s)}"`);
    hslAttrs.push(`   crs:LuminanceAdjustment${xmpName}="${fmtSignedInt(c.l)}"`);
  }

  return [
    '<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="StarShots WebGL Editor">',
    ' <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
    '  <rdf:Description rdf:about=""',
    '   xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"',
    '   xmlns:xmp="http://ns.adobe.com/xap/1.0/"',
    '   crs:PresetType="Normal"',
    '   crs:Version="15.0"',
    '   crs:ProcessVersion="11.0"',
    '   crs:HasSettings="True"',
    `   xmp:Rating="${rating}"`,
    `   crs:Exposure2012="${fmtSignedFloat(s.exposure)}"`,
    `   crs:Contrast2012="${fmtSignedInt(s.contrast)}"`,
    `   crs:Highlights2012="${fmtSignedInt(s.highlights)}"`,
    `   crs:Shadows2012="${fmtSignedInt(s.shadows)}"`,
    `   crs:Whites2012="${fmtSignedInt(s.whites)}"`,
    `   crs:Blacks2012="${fmtSignedInt(s.blacks)}"`,
    `   crs:IncrementalTemperature="${fmtSignedInt(s.temp)}"`,
    `   crs:IncrementalTint="${fmtSignedInt(s.tint)}"`,
    `   crs:Vibrance="${fmtSignedInt(s.vibrance)}"`,
    `   crs:Saturation="${fmtSignedInt(s.saturation)}"`,
    `   crs:Texture="${fmtSignedInt(s.texture)}"`,
    `   crs:Clarity2012="${fmtSignedInt(s.clarity)}"`,
    `   crs:Dehaze="${fmtSignedInt(s.dehaze)}"`,
    `   crs:GrainAmount="${Math.round(Math.max(0, Math.min(100, Number(s.grain || 0))))}"`,
    `   crs:GrainSize="${Math.round(Math.max(0, Math.min(100, Number(s.grainSize ?? 25))))}"`,
    `   crs:GrainFrequency="${Math.round(Math.max(0, Math.min(100, Number(s.grainRoughness ?? 50))))}"`,
    ...(Math.abs(Number(s.straighten || 0)) > 0.0001
      ? [`   crs:StraightenAngle="${Number(s.straighten).toFixed(1)}"`]
      : []),
    ...hslAttrs,
    ...(() => {
      const cg = normalizeColorGrading(s.colorGrading);
      return [
        `   crs:SplitToningShadowHue="${cg.shadows.h}"`,
        `   crs:SplitToningShadowSaturation="${cg.shadows.s}"`,
        `   crs:ColorGradeShadowLum="${fmtSignedInt(cg.shadows.l)}"`,
        `   crs:ColorGradeMidtoneHue="${cg.midtones.h}"`,
        `   crs:ColorGradeMidtoneSat="${cg.midtones.s}"`,
        `   crs:ColorGradeMidtoneLum="${fmtSignedInt(cg.midtones.l)}"`,
        `   crs:SplitToningHighlightHue="${cg.highlights.h}"`,
        `   crs:SplitToningHighlightSaturation="${cg.highlights.s}"`,
        `   crs:ColorGradeHighlightLum="${fmtSignedInt(cg.highlights.l)}"`,
        `   crs:ColorGradeBlending="${cg.blending}"`,
        `   crs:SplitToningBalance="${fmtSignedInt(cg.balance)}"`,
      ];
    })(),
    '   >',
    '   <crs:Name>',
    '    <rdf:Alt>',
    `     <rdf:li xml:lang="x-default">${escapeXmlAttr(presetName)}</rdf:li>`,
    '    </rdf:Alt>',
    '   </crs:Name>',
    ...(isToneCurveActive(s.toneCurve)
      ? [
          '   <crs:ToneCurvePV2012>',
          '    <rdf:Seq>',
          ...normalizeToneCurvePoints(s.toneCurve).map(([x, y]) => `     <rdf:li>${x}, ${y}</rdf:li>`),
          '    </rdf:Seq>',
          '   </crs:ToneCurvePV2012>',
        ]
      : []),
    '  </rdf:Description>',
    ' </rdf:RDF>',
    '</x:xmpmeta>',
    '',
  ].join('\n');
}

export function formatSequentialExportName({
  useSequential = false,
  prefix = 'IMG-',
  startNumber = 1,
  padLength = 3,
  index = 0,
  originalName = 'photo.jpg',
  extension = 'jpg',
} = {}) {
  const cleanExt = String(extension || 'jpg').replace(/^\.+/, '').toLowerCase() || 'jpg';
  if (!useSequential) {
    const base = String(originalName || 'photo').replace(/\.[^.]+$/, '');
    return `${base}.${cleanExt}`;
  }
  const cleanPrefix = String(prefix || '').replace(/[\\/:*?"<>|]+/g, '').trim() || 'IMG-';
  const start = Math.max(0, Math.floor(Number(startNumber) || 1));
  const pad = Math.max(1, Math.min(6, Math.floor(Number(padLength) || 3)));
  const seq = String(start + Math.max(0, Math.floor(Number(index) || 0))).padStart(pad, '0');
  return `${cleanPrefix}${seq}.${cleanExt}`;
}

async function inflateRawBytes(bytes) {
  if (typeof DecompressionStream !== 'function') {
    throw new Error('Browser does not support DEFLATE ZIP decompression.');
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

/**
 * Extracts all .xmp entries from a standard ZIP archive (supports STORE=0 and DEFLATE=8).
 * Returns [{ name, text }] ignoring macOS __MACOSX/ resource forks.
 */
export async function extractXmpFilesFromZip(arrayBuffer) {
  const bytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Locate End of Central Directory (EOCD) signature 0x06054b50 from the end
  let eocdOffset = -1;
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) throw new Error('Invalid ZIP archive.');

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  let cdOffset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder('utf-8');
  const results = [];

  for (let i = 0; i < totalEntries; i += 1) {
    if (cdOffset + 46 > bytes.length || view.getUint32(cdOffset, true) !== 0x02014b50) break;
    const method = view.getUint16(cdOffset + 10, true);
    const compSize = view.getUint32(cdOffset + 20, true);
    const nameLen = view.getUint16(cdOffset + 28, true);
    const extraLen = view.getUint16(cdOffset + 30, true);
    const commentLen = view.getUint16(cdOffset + 32, true);
    const localOffset = view.getUint32(cdOffset + 42, true);

    const rawName = decoder.decode(bytes.subarray(cdOffset + 46, cdOffset + 46 + nameLen));
    cdOffset += 46 + nameLen + extraLen + commentLen;

    const cleanName = rawName.split('/').pop() || '';
    if (!cleanName || rawName.includes('__MACOSX/') || cleanName.startsWith('._')) continue;
    if (!/\.xmp$/i.test(cleanName)) continue;

    if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== 0x04034b50) continue;
    const lNameLen = view.getUint16(localOffset + 26, true);
    const lExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const compData = bytes.subarray(dataStart, dataStart + compSize);

    let plainBytes = null;
    if (method === 0) {
      plainBytes = compData;
    } else if (method === 8) {
      plainBytes = await inflateRawBytes(compData);
    } else {
      continue;
    }
    results.push({ name: cleanName, text: decoder.decode(plainBytes) });
  }
  return results;
}

function stripXmpExtension(filename = '') {
  return String(filename || '').replace(/\.[^.]+$/, '').trim().toLowerCase();
}

function extractXmpTrailingNum(base = '') {
  const m = String(base || '').match(/(\d+)$/);
  return m ? String(Number(m[1])) : '';
}

/**
 * Matches parsed XMP entries to session photos in two passes:
 * 1. Exact case-insensitive basename match (consumes both the photo and the XMP entry).
 * 2. Trailing-number fallback ONLY among remaining unmatched photos and unused XMP entries
 *    (so e.g. @starshots.id-2.xmp never bleeds onto TMT-2.jpg after matching @starshots.id-2.jpg).
 */
export function matchXmpEntriesToPhotos(photos = [], xmpEntries = []) {
  const entryList = Array.isArray(xmpEntries) ? xmpEntries : [];
  const photoList = Array.isArray(photos) ? photos : [];

  const parsedEntries = entryList.map((entry, index) => {
    const base = stripXmpExtension(entry?.name);
    const parsed = entry?.parsed || parseXmpToEditSettings(entry?.text || '');
    return {
      index,
      name: String(entry?.name || ''),
      base,
      num: extractXmpTrailingNum(base),
      parsed,
    };
  });

  const entryByBase = new Map();
  for (const item of parsedEntries) {
    if (item.base && !entryByBase.has(item.base)) {
      entryByBase.set(item.base, item);
    }
  }

  const matchedPhotoIds = new Set();
  const usedEntryIndices = new Set();
  const matches = [];

  // Pass 1: exact basename matches consume both photo and XMP entry
  for (const photo of photoList) {
    if (!photo?.id) continue;
    const key = stripXmpExtension(photo.name);
    const hit = entryByBase.get(key);
    if (!hit) continue;
    matchedPhotoIds.add(photo.id);
    usedEntryIndices.add(hit.index);
    matches.push({ photo, entry: hit, matchType: 'exact' });
  }

  // Pass 2: trailing-number fallback only across unused entries & unmatched photos
  const unusedByNum = new Map();
  for (const item of parsedEntries) {
    if (usedEntryIndices.has(item.index) || !item.num) continue;
    if (!unusedByNum.has(item.num)) unusedByNum.set(item.num, item);
    else unusedByNum.set(item.num, null); // ambiguous duplicate number among unused entries
  }

  for (const photo of photoList) {
    if (!photo?.id || matchedPhotoIds.has(photo.id)) continue;
    const key = stripXmpExtension(photo.name);
    const num = extractXmpTrailingNum(key);
    if (!num) continue;
    const hit = unusedByNum.get(num);
    if (!hit || usedEntryIndices.has(hit.index)) continue;
    matchedPhotoIds.add(photo.id);
    usedEntryIndices.add(hit.index);
    matches.push({ photo, entry: hit, matchType: 'number' });
  }

  return matches;
}
