import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildXmpFromEditSettings,
  parseXmpToEditSettings,
  formatSequentialExportName,
  extractXmpFilesFromZip,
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
