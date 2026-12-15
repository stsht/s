import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDriveBatchRenamePlan,
  chunkGalleryDownloadParts,
  buildDriveExactFolderQuery,
  buildDriveFolderSearchQuery,
  deriveClientPrefixFromTitle,
  normalizeDriveReturnTo,
  parseExifDateTimeOriginal,
  parseGoogleDriveFolderId,
} from './googleDrive.js';

test('parseGoogleDriveFolderId extracts id from folder URL, query id, or raw id', () => {
  assert.equal(
    parseGoogleDriveFolderId('https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz?usp=sharing'),
    '1AbCdEfGhIjKlMnOpQrStUvWxYz',
  );
  assert.equal(
    parseGoogleDriveFolderId('https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWxYz'),
    '1AbCdEfGhIjKlMnOpQrStUvWxYz',
  );
  assert.equal(
    parseGoogleDriveFolderId('1AbCdEfGhIjKlMnOpQrStUvWxYz'),
    '1AbCdEfGhIjKlMnOpQrStUvWxYz',
  );
  assert.equal(parseGoogleDriveFolderId('https://example.com/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz'), '');
});

test('buildDriveFolderSearchQuery scopes by parentId and escapes single quotes', () => {
  assert.equal(
    buildDriveFolderSearchQuery("261219 O'Neil"),
    "mimeType = 'application/vnd.google-apps.folder' and trashed = false and name contains '261219 O\\'Neil'",
  );
  assert.equal(
    buildDriveFolderSearchQuery('Clarissa', '1AbCdEfGhIjKlMnOpQrStUvWxYz'),
    "mimeType = 'application/vnd.google-apps.folder' and trashed = false and '1AbCdEfGhIjKlMnOpQrStUvWxYz' in parents and name contains 'Clarissa'",
  );
  assert.equal(
    buildDriveExactFolderQuery('FULL RAW'),
    "mimeType = 'application/vnd.google-apps.folder' and trashed = false and name = 'FULL RAW'",
  );
});

test('normalizeDriveReturnTo allows only /db and /edit relative paths', () => {
  assert.equal(normalizeDriveReturnTo('/db'), '/db');
  assert.equal(normalizeDriveReturnTo('/edit?session=123'), '/edit?session=123');
  assert.equal(normalizeDriveReturnTo('https://evil.com/db'), '/db');
  assert.equal(normalizeDriveReturnTo('//evil.com/db'), '/db');
});

test('parseExifDateTimeOriginal converts EXIF colon dates to ISO', () => {
  assert.equal(parseExifDateTimeOriginal('2026:12:15 17:30:45'), '2026-12-15T17:30:45.000Z');
  assert.equal(parseExifDateTimeOriginal(''), null);
});

test('deriveClientPrefixFromTitle strips YYMMDD prefix', () => {
  assert.equal(deriveClientPrefixFromTitle('261215 Clarissa'), 'Clarissa');
  assert.equal(deriveClientPrefixFromTitle('20261215-Clarissa Wedding'), 'Clarissa Wedding');
  assert.equal(deriveClientPrefixFromTitle('Clarissa'), 'Clarissa');
});

test('buildDriveBatchRenamePlan sorts by EXIF time, separates 1-star decor and moves rejected', () => {
  const plan = buildDriveBatchRenamePlan(
    [
      { id: '1', driveFileId: 'f1', filename: 'DSC0002.JPG', status: 'picked', rating: 3, captured_at: '2026-12-15T10:05:00.000Z' },
      { id: '2', driveFileId: 'f2', filename: 'DSC0001.JPG', status: 'unflagged', rating: 1, captured_at: '2026-12-15T10:01:00.000Z' },
      { id: '3', driveFileId: 'f3', filename: 'DSC0003.JPG', status: 'rejected', rating: 0, captured_at: '2026-12-15T10:02:00.000Z' },
      { id: '4', driveFileId: 'f4', filename: 'DSC0004.JPG', status: 'picked', rating: 5, captured_at: '2026-12-15T10:03:00.000Z' },
    ],
    { clientPrefix: '261215 Clarissa', includeRatingSuffix: false, moveRejected: true },
  );
  assert.equal(plan.totalLinked, 4);
  assert.equal(plan.moves.length, 1);
  assert.equal(plan.moves[0].driveFileId, 'f3');
  assert.deepEqual(
    plan.renames.map((r) => [r.driveFileId, r.newName]),
    [
      ['f2', '@starshots.id-001.jpg'],
      ['f4', 'Clarissa-001.jpg'],
      ['f1', 'Clarissa-002.jpg'],
    ],
  );
});

test('chunkGalleryDownloadParts keeps small sets in 1 part and splits large sets cleanly', () => {
  const small = Array.from({ length: 10 }, (_, i) => ({ id: String(i), size: 5 * 1024 * 1024 }));
  const onePart = chunkGalleryDownloadParts(small, 80, 350 * 1024 * 1024);
  assert.equal(onePart.length, 1);
  assert.equal(onePart[0].partNumber, 1);
  assert.equal(onePart[0].totalParts, 1);
  assert.equal(onePart[0].startIndex, 1);
  assert.equal(onePart[0].endIndex, 10);

  const large = Array.from({ length: 170 }, (_, i) => ({ id: String(i), size: 3 * 1024 * 1024 }));
  const multi = chunkGalleryDownloadParts(large, 80, 350 * 1024 * 1024);
  assert.equal(multi.length, 3);
  assert.equal(multi[0].startIndex, 1);
  assert.equal(multi[0].endIndex, 80);
  assert.equal(multi[1].startIndex, 81);
  assert.equal(multi[1].endIndex, 160);
  assert.equal(multi[2].startIndex, 161);
  assert.equal(multi[2].endIndex, 170);
});
