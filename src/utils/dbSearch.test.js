import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDbSearchHaystack,
  contactSearchTokens,
  matchesDbSearch,
  pinyinSearchTokens,
} from './dbSearch.js';

test('pinyinSearchTokens converts Simplified & Traditional Hanzi names to Pinyin (spaced, compact, initials, polyphones)', () => {
  const cai = pinyinSearchTokens('蔡慧思');
  assert.match(cai, /\bcai hui si\b/);
  assert.match(cai, /\bcaihuisi\b/);
  assert.match(cai, /\bchs\b/);

  const chen = pinyinSearchTokens('陳美玲');
  assert.match(chen, /\bchen mei ling\b/);

  const huang = pinyinSearchTokens('黃小明');
  assert.match(huang, /\bhuang xiao ming\b/);

  const zeng = pinyinSearchTokens('曾志偉');
  assert.match(zeng, /\bzeng zhi wei\b/);
  assert.match(zeng, /\bceng zhi wei\b/);

  const lv = pinyinSearchTokens('呂布');
  assert.match(lv, /\blv bu\b/);
  assert.match(lv, /\blu bu\b/);

  assert.equal(pinyinSearchTokens('Rika Lorenzo'), '');
});

test('contactSearchTokens normalizes WhatsApp/phone numbers and social usernames', () => {
  const phoneTokens = contactSearchTokens('+62 822-6755-5557');
  assert.match(phoneTokens, /6282267555557/);
  assert.match(phoneTokens, /082267555557/);
  assert.match(phoneTokens, /82267555557/);

  const localPhone = contactSearchTokens('0812-3456-7890');
  assert.match(localPhone, /081234567890/);
  assert.match(localPhone, /6281234567890/);
  assert.match(localPhone, /81234567890/);

  const handle = contactSearchTokens('@ggolombina');
  assert.match(handle, /\bggolombina\b/);
  assert.match(handle, /@ggolombina/);

  const bareHandle = contactSearchTokens('rikalorenzo');
  assert.match(bareHandle, /@rikalorenzo/);
  assert.match(bareHandle, /\brikalorenzo\b/);
});

test('matchesDbSearch matches folder name, Hanzi via Pinyin, @username, and phone without dashes/spaces', () => {
  const caiHaystack = buildDbSearchHaystack(
    ['Ms.', '蔡慧思', '260723 Louwel Marbin ( 3rd Birthday )', 'iew9jqreuosw'],
    ['@ggolombina'],
  );
  assert.equal(matchesDbSearch(caiHaystack, '蔡慧思'), true);
  assert.equal(matchesDbSearch(caiHaystack, 'cai'), true);
  assert.equal(matchesDbSearch(caiHaystack, 'hui si'), true);
  assert.equal(matchesDbSearch(caiHaystack, 'caihuisi'), true);
  assert.equal(matchesDbSearch(caiHaystack, 'chs'), true);
  assert.equal(matchesDbSearch(caiHaystack, 'louwel'), true);
  assert.equal(matchesDbSearch(caiHaystack, '3rd birthday'), true);
  assert.equal(matchesDbSearch(caiHaystack, 'ggolombina'), true);
  assert.equal(matchesDbSearch(caiHaystack, '@ggolombina'), true);
  assert.equal(matchesDbSearch(caiHaystack, 'cai louwel'), true);
  assert.equal(matchesDbSearch(caiHaystack, 'jason'), false);

  const angelineHaystack = buildDbSearchHaystack(
    ['Ms.', 'Angeline Tan', '260703 Baby Shower'],
    ['+62 822-6755-5557'],
  );
  assert.equal(matchesDbSearch(angelineHaystack, '082267555557'), true);
  assert.equal(matchesDbSearch(angelineHaystack, '82267555557'), true);
  assert.equal(matchesDbSearch(angelineHaystack, '6282267555557'), true);
  assert.equal(matchesDbSearch(angelineHaystack, '0822-6755'), true);
  assert.equal(matchesDbSearch(angelineHaystack, '+62 822 6755'), true);
  assert.equal(matchesDbSearch(angelineHaystack, '5557'), true);
  assert.equal(matchesDbSearch(angelineHaystack, 'baby shower'), true);
  assert.equal(matchesDbSearch(angelineHaystack, '0811111111'), false);
});
