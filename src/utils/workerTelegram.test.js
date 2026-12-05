import test from 'node:test';
import assert from 'node:assert/strict';
import {
  escapeTelegramHtml,
  formatPrintSubmitTelegramMessage,
  formatPaymentProofTelegramMessage,
  formatExtraPhotosRequestTelegramMessage,
  sendTelegramNotification,
} from '../../_worker.js';

test('escapeTelegramHtml escapes &, <, and > safely', () => {
  assert.equal(escapeTelegramHtml('Andy & <Bella>'), 'Andy &amp; &lt;Bella&gt;');
});

test('formatPrintSubmitTelegramMessage includes emoji header, escaped client, folder, count, and links', () => {
  const msg = formatPrintSubmitTelegramMessage({
    delivery: {
      title: 'Mr. & Mrs.',
      client_name: 'Andy & Bella',
      folder_name: '2026.12.05 - Wedding <Main>',
      print_limit: 20,
      short_code: 'abc1234',
    },
    selectedCount: 18,
    totalCount: 60,
    origin: 'https://sshots.pages.dev/',
  });

  assert.match(msg, /🖼 <b>PRINT SELECTION SUBMITTED<\/b>/);
  assert.match(msg, /<b>Client:<\/b> Mr\. &amp; Mrs\. Andy &amp; Bella/);
  assert.match(msg, /<b>Folder:<\/b> 2026\.12\.05 - Wedding &lt;Main&gt;/);
  assert.match(msg, /<b>Selected:<\/b> 18 \/ 20 \(of 60 total\)/);
  assert.match(msg, /<b>Gallery:<\/b> https:\/\/sshots\.pages\.dev\/abc1234/);
  assert.match(msg, /<b>Admin:<\/b> https:\/\/sshots\.pages\.dev\/db/);
});

test('formatPaymentProofTelegramMessage includes emoji header, client, folder, file count, transfer time, and admin link', () => {
  const msg = formatPaymentProofTelegramMessage({
    delivery: { folder_name: '2026.12.05 - Jane Wedding' },
    invoice: { client_title: 'Ms.', client_name: 'Jane Doe' },
    fileCount: 2,
    paymentDate: '2026-12-05',
    paymentTime: '14:30',
    origin: 'https://sshots.pages.dev',
  });

  assert.match(msg, /💳 <b>PAYMENT PROOF UPLOADED<\/b>/);
  assert.match(msg, /<b>Client:<\/b> Ms\. Jane Doe/);
  assert.match(msg, /<b>Folder:<\/b> 2026\.12\.05 - Jane Wedding/);
  assert.match(msg, /<b>Files:<\/b> 2 images/);
  assert.match(msg, /<b>Transfer Time:<\/b> 2026-12-05 14:30/);
  assert.match(msg, /<b>Status:<\/b> Pending Review/);
  assert.match(msg, /<b>Admin:<\/b> https:\/\/sshots\.pages\.dev\/db/);
});

test('formatExtraPhotosRequestTelegramMessage includes emoji header, client, folder, quota, and links', () => {
  const msg = formatExtraPhotosRequestTelegramMessage({
    delivery: {
      title: 'Ms.',
      client_name: 'Jane Doe',
      folder_name: '2026.12.05 - Jane Wedding',
      print_limit: 20,
      short_code: 'abc1234',
    },
    selectedCount: 20,
    origin: 'https://sshots.pages.dev',
  });

  assert.match(msg, /➕ <b>EXTRA PHOTOS REQUESTED<\/b>/);
  assert.match(msg, /<b>Client:<\/b> Ms\. Jane Doe/);
  assert.match(msg, /<b>Folder:<\/b> 2026\.12\.05 - Jane Wedding/);
  assert.match(msg, /<b>Current Quota:<\/b> 20 photos \(20 currently picked\)/);
  assert.match(msg, /<b>Gallery:<\/b> https:\/\/sshots\.pages\.dev\/abc1234/);
  assert.match(msg, /<b>Admin:<\/b> https:\/\/sshots\.pages\.dev\/db/);
});

test('sendTelegramNotification skips cleanly when secrets are missing', async () => {
  const res = await sendTelegramNotification({}, 'Hello');
  assert.deepEqual(res, { ok: false, skipped: true });
});

test('sendTelegramNotification posts HTML payload to Telegram Bot API', async () => {
  const originalFetch = globalThis.fetch;
  let captured = null;
  globalThis.fetch = async (url, init) => {
    captured = { url, init };
    return { ok: true, status: 200 };
  };
  try {
    const res = await sendTelegramNotification(
      { TELEGRAM_BOT_TOKEN: '123:abc', TELEGRAM_CHAT_ID: '-100999' },
      '<b>Test</b>',
    );
    assert.deepEqual(res, { ok: true, status: 200 });
    assert.equal(captured.url, 'https://api.telegram.org/bot123:abc/sendMessage');
    assert.equal(captured.init.method, 'POST');
    assert.deepEqual(JSON.parse(captured.init.body), {
      chat_id: '-100999',
      text: '<b>Test</b>',
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
