import test from 'node:test';
import assert from 'node:assert/strict';
import {
  eventDateFromFolderName,
  syncFolderNameWithEventDate,
} from './linkHelpers.js';

test('syncFolderNameWithEventDate auto-fills YYMMDD with trailing space when folder name is empty', () => {
  assert.equal(syncFolderNameWithEventDate('', '2026-12-19'), '261219 ');
  assert.equal(syncFolderNameWithEventDate('   ', '2026-12-19'), '261219 ');
});

test('syncFolderNameWithEventDate updates leading YYMMDD/YYYYMMDD prefix while preserving client name', () => {
  assert.equal(syncFolderNameWithEventDate('261215 Lyora (1st Birthday)', '2026-12-19'), '261219 Lyora (1st Birthday)');
  assert.equal(syncFolderNameWithEventDate('20261215 Client', '2026-12-19'), '261219 Client');
  assert.equal(syncFolderNameWithEventDate('261215', '2026-12-19'), '261219 ');
});

test('syncFolderNameWithEventDate prepends YYMMDD when folder name has no date prefix and ignores empty date', () => {
  assert.equal(syncFolderNameWithEventDate('Lyora (1st Birthday)', '2026-12-19'), '261219 Lyora (1st Birthday)');
  assert.equal(syncFolderNameWithEventDate('261215 Client', ''), '261215 Client');
  assert.equal(eventDateFromFolderName('261219 Lyora'), '2026-12-19');
});
