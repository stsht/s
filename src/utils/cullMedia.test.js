import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBurstMap,
  buildCullCsv,
  buildXmpSidecar,
  buildZipArchive,
  cleanCullFilename,
  extractEmbeddedJpegFromRaw,
  isSupportedCullFile,
  parseExifFromBuffer,
  CULL_ZOOM_LEVELS,
  clampCullZoom,
  getNextCullZoomScale,
  rotateCullAngle,
} from './cullMedia.js';

function makeSyntheticJpeg(width, height, payloadBytes = 1200) {
  // Minimal valid JPEG structure: SOI + SOF0 (with width/height) + SOS + data + EOI
  const sof = [
    0xff, 0xc0, 0x00, 0x11, // SOF0, len 17
    0x08,                   // precision
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x03, 1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1,
  ];
  const sos = [0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00];
  const body = new Array(payloadBytes).fill(0x55);
  return new Uint8Array([0xff, 0xd8, ...sof, ...sos, ...body, 0xff, 0xd9]);
}

function makeExifJpeg() {
  // Build a little-endian TIFF inside APP1 Exif header with Model + ExifIFD (DateTimeOriginal, ISO, FNumber, ExposureTime, FocalLength)
  const buf = new Uint8Array(512);
  const view = new DataView(buf.buffer);
  const encoder = new TextEncoder();

  // JPEG SOI + APP1 marker
  buf[0] = 0xff; buf[1] = 0xd8;
  buf[2] = 0xff; buf[3] = 0xe1;
  // APP1 length placeholder at [4..5]
  buf.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 6); // "Exif\0\0"

  const tiff = 12;
  // Little endian "II" + 42 + IFD0 offset 8
  buf[tiff] = 0x49; buf[tiff + 1] = 0x49;
  view.setUint16(tiff + 2, 42, true);
  view.setUint32(tiff + 4, 8, true);

  // IFD0 at tiff+8: 2 entries (Model, ExifIFDPointer)
  const ifd0 = tiff + 8;
  view.setUint16(ifd0, 2, true);

  const modelBytes = encoder.encode('Canon EOS R6\0');
  const modelOff = 120; // relative to tiff
  buf.set(modelBytes, tiff + modelOff);

  // Entry 0: Model (0x0110, ASCII=2)
  view.setUint16(ifd0 + 2, 0x0110, true);
  view.setUint16(ifd0 + 4, 2, true);
  view.setUint32(ifd0 + 6, modelBytes.length, true);
  view.setUint32(ifd0 + 10, modelOff, true);

  // Entry 1: ExifIFD (0x8769, LONG=4) at offset 50
  const exifIfdRel = 50;
  view.setUint16(ifd0 + 14, 0x8769, true);
  view.setUint16(ifd0 + 16, 4, true);
  view.setUint32(ifd0 + 18, 1, true);
  view.setUint32(ifd0 + 22, exifIfdRel, true);

  // ExifIFD at tiff+50: 5 entries
  const exifIfd = tiff + exifIfdRel;
  view.setUint16(exifIfd, 5, true);

  const dateBytes = encoder.encode('2026:12:03 14:30:05\0');
  const dateOff = 150;
  buf.set(dateBytes, tiff + dateOff);

  // 0: DateTimeOriginal (0x9003, ASCII=2)
  let e = exifIfd + 2;
  view.setUint16(e, 0x9003, true); view.setUint16(e + 2, 2, true); view.setUint32(e + 4, dateBytes.length, true); view.setUint32(e + 8, dateOff, true);
  // 1: ISO (0x8827, SHORT=3) = 800
  e += 12;
  view.setUint16(e, 0x8827, true); view.setUint16(e + 2, 3, true); view.setUint32(e + 4, 1, true); view.setUint16(e + 8, 800, true);
  // 2: ExposureTime (0x829A, RATIONAL=5) = 1/250
  e += 12;
  const expOff = 180;
  view.setUint32(tiff + expOff, 1, true); view.setUint32(tiff + expOff + 4, 250, true);
  view.setUint16(e, 0x829a, true); view.setUint16(e + 2, 5, true); view.setUint32(e + 4, 1, true); view.setUint32(e + 8, expOff, true);
  // 3: FNumber (0x829D, RATIONAL=5) = 28/10 -> f/2.8
  e += 12;
  const fnOff = 190;
  view.setUint32(tiff + fnOff, 28, true); view.setUint32(tiff + fnOff + 4, 10, true);
  view.setUint16(e, 0x829d, true); view.setUint16(e + 2, 5, true); view.setUint32(e + 4, 1, true); view.setUint32(e + 8, fnOff, true);
  // 4: FocalLength (0x920A, RATIONAL=5) = 85/1 -> 85mm
  e += 12;
  const flOff = 200;
  view.setUint32(tiff + flOff, 85, true); view.setUint32(tiff + flOff + 4, 1, true);
  view.setUint16(e, 0x920a, true); view.setUint16(e + 2, 5, true); view.setUint32(e + 4, 1, true); view.setUint32(e + 8, flOff, true);

  const app1Len = 250;
  view.setUint16(4, app1Len, false);
  buf[4 + app1Len] = 0xff;
  buf[5 + app1Len] = 0xd9;
  return buf.slice(0, 6 + app1Len);
}

