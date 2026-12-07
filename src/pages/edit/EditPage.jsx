import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  HSL_CHANNELS,
  WebGLPhotoRenderer,
  cloneEditSettings,
  createDefaultEditSettings,
  createPreviewProxy,
  hasActiveEdits,
  renderEditedImageBlob,
} from '../../utils/webglPhotoEngine.js';
import {
  buildXmpFromEditSettings,
  formatSequentialExportName,
  parseXmpToEditSettings,
} from '../../utils/xmpPreset.js';
import { buildZipArchive, formatBytes } from '../../utils/cullMedia.js';
import { LrSlider } from './LrSlider.jsx';

const EXPORT_CHUNK_SIZE = 50;
const stripFileExtension = (name = '') => String(name).replace(/\.[^.]+$/, '');

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function guessRenamePrefix(filename = '') {
  const base = stripFileExtension(filename);
  const match = base.match(/^([A-Za-z0-9_ ]+?[-_])\d+$/);
  return match ? match[1] : 'IMG-';
}

export function EditPage() {
  const [photos, setPhotos] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [viewMode, setViewMode] = useState('single'); // 'single' | 'grid'
  const [filterMode, setFilterMode] = useState('all'); // 'all' | 'picked' | 'rejected' | 'edited'
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [activeTab, setActiveTab] = useState('light'); // 'light' | 'color' | 'effects'
  const [activeHslChannel, setActiveHslChannel] = useState('orange');
  const [showOriginal, setShowOriginal] = useState(false);
  const [copiedSettings, setCopiedSettings] = useState(null);
  const [loadProgress, setLoadProgress] = useState(null); // { done, total }
  const [exportOpen, setExportOpen] = useState(false);
  const [exportScope, setExportScope] = useState('all'); // 'active' | 'picked' | 'selected' | 'all'
  const [useSequentialRename, setUseSequentialRename] = useState(false);
  const [renamePrefix, setRenamePrefix] = useState('LYR-');
  const [renameStart, setRenameStart] = useState(1);
  const [renamePad, setRenamePad] = useState(3);
  const [exportFormat, setExportFormat] = useState('jpeg'); // 'jpeg' | 'webp'
  const [exportMaxEdge, setExportMaxEdge] = useState(0); // 0 = Original, 1200, 1600, 2048
  const [exportQuality, setExportQuality] = useState(0.9);
  const [exportState, setExportState] = useState(null); // { done, total, part }
  const [toast, setToast] = useState('');
  const [error, setError] = useState('');

  const fileInputRef = useRef(null);
  const folderInputRef = useRef(null);
  const xmpInputRef = useRef(null);
  const canvasRef = useRef(null);
  const rendererRef = useRef(null);
  const filmstripRef = useRef(null);
  const lastClickedIdRef = useRef(null);
  const toastTimerRef = useRef(null);
  const photosRef = useRef([]);
  photosRef.current = photos;

  const showToast = useCallback((msg) => {
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(''), 2600);
  }, []);

  const counts = useMemo(() => {
    let picked = 0;
    let rejected = 0;
    let edited = 0;
    for (const p of photos) {
      if (p.flag === 'picked') picked += 1;
      else if (p.flag === 'rejected') rejected += 1;
      if (hasActiveEdits(p.settings)) edited += 1;
    }
    return { total: photos.length, picked, rejected, edited };
  }, [photos]);

  const visiblePhotos = useMemo(() => {
    if (filterMode === 'picked') return photos.filter((p) => p.flag === 'picked');
    if (filterMode === 'rejected') return photos.filter((p) => p.flag === 'rejected');
    if (filterMode === 'edited') return photos.filter((p) => hasActiveEdits(p.settings));
    return photos;
  }, [photos, filterMode]);

  const activePhoto = useMemo(
    () => visiblePhotos.find((p) => p.id === activeId) || visiblePhotos[0] || photos[0] || null,
    [visiblePhotos, photos, activeId],
  );

  // Keep activeId synced when filter narrows the visible list
  useEffect(() => {
    if (visiblePhotos.length && !visiblePhotos.some((p) => p.id === activeId)) {
      setActiveId(visiblePhotos[0].id);
    }
  }, [visiblePhotos, activeId]);

  // Auto-scroll active thumb into view in filmstrip
  useEffect(() => {
    if (viewMode !== 'single' || !activePhoto || !filmstripRef.current) return;
    const activeBtn = filmstripRef.current.querySelector(`[data-photo-id="${activePhoto.id}"]`);
    if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
      activeBtn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }
  }, [activePhoto?.id, viewMode]);

  // Cleanup WebGL & object URLs on unmount
  useEffect(() => () => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    if (rendererRef.current) {
      rendererRef.current.destroy();
      rendererRef.current = null;
    }
    for (const p of photosRef.current) {
      if (p.proxyUrl) URL.revokeObjectURL(p.proxyUrl);
      if (p.thumbUrl && p.thumbUrl !== p.proxyUrl) URL.revokeObjectURL(p.thumbUrl);
    }
  }, []);

  // Load active photo proxy texture into WebGL renderer
  useEffect(() => {
    if (viewMode !== 'single' || !activePhoto || !canvasRef.current) return undefined;
    let cancelled = false;

    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (cancelled || !canvasRef.current) return;
      try {
        if (!rendererRef.current) {
          rendererRef.current = new WebGLPhotoRenderer(canvasRef.current);
        }
        rendererRef.current.setImage(img);
        rendererRef.current.render(showOriginal ? createDefaultEditSettings() : activePhoto.settings);
      } catch (err) {
        setError(err?.message || 'WebGL initialization failed.');
      }
    };
    img.src = activePhoto.proxyUrl;

    return () => {
      cancelled = true;
    };
  }, [activePhoto?.id, activePhoto?.proxyUrl, viewMode]);

  // Re-render WebGL instantly on slider change or Before/After toggle
  useEffect(() => {
    if (viewMode !== 'single' || !activePhoto || !rendererRef.current) return;
    rendererRef.current.render(showOriginal ? createDefaultEditSettings() : activePhoto.settings);
  }, [activePhoto?.settings, showOriginal, viewMode]);

  // Reset WebGL renderer when switching to Grid (canvas unmounts)
  useEffect(() => {
    if (viewMode === 'grid' && rendererRef.current) {
      rendererRef.current.destroy();
      rendererRef.current = null;
    }
  }, [viewMode]);

  const handleFilesSelected = async (e) => {
    const rawFiles = Array.from(e.target.files || []).filter((f) => {
      const name = (f.name || '').toLowerCase();
      return !name.startsWith('.') && (f.type.startsWith('image/') || /\.(jpe?g|png|webp)$/i.test(name));
    });
    e.target.value = '';
    if (!rawFiles.length) return;

    rawFiles.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    setError('');
    setLoadProgress({ done: 0, total: rawFiles.length });

    let loadedCount = 0;
    let firstAddedId = null;

    for (let i = 0; i < rawFiles.length; i += 1) {
      const file = rawFiles[i];
      try {
        const proxy = await createPreviewProxy(file, 1600);
        const item = {
          id: `${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
          file,
          name: file.name,
          size: file.size,
          width: proxy.width,
          height: proxy.height,
          proxyUrl: proxy.proxyUrl,
          thumbUrl: proxy.thumbUrl,
          proxyBytes: proxy.proxyBytes,
          flag: 'unflagged', // 'picked' | 'rejected' | 'unflagged'
          rating: 0,
          settings: createDefaultEditSettings(),
        };
        if (!firstAddedId) {
          firstAddedId = item.id;
          setRenamePrefix((prev) => (prev === 'LYR-' && photosRef.current.length === 0 ? guessRenamePrefix(file.name) : prev));
        }
        // Stream each photo into state immediately so photo #1 is editable right away
        setPhotos((prev) => [...prev, item]);
        setActiveId((prev) => prev || item.id);
        loadedCount += 1;
      } catch (err) {
        setError(`Could not decode ${file.name}: ${err?.message || 'Unsupported image'}`);
      }
      setLoadProgress({ done: i + 1, total: rawFiles.length });
    }

    setLoadProgress(null);
    if (loadedCount > 0) {
      showToast(`Loaded ${loadedCount} ${loadedCount === 1 ? 'photo' : 'photos'} (WebP preview ready)`);
    }
  };

  const getTargetIds = useCallback(() => {
    if (selectedIds.size > 0) return new Set(selectedIds);
    if (activePhoto?.id) return new Set([activePhoto.id]);
    return new Set();
  }, [selectedIds, activePhoto?.id]);

  const updateSetting = useCallback((key, value) => {
    if (!activePhoto) return;
    const targetId = activePhoto.id;
    setPhotos((prev) => prev.map((p) => (
      p.id === targetId
        ? { ...p, settings: { ...p.settings, [key]: value } }
        : p
    )));
  }, [activePhoto]);

  const updateHslSetting = useCallback((channelKey, prop, value) => {
    if (!activePhoto) return;
    const targetId = activePhoto.id;
    setPhotos((prev) => prev.map((p) => {
      if (p.id !== targetId) return p;
      return {
        ...p,
        settings: {
          ...p.settings,
          hsl: {
            ...p.settings.hsl,
            [channelKey]: {
              ...p.settings.hsl[channelKey],
              [prop]: value,
            },
          },
        },
      };
    }));
  }, [activePhoto]);

  const applyFlag = useCallback((flag) => {
    const targets = getTargetIds();
    if (!targets.size) return;
    setPhotos((prev) => prev.map((p) => (targets.has(p.id) ? { ...p, flag } : p)));
    const label = flag === 'picked' ? 'Picked' : flag === 'rejected' ? 'Rejected' : 'Unflagged';
    showToast(targets.size > 1 ? `${label} ${targets.size} photos` : label);
  }, [getTargetIds, showToast]);

  const applyRating = useCallback((rating) => {
    const targets = getTargetIds();
    if (!targets.size) return;
    setPhotos((prev) => prev.map((p) => (targets.has(p.id) ? { ...p, rating } : p)));
    showToast(rating > 0 ? `Rated ${rating}★${targets.size > 1 ? ` (${targets.size} photos)` : ''}` : 'Cleared rating');
  }, [getTargetIds, showToast]);

  const handleResetPhoto = useCallback(() => {
    const targets = getTargetIds();
    if (!targets.size) return;
    setPhotos((prev) => prev.map((p) => (
      targets.has(p.id) ? { ...p, settings: createDefaultEditSettings() } : p
    )));
    showToast(targets.size > 1 ? `Reset ${targets.size} photos` : 'Reset photo adjustments');
  }, [getTargetIds, showToast]);

  const handleCopySettings = useCallback(() => {
    if (!activePhoto) return;
    setCopiedSettings(cloneEditSettings(activePhoto.settings));
    showToast(`Copied settings from ${stripFileExtension(activePhoto.name)}`);
  }, [activePhoto, showToast]);

  const handlePasteSettings = useCallback(() => {
    if (!copiedSettings) return;
    const targets = getTargetIds();
    if (!targets.size) return;
    setPhotos((prev) => prev.map((p) => (
      targets.has(p.id) ? { ...p, settings: cloneEditSettings(copiedSettings) } : p
    )));
    showToast(targets.size > 1 ? `Pasted settings to ${targets.size} selected photos` : 'Pasted settings');
  }, [copiedSettings, getTargetIds, showToast]);

  const handlePasteAll = useCallback(() => {
    if (!copiedSettings || !photos.length) return;
    setPhotos((prev) => prev.map((p) => ({ ...p, settings: cloneEditSettings(copiedSettings) })));
    showToast(`Applied settings to all ${photos.length} photos`);
  }, [copiedSettings, photos.length, showToast]);

  const stepPhoto = useCallback((delta) => {
    if (!visiblePhotos.length) return;
    const idx = visiblePhotos.findIndex((p) => p.id === activePhoto?.id);
    const nextIdx = idx < 0
      ? 0
      : Math.min(visiblePhotos.length - 1, Math.max(0, idx + delta));
    if (visiblePhotos[nextIdx]) {
      setActiveId(visiblePhotos[nextIdx].id);
    }
  }, [visiblePhotos, activePhoto?.id]);

  // Global keyboard shortcuts (Left/Right navigate photos, Ctrl+C/V copy-paste, P/X/U cull, 0-5 stars, G grid)
  useEffect(() => {
    const onKeyDown = (e) => {
      if (exportOpen) {
        if (e.key === 'Escape') setExportOpen(false);
        return;
      }
      const tag = (e.target?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) {
        return;
      }
      // Let focused LrSlider handle its own Left/Right fine stepping
      if (e.target?.getAttribute?.('role') === 'slider') return;

      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        handleCopySettings();
        return;
      }
      if (mod && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        handlePasteSettings();
        return;
      }
      if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setSelectedIds(new Set(visiblePhotos.map((p) => p.id)));
        showToast(`Selected all ${visiblePhotos.length} visible photos`);
        return;
      }
      if (mod || e.altKey) return;

      if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepPhoto(1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepPhoto(-1);
      } else if (e.key.toLowerCase() === 'g') {
        e.preventDefault();
        setViewMode((m) => (m === 'single' ? 'grid' : 'single'));
      } else if (e.key.toLowerCase() === 'p') {
        e.preventDefault();
        applyFlag('picked');
      } else if (e.key.toLowerCase() === 'x') {
        e.preventDefault();
        applyFlag('rejected');
      } else if (e.key.toLowerCase() === 'u') {
        e.preventDefault();
        applyFlag('unflagged');
      } else if (/^[0-5]$/.test(e.key)) {
        e.preventDefault();
        applyRating(Number(e.key));
      } else if (e.key === 'Escape' && selectedIds.size > 0) {
        setSelectedIds(new Set());
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [exportOpen, handleCopySettings, handlePasteSettings, stepPhoto, applyFlag, applyRating, visiblePhotos, selectedIds.size, showToast]);

  const toggleSelectPhoto = (id, event = null) => {
    const isShift = Boolean(event?.shiftKey);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (isShift && lastClickedIdRef.current) {
        const start = visiblePhotos.findIndex((p) => p.id === lastClickedIdRef.current);
        const end = visiblePhotos.findIndex((p) => p.id === id);
        if (start >= 0 && end >= 0) {
          const lo = Math.min(start, end);
          const hi = Math.max(start, end);
          for (let i = lo; i <= hi; i += 1) {
            next.add(visiblePhotos[i].id);
          }
          return next;
        }
      }
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    lastClickedIdRef.current = id;
  };

  const handleImportXmpFiles = async (e) => {
    const xmpFiles = Array.from(e.target.files || []).filter((f) => /\.xmp$/i.test(f.name || ''));
    e.target.value = '';
    if (!xmpFiles.length || !photos.length) return;

    try {
      if (xmpFiles.length === 1) {
        const text = await xmpFiles[0].text();
        const { settings, rating } = parseXmpToEditSettings(text);
        const baseName = stripFileExtension(xmpFiles[0].name).toLowerCase();
        const exactMatch = photos.find((p) => stripFileExtension(p.name).toLowerCase() === baseName);
        const targets = selectedIds.size > 0
          ? new Set(selectedIds)
          : (exactMatch ? new Set([exactMatch.id]) : (activePhoto ? new Set([activePhoto.id]) : new Set()));

        setPhotos((prev) => prev.map((p) => (
          targets.has(p.id)
            ? {
              ...p,
              settings: cloneEditSettings(settings),
              rating: rating !== null ? rating : p.rating,
            }
            : p
        )));
        showToast(`Applied ${xmpFiles[0].name} to ${targets.size} ${targets.size === 1 ? 'photo' : 'photos'}`);
      } else {
        // Multi-file per-photo sidecar XMP import: auto-match by filename
        const parsedByBase = new Map();
        for (const f of xmpFiles) {
          const text = await f.text();
          parsedByBase.set(stripFileExtension(f.name).toLowerCase(), parseXmpToEditSettings(text));
        }
        let matched = 0;
        setPhotos((prev) => prev.map((p) => {
          const key = stripFileExtension(p.name).toLowerCase();
          const hit = parsedByBase.get(key);
          if (!hit) return p;
          matched += 1;
          return {
            ...p,
            settings: cloneEditSettings(hit.settings),
            rating: hit.rating !== null ? hit.rating : p.rating,
          };
        }));
        showToast(`Matched ${matched} of ${xmpFiles.length} XMP sidecar files`);
      }
    } catch (err) {
      setError(err?.message || 'Could not import XMP file.');
    }
  };

  const handleExportXmp = () => {
    if (!activePhoto) return;
    const base = stripFileExtension(activePhoto.name);
    const xml = buildXmpFromEditSettings(activePhoto.settings, {
      rating: activePhoto.rating,
      name: base,
    });
    const blob = new Blob([xml], { type: 'application/rdf+xml;charset=utf-8' });
    triggerDownload(blob, `${base}.xmp`);
    showToast(`Exported ${base}.xmp`);
  };

  const openExportDialog = () => {
    if (!photos.length) return;
    if (selectedIds.size > 0) setExportScope('selected');
    else if (counts.picked > 0) setExportScope('picked');
    else if (photos.length === 1) setExportScope('active');
    else setExportScope('all');
    setExportOpen(true);
  };

  const exportTargetPhotos = useMemo(() => {
    if (exportScope === 'active') return activePhoto ? [activePhoto] : [];
    if (exportScope === 'picked') return photos.filter((p) => p.flag === 'picked');
    if (exportScope === 'selected') return photos.filter((p) => selectedIds.has(p.id));
    return photos;
  }, [exportScope, photos, activePhoto, selectedIds]);

  const handleRunExport = async () => {
    const list = exportTargetPhotos;
    if (!list.length || exportState) return;
    setExportOpen(false);
    setError('');
    const ext = exportFormat === 'webp' ? 'webp' : 'jpg';
    const formatLabel = exportFormat === 'webp' ? 'WebP' : 'JPEG';

    if (list.length === 1) {
      setExportState({ done: 0, total: 1, part: 1 });
      try {
        const item = list[0];
        const blob = await renderEditedImageBlob(item.file, item.settings, {
          format: exportFormat,
          quality: exportQuality,
          maxEdge: exportMaxEdge,
        });
        const outName = formatSequentialExportName({
          useSequential: useSequentialRename,
          prefix: renamePrefix,
          startNumber: renameStart,
          padLength: renamePad,
          index: 0,
          originalName: item.name,
          extension: ext,
        });
        triggerDownload(blob, outName);
        showToast(`Exported ${outName} (${formatBytes(blob.size)})`);
      } catch (err) {
        setError(err?.message || 'Export failed.');
      } finally {
        setExportState(null);
      }
      return;
    }

    const total = list.length;
    const totalParts = Math.ceil(total / EXPORT_CHUNK_SIZE);
    let done = 0;

    try {
      for (let part = 0; part < totalParts; part += 1) {
        const slice = list.slice(part * EXPORT_CHUNK_SIZE, (part + 1) * EXPORT_CHUNK_SIZE);
        const entries = [];
        for (const item of slice) {
          setExportState({ done, total, part: part + 1 });
          const blob = await renderEditedImageBlob(item.file, item.settings, {
            format: exportFormat,
            quality: exportQuality,
            maxEdge: exportMaxEdge,
          });
          const bytes = new Uint8Array(await blob.arrayBuffer());
          const outName = formatSequentialExportName({
            useSequential: useSequentialRename,
            prefix: renamePrefix,
            startNumber: renameStart,
            padLength: renamePad,
            index: done,
            originalName: item.name,
            extension: ext,
          });
          entries.push({ name: outName, content: bytes });
          done += 1;
          setExportState({ done, total, part: part + 1 });
        }
        const zipBytes = buildZipArchive(entries);
        const zipBlob = new Blob([zipBytes], { type: 'application/zip' });
        const suffix = exportFormat === 'webp' ? 'WebP' : 'JPEG';
        const zipName = totalParts > 1
          ? `StarShots-${suffix}-Part${part + 1}of${totalParts}.zip`
          : `StarShots-${suffix}-${total}photos.zip`;
        triggerDownload(zipBlob, zipName);
        if (part < totalParts - 1) {
          await new Promise((r) => setTimeout(r, 450));
        }
      }
      showToast(`Exported ${total} ${formatLabel} photos (${totalParts} ${totalParts === 1 ? 'ZIP' : 'ZIP parts'})`);
    } catch (err) {
      setError(err?.message || 'Batch export failed.');
    } finally {
      setExportState(null);
    }
  };

  const activeSettings = activePhoto?.settings || createDefaultEditSettings();
  const activeHsl = activeSettings.hsl?.[activeHslChannel] || { h: 0, s: 0, l: 0 };
  const activeChannelMeta = HSL_CHANNELS.find((c) => c.key === activeHslChannel) || HSL_CHANNELS[1];

  return (
    <div className="edit-app">
      <header className="edit-topbar">
        <div className="edit-topbar-left">
          <a className="edit-btn edit-btn-ghost" href="/cull">← Cull</a>
          <div className="edit-brand">
            <span className="edit-brand-title">StarShots Editor</span>
            <span className="edit-brand-sub">
              {loadProgress
                ? `Loading ${loadProgress.done} / ${loadProgress.total} photos…`
                : activePhoto
                  ? `${activePhoto.name} · ${activePhoto.width}×${activePhoto.height} (WebP ${formatBytes(activePhoto.proxyBytes)})`
                  : 'Local WebGL Editor · WebP Preview → JPEG Fine Export'}
            </span>
          </div>
        </div>
        <div className="edit-topbar-right">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
            multiple
            hidden
            onChange={handleFilesSelected}
          />
          <input
            ref={folderInputRef}
            type="file"
            webkitdirectory=""
            directory=""
            multiple
            hidden
            onChange={handleFilesSelected}
          />
          <input
            ref={xmpInputRef}
            type="file"
            accept=".xmp,application/rdf+xml,text/xml"
            multiple
            hidden
            onChange={handleImportXmpFiles}
          />
          <button
            type="button"
            className="edit-btn edit-btn-ghost"
            onClick={() => fileInputRef.current?.click()}
            disabled={Boolean(exportState)}
          >
            + Photos
          </button>
          <button
            type="button"
            className="edit-btn edit-btn-ghost edit-hide-sm"
            onClick={() => folderInputRef.current?.click()}
            disabled={Boolean(exportState)}
          >
            + Folder
          </button>
          {photos.length > 0 ? (
            <>
              <button
                type="button"
                className="edit-btn edit-btn-ghost edit-hide-sm"
                onClick={() => xmpInputRef.current?.click()}
                disabled={Boolean(exportState)}
                title="Import 1 preset .xmp or multiple per-photo .xmp sidecars"
              >
                Import XMP
              </button>
              <button
                type="button"
                className="edit-btn edit-btn-primary"
                onClick={openExportDialog}
                disabled={Boolean(exportState)}
              >
                {exportState
                  ? `Exporting ${exportState.done}/${exportState.total}…`
                  : `Export (${counts.picked > 0 ? `${counts.picked} Picked` : photos.length})`}
              </button>
            </>
          ) : null}
        </div>
      </header>

      {error ? (
        <div className="edit-banner is-error">
          <span>{error}</span>
          <button type="button" className="edit-banner-close" onClick={() => setError('')}>×</button>
        </div>
      ) : null}

      {!photos.length ? (
        <main className="edit-empty">
          <div className="edit-empty-card">
            <h1>WebGL Photo Editor</h1>
            <p>
              Load local JPEG files from your MatePad. Photos stream in immediately on lightweight WebP proxies,
              with full Lights, WB, 8-channel HSL, XMP import/export, quick culling, and sequential-rename JPEG Fine export.
            </p>
            <div className="edit-empty-actions">
              <button type="button" className="edit-btn edit-btn-primary" onClick={() => fileInputRef.current?.click()}>
                Select JPEG Photos
              </button>
              <button type="button" className="edit-btn edit-btn-soft" onClick={() => folderInputRef.current?.click()}>
                Select Folder
              </button>
            </div>
            <p className="edit-empty-tip">
              Shortcuts: ←/→ navigate · P Pick · X Reject · G Grid · Ctrl+C / Ctrl+V Copy-Paste · Tap right/left of slider = +5 / −5
            </p>
          </div>
        </main>
      ) : (
        <div className="edit-workspace">
          <section className="edit-stage-col">
            <div className="edit-subbar">
              <div className="edit-subbar-group">
                <button
                  type="button"
                  className={`edit-chip ${viewMode === 'single' ? 'is-active' : ''}`}
                  onClick={() => setViewMode('single')}
                >
                  Single
                </button>
                <button
                  type="button"
                  className={`edit-chip ${viewMode === 'grid' ? 'is-active' : ''}`}
                  onClick={() => setViewMode('grid')}
                >
                  Grid
                </button>
                <span className="edit-sep" />
                {[
                  { id: 'all', label: `All (${counts.total})` },
                  { id: 'picked', label: `Picked (${counts.picked})` },
                  { id: 'rejected', label: `Rejected (${counts.rejected})` },
                  { id: 'edited', label: `Edited (${counts.edited})` },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    className={`edit-chip ${filterMode === f.id ? 'is-active' : ''}`}
                    onClick={() => setFilterMode(f.id)}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="edit-subbar-group">
                {selectedIds.size > 0 ? (
                  <>
                    <span className="edit-sel-count">{selectedIds.size} selected</span>
                    <button
                      type="button"
                      className="edit-chip"
                      onClick={() => setSelectedIds(new Set(visiblePhotos.map((p) => p.id)))}
                    >
                      All
                    </button>
                    <button
                      type="button"
                      className="edit-chip"
                      onClick={() => setSelectedIds(new Set())}
                    >
                      Clear
                    </button>
                  </>
                ) : null}
                <button
                  type="button"
                  className={`edit-chip ${activePhoto?.flag === 'picked' ? 'is-picked' : ''}`}
                  onClick={() => applyFlag(activePhoto?.flag === 'picked' ? 'unflagged' : 'picked')}
                  title="Pick (P)"
                >
                  ✓ Pick
                </button>
                <button
                  type="button"
                  className={`edit-chip ${activePhoto?.flag === 'rejected' ? 'is-rejected' : ''}`}
                  onClick={() => applyFlag(activePhoto?.flag === 'rejected' ? 'unflagged' : 'rejected')}
                  title="Reject (X)"
                >
                  ✕ Reject
                </button>
                <div className="edit-stars" title="Star Rating (0–5)">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      className={`edit-star ${(activePhoto?.rating || 0) >= n ? 'is-on' : ''}`}
                      onClick={() => applyRating(activePhoto?.rating === n ? 0 : n)}
                      aria-label={`Rate ${n} stars`}
                    >
                      ★
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {viewMode === 'grid' ? (
              <div className="edit-grid-wrap">
                {!visiblePhotos.length ? (
                  <div className="edit-grid-empty">No photos match this filter.</div>
                ) : (
                  <div className="edit-grid">
                    {visiblePhotos.map((p) => {
                      const isActive = p.id === activePhoto?.id;
                      const isSelected = selectedIds.has(p.id);
                      const edited = hasActiveEdits(p.settings);
                      return (
                        <div
                          key={p.id}
                          className={`edit-grid-card ${isActive ? 'is-active' : ''} ${isSelected ? 'is-selected' : ''} ${p.flag === 'rejected' ? 'is-rejected' : ''}`}
                          onClick={(e) => {
                            setActiveId(p.id);
                            if (e.ctrlKey || e.metaKey || e.shiftKey) {
                              toggleSelectPhoto(p.id, e);
                            } else {
                              lastClickedIdRef.current = p.id;
                            }
                          }}
                          onDoubleClick={() => {
                            setActiveId(p.id);
                            setViewMode('single');
                          }}
                        >
                          <div className="edit-grid-thumb">
                            <img src={p.thumbUrl} alt={p.name} loading="lazy" />
                            <button
                              type="button"
                              className={`edit-grid-check ${isSelected ? 'is-checked' : ''}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleSelectPhoto(p.id, e);
                              }}
                              aria-label={`Select ${p.name}`}
                            >
                              {isSelected ? '✓' : ''}
                            </button>
                            {p.flag === 'picked' ? <span className="edit-badge is-picked">P</span> : null}
                            {p.flag === 'rejected' ? <span className="edit-badge is-rejected">X</span> : null}
                            {edited ? <span className="edit-thumb-dot" title="Edited" /> : null}
                          </div>
                          <div className="edit-grid-meta">
                            <span className="edit-grid-name">{stripFileExtension(p.name)}</span>
                            {p.rating > 0 ? <span className="edit-grid-stars">{'★'.repeat(p.rating)}</span> : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <>
                <div
                  className="edit-canvas-wrap"
                  onPointerDown={() => setShowOriginal(true)}
                  onPointerUp={() => setShowOriginal(false)}
                  onPointerLeave={() => setShowOriginal(false)}
                  onPointerCancel={() => setShowOriginal(false)}
                >
                  {visiblePhotos.length ? (
                    <>
                      <canvas ref={canvasRef} className="edit-canvas" />
                      <div className={`edit-ba-pill ${showOriginal ? 'is-before' : ''}`}>
                        {showOriginal ? 'Original (Before)' : 'Hold image for Before / After'}
                      </div>
                    </>
                  ) : (
                    <div className="edit-grid-empty">No photos match this filter.</div>
                  )}
                </div>

                {visiblePhotos.length > 1 ? (
                  <div ref={filmstripRef} className="edit-filmstrip" role="listbox" aria-label="Loaded photos">
                    {visiblePhotos.map((p) => {
                      const isActive = p.id === activePhoto?.id;
                      const isSelected = selectedIds.has(p.id);
                      const edited = hasActiveEdits(p.settings);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          data-photo-id={p.id}
                          className={`edit-thumb ${isActive ? 'is-active' : ''} ${isSelected ? 'is-selected' : ''} ${p.flag === 'rejected' ? 'is-rejected' : ''}`}
                          onClick={(e) => {
                            e.currentTarget.blur();
                            setActiveId(p.id);
                            if (e.ctrlKey || e.metaKey || e.shiftKey) {
                              toggleSelectPhoto(p.id, e);
                            } else {
                              lastClickedIdRef.current = p.id;
                            }
                          }}
                          title={p.name}
                        >
                          <img src={p.thumbUrl} alt={p.name} loading="lazy" />
                          {p.flag === 'picked' ? <span className="edit-strip-flag is-picked" /> : null}
                          {p.flag === 'rejected' ? <span className="edit-strip-flag is-rejected" /> : null}
                          {edited ? <span className="edit-thumb-dot" title="Edited" /> : null}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </>
            )}
          </section>

          <aside className="edit-inspector">
            <div className="edit-quick-actions">
              <button type="button" className="edit-btn edit-btn-ghost" onClick={handleCopySettings} title="Copy Settings (Ctrl+C)">
                Copy
              </button>
              <button
                type="button"
                className="edit-btn edit-btn-ghost"
                disabled={!copiedSettings}
                onClick={handlePasteSettings}
                title="Paste Settings (Ctrl+V)"
              >
                {selectedIds.size > 0 ? `Paste (${selectedIds.size})` : 'Paste'}
              </button>
              {photos.length > 1 ? (
                <button
                  type="button"
                  className="edit-btn edit-btn-ghost"
                  disabled={!copiedSettings}
                  onClick={handlePasteAll}
                >
                  Paste All
                </button>
              ) : null}
              <button
                type="button"
                className="edit-btn edit-btn-ghost"
                onClick={handleExportXmp}
                title="Export active settings as Lightroom .xmp preset"
              >
                .XMP
              </button>
              <button
                type="button"
                className="edit-btn edit-btn-ghost"
                disabled={!hasActiveEdits(activeSettings) && selectedIds.size === 0}
                onClick={handleResetPhoto}
              >
                Reset
              </button>
            </div>

            <div className="edit-tabs" role="tablist">
              {[
                { id: 'light', label: 'Light' },
                { id: 'color', label: 'Color & HSL' },
                { id: 'effects', label: 'Effects' },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === t.id}
                  className={`edit-tab ${activeTab === t.id ? 'is-active' : ''}`}
                  onClick={() => setActiveTab(t.id)}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="edit-sliders-scroll">
              {activeTab === 'light' ? (
                <div className="edit-slider-group">
                  <LrSlider
                    label="Exposure"
                    value={activeSettings.exposure}
                    min={-4}
                    max={4}
                    step={0.05}
                    tapStep={0.1}
                    formatValue={(v) => (v > 0 ? `+${v.toFixed(2)}` : v.toFixed(2))}
                    onChange={(v) => updateSetting('exposure', v)}
                  />
                  <LrSlider
                    label="Contrast"
                    value={activeSettings.contrast}
                    onChange={(v) => updateSetting('contrast', v)}
                  />
                  <LrSlider
                    label="Highlights"
                    value={activeSettings.highlights}
                    onChange={(v) => updateSetting('highlights', v)}
                  />
                  <LrSlider
                    label="Shadows"
                    value={activeSettings.shadows}
                    onChange={(v) => updateSetting('shadows', v)}
                  />
                  <LrSlider
                    label="Whites"
                    value={activeSettings.whites}
                    onChange={(v) => updateSetting('whites', v)}
                  />
                  <LrSlider
                    label="Blacks"
                    value={activeSettings.blacks}
                    onChange={(v) => updateSetting('blacks', v)}
                  />
                </div>
              ) : null}

              {activeTab === 'color' ? (
                <div className="edit-slider-group">
                  <LrSlider
                    label="Temp"
                    value={activeSettings.temp}
                    trackGradient="linear-gradient(90deg, #3b82f6 0%, #64748b 50%, #f59e0b 100%)"
                    onChange={(v) => updateSetting('temp', v)}
                  />
                  <LrSlider
                    label="Tint"
                    value={activeSettings.tint}
                    trackGradient="linear-gradient(90deg, #22c55e 0%, #64748b 50%, #ec4899 100%)"
                    onChange={(v) => updateSetting('tint', v)}
                  />
                  <LrSlider
                    label="Vibrance"
                    value={activeSettings.vibrance}
                    onChange={(v) => updateSetting('vibrance', v)}
                  />
                  <LrSlider
                    label="Saturation"
                    value={activeSettings.saturation}
                    onChange={(v) => updateSetting('saturation', v)}
                  />

                  <div className="edit-hsl-block">
                    <div className="edit-hsl-head">
                      <span>Color Mix (HSL)</span>
                      <span className="edit-hsl-active-name" style={{ color: activeChannelMeta.swatch }}>
                        {activeChannelMeta.label}
                      </span>
                    </div>
                    <div className="edit-hsl-swatches">
                      {HSL_CHANNELS.map((ch) => {
                        const cVal = activeSettings.hsl?.[ch.key];
                        const touched = cVal && (cVal.h !== 0 || cVal.s !== 0 || cVal.l !== 0);
                        return (
                          <button
                            key={ch.key}
                            type="button"
                            className={`edit-swatch ${activeHslChannel === ch.key ? 'is-active' : ''} ${touched ? 'is-touched' : ''}`}
                            style={{ '--swatch': ch.swatch }}
                            title={ch.label}
                            aria-label={ch.label}
                            onClick={() => setActiveHslChannel(ch.key)}
                          />
                        );
                      })}
                    </div>
                    <LrSlider
                      label={`${activeChannelMeta.label} Hue`}
                      value={activeHsl.h}
                      onChange={(v) => updateHslSetting(activeHslChannel, 'h', v)}
                    />
                    <LrSlider
                      label={`${activeChannelMeta.label} Saturation`}
                      value={activeHsl.s}
                      onChange={(v) => updateHslSetting(activeHslChannel, 's', v)}
                    />
                    <LrSlider
                      label={`${activeChannelMeta.label} Luminance`}
                      value={activeHsl.l}
                      onChange={(v) => updateHslSetting(activeHslChannel, 'l', v)}
                    />
                  </div>
                </div>
              ) : null}

              {activeTab === 'effects' ? (
                <div className="edit-slider-group">
                  <LrSlider
                    label="Texture"
                    value={activeSettings.texture}
                    onChange={(v) => updateSetting('texture', v)}
                  />
                  <LrSlider
                    label="Clarity"
                    value={activeSettings.clarity}
                    onChange={(v) => updateSetting('clarity', v)}
                  />
                  <LrSlider
                    label="Dehaze"
                    value={activeSettings.dehaze}
                    onChange={(v) => updateSetting('dehaze', v)}
                  />
                </div>
              ) : null}
            </div>
          </aside>
        </div>
      )}

      {exportOpen ? (
        <div className="edit-modal-backdrop" onClick={() => setExportOpen(false)}>
          <div className="edit-modal" onClick={(e) => e.stopPropagation()}>
            <div className="edit-modal-head">
              <h2>Export Photos</h2>
              <button type="button" className="edit-banner-close" onClick={() => setExportOpen(false)}>×</button>
            </div>
            <div className="edit-modal-body">
              <div className="edit-field">
                <label>Photos to Export</label>
                <div className="edit-scope-row">
                  <button
                    type="button"
                    className={`edit-chip ${exportScope === 'active' ? 'is-active' : ''}`}
                    onClick={() => setExportScope('active')}
                  >
                    Active (1)
                  </button>
                  <button
                    type="button"
                    className={`edit-chip ${exportScope === 'picked' ? 'is-active' : ''}`}
                    disabled={counts.picked === 0}
                    onClick={() => setExportScope('picked')}
                  >
                    Picked ({counts.picked})
                  </button>
                  <button
                    type="button"
                    className={`edit-chip ${exportScope === 'selected' ? 'is-active' : ''}`}
                    disabled={selectedIds.size === 0}
                    onClick={() => setExportScope('selected')}
                  >
                    Selected ({selectedIds.size})
                  </button>
                  <button
                    type="button"
                    className={`edit-chip ${exportScope === 'all' ? 'is-active' : ''}`}
                    onClick={() => setExportScope('all')}
                  >
                    All ({photos.length})
                  </button>
                </div>
              </div>

              <div className="edit-field">
                <label className="edit-checkbox-label">
                  <input
                    type="checkbox"
                    checked={useSequentialRename}
                    onChange={(e) => setUseSequentialRename(e.target.checked)}
                  />
                  <span>Sequential Rename (clean continuous numbering)</span>
                </label>
                {useSequentialRename ? (
                  <div className="edit-rename-grid">
                    <div>
                      <span className="edit-mini-label">Prefix</span>
                      <input
                        type="text"
                        className="edit-input"
                        value={renamePrefix}
                        onChange={(e) => setRenamePrefix(e.target.value)}
                        placeholder="LYR-"
                      />
                    </div>
                    <div>
                      <span className="edit-mini-label">Start #</span>
                      <input
                        type="number"
                        className="edit-input"
                        min={0}
                        value={renameStart}
                        onChange={(e) => setRenameStart(Number(e.target.value) || 0)}
                      />
                    </div>
                    <div>
                      <span className="edit-mini-label">Digits</span>
                      <input
                        type="number"
                        className="edit-input"
                        min={1}
                        max={6}
                        value={renamePad}
                        onChange={(e) => setRenamePad(Math.min(6, Math.max(1, Number(e.target.value) || 3)))}
                      />
                    </div>
                  </div>
                ) : null}
                {exportTargetPhotos.length > 0 ? (
                  <div className="edit-rename-preview">
                    Preview:{' '}
                    <code>
                      {formatSequentialExportName({
                        useSequential: useSequentialRename,
                        prefix: renamePrefix,
                        startNumber: renameStart,
                        padLength: renamePad,
                        index: 0,
                        originalName: exportTargetPhotos[0].name,
                        extension: exportFormat === 'webp' ? 'webp' : 'jpg',
                      })}
                    </code>
                    {exportTargetPhotos.length > 1 ? (
                      <>
                        {' → '}
                        <code>
                          {formatSequentialExportName({
                            useSequential: useSequentialRename,
                            prefix: renamePrefix,
                            startNumber: renameStart,
                            padLength: renamePad,
                            index: exportTargetPhotos.length - 1,
                            originalName: exportTargetPhotos[exportTargetPhotos.length - 1].name,
                            extension: exportFormat === 'webp' ? 'webp' : 'jpg',
                          })}
                        </code>
                      </>
                    ) : null}
                  </div>
                ) : null}
              </div>

              <div className="edit-field">
                <label>Format</label>
                <div className="edit-scope-row">
                  <button
                    type="button"
                    className={`edit-chip ${exportFormat === 'jpeg' ? 'is-active' : ''}`}
                    onClick={() => {
                      setExportFormat('jpeg');
                      setExportMaxEdge(0);
                      setExportQuality(0.9);
                    }}
                  >
                    JPEG (Client Delivery)
                  </button>
                  <button
                    type="button"
                    className={`edit-chip ${exportFormat === 'webp' ? 'is-active' : ''}`}
                    onClick={() => {
                      setExportFormat('webp');
                      setExportMaxEdge(1200);
                      setExportQuality(0.8);
                    }}
                  >
                    WebP (AI / Lightweight)
                  </button>
                </div>
              </div>

              <div className="edit-field">
                <label>Resolution (Long Edge)</label>
                <div className="edit-scope-row">
                  {[
                    { val: 0, label: 'Original' },
                    { val: 2048, label: '2048px' },
                    { val: 1600, label: '1600px' },
                    { val: 1200, label: '1200px (AI)' },
                  ].map((r) => (
                    <button
                      key={r.val}
                      type="button"
                      className={`edit-chip ${exportMaxEdge === r.val ? 'is-active' : ''}`}
                      onClick={() => setExportMaxEdge(r.val)}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="edit-field">
                <label>Quality</label>
                <div className="edit-scope-row">
                  {[0.3, 0.6, 0.7, 0.8, 0.9, 1.0].map((val) => (
                    <button
                      key={val}
                      type="button"
                      className={`edit-chip ${exportQuality === val ? 'is-active' : ''}`}
                      onClick={() => setExportQuality(val)}
                    >
                      {Math.round(val * 100)}%
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="edit-modal-foot">
              <button type="button" className="edit-btn edit-btn-ghost" onClick={() => setExportOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="edit-btn edit-btn-primary"
                disabled={!exportTargetPhotos.length}
                onClick={handleRunExport}
              >
                {exportTargetPhotos.length > 1
                  ? `Export ${exportTargetPhotos.length} ${exportFormat === 'webp' ? 'WebP' : 'JPEG'} (ZIP)`
                  : `Export 1 ${exportFormat === 'webp' ? 'WebP' : 'JPEG'}`}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {toast ? <div className="edit-toast">{toast}</div> : null}
    </div>
  );
}
