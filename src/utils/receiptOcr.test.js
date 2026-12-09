import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractReceiptDateTime,
  extractReceiptAmountCandidates,
} from './receiptOcr.js';

test('extractReceiptDateTime ignores bare phone status-bar clock on non-receipt screenshots', () => {
  const homescreenText = `
    09:44  5G  72%
    StarShots
    Database
    Invoice
    Edit
  `;
  assert.deepEqual(extractReceiptDateTime(homescreenText), { date: '', time: '' });
});

test('extractReceiptDateTime skips status-bar clock and reads real receipt date and time', () => {
  const bcaText = `
    09:44
    BCA
    Flazz Top Up Successful
    04 Dec 2026 09:43:58
    IDR 300,000.00
    Latest Balance IDR 303,735.00
  `;
  assert.deepEqual(extractReceiptDateTime(bcaText), {
    date: '2026-12-04',
    time: '09:43',
  });

  const mandiriText = `
    14:22
    Transfer Berhasil
    18 November 2026 · 14:20 WIB
    Nominal Rp 500.000
  `;
  assert.deepEqual(extractReceiptDateTime(mandiriText), {
    date: '2026-11-18',
    time: '14:20',
  });
});

test('extractReceiptAmountCandidates ranks transfer amount ahead of Latest Balance / Saldo Akhir and keeps both options', () => {
  const bcaText = `
    09:44
    BCA
    Flazz Top Up Successful
    04 Dec 2026 09:43:58
    IDR 300,000.00
    Latest Balance IDR 303,735.00
    Flazz Card Number 0145 - 2000 - 2749 - 3131
  `;
  const candidates = extractReceiptAmountCandidates(bcaText, {
    grandTotal: 800000,
    remainingBalance: 800000,
    depositDue: 200000,
  });
  assert.equal(candidates[0], 300000);
  assert.equal(candidates[1], 303735);
});

test('extractReceiptAmountCandidates prioritizes thousand-separated amounts over raw reference digits and matches invoice targets', () => {
  const receiptText = `
    Transfer Berhasil
    Ref 987654
    Nominal Rp 200.000
    Saldo Akhir Rp 4.500.000
  `;
  const candidates = extractReceiptAmountCandidates(receiptText, {
    grandTotal: 800000,
    remainingBalance: 800000,
    depositDue: 200000,
  });
  assert.equal(candidates[0], 200000);
  assert.ok(candidates.includes(4500000));
});