test('cleanCullFilename strips directories and clamps length identically to worker', () => {
  assert.equal(cleanCullFilename('C:\\Photos\\Event\\IMG_001.CR3'), 'IMG_001.CR3');
  assert.equal(cleanCullFilename('/dcim/100canon/IMG_002.JPG'), 'IMG_002.JPG');
  assert.equal(cleanCullFilename(''), 'photo.jpg');
});

test('isSupportedCullFile accepts standard images and camera RAWs, rejects dotfiles/other', () => {
  assert.equal(isSupportedCullFile({ name: 'IMG_001.CR3', type: '' }), true);
  assert.equal(isSupportedCullFile({ name: 'DSC_001.NEF', type: '' }), true);
  assert.equal(isSupportedCullFile({ name: 'A7R_001.ARW', type: '' }), true);
  assert.equal(isSupportedCullFile({ name: 'photo.jpg', type: 'image/jpeg' }), true);
  assert.equal(isSupportedCullFile({ name: '._IMG_001.CR3', type: '' }), false);
  assert.equal(isSupportedCullFile({ name: '.DS_Store', type: '' }), false);
  assert.equal(isSupportedCullFile({ name: 'notes.txt', type: 'text/plain' }), false);
});

test('extractEmbeddedJpegFromRaw picks the largest embedded JPEG preview over small thumbnail', () => {
  const thumb = makeSyntheticJpeg(160, 120, 1100);
  const fullPreview = makeSyntheticJpeg(2400, 1600, 1600);
  const header = new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x63, 0x72, 0x78]);
  const gap = new Uint8Array(64);
  const combined = new Uint8Array(header.length + thumb.length + gap.length + fullPreview.length + 16);
  let off = 0;
  combined.set(header, off); off += header.length;
  combined.set(thumb, off); off += thumb.length;
  combined.set(gap, off); off += gap.length;
  combined.set(fullPreview, off);

  const extracted = extractEmbeddedJpegFromRaw(combined);
  assert.ok(extracted, 'should extract a JPEG');
  assert.equal(extracted.length, fullPreview.length);
  assert.equal(extracted[0], 0xff);
  assert.equal(extracted[1], 0xd8);
  assert.equal(extracted[extracted.length - 2], 0xff);
  assert.equal(extracted[extracted.length - 1], 0xd9);
});

