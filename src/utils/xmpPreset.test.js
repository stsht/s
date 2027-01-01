import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildXmpFromEditSettings,
  parseXmpToEditSettings,
  formatSequentialExportName,
  extractXmpFilesFromZip,
  matchXmpEntriesToPhotos,
} from './xmpPreset.js';
import { buildZipArchive } from './cullMedia.js';
import { createDefaultEditSettings } from './webglPhotoEngine.js';

test('buildXmpFromEditSettings and parseXmpToEditSettings round-trip all sliders, HSL, and rating', () => {
  const s = createDefaultEditSettings();
  s.exposure = 0.45;
  s.contrast = -10;
  s.highlights = -35;
  s.shadows = 25;
  s.whites = 15;
  s.blacks = -5;
  s.temp = 12;
  s.tint = 6;
  s.vibrance = 18;
  s.saturation = -4;
  s.texture = -8;
  s.clarity = -12;
  s.dehaze = 5;
  s.hsl.orange = { h: -6, s: -14, l: 15 };
  s.hsl.green = { h: 20, s: -25, l: -10 };

  const xmp = buildXmpFromEditSettings(s, { rating: 4, name: 'Creamy Peach Indoor' });
  assert.match(xmp, /crs:Exposure2012="\+0\.45"/);
  assert.match(xmp, /crs:HueAdjustmentOrange="-6"/);
  assert.match(xmp, /xmp:Rating="4"/);

  const parsed = parseXmpToEditSettings(xmp);
  assert.equal(parsed.rating, 4);
  assert.equal(parsed.settings.exposure, 0.45);
  assert.equal(parsed.settings.highlights, -35);
  assert.equal(parsed.settings.shadows, 25);
  assert.equal(parsed.settings.temp, 12);
  assert.equal(parsed.settings.tint, 6);
  assert.equal(parsed.settings.clarity, -12);
  assert.deepEqual(parsed.settings.hsl.orange, { h: -6, s: -14, l: 15 });
  assert.deepEqual(parsed.settings.hsl.green, { h: 20, s: -25, l: -10 });
});

test('parseXmpToEditSettings handles Kelvin crs:Temperature and element-style tags', () => {
  const xml = `
    <x:xmpmeta>
      <rdf:Description crs:Temperature="6200" crs:Tint="+8" xmp:Label="Green">
        <crs:Exposure2012>-0.30</crs:Exposure2012>
        <crs:Shadows2012>+40</crs:Shadows2012>
      </rdf:Description>
    </x:xmpmeta>
  `;
  const parsed = parseXmpToEditSettings(xml);
  assert.equal(parsed.settings.exposure, -0.3);
  assert.equal(parsed.settings.shadows, 40);
  assert.equal(parsed.settings.temp, 20); // (6200 - 5500) / 35 = 20
  assert.equal(parsed.settings.tint, 8);
  assert.equal(parsed.label, 'Green');
});

test('formatSequentialExportName formats clean sequential filenames and preserves original when disabled', () => {
  assert.equal(
    formatSequentialExportName({
      useSequential: true,
      prefix: 'LYR-',
      startNumber: 1,
      padLength: 3,
      index: 0,
      originalName: 'DSCF1042.JPG',
    }),
    'LYR-001.jpg',
  );
  assert.equal(
    formatSequentialExportName({
      useSequential: true,
      prefix: 'LYR-',
      startNumber: 1,
      padLength: 3,
      index: 299,
      originalName: 'DSCF9999.JPG',
    }),
    'LYR-300.jpg',
  );
  assert.equal(
    formatSequentialExportName({
      useSequential: false,
      originalName: 'DSCF1042.JPG',
    }),
    'DSCF1042.jpg',
  );
  assert.equal(
    formatSequentialExportName({
      useSequential: true,
      prefix: 'LYR-',
      startNumber: 1,
      padLength: 3,
      index: 4,
      originalName: 'DSCF1042.JPG',
      extension: 'webp',
    }),
    'LYR-005.webp',
  );
  assert.equal(
    formatSequentialExportName({
      useSequential: false,
      originalName: 'DSCF1042.JPG',
      extension: 'webp',
    }),
    'DSCF1042.webp',
  );
});

