const NATURAL_COLLATOR = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

export function stripFileExtension(filename = '') {
  return String(filename || '').trim().replace(/\.[a-z0-9]{2,5}$/i, '');
}

export function splitPrintPrefix(filename = '') {
  const stem = stripFileExtension(filename);
  // Match "<prefix>[-_ ]+<digits>" (e.g. "@starshots.id-001", "LYORA 018", "LYORA-0042")
  const match = stem.match(/^(.+?)[\s_-]+(\d+)$/);
  if (match) {
    return {
      prefix: match[1].trim(),
      display: stem,
    };
  }
  return {
    prefix: '',
    display: stem,
  };
}

export function comparePrintFilenames(a, b) {
  return NATURAL_COLLATOR.compare(stripFileExtension(a), stripFileExtension(b));
}

export function sortPrintPhotos(photos = []) {
  return [...(Array.isArray(photos) ? photos : [])].sort((a, b) => {
    const cmp = comparePrintFilenames(a?.filename || '', b?.filename || '');
    if (cmp !== 0) return cmp;
    return Number(a?.sort_order || 0) - Number(b?.sort_order || 0);
  });
}

export function groupSelectedPrintPhotos(photos = []) {
  const selected = sortPrintPhotos(photos.filter((item) => item?.selected));
  const groups = new Map();
  for (const item of selected) {
    const { prefix, display } = splitPrintPrefix(item.filename);
    const key = prefix || '__other__';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ ...item, displayName: display });
  }
  return Array.from(groups.entries()).map(([key, items]) => ({
    prefix: key === '__other__' ? '' : key,
    items,
  }));
}

export function formatPrintCopyList(photos = []) {
  const selected = sortPrintPhotos(photos.filter((item) => item?.selected));
  if (!selected.length) return '';
  const groups = groupSelectedPrintPhotos(selected);
  const lines = [`Print Selection — ${selected.length} Selected`];
  const hasMultipleNamedGroups = groups.filter((g) => g.prefix).length > 1 || (groups.length > 1);
  if (!hasMultipleNamedGroups) {
    lines.push('');
    for (const item of selected) {
      lines.push(`- ${stripFileExtension(item.filename)}`);
    }
    return lines.join('\n');
  }
  for (const group of groups) {
    lines.push('');
    lines.push(`${group.prefix || 'Other'} (${group.items.length})`);
    for (const item of group.items) {
      lines.push(`- ${item.displayName}`);
    }
  }
  return lines.join('\n');
}

function escapeRegexLiteral(value = '') {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function formatPrintRegexSearch(photos = []) {
  const selected = sortPrintPhotos(photos.filter((item) => item?.selected));
  if (!selected.length) return '';
  const seen = new Set();
  const tokens = [];
  for (const item of selected) {
    const stem = stripFileExtension(item?.filename || '');
    if (!stem) continue;
    const key = stem.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tokens.push(escapeRegexLiteral(stem));
  }
  return tokens.join('|');
}

export async function compressImageToWebp(file, maxDim = 1600, quality = 0.82) {
  const bitmap = typeof createImageBitmap === 'function'
    ? await createImageBitmap(file)
    : await new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
        img.onerror = (err) => { URL.revokeObjectURL(url); reject(err); };
        img.src = url;
      });
  try {
    const w = bitmap.width || bitmap.naturalWidth || 1;
    const h = bitmap.height || bitmap.naturalHeight || 1;
    const scale = Math.min(1, maxDim / Math.max(w, h));
    const targetW = Math.max(1, Math.round(w * scale));
    const targetH = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, targetW, targetH);
    const blob = await new Promise((resolve) => {
      canvas.toBlob((out) => resolve(out), 'image/webp', quality);
    });
    if (blob && blob.type === 'image/webp') return blob;
    return await new Promise((resolve, reject) => {
      canvas.toBlob((out) => (out ? resolve(out) : reject(new Error('Could not encode image.'))), 'image/jpeg', 0.86);
    });
  } finally {
    if (typeof bitmap.close === 'function') bitmap.close();
  }
}

function formatCounterNumber(num, padWidth = 0) {
  const str = String(num);
  return padWidth > str.length ? str.padStart(padWidth, '0') : str;
}