test('parseExifFromBuffer reads camera, timestamp, ISO, shutter, aperture, and focal length', () => {
  const jpeg = makeExifJpeg();
  const exif = parseExifFromBuffer(jpeg);
  assert.ok(exif);
  assert.equal(exif.camera, 'Canon EOS R6');
  assert.equal(exif.capturedAt, '2026-12-03T14:30:05.000Z');
  assert.equal(exif.iso, 800);
  assert.equal(exif.shutter, '1/250');
  assert.equal(exif.aperture, 'f/2.8');
  assert.equal(exif.focal, '85mm');
});

test('buildBurstMap groups shots within 2.5s and separates distinct moments', () => {
  const photos = [
    { id: '1', captured_at: '2026-12-03T10:00:00.000Z' },
    { id: '2', captured_at: '2026-12-03T10:00:01.000Z' },
    { id: '3', captured_at: '2026-12-03T10:00:02.200Z' },
    { id: '4', captured_at: '2026-12-03T10:00:15.000Z' },
  ];
  const map = buildBurstMap(photos, 2.5);
  assert.equal(map.get('1')?.size, 3);
  assert.equal(map.get('2')?.index, 2);
  assert.equal(map.get('3')?.index, 3);
  assert.equal(map.has('4'), false);
});

test('buildXmpSidecar and buildZipArchive produce valid XMP XML and ZIP container', () => {
  const pickedXml = buildXmpSidecar({ filename: 'IMG_001.CR3', status: 'picked', rating: 4, color_label: 'green' });
  assert.match(pickedXml, /xmp:Rating="4"/);
  assert.match(pickedXml, /xmp:Label="Green"/);
  assert.match(pickedXml, /xmpDM:good="True"/);

  const rejectedXml = buildXmpSidecar({ filename: 'IMG_002.CR3', status: 'rejected', rating: 0, color_label: null });
  assert.match(rejectedXml, /xmp:Rating="-1"/);

  const zip = buildZipArchive([
    { name: 'IMG_001.xmp', content: pickedXml },
    { name: 'IMG_002.xmp', content: rejectedXml },
  ]);
  const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  assert.equal(dv.getUint32(0, true), 0x04034b50); // Local file header PK\x03\x04
  assert.equal(dv.getUint32(zip.length - 22, true), 0x06054b50); // EOCD PK\x05\x06
  assert.equal(dv.getUint16(zip.length - 12, true), 2); // 2 entries
});

test('buildCullCsv outputs escaped metadata rows', () => {
  const csv = buildCullCsv([
    {
      filename: 'A, "B".CR3',
      status: 'picked',
      rating: 5,
      color_label: 'red',
      captured_at: '2026-12-03T10:00:00.000Z',
      exif: { camera: 'Sony A7IV', focal: '50mm', aperture: 'f/1.4', shutter: '1/500', iso: 400 },
      sharpness: 64.2,
    },
  ]);
  const lines = csv.split('\n');
  assert.equal(lines.length, 2);
  assert.match(lines[1], /^"A, ""B""\.CR3"/);
  assert.match(lines[1], /,picked,5,red,/);
  assert.match(lines[1], /,Sony A7IV,50mm,f\/1\.4,1\/500,400,64\.2$/);
});

test('clampCullZoom and getNextCullZoomScale cycle Fit -> 100% -> 200% -> 400% -> Fit', () => {
  assert.equal(CULL_ZOOM_LEVELS.length, 4);
  assert.equal(clampCullZoom(0.5), 1);
  assert.equal(clampCullZoom(6), 4);
  assert.equal(clampCullZoom(2.345), 2.35);
  assert.equal(getNextCullZoomScale(1), 2);
  assert.equal(getNextCullZoomScale(2), 3);
  assert.equal(getNextCullZoomScale(3), 4);
  assert.equal(getNextCullZoomScale(4), 1);
});

test('rotateCullAngle normalizes clockwise and counter-clockwise 90-degree turns', () => {
  assert.equal(rotateCullAngle(0, 90), 90);
  assert.equal(rotateCullAngle(270, 90), 0);
  assert.equal(rotateCullAngle(0, -90), 270);
  assert.equal(rotateCullAngle(90, -90), 0);
});