test('extractXmpFilesFromZip unpacks multiple .xmp files and ignores __MACOSX junk', async () => {
  const s1 = createDefaultEditSettings();
  s1.exposure = 0.5;
  const s2 = createDefaultEditSettings();
  s2.temp = 15;
  const zipBytes = buildZipArchive([
    { name: 'event/LYR-001.xmp', content: buildXmpFromEditSettings(s1, { rating: 5 }) },
    { name: 'event/LYR-002.xmp', content: buildXmpFromEditSettings(s2, { rating: 3 }) },
    { name: '__MACOSX/._LYR-001.xmp', content: 'junk' },
    { name: 'readme.txt', content: 'ignore' },
  ]);
  const extracted = await extractXmpFilesFromZip(zipBytes);
  assert.equal(extracted.length, 2);
  assert.equal(extracted[0].name, 'LYR-001.xmp');
  assert.equal(parseXmpToEditSettings(extracted[0].text).settings.exposure, 0.5);
  assert.equal(extracted[1].name, 'LYR-002.xmp');
  assert.equal(parseXmpToEditSettings(extracted[1].text).settings.temp, 15);
});

test('buildXmpFromEditSettings and parseXmpToEditSettings round-trip crs:ToneCurvePV2012', () => {
  const s = createDefaultEditSettings();
  s.toneCurve = [[0, 12], [64, 52], [128, 128], [192, 206], [255, 250]];
  const xml = buildXmpFromEditSettings(s, { name: 'Curve Test' });
  assert.ok(xml.includes('<crs:ToneCurvePV2012>'));
  const parsed = parseXmpToEditSettings(xml);
  assert.deepEqual(parsed.settings.toneCurve, s.toneCurve);
});

test('buildXmpFromEditSettings and parseXmpToEditSettings round-trip crs:StraightenAngle', () => {
  const s = createDefaultEditSettings();
  s.straighten = -2.4;
  const xml = buildXmpFromEditSettings(s, { name: 'Level Test' });
  assert.match(xml, /crs:StraightenAngle="-2\.4"/);
  const parsed = parseXmpToEditSettings(xml);
  assert.equal(parsed.settings.straighten, -2.4);
});

test('matchXmpEntriesToPhotos consumes exact matches so @starshots.id-2.xmp never bleeds onto TMT-2.jpg', () => {
  const sBrand = createDefaultEditSettings();
  sBrand.exposure = 0.25;
  const sTmt = createDefaultEditSettings();
  sTmt.exposure = 0.4;

  const photos = [
    { id: 'p-brand-2', name: '@starshots.id-2.jpg' },
    { id: 'p-brand-7', name: '@starshots.id-7.jpg' },
    { id: 'p-tmt-2', name: 'TMT-2.jpg' },
    { id: 'p-tmt-7', name: 'TMT-7.jpg' },
    { id: 'p-tmt-15', name: 'TMT-15.jpg' },
    { id: 'p-renamed-42', name: 'Renamed-42.jpg' },
  ];

  const entries = [
    { name: '@starshots.id-2.xmp', text: buildXmpFromEditSettings(sBrand, { rating: 5 }) },
    { name: '@starshots.id-7.xmp', text: buildXmpFromEditSettings(sBrand, { rating: 4 }) },
    { name: 'TMT-15.xmp', text: buildXmpFromEditSettings(sTmt, { rating: 3 }) },
    { name: 'DSCF0042.xmp', text: buildXmpFromEditSettings(sTmt, { rating: 2 }) },
  ];

  const matches = matchXmpEntriesToPhotos(photos, entries);
  const byPhotoId = new Map(matches.map((m) => [m.photo.id, m]));

  // Exact matches stay exact
  assert.equal(byPhotoId.get('p-brand-2')?.entry.name, '@starshots.id-2.xmp');
  assert.equal(byPhotoId.get('p-brand-2')?.matchType, 'exact');
  assert.equal(byPhotoId.get('p-brand-7')?.entry.name, '@starshots.id-7.xmp');
  assert.equal(byPhotoId.get('p-tmt-15')?.entry.name, 'TMT-15.xmp');

  // TMT-2 and TMT-7 must NOT inherit @starshots.id-2.xmp / @starshots.id-7.xmp
  assert.equal(byPhotoId.has('p-tmt-2'), false);
  assert.equal(byPhotoId.has('p-tmt-7'), false);

  // Unused DSCF0042.xmp still falls back cleanly to Renamed-42.jpg
  assert.equal(byPhotoId.get('p-renamed-42')?.entry.name, 'DSCF0042.xmp');
  assert.equal(byPhotoId.get('p-renamed-42')?.matchType, 'number');
  assert.equal(matches.length, 4);
});