function compactMissingRanges(numbers = [], padWidth = 0) {
  if (!numbers.length) return [];
  const ranges = [];
  let start = numbers[0];
  let prev = numbers[0];
  for (let i = 1; i < numbers.length; i += 1) {
    if (numbers[i] === prev + 1) {
      prev = numbers[i];
    } else {
      ranges.push({ start, end: prev });
      start = numbers[i];
      prev = numbers[i];
    }
  }
  ranges.push({ start, end: prev });
  return ranges.map(({ start: s, end: e }) => {
    const count = e - s + 1;
    const label = s === e
      ? formatCounterNumber(s, padWidth)
      : `${formatCounterNumber(s, padWidth)}–${formatCounterNumber(e, padWidth)}`;
    return { start: s, end: e, count, label };
  });
}

export function analyzePrintPhotoSequence(photos = []) {
  const sorted = sortPrintPhotos(photos);
  const groupsMap = new Map();

  for (const photo of sorted) {
    const stem = stripFileExtension(photo?.filename || '');
    const match = stem.match(/^(.+?[^\d])([\s_-]*)(\d+)$/);
    if (match) {
      const prefix = match[1].trim();
      const sep = match[2];
      const numStr = match[3];
      const num = Number.parseInt(numStr, 10);
      const key = `p:${prefix.toLowerCase()}`;
      if (!groupsMap.has(key)) {
        groupsMap.set(key, {
          key,
          prefix,
          sep,
          numbered: true,
          padWidth: numStr.length,
          items: [],
        });
      }
      const g = groupsMap.get(key);
      if (numStr.length > g.padWidth) g.padWidth = numStr.length;
      g.items.push({ photo, display: stem, num, numStr });
    } else {
      const key = 'other';
      if (!groupsMap.has(key)) {
        groupsMap.set(key, {
          key,
          prefix: 'Other',
          sep: '-',
          numbered: false,
          padWidth: 0,
          items: [],
        });
      }
      groupsMap.get(key).items.push({ photo, display: stem, num: null, numStr: '' });
    }
  }

  return Array.from(groupsMap.values()).map((group) => {
    if (!group.numbered || !group.items.length) {
      return {
        key: group.key,
        prefix: group.prefix,
        count: group.items.length,
        rangeLabel: '',
        missingCount: 0,
        missingRanges: [],
        entries: group.items.map((it) => ({ type: 'photo', id: it.photo.id, label: it.display, selected: !!it.photo.selected })),
      };
    }

    const sortedItems = [...group.items].sort((a, b) => a.num - b.num);
    const presentSet = new Set(sortedItems.map((it) => it.num));
    const min = sortedItems[0].num;
    const max = sortedItems[sortedItems.length - 1].num;
    const startCheck = min > 1 && min <= 5 ? 1 : min;
    const missingNums = [];
    for (let n = startCheck; n <= max; n += 1) {
      if (!presentSet.has(n)) missingNums.push(n);
    }
    const missingRanges = compactMissingRanges(missingNums, group.padWidth);
    const rangeLabel = min === max
      ? formatCounterNumber(min, group.padWidth)
      : `${formatCounterNumber(min, group.padWidth)}–${formatCounterNumber(max, group.padWidth)}`;

    // Build chronological entries with inline missing markers where gaps occur
    const entries = [];
    let expected = startCheck;
    const pushGap = (from, to) => {
      if (to < from) return;
      const count = to - from + 1;
      const pad = group.padWidth;
      if (count <= 3) {
        for (let n = from; n <= to; n += 1) {
          entries.push({
            type: 'missing',
            id: `missing-${group.key}-${n}`,
            label: `${group.prefix}${group.sep}${formatCounterNumber(n, pad)}`,
          });
        }
      } else {
        entries.push({
          type: 'missing',
          id: `missing-${group.key}-${from}-${to}`,
          label: `${group.prefix}${group.sep}${formatCounterNumber(from, pad)}–${formatCounterNumber(to, pad)} (${count} missing)`,
        });
      }
    };

    for (const item of sortedItems) {
      if (item.num > expected) {
        pushGap(expected, item.num - 1);
      }
      entries.push({
        type: 'photo',
        id: item.photo.id,
        label: item.display,
        selected: !!item.photo.selected,
      });
      expected = Math.max(expected, item.num + 1);
    }

    return {
      key: group.key,
      prefix: group.prefix,
      count: sortedItems.length,
      rangeLabel,
      missingCount: missingNums.length,
      missingRanges,
      entries,
    };
  });
}

