const MONTH_NAME_MAP = {
  jan: '01', januari: '01', january: '01',
  feb: '02', februari: '02', february: '02',
  mar: '03', maret: '03', march: '03',
  apr: '04', april: '04',
  mei: '05', may: '05',
  jun: '06', juni: '06', june: '06',
  jul: '07', juli: '07', july: '07',
  agu: '08', ags: '08', agustus: '08', aug: '08', august: '08',
  sep: '09', sept: '09', september: '09',
  okt: '10', oktober: '10', oct: '10', october: '10',
  nov: '11', november: '11',
  des: '12', desember: '12', dec: '12', december: '12',
};

const RECEIPT_CONTEXT_RE = /\b(?:rp\.?|idr|transfer|berhasil|sukses|successful|nominal|jumlah|total|transaksi|transaction|pembayaran|payment|bca|mandiri|livin|bni|bri|bsi|cimb|permata|danamon|qris|bi-?fast|top\s*up|mutasi|struk|receipt)\b/i;
const FORMATTED_AMOUNT_RE = /\b\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{2})?\b/;
const BALANCE_LINE_RE = /\b(?:latest\s+balance|ending\s+balance|remaining\s+balance|available\s+balance|saldo(?:\s+akhir|\s+tersisa|\s+terbaru)?|balance)\b/i;
const TIME_LABEL_RE = /\b(?:wib|wita|wit|waktu|jam|pukul|time|date|tanggal)\b/i;

/**
 * Extracts transfer date (YYYY-MM-DD) and time (HH:MM) from receipt OCR text.
 * Ignores bare phone status-bar clocks (e.g. a non-receipt screenshot with
 * only "09:44" at the top-left and no date or receipt context).
 */
export function extractReceiptDateTime(rawText = '') {
  const text = String(rawText || '').replace(/\s+/g, ' ').trim();
  if (!text) return { date: '', time: '' };

  let date = '';
  let time = '';

  // 1. Named month format: e.g. "04 Dec 2026", "18 November 2026"
  const namedMatch = text.match(/\b(0?[1-9]|[12]\d|3[01])[\s\-./]+([A-Za-z]{3,10})[\s\-./]+(20\d{2})\b/);
  if (namedMatch) {
    const day = String(namedMatch[1]).padStart(2, '0');
    const mon = MONTH_NAME_MAP[String(namedMatch[2] || '').toLowerCase()] || '';
    const year = namedMatch[3];
    if (mon) date = `${year}-${mon}-${day}`;
  }

  // 2. Numeric DD/MM/YYYY or DD-MM-YYYY: e.g. "11/10/2026"
  if (!date) {
    const dmyMatch = text.match(/\b(0?[1-9]|[12]\d|3[01])[\/\-.](0?[1-9]|1[0-2])[\/\-.](20\d{2})\b/);
    if (dmyMatch) {
      date = `${dmyMatch[3]}-${String(dmyMatch[2]).padStart(2, '0')}-${String(dmyMatch[1]).padStart(2, '0')}`;
    }
  }

  // 3. ISO YYYY-MM-DD: e.g. "2026-11-18"
  if (!date) {
    const isoMatch = text.match(/\b(20\d{2})[\/\-.](0?[1-9]|1[0-2])[\/\-.](0?[1-9]|[12]\d|3[01])\b/);
    if (isoMatch) {
      date = `${isoMatch[1]}-${String(isoMatch[2]).padStart(2, '0')}-${String(isoMatch[3]).padStart(2, '0')}`;
    }
  }

  const hasReceiptContext = Boolean(date) || RECEIPT_CONTEXT_RE.test(text) || FORMATTED_AMOUNT_RE.test(text);

  // Extract transfer time HH:MM(:SS)? — skip lone status-bar clocks when no receipt context exists.
  const timeMatches = [...text.matchAll(/\b([01]?\d|2[0-3])[:.]([0-5]\d)(?:[:.]([0-5]\d))?\b/g)];
  if (timeMatches.length) {
    const withSeconds = timeMatches.find((m) => m[3] !== undefined);
    if (withSeconds) {
      time = `${String(withSeconds[1]).padStart(2, '0')}:${withSeconds[2]}`;
    } else if (hasReceiptContext) {
      if (timeMatches.length >= 2 || date || TIME_LABEL_RE.test(text)) {
        const picked = timeMatches[timeMatches.length - 1];
        time = `${String(picked[1]).padStart(2, '0')}:${picked[2]}`;
      }
    }
  }

  return { date, time };
}

