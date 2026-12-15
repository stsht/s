import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDriveFolderSearchQuery,
  escapeDriveQueryLiteral,
  normalizeDriveReturnTo,
  parseGoogleDriveFolderId,
} from './googleDrive.js';

test('parseGoogleDriveFolderId extracts folder IDs from Drive URLs and bare IDs', () => {
  assert.equal(
    parseGoogleDriveFolderId('https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz?usp=sharing'),
    '1AbCdEfGhIjKlMnOpQrStUvWxYz',
  );
  assert.equal(
    parseGoogleDriveFolderId('https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWxYz'),
    '1AbCdEfGhIjKlMnOpQrStUvWxYz',
  );
  assert.equal(parseGoogleDriveFolderId('1AbCdEfGhIjKlMnOpQrStUvWxYz'), '1AbCdEfGhIjKlMnOpQrStUvWxYz');
  assert.equal(parseGoogleDriveFolderId('https://evil.example.com/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz'), '');
  assert.equal(parseGoogleDriveFolderId('not a url'), '');
});

test('escapeDriveQueryLiteral and buildDriveFolderSearchQuery escape quotes safely', () => {
  assert.equal(escapeDriveQueryLiteral("261219 O'Neil"), "261219 O\\'Neil");
  assert.equal(
    buildDriveFolderSearchQuery("261219 O'Neil"),
    "mimeType = 'application/vnd.google-apps.folder' and trashed = false and name contains '261219 O\\'Neil'",
  );
});

test('normalizeDriveReturnTo restricts redirects to /db and /edit routes', () => {
  assert.equal(normalizeDriveReturnTo('/db?id=123'), '/db?id=123');
  assert.equal(normalizeDriveReturnTo('/edit'), '/edit');
  assert.equal(normalizeDriveReturnTo('https://evil.com'), '/db');
  assert.equal(normalizeDriveReturnTo('//evil.com'), '/db');
  assert.equal(normalizeDriveReturnTo('/g/abc'), '/db');
});