test('buildXmpFromEditSettings and parseXmpToEditSettings round-trip Lightroom 3-way Color Grading tags', () => {
  const s = createDefaultEditSettings();
  s.colorGrading = {
    shadows: { h: 215, s: 18, l: -6 },
    midtones: { h: 32, s: 12, l: 4 },
    highlights: { h: 46, s: 15, l: 8 },
    blending: 65,
    balance: -15,
  };
  const xml = buildXmpFromEditSettings(s, { name: 'CG Test' });
  assert.match(xml, /crs:SplitToningShadowHue="215"/);
  assert.match(xml, /crs:SplitToningShadowSaturation="18"/);
  assert.match(xml, /crs:ColorGradeShadowLum="-6"/);
  assert.match(xml, /crs:ColorGradeMidtoneHue="32"/);
  assert.match(xml, /crs:ColorGradeMidtoneSat="12"/);
  assert.match(xml, /crs:ColorGradeMidtoneLum="\+4"/);
  assert.match(xml, /crs:SplitToningHighlightHue="46"/);
  assert.match(xml, /crs:SplitToningHighlightSaturation="15"/);
  assert.match(xml, /crs:ColorGradeHighlightLum="\+8"/);
  assert.match(xml, /crs:ColorGradeBlending="65"/);
  assert.match(xml, /crs:SplitToningBalance="-15"/);

  const parsed = parseXmpToEditSettings(xml);
  assert.deepEqual(parsed.settings.colorGrading, s.colorGrading);
});

test('parseXmpToEditSettings also accepts ColorGradeShadowHue/Sat, ColorGradeHighlightHue/Sat, and ColorGradeBalance aliases', () => {
  const aliasXml = `<rdf:Description
    crs:ColorGradeShadowHue="210"
    crs:ColorGradeShadowSat="14"
    crs:ColorGradeShadowLum="-4"
    crs:ColorGradeMidtoneHue="35"
    crs:ColorGradeMidtoneSat="10"
    crs:ColorGradeMidtoneLum="+2"
    crs:ColorGradeHighlightHue="48"
    crs:ColorGradeHighlightSat="16"
    crs:ColorGradeHighlightLum="+5"
    crs:ColorGradeBlending="70"
    crs:ColorGradeBalance="-10"
  />`;
  const parsed = parseXmpToEditSettings(aliasXml);
  assert.deepEqual(parsed.settings.colorGrading, {
    shadows: { h: 210, s: 14, l: -4 },
    midtones: { h: 35, s: 10, l: 2 },
    highlights: { h: 48, s: 16, l: 5 },
    blending: 70,
    balance: -10,
  });
});

test('buildXmpFromEditSettings always emits all 11 official Color Grading tags even at default zero values', () => {
  const xml = buildXmpFromEditSettings(createDefaultEditSettings(), { name: 'Default Template' });
  assert.match(xml, /crs:SplitToningShadowHue="0"/);
  assert.match(xml, /crs:SplitToningShadowSaturation="0"/);
  assert.match(xml, /crs:ColorGradeShadowLum="0"/);
  assert.match(xml, /crs:ColorGradeMidtoneHue="0"/);
  assert.match(xml, /crs:ColorGradeMidtoneSat="0"/);
  assert.match(xml, /crs:ColorGradeMidtoneLum="0"/);
  assert.match(xml, /crs:SplitToningHighlightHue="0"/);
  assert.match(xml, /crs:SplitToningHighlightSaturation="0"/);
  assert.match(xml, /crs:ColorGradeHighlightLum="0"/);
  assert.match(xml, /crs:ColorGradeBlending="50"/);
  assert.match(xml, /crs:SplitToningBalance="0"/);
});

test('XMP round-trip preserves Effects Grain (Amount, Size, Roughness)', () => {
  const s = createDefaultEditSettings();
  s.grain = 28;
  s.grainSize = 35;
  s.grainRoughness = 62;

  const xml = buildXmpFromEditSettings(s, { presetName: 'Grain Test' });
  assert.match(xml, /crs:GrainAmount="28"/);
  assert.match(xml, /crs:GrainSize="35"/);
  assert.match(xml, /crs:GrainFrequency="62"/);

  const parsed = parseXmpToEditSettings(xml);
  assert.equal(parsed.settings.grain, 28);
  assert.equal(parsed.settings.grainSize, 35);
  assert.equal(parsed.settings.grainRoughness, 62);
});