/**
 * Extracts ranked Rupiah transfer amount candidates from receipt OCR text.
 * Prioritizes thousand-separated amounts (e.g. 200.000 / 300,000) and invoice
 * targets while penalizing balance/saldo lines so transfer amounts rank first.
 */
export function extractReceiptAmountCandidates(rawText = '', summary = {}) {
  const text = String(rawText || '');
  if (!text.trim()) return [];
  const { grandTotal = 0, remainingBalance = 0, depositDue = 0 } = summary;
  const targets = [remainingBalance, depositDue, grandTotal].filter((n) => n > 0);
  const ignoredFees = new Set([2500, 6500, 7500, 1000, 1500]);
  const candidates = new Map();

  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    const cleanLine = line.trim();
    if (!cleanLine) continue;
    const hasMoneyKeyword = /(?:rp\b|idr\b|nominal|jumlah|total|amount|transfer|bayar|transaksi)/i.test(cleanLine);
    const isBalanceLine = BALANCE_LINE_RE.test(cleanLine);
    const matches = cleanLine.matchAll(/(?:rp\.?|idr)?\s*(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{2})?|\d{5,9})(?!\d)/gi);
    for (const match of matches) {
      let token = String(match[1] || '').trim();
      const hasThousandSep = /^\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{2})?$/.test(token);
      token = token.replace(/[.,]\d{2}$/, '');
      const digits = token.replace(/[^\d]/g, '');
      if (digits.length < 5 || digits.length > 9) continue;
      const value = Number(digits);
      if (!Number.isFinite(value) || value < 10000 || ignoredFees.has(value)) continue;
      if (digits.length === 8 && /^202\d(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/.test(digits)) continue;

      let score = hasMoneyKeyword ? 50 : 10;
      if (hasThousandSep) score += 20;
      if (/(?:nominal|total|jumlah|amount)/i.test(cleanLine)) score += 30;
      if (/(?:rp|idr)/i.test(match[0] || '')) score += 25;
      if (isBalanceLine) score -= 45;
      for (const target of targets) {
        if (value === target) score += 200;
        else if (Math.abs(value - target) <= 999) score += 120;
      }
      if (grandTotal > 0 && value > grandTotal * 2) score -= 40;
      const prev = candidates.get(value) ?? -999;
      if (score > prev) candidates.set(value, score);
    }
  }

  return [...candidates.entries()]
    .sort((a, b) => b[1] - a[1] || b[0] - a[0])
    .map(([value]) => value)
    .slice(0, 4);
}

/**
 * Lazy-loaded local receipt OCR helper.
 *
 * Dynamically imports the locally bundled browser build of tesseract.js and its
 * Web Worker asset only when OCR is actually invoked, keeping initial page
 * bundles at zero overhead and avoiding unpinned third-party script execution.
 */
export async function recognizeReceiptText(imageSource, langs = 'eng+ind') {
  if (!imageSource) return '';
  const [{ default: Tesseract }, { default: workerAssetUrl }] = await Promise.all([
    import('tesseract.js/dist/tesseract.esm.min.js'),
    import('tesseract.js/dist/worker.min.js?url'),
  ]);
  const workerPath = typeof window !== 'undefined' && window.location?.origin
    ? new URL(workerAssetUrl, window.location.origin).href
    : workerAssetUrl;
  const worker = await Tesseract.createWorker(langs, 1, {
    workerPath,
    workerBlobURL: false,
  });
  try {
    const result = await worker.recognize(imageSource);
    return result?.data?.text || '';
  } finally {
    await worker.terminate().catch(() => {});
  }
}
