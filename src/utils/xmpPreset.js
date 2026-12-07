import { HSL_CHANNELS, clampSliderValue, createDefaultEditSettings } from './webglPhotoEngine.js';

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

  for (const ch of HSL_CHANNELS) {
    const xmpName = HSL_XMP_NAMES[ch.key];
    const h = readXmpNumber(xml, `crs:HueAdjustment${xmpName}`);
    const s = readXmpNumber(xml, `crs:SaturationAdjustment${xmpName}`);
    const l = readXmpNumber(xml, `crs:LuminanceAdjustment${xmpName}`);
    if (h !== null) settings.hsl[ch.key].h = clampSliderValue(h, -100, 100, 1);
    if (s !== null) settings.hsl[ch.key].s = clampSliderValue(s, -100, 100, 1);
    if (l !== null) settings.hsl[ch.key].l = clampSliderValue(l, -100, 100, 1);
  }

  const rawRating = readXmpNumber(xml, 'xmp:Rating');
  const rating = rawRating !== null && rawRating >= 0 && rawRating <= 5 ? Math.round(rawRating) : null;
  const label = readXmpString(xml, 'xmp:Label') || null;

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
    ...hslAttrs,
    '   >',
    '   <crs:Name>',
    '    <rdf:Alt>',
    `     <rdf:li xml:lang="x-default">${escapeXmlAttr(presetName)}</rdf:li>`,
    '    </rdf:Alt>',
    '   </crs:Name>',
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
