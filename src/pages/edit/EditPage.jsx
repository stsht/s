import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  HSL_CHANNELS,
  WebGLPhotoRenderer,
  cloneEditSettings,
  createDefaultEditSettings,
  createPreviewProxy,
  hasActiveEdits,
  renderFullResJpegBlob,
} from '../../utils/webglPhotoEngine.js';
import { buildZipArchive, formatBytes } from '../../utils/cullMedia.js';

const stripFileExtension = (name = '') => String(name).replace(/\.[^.]+$/, '');
import { LrSlider } from './LrSlider.jsx';

const EXPORT_CHUNK_SIZE = 50;
const EXPORT_JPEG_QUALITY = 0.94;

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

export function EditPage() {
  const [photos, setPhotos] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [activeTab, setActiveTab] = useState('light'); // 'light' | 'color' | 'effects'
  const [activeHslChannel, setActiveHslChannel] = useState('orange');
  const [showOriginal, setShowOriginal] = useState(false);
  const [copiedSettings, setCopiedSettings] = useState(null);
  const [loadingCount, setLoadingCount] = useState(0);
  const [exportState, setExportState] = useState(null); // { done, total, part }
  const [toast, setToast] = useState('');
  const [error, setError] = useState('');

  const fileInputRef = useRef(null);
  const folderInputRef = useRef(null);
  const canvasRef = useRef(null);
  const rendererRef = useRef(null);
  const toastTimerRef = useRef(null);
  const photosRef = useRef([]);
  photosRef.current = photos;

  const showToast = useCallback((msg) => {
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(''), 2600);
  }, []);

  const activePhoto = useMemo(
    () => photos.find((p) => p.id === activeId) || photos[0] || null,
    [photos, activeId],
  );

  // Cleanup object URLs on unmount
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
    if (!activePhoto || !canvasRef.current) return undefined;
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
  }, [activePhoto?.id, activePhoto?.proxyUrl]);

  // Re-render WebGL instantly on every slider change or Before/After toggle
  useEffect(() => {
    if (!activePhoto || !rendererRef.current) return;
    rendererRef.current.render(showOriginal ? createDefaultEditSettings() : activePhoto.settings);
  }, [activePhoto?.settings, showOriginal]);

  const handleFilesSelected = async (e) => {
    const rawFiles = Array.from(e.target.files || []).filter((f) => {
      const name = (f.name || '').toLowerCase();
      return !name.startsWith('.') && (f.type.startsWith('image/') || /\.(jpe?g|png|webp)$/i.test(name));
    });
    e.target.value = '';
    if (!rawFiles.length) return;

    rawFiles.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    setError('');
    setLoadingCount(rawFiles.length);

    const added = [];
    for (const file of rawFiles) {
      try {
        const proxy = await createPreviewProxy(file, 1600);
        added.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          file,
          name: file.name,
          size: file.size,
          width: proxy.width,
          height: proxy.height,
          proxyUrl: proxy.proxyUrl,
          thumbUrl: proxy.thumbUrl,
          proxyBytes: proxy.proxyBytes,
          settings: createDefaultEditSettings(),
        });
      } catch (err) {
        setError(`Could not decode ${file.name}: ${err?.message || 'Unsupported image'}`);
      }
    }

    setLoadingCount(0);
    if (added.length) {
      setPhotos((prev) => [...prev, ...added]);
      setActiveId((prev) => prev || added[0].id);
      showToast(`Loaded ${added.length} ${added.length === 1 ? 'photo' : 'photos'} (WebP preview ready)`);
    }
  };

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

  const handleResetPhoto = () => {
    if (!activePhoto) return;
    const targetId = activePhoto.id;
    setPhotos((prev) => prev.map((p) => (
      p.id === targetId ? { ...p, settings: createDefaultEditSettings() } : p
    )));
    showToast('Reset photo adjustments');
  };

  const handleCopySettings = () => {
    if (!activePhoto) return;
    setCopiedSettings(cloneEditSettings(activePhoto.settings));
    showToast('Copied edit settings');
  };

  const handlePasteSettings = () => {
    if (!activePhoto || !copiedSettings) return;
    const targetId = activePhoto.id;
    setPhotos((prev) => prev.map((p) => (
      p.id === targetId ? { ...p, settings: cloneEditSettings(copiedSettings) } : p
    )));
    showToast('Pasted settings to photo');
  };

  const handlePasteAll = () => {
    if (!copiedSettings || !photos.length) return;
    setPhotos((prev) => prev.map((p) => ({ ...p, settings: cloneEditSettings(copiedSettings) })));
    showToast(`Applied settings to all ${photos.length} photos`);
  };

  const handleExportCurrent = async () => {
    if (!activePhoto || exportState) return;
    setExportState({ done: 0, total: 1, part: 1 });
    setError('');
    try {
      const blob = await renderFullResJpegBlob(activePhoto.file, activePhoto.settings, EXPORT_JPEG_QUALITY);
      const outName = `${stripFileExtension(activePhoto.name)}_edited.jpg`;
      triggerDownload(blob, outName);
      setExportState({ done: 1, total: 1, part: 1 });
      showToast(`Exported ${outName} (${formatBytes(blob.size)})`);
    } catch (err) {
      setError(err?.message || 'Export failed.');
    } finally {
      setExportState(null);
    }
  };

  const handleExportAllZip = async () => {
    if (!photos.length || exportState) return;
    if (photos.length === 1) {
      await handleExportCurrent();
      return;
    }
    setError('');
    const total = photos.length;
    const totalParts = Math.ceil(total / EXPORT_CHUNK_SIZE);
    let done = 0;

    try {
      for (let part = 0; part < totalParts; part += 1) {
        const slice = photos.slice(part * EXPORT_CHUNK_SIZE, (part + 1) * EXPORT_CHUNK_SIZE);
        const entries = [];
        for (const item of slice) {
          setExportState({ done, total, part: part + 1 });
          const blob = await renderFullResJpegBlob(item.file, item.settings, EXPORT_JPEG_QUALITY);
          const bytes = new Uint8Array(await blob.arrayBuffer());
          entries.push({
            name: `${stripFileExtension(item.name)}.jpg`,
            content: bytes,
          });
          done += 1;
          setExportState({ done, total, part: part + 1 });
        }
        const zipBytes = buildZipArchive(entries);
        const zipBlob = new Blob([zipBytes], { type: 'application/zip' });
        const zipName = totalParts > 1
          ? `StarShots-Edited-Part${part + 1}of${totalParts}.zip`
          : `StarShots-Edited-${total}photos.zip`;
        triggerDownload(zipBlob, zipName);
        if (part < totalParts - 1) {
          await new Promise((r) => setTimeout(r, 450));
        }
      }
      showToast(`Exported ${total} JPEG Fine photos (${totalParts} ${totalParts === 1 ? 'ZIP' : 'ZIP parts'})`);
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
              {activePhoto
                ? `${activePhoto.name} · ${activePhoto.width}×${activePhoto.height} (WebP proxy ${formatBytes(activePhoto.proxyBytes)})`
                : 'Local WebGL Prototype · WebP Preview → JPEG Fine Export'}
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
          <button
            type="button"
            className="edit-btn edit-btn-ghost"
            onClick={() => fileInputRef.current?.click()}
            disabled={loadingCount > 0 || Boolean(exportState)}
          >
            {loadingCount > 0 ? `Loading ${loadingCount}…` : '+ Photos'}
          </button>
          <button
            type="button"
            className="edit-btn edit-btn-ghost edit-hide-sm"
            onClick={() => folderInputRef.current?.click()}
            disabled={loadingCount > 0 || Boolean(exportState)}
          >
            + Folder
          </button>
          {activePhoto ? (
            <>
              <button
                type="button"
                className="edit-btn edit-btn-soft"
                onClick={handleExportCurrent}
                disabled={Boolean(exportState)}
                title="Export active photo at full resolution (JPEG Fine 94%)"
              >
                Export JPEG
              </button>
              {photos.length > 1 ? (
                <button
                  type="button"
                  className="edit-btn edit-btn-primary"
                  onClick={handleExportAllZip}
                  disabled={Boolean(exportState)}
                  title="Auto-chunk STORE ZIP (50 JPEG Fine photos per ZIP)"
                >
                  {exportState ? `Exporting ${exportState.done}/${exportState.total}…` : `Export All (${photos.length})`}
                </button>
              ) : null}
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

      {!activePhoto ? (
        <main className="edit-empty">
          <div className="edit-empty-card">
            <h1>WebGL Photo Grading Prototype</h1>
            <p>
              Load local JPEG files from your MatePad. Editing runs at 60fps on lightweight WebP proxies,
              and Export renders directly from your original full-resolution JPEG Fine files on GPU — zero cloud upload required.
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
              Tip: Quick tap or mouse click on the right/left of any slider steps +5 / −5. Drag or hold to scrub smoothly. Double-tap a label to reset.
            </p>
          </div>
        </main>
      ) : (
        <div className="edit-workspace">
          <section className="edit-stage-col">
            <div
              className="edit-canvas-wrap"
              onPointerDown={() => setShowOriginal(true)}
              onPointerUp={() => setShowOriginal(false)}
              onPointerLeave={() => setShowOriginal(false)}
              onPointerCancel={() => setShowOriginal(false)}
            >
              <canvas ref={canvasRef} className="edit-canvas" />
              <div className={`edit-ba-pill ${showOriginal ? 'is-before' : ''}`}>
                {showOriginal ? 'Original (Before)' : 'Hold image for Before / After'}
              </div>
            </div>

            {photos.length > 1 ? (
              <div className="edit-filmstrip" role="listbox" aria-label="Loaded photos">
                {photos.map((p) => {
                  const isActive = p.id === activePhoto.id;
                  const edited = hasActiveEdits(p.settings);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className={`edit-thumb ${isActive ? 'is-active' : ''}`}
                      onClick={() => setActiveId(p.id)}
                      title={p.name}
                    >
                      <img src={p.thumbUrl} alt={p.name} loading="lazy" />
                      {edited ? <span className="edit-thumb-dot" title="Edited" /> : null}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </section>

          <aside className="edit-inspector">
            <div className="edit-quick-actions">
              <button type="button" className="edit-btn edit-btn-ghost" onClick={handleCopySettings}>
                Copy
              </button>
              <button
                type="button"
                className="edit-btn edit-btn-ghost"
                disabled={!copiedSettings}
                onClick={handlePasteSettings}
              >
                Paste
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
                disabled={!hasActiveEdits(activeSettings)}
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

      {toast ? <div className="edit-toast">{toast}</div> : null}
    </div>
  );
}