export function buildSolidExplorerBatches(photos = [], batchSize = 100) {
  const names = sortPrintPhotos(photos)
    .map((item) => stripFileExtension(item?.filename || ''))
    .filter(Boolean);
  if (!names.length) return [];
  const size = Math.max(1, Number(batchSize) || 100);
  const batches = [];
  for (let i = 0; i < names.length; i += size) {
    const slice = names.slice(i, i + size);
    batches.push({
      index: batches.length + 1,
      start: i + 1,
      end: i + slice.length,
      count: slice.length,
      query: slice.join('|'),
    });
  }
  return batches;
}

export function buildExtraPhotosWhatsAppUrl({
  whatsapp = '6282260882006',
  clientTitle = '',
  clientName = '',
  folderName = '',
  printLimit = null,
  selectedCount = 0,
} = {}) {
  const digits = String(whatsapp || '').replace(/\D+/g, '');
  if (!digits) return '';
  const cleanTitle = String(clientTitle || '').trim();
  const cleanName = String(clientName || '').trim();
  const fullClientName = cleanName
    ? `${cleanTitle ? `${cleanTitle} ` : ''}${cleanName}`
    : '';
  const cleanFolder = String(folderName || '').trim();
  const numericLimit = Number(printLimit);
  const hasLimit = Number.isFinite(numericLimit) && numericLimit > 0;
  const numericSelected = Math.max(0, Math.round(Number(selectedCount) || 0));

  const lines = ["Hi StarShots, I'd like to request extra photos for my print selection."];
  const details = [];
  if (fullClientName) details.push(`Client: ${fullClientName}`);
  if (cleanFolder) details.push(`Event / Folder: ${cleanFolder}`);
  if (hasLimit) {
    details.push(`Current Quota: ${numericLimit} ${numericLimit === 1 ? 'photo' : 'photos'}`);
  } else if (numericSelected > 0) {
    details.push(`Current Selection: ${numericSelected} ${numericSelected === 1 ? 'photo' : 'photos'}`);
  }
  if (details.length) {
    lines.push('', ...details);
  }
  return `https://wa.me/${digits}?text=${encodeURIComponent(lines.join('\n'))}`;
}


export function getPrintSubmitQuotaState(selectedCount = 0, printLimit = null) {
  const selected = Math.max(0, Math.round(Number(selectedCount) || 0));
  const limit = Number(printLimit);
  const hasLimit = Number.isFinite(limit) && limit > 0;
  const remaining = hasLimit ? Math.max(0, Math.round(limit) - selected) : 0;
  return {
    selected,
    limit: hasLimit ? Math.round(limit) : null,
    remaining,
    isUnderQuota: hasLimit && remaining > 0,
  };
}

export function resolveInitialComparePair(total = 0, anchorIndex = 0) {
  const count = Math.max(0, Math.floor(Number(total) || 0));
  if (count < 2) return [0, 0];
  const anchor = Math.min(Math.max(0, Math.floor(Number(anchorIndex) || 0)), count - 1);
  if (anchor + 1 < count) return [anchor, anchor + 1];
  return [count - 2, count - 1];
}

export function clampComparePair(pair = [0, 1], total = 0) {
  const count = Math.max(0, Math.floor(Number(total) || 0));
  if (count < 2) return [0, 0];
  const rawLeft = Array.isArray(pair) ? pair[0] : 0;
  const rawRight = Array.isArray(pair) ? pair[1] : 1;
  const left = Math.min(Math.max(0, Math.floor(Number(rawLeft) || 0)), count - 1);
  let right = Math.min(Math.max(0, Math.floor(Number(rawRight) || 0)), count - 1);
  if (right === left) {
    right = left + 1 < count ? left + 1 : left - 1;
  }
  return [left, right];
}

export function stepCompareIndex(currentIndex = 0, delta = 1, total = 0, otherIndex = -1) {
  const count = Math.max(0, Math.floor(Number(total) || 0));
  if (count < 2) return 0;
  const step = delta >= 0 ? 1 : -1;
  const start = Math.min(Math.max(0, Math.floor(Number(currentIndex) || 0)), count - 1);
  let next = start + step;
  while (next >= 0 && next < count) {
    if (next !== otherIndex) return next;
    next += step;
  }
  return start;
}

export function pickCompareSlotIndex(pair = [0, 1], slot = 0, targetIndex = 0, total = 0) {
  const [left, right] = clampComparePair(pair, total);
  const count = Math.max(0, Math.floor(Number(total) || 0));
  if (count < 2) return [0, 0];
  const target = Math.min(Math.max(0, Math.floor(Number(targetIndex) || 0)), count - 1);
  if (slot === 0) {
    if (target === right) return [right, left];
    return [target, right];
  }
  if (target === left) return [right, left];
  return [left, target];
}
