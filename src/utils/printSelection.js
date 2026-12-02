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