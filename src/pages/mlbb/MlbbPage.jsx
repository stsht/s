import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const RANK_PRESETS = [
  'Grandmaster',
  'Epic V', 'Epic IV', 'Epic III', 'Epic II', 'Epic I',
  'Legend V', 'Legend IV', 'Legend III', 'Legend II', 'Legend I',
  'Mythic Placement', 'Mythic', 'Mythical Honor', 'Mythical Glory', 'Mythical Immortal',
];

const BAN_DAY_PRESETS = [
  { label: '1d', days: 1 },
  { label: '3d', days: 3 },
  { label: '7d', days: 7 },
  { label: '14d', days: 14 },
  { label: '30d', days: 30 },
  { label: '90d', days: 90 },
  { label: 'Perm', days: null },
];

const LOCAL_FALLBACK_KEY = 'starshots_mlbb_accounts_fallback_v1';
const THEME_STORAGE_KEY = 'starshots_mlbb_theme';
const PINNED_STORAGE_KEY = 'starshots_mlbb_pinned_ids';
const VIEW_STORAGE_KEY = 'starshots_mlbb_view_mode';
const LAST_COPIED_STORAGE_KEY = 'starshots_mlbb_last_copied';

function Icon({ name, size = 15, filled = false }) {
  const props = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: filled ? 'currentColor' : 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': 'true',
  };
  switch (name) {
    case 'sun':
      return <svg {...props}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" /></svg>;
    case 'moon':
      return <svg {...props}><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" /></svg>;
    case 'download':
      return <svg {...props}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>;
    case 'plus':
      return <svg {...props}><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>;
    case 'search':
      return <svg {...props}><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></svg>;
    case 'copy':
      return <svg {...props}><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>;
    case 'check':
      return <svg {...props}><polyline points="20 6 9 17 4 12" /></svg>;
    case 'trophy':
      return <svg {...props}><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" /><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" /><path d="M4 22h16" /><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" /><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" /><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" /></svg>;
    case 'ban':
      return <svg {...props}><circle cx="12" cy="12" r="9" /><line x1="5.6" y1="5.6" x2="18.4" y2="18.4" /></svg>;
    case 'edit':
      return <svg {...props}><path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" /></svg>;
    case 'trash':
      return <svg {...props}><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6M14 11v6" /><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" /></svg>;
    case 'star':
      return <svg {...props}><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" /></svg>;
    case 'grid':
      return <svg {...props}><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></svg>;
    case 'list':
      return <svg {...props}><line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /><line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" /></svg>;
    case 'undo':
      return <svg {...props}><path d="M3 7v6h6" /><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13" /></svg>;
    case 'x':
      return <svg {...props}><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>;
    default:
      return null;
  }
}

function getInitialTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch { /* ignore */ }
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches) {
    return 'light';
  }
  return 'dark';
}

function loadJsonStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch { return fallback; }
}

function saveJsonStorage(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); } catch { /* ignore */ }
}

const INITIAL_SEED = [{
  id: 'seed-shiny-sip', email: 'shiny-sip-unmixed@duck.com', ign: '',
  current_rank: 'Mythic ★13', highest_rank: 'Mythic ★13', season: 'S42',
  status: 'ACTIVE', ban_started_at: null, ban_days: null, ban_until: null,
  note: '', updated_at: new Date().toISOString(),
}];

function todayLocalIso() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addDaysToIso(isoDate, days) {
  if (!isoDate || !Number.isFinite(Number(days)) || Number(days) <= 0) return '';
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return '';
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + Math.round(Number(days)));
  return dt.toISOString().slice(0, 10);
}

function daysUntilIso(isoDate) {
  if (!isoDate) return null;
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return null;
  const today = todayLocalIso().split('-').map(Number);
  const targetMs = Date.UTC(y, m - 1, d);
  const todayMs = Date.UTC(today[0], today[1] - 1, today[2]);
  return Math.round((targetMs - todayMs) / 86400000);
}

function formatDateShort(value) {
  if (!value) return '—';
  const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(String(value));
  const d = isDateOnly ? new Date(`${value}T00:00:00`) : new Date(value);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' });
}

/* Official MLBB Mythic Star Tiers: 0–24 Mythic, 25–49 Honor, 50–99 Glory, 100+ Immortal */
function isMythicStarRank(rank = '') {
  const r = String(rank).toLowerCase().trim();
  if (!r || r.includes('placement')) return false;
  return r.includes('mythic') || r.includes('honor') || r.includes('glory') || r.includes('immortal');
}

function parseMythicStars(rank = '') {
  if (!isMythicStarRank(rank)) return null;
  const r = String(rank).toLowerCase();
  const m = r.match(/(?:★|\*)\s*(\d+)|(\d+)\s*(?:★|\*|star)|\b(?:mythic|honor|glory|immortal)\s+(\d+)\b/);
  if (m) return Math.max(0, Number(m[1] || m[2] || m[3] || 0));
  if (r.includes('immortal')) return 100;
  if (r.includes('glory')) return 50;
  if (r.includes('honor')) return 25;
  return 0;
}

function formatMythicRank(stars) {
  const n = Math.max(0, Math.round(Number(stars) || 0));
  if (n >= 100) return `Mythical Immortal ★${n}`;
  if (n >= 50) return `Mythical Glory ★${n}`;
  if (n >= 25) return `Mythical Honor ★${n}`;
  return `Mythic ★${n}`;
}

function rankTierClass(rank = '') {
  const r = String(rank).toLowerCase();
  const stars = parseMythicStars(rank);
  if (stars !== null) {
    if (stars >= 100 || r.includes('immortal')) return 'tier-immortal';
    if (stars >= 50 || r.includes('glory')) return 'tier-glory';
    if (stars >= 25 || r.includes('honor')) return 'tier-honor';
    return 'tier-mythic';
  }
  if (r.includes('mythic')) return 'tier-mythic';
  if (r.includes('legend')) return 'tier-legend';
  if (r.includes('epic')) return 'tier-epic';
  return 'tier-low';
}

function rankScore(rank = '') {
  const r = String(rank).toLowerCase();
  if (r.includes('mythic placement')) return 550;
  const stars = parseMythicStars(rank);
  if (stars !== null) return 600 + stars;
  const roman = { ' i': 5, ' ii': 4, ' iii': 3, ' iv': 2, ' v': 1 };
  const sub = Object.entries(roman).find(([suffix]) => r.endsWith(suffix))?.[1] || 0;
  if (r.includes('legend')) return 500 + sub;
  if (r.includes('epic')) return 400 + sub;
  if (r.includes('grandmaster')) return 300 + sub;
  if (r.includes('master')) return 200 + sub;
  if (r.includes('elite')) return 100 + sub;
  if (r.includes('warrior')) return 50 + sub;
  return 0;
}

function matchesTierFilter(rank = '', filter = 'ALL') {
  if (filter === 'ALL') return true;
  const r = String(rank).toLowerCase();
  if (filter === 'MYTHIC') return ['mythic', 'honor', 'glory', 'immortal'].some((x) => r.includes(x));
  if (filter === 'LEGEND') return r.includes('legend');
  if (filter === 'EPIC') return r.includes('epic');
  if (filter === 'BELOW') return !['mythic', 'honor', 'glory', 'immortal', 'legend', 'epic'].some((x) => r.includes(x));
  return true;
}

function normalizeStatus(raw) {
  const s = String(raw || 'ACTIVE').toUpperCase();
  return (s === 'BANNED' || s === 'BAN' || s === 'DELETED') ? 'BANNED' : 'ACTIVE';
}

function RankCombobox({ id, label, value, onChange, placeholder, required = false }) {
  const [open, setOpen] = useState(false);
  const [hasTyped, setHasTyped] = useState(false);
  const query = value || '';
  const normalizedQuery = query.trim().toLowerCase();
  const options = hasTyped && normalizedQuery
    ? RANK_PRESETS.filter((rank) => rank.toLowerCase().includes(normalizedQuery))
    : RANK_PRESETS;
  return (
    <div className="mlbb-field mlbb-rank-combobox">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={`${id}-options`}
        aria-activedescendant={open && options.includes(query) ? `${id}-option-${RANK_PRESETS.indexOf(query)}` : undefined}
        className="mlbb-input"
        placeholder={placeholder}
        value={query}
        onFocus={() => { setHasTyped(false); setOpen(true); }}
        onChange={(e) => { onChange(e.target.value); setHasTyped(true); setOpen(true); }}
        onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}
        onBlur={() => setOpen(false)}
        required={required}
      />
      {open && (
        <div id={`${id}-options`} className="mlbb-rank-options" role="listbox" aria-label={`${label} options`}>
          <div className="mlbb-rank-options-heading">
            {hasTyped && normalizedQuery ? `Matching ranks · ${options.length}` : 'All rank options'}
          </div>
          {options.length ? options.map((rank) => (
            <button
              id={`${id}-option-${RANK_PRESETS.indexOf(rank)}`}
              key={rank}
              type="button"
              role="option"
              aria-selected={query === rank}
              className="mlbb-rank-option"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => { onChange(rank); setHasTyped(false); setOpen(false); }}
            >
              <span>{rank}</span>
              {query === rank && <span className="mlbb-rank-option-check" aria-hidden="true">✓</span>}
            </button>
          )) : <div className="mlbb-rank-no-options">No preset match. Keep “{query}” as custom rank.</div>}
        </div>
      )}
    </div>
  );
}

async function copyToClipboard(value) {
  if (navigator.clipboard && window.isSecureContext) {
    try { await navigator.clipboard.writeText(value); return true; } catch { /* fallback */ }
  }
  const el = document.createElement('textarea');
  el.value = value; el.style.position = 'fixed'; el.style.opacity = '0';
  document.body.appendChild(el); el.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } finally { document.body.removeChild(el); }
  return ok;
}

function loadLocalFallback() {
  const parsed = loadJsonStorage(LOCAL_FALLBACK_KEY, INITIAL_SEED);
  return Array.isArray(parsed) && parsed.length ? parsed : INITIAL_SEED;
}

async function requestJson(path, options = {}) {
  const res = await fetch(path, { credentials: 'same-origin', ...options });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
  return data;
}

function makeEmptyForm() {
  return {
    id: '',
    email: '',
    ign: '',
    current_rank: 'Grandmaster',
    highest_rank: 'Grandmaster',
    season: 'S42',
    status: 'ACTIVE',
    ban_mode: 'start',
    ban_started_at: todayLocalIso(),
    ban_days: '',
    ban_days_left: '',
    note: '',
  };
}

export function MlbbPage() {
  const [theme, setTheme] = useState(getInitialTheme);
  const [viewMode, setViewMode] = useState(() => {
    try { return localStorage.getItem(VIEW_STORAGE_KEY) === 'compact' ? 'compact' : 'grid'; } catch { return 'grid'; }
  });
  const [pinnedIds, setPinnedIds] = useState(() => {
    const arr = loadJsonStorage(PINNED_STORAGE_KEY, []);
    return Array.isArray(arr) ? arr : [];
  });
  const [lastCopiedId, setLastCopiedId] = useState(() => {
    const obj = loadJsonStorage(LAST_COPIED_STORAGE_KEY, null);
    return obj?.id || '';
  });

  const [accounts, setAccounts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [needsMigration, setNeedsMigration] = useState(false);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ACTIVE');
  const [tierFilter, setTierFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState('updated');

  const [copiedId, setCopiedId] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState('');
  const [busyId, setBusyId] = useState('');

  const [toast, setToast] = useState(null);
  const toastTimerRef = useRef(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState(makeEmptyForm);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem(THEME_STORAGE_KEY, theme); } catch { /* ignore */ }
  }, [theme]);

  useEffect(() => {
    try { localStorage.setItem(VIEW_STORAGE_KEY, viewMode); } catch { /* ignore */ }
  }, [viewMode]);

  useEffect(() => () => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
  }, []);

  const showToast = useCallback((message, undoAction = null) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToast({ message, undoAction });
    toastTimerRef.current = window.setTimeout(() => setToast(null), 4500);
  }, []);

  const togglePin = useCallback((id) => {
    setPinnedIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [id, ...prev];
      saveJsonStorage(PINNED_STORAGE_KEY, next);
      return next;
    });
  }, []);

  const fetchAccounts = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const data = await requestJson('/api/mlbb-accounts');
      if (data.needsMigration) {
        setNeedsMigration(true); setAccounts(loadLocalFallback());
      } else {
        setNeedsMigration(false);
        const rows = Array.isArray(data.accounts) ? data.accounts : [];
        setAccounts(rows.map((a) => ({ ...a, status: normalizeStatus(a.status) })));
      }
    } catch (err) {
      setError(err.message || 'Failed to load accounts.');
      setAccounts([]);
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { fetchAccounts(); }, [fetchAccounts]);

  const persistAccount = useCallback(async (updatedAcc) => {
    if (needsMigration) {
      const now = new Date().toISOString();
      const saved = { ...updatedAcc, updated_at: now };
      setAccounts((prev) => {
        const next = prev.map((a) => (a.id === saved.id ? saved : a));
        saveJsonStorage(LOCAL_FALLBACK_KEY, next);
        return next;
      });
      return saved;
    }
    const data = await requestJson('/api/mlbb-accounts-save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account: updatedAcc }),
    });
    const saved = { ...data.account, status: normalizeStatus(data.account.status) };
    setAccounts((prev) => prev.map((a) => (a.id === saved.id ? saved : a)));
    return saved;
  }, [needsMigration]);

  const stats = useMemo(() => ({
    total: accounts.length,
    active: accounts.filter((a) => a.status === 'ACTIVE').length,
    banned: accounts.filter((a) => a.status === 'BANNED').length,
    mythicPlus: accounts.filter((a) => a.status === 'ACTIVE' && matchesTierFilter(a.current_rank, 'MYTHIC')).length,
  }), [accounts]);

  const groupedFilteredAccounts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const pinSet = new Set(pinnedIds);
    const list = accounts.filter((a) => {
      if (statusFilter !== 'ALL' && a.status !== statusFilter) return false;
      if (!matchesTierFilter(a.current_rank, tierFilter)) return false;
      return !q || [a.email, a.ign, a.current_rank, a.highest_rank, a.season, a.note]
        .join(' ').toLowerCase().includes(q);
    });
    const sortFn = (a, b) => {
      const pinDiff = (pinSet.has(b.id) ? 1 : 0) - (pinSet.has(a.id) ? 1 : 0);
      if (pinDiff !== 0) return pinDiff;
      if (sortBy === 'current') return rankScore(b.current_rank) - rankScore(a.current_rank);
      if (sortBy === 'highest') return rankScore(b.highest_rank) - rankScore(a.highest_rank);
      if (sortBy === 'email') return String(a.email).localeCompare(String(b.email));
      return new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime();
    };
    const active = list.filter((a) => a.status !== 'BANNED').sort(sortFn);
    const banned = list.filter((a) => a.status === 'BANNED').sort(sortFn);
    return [...active, ...banned];
  }, [accounts, pinnedIds, search, statusFilter, tierFilter, sortBy]);

  const computedBanPreview = useMemo(() => {
    if (form.status !== 'BANNED') return null;
    if (form.ban_mode === 'left') {
      const left = Number(form.ban_days_left);
      if (!form.ban_days_left || !Number.isFinite(left) || left <= 0) {
        return { startedAt: todayLocalIso(), days: null, until: null, text: 'Permanent ban (no end date)' };
      }
      const start = todayLocalIso();
      const until = addDaysToIso(start, left);
      return { startedAt: start, days: Math.round(left), until, text: `Unbans ${formatDateShort(until)} (${Math.round(left)}d left)` };
    }
    const start = form.ban_started_at || todayLocalIso();
    const days = Number(form.ban_days);
    if (!form.ban_days || !Number.isFinite(days) || days <= 0) {
      return { startedAt: start, days: null, until: null, text: `Permanent ban (started ${formatDateShort(start)})` };
    }
    const until = addDaysToIso(start, days);
    const left = daysUntilIso(until);
    const leftLabel = left === null ? '' : left <= 0 ? ' · Expired' : ` · ${left}d left`;
    return { startedAt: start, days: Math.round(days), until, text: `Unbans ${formatDateShort(until)}${leftLabel}` };
  }, [form.status, form.ban_mode, form.ban_started_at, form.ban_days, form.ban_days_left]);

  const handleCopy = async (acc) => {
    if (await copyToClipboard(acc.email)) {
      setCopiedId(acc.id);
      setLastCopiedId(acc.id);
      saveJsonStorage(LAST_COPIED_STORAGE_KEY, { id: acc.id, at: Date.now() });
      window.setTimeout(() => setCopiedId((v) => (v === acc.id ? '' : v)), 1600);
    }
  };

  const handleStepStars = async (acc, delta) => {
    const currentStars = parseMythicStars(acc.current_rank);
    if (currentStars === null) return;
    const nextStars = Math.max(0, currentStars + delta);
    const nextRank = formatMythicRank(nextStars);
    const nextHighest = rankScore(nextRank) > rankScore(acc.highest_rank) ? nextRank : acc.highest_rank;
    setBusyId(acc.id);
    try {
      await persistAccount({ ...acc, current_rank: nextRank, highest_rank: nextHighest });
    } catch (err) {
      setError(err.message || 'Failed to update stars.');
    } finally { setBusyId(''); }
  };

  const openAddModal = () => {
    setForm(makeEmptyForm());
    setFormError('');
    setModalOpen(true);
  };

  const openEditModal = (a) => {
    const status = normalizeStatus(a.status);
    const remaining = a.ban_until ? Math.max(0, daysUntilIso(a.ban_until) ?? 0) : '';
    setForm({
      id: a.id || '',
      email: a.email || '',
      ign: a.ign || '',
      current_rank: a.current_rank || '',
      highest_rank: a.highest_rank || '',
      season: a.season || 'S42',
      status,
      ban_mode: 'start',
      ban_started_at: a.ban_started_at || todayLocalIso(),
      ban_days: a.ban_days ? String(a.ban_days) : '',
      ban_days_left: remaining ? String(remaining) : '',
      note: a.note || '',
    });
    setFormError('');
    setModalOpen(true);
  };

  const handleStatusChangeInModal = (nextStatus) => {
    setForm((f) => ({
      ...f,
      status: nextStatus,
      ban_started_at: f.ban_started_at || todayLocalIso(),
    }));
  };

  const handleSave = async (event) => {
    event.preventDefault();
    const email = form.email.trim();
    if (!email) { setFormError('Email is required.'); return; }
    setSaving(true); setFormError('');

    const isBanned = form.status === 'BANNED';
    const currentRank = form.current_rank.trim() || 'Grandmaster';
    const rawHighest = form.highest_rank.trim() || currentRank;
    const highestRank = rankScore(currentRank) > rankScore(rawHighest) ? currentRank : rawHighest;

    const payload = {
      id: form.id || undefined,
      email,
      ign: form.ign.trim(),
      current_rank: currentRank,
      highest_rank: highestRank,
      season: form.season.trim() || 'S42',
      status: isBanned ? 'BANNED' : 'ACTIVE',
      ban_started_at: isBanned ? (computedBanPreview?.startedAt || todayLocalIso()) : null,
      ban_days: isBanned ? (computedBanPreview?.days ?? null) : null,
      ban_until: isBanned ? (computedBanPreview?.until || null) : null,
      note: form.note.trim(),
    };

    if (needsMigration) {
      const now = new Date().toISOString();
      const next = form.id
        ? accounts.map((a) => (a.id === form.id ? { ...a, ...payload, updated_at: now } : a))
        : [{ ...payload, id: `local-${Date.now()}`, created_at: now, updated_at: now }, ...accounts];
      setAccounts(next); saveJsonStorage(LOCAL_FALLBACK_KEY, next); setSaving(false); setModalOpen(false); return;
    }

    try {
      const data = await requestJson('/api/mlbb-accounts-save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account: payload }),
      });
      const saved = data.account ? { ...data.account, status: normalizeStatus(data.account.status) } : null;
      if (!saved?.id) throw new Error('The server did not return a saved account.');
      setAccounts((prev) => (prev.some((a) => a.id === saved.id)
        ? prev.map((a) => (a.id === saved.id ? saved : a))
        : [saved, ...prev]));
      setModalOpen(false);
    } catch (err) {
      setFormError(err.message || 'Failed to save account.');
    } finally { setSaving(false); }
  };

  const handleQuickUnban = async (acc) => {
    const previous = { ...acc };
    setBusyId(acc.id);
    try {
      await persistAccount({ ...acc, status: 'ACTIVE', ban_started_at: null, ban_days: null, ban_until: null });
      showToast(`Restored ${acc.email} to Active`, async () => {
        setBusyId(previous.id);
        try { await persistAccount(previous); } finally { setBusyId(''); }
      });
    } catch (err) {
      setError(err.message || 'Failed to unban account.');
    } finally { setBusyId(''); }
  };

  const handleQuickBan = async (acc) => {
    if (acc.status === 'BANNED') return;
    const previous = { ...acc };
    setBusyId(acc.id);
    const startedAt = todayLocalIso();
    const until = addDaysToIso(startedAt, 30);
    try {
      await persistAccount({
        ...acc,
        status: 'BANNED',
        ban_started_at: startedAt,
        ban_days: 30,
        ban_until: until,
      });
      showToast(`Banned ${acc.email} (30d)`, async () => {
        setBusyId(previous.id);
        try { await persistAccount(previous); } finally { setBusyId(''); }
      });
    } catch (err) {
      setError(err.message || 'Failed to ban account.');
    } finally { setBusyId(''); }
  };

  const handleDelete = async (acc) => {
    setBusyId(acc.id);
    if (needsMigration) {
      const next = accounts.filter((a) => a.id !== acc.id);
      setAccounts(next); saveJsonStorage(LOCAL_FALLBACK_KEY, next); setConfirmDeleteId(''); setBusyId(''); return;
    }
    try {
      await requestJson('/api/mlbb-accounts-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: acc.id }),
      });
      setAccounts((prev) => prev.filter((a) => a.id !== acc.id));
      setConfirmDeleteId('');
    } catch (err) {
      setError(err.message || 'Failed to delete account.');
    } finally { setBusyId(''); }
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(accounts, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `mlbb-accounts-${todayLocalIso()}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const isTotalSelected = statusFilter === 'ALL' && tierFilter === 'ALL';
  const isActiveSelected = statusFilter === 'ACTIVE' && tierFilter === 'ALL';
  const isBannedSelected = statusFilter === 'BANNED' && tierFilter === 'ALL';
  const isMythicSelected = statusFilter === 'ACTIVE' && tierFilter === 'MYTHIC';

  const currentModalStars = parseMythicStars(form.current_rank);
  const highestModalStars = parseMythicStars(form.highest_rank);

  return (
    <div className="mlbb-shell">
      <header className="mlbb-header">
        <h1 className="mlbb-title">MLBB Vault</h1>
        <div className="mlbb-header-actions">
          <button
            type="button"
            className="mlbb-icon-btn"
            onClick={() => setViewMode((m) => (m === 'grid' ? 'compact' : 'grid'))}
            aria-label={viewMode === 'grid' ? 'Switch to compact list' : 'Switch to card grid'}
            title={viewMode === 'grid' ? 'Compact view' : 'Grid view'}
          >
            <Icon name={viewMode === 'grid' ? 'list' : 'grid'} size={16} />
          </button>
          <button
            type="button"
            className="mlbb-icon-btn"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Light mode' : 'Dark mode'}
          >
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={16} />
          </button>
          <button
            type="button"
            className="mlbb-icon-btn"
            onClick={handleExportJson}
            disabled={!accounts.length}
            aria-label="Export JSON backup"
            title="Export JSON"
          >
            <Icon name="download" size={16} />
          </button>
          <button type="button" className="mlbb-btn mlbb-btn-primary" onClick={openAddModal}>
            <Icon name="plus" size={15} />
            <span>Add</span>
          </button>
        </div>
      </header>

      <section className="mlbb-stats" aria-label="Account filters">
        <button
          type="button"
          className={`mlbb-stat-card ${isTotalSelected ? 'is-selected' : ''}`}
          aria-pressed={isTotalSelected}
          onClick={() => { setStatusFilter('ALL'); setTierFilter('ALL'); }}
        >
          <span className="mlbb-stat-label">All</span>
          <span className="mlbb-stat-value">{stats.total}</span>
        </button>
        <button
          type="button"
          className={`mlbb-stat-card ${isActiveSelected ? 'is-selected' : ''}`}
          aria-pressed={isActiveSelected}
          onClick={() => { setStatusFilter('ACTIVE'); setTierFilter('ALL'); }}
        >
          <span className="mlbb-stat-label">Active</span>
          <span className="mlbb-stat-value is-active">{stats.active}</span>
        </button>
        <button
          type="button"
          className={`mlbb-stat-card ${isBannedSelected ? 'is-selected' : ''}`}
          aria-pressed={isBannedSelected}
          onClick={() => { setStatusFilter('BANNED'); setTierFilter('ALL'); }}
        >
          <span className="mlbb-stat-label">Banned</span>
          <span className="mlbb-stat-value is-banned">{stats.banned}</span>
        </button>
        <button
          type="button"
          className={`mlbb-stat-card ${isMythicSelected ? 'is-selected' : ''}`}
          aria-pressed={isMythicSelected}
          onClick={() => { setStatusFilter('ACTIVE'); setTierFilter('MYTHIC'); }}
        >
          <span className="mlbb-stat-label">Mythic+</span>
          <span className="mlbb-stat-value is-mythic">{stats.mythicPlus}</span>
        </button>
      </section>

      {needsMigration && (
        <div className="mlbb-banner" role="status">
          <span><strong>Local mode:</strong> Run <code>db-migration-part-16.sql</code> &amp; <code>db-migration-part-17.sql</code> in Supabase SQL Editor.</span>
        </div>
      )}

      {error && (
        <div className="mlbb-banner is-error" role="alert">
          <span>{error}</span>
          <button type="button" className="mlbb-btn mlbb-btn-sm" onClick={fetchAccounts}>Retry</button>
        </div>
      )}

      <div className="mlbb-toolbar">
        <div className="mlbb-search-wrap">
          <span className="mlbb-search-icon"><Icon name="search" size={15} /></span>
          <input
            type="search"
            className="mlbb-input mlbb-input-search"
            placeholder="Search email, label, rank, season..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select
          className="mlbb-select mlbb-select-compact"
          aria-label="Filter by rank"
          value={tierFilter}
          onChange={(e) => setTierFilter(e.target.value)}
        >
          <option value="ALL">All Ranks</option>
          <option value="MYTHIC">Mythic+</option>
          <option value="LEGEND">Legend</option>
          <option value="EPIC">Epic</option>
          <option value="BELOW">GM &amp; Below</option>
        </select>
        <select
          className="mlbb-select mlbb-select-compact"
          aria-label="Sort accounts"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value)}
        >
          <option value="updated">Recent</option>
          <option value="current">Current Rank</option>
          <option value="highest">Highest Rank</option>
          <option value="email">Email A–Z</option>
        </select>
      </div>

      {loading ? (
        <div className="mlbb-empty"><h3>Loading...</h3></div>
      ) : groupedFilteredAccounts.length === 0 ? (
        <div className="mlbb-empty">
          <h3>No accounts</h3>
          <p>Adjust filters or add a new account.</p>
          <button type="button" className="mlbb-btn mlbb-btn-primary" onClick={openAddModal}>
            <Icon name="plus" size={15} />
            <span>Add Account</span>
          </button>
        </div>
      ) : (
        <main className={viewMode === 'compact' ? 'mlbb-list' : 'mlbb-grid'}>
          {groupedFilteredAccounts.map((acc, index) => {
            const banned = acc.status === 'BANNED';
            const busy = busyId === acc.id;
            const confirming = confirmDeleteId === acc.id;
            const pinned = pinnedIds.includes(acc.id);
            const isLastUsed = lastCopiedId === acc.id;
            const mythicStars = !banned ? parseMythicStars(acc.current_rank) : null;
            const daysLeft = banned && acc.ban_until ? daysUntilIso(acc.ban_until) : null;
            const banExpired = banned && daysLeft !== null && daysLeft <= 0;
            const firstBanned = banned && (index === 0 || groupedFilteredAccounts[index - 1]?.status !== 'BANNED');

            if (viewMode === 'compact') {
              return (
                <React.Fragment key={acc.id}>
                  {firstBanned && index > 0 && (
                    <div className="mlbb-grid-separator" aria-label="Banned accounts">
                      <span>Banned</span>
                    </div>
                  )}
                  <article className={`mlbb-row ${banned ? 'is-banned' : ''} ${isLastUsed ? 'is-last-used' : ''}`}>
                    <div className="mlbb-row-left">
                      <button
                        type="button"
                        className={`mlbb-icon-btn mlbb-icon-btn-sm mlbb-icon-btn-pin ${pinned ? 'is-pinned' : ''}`}
                        onClick={() => togglePin(acc.id)}
                        aria-label={pinned ? 'Unpin account' : 'Pin account'}
                        title={pinned ? 'Unpin' : 'Pin to top'}
                      >
                        <Icon name="star" size={14} filled={pinned} />
                      </button>
                      <span className={`mlbb-rank-pill ${rankTierClass(acc.current_rank)}`}>
                        {acc.current_rank || 'Unranked'}
                      </span>
                      {mythicStars !== null && (
                        <span className="mlbb-stepper" aria-label="Adjust Mythic stars">
                          <button type="button" className="mlbb-step-btn" disabled={busy || mythicStars <= 0} onClick={() => handleStepStars(acc, -1)} aria-label="Decrease star">−</button>
                          <button type="button" className="mlbb-step-btn" disabled={busy} onClick={() => handleStepStars(acc, 1)} aria-label="Increase star">+</button>
                        </span>
                      )}
                      <span className="mlbb-row-email" title={acc.email}>{acc.email}</span>
                      {acc.ign && <span className="mlbb-label-chip">{acc.ign}</span>}
                      {isLastUsed && <span className="mlbb-last-used-tag">Last used</span>}
                    </div>
                    <div className="mlbb-row-right">
                      {banned && (
                        <span className="mlbb-season-tag">
                          {banExpired ? 'Ready' : daysLeft !== null ? `${daysLeft}d left` : 'Perm'}
                        </span>
                      )}
                      <button
                        type="button"
                        className={`mlbb-copy-icon-btn ${copiedId === acc.id ? 'is-copied' : ''}`}
                        onClick={() => handleCopy(acc)}
                        aria-label="Copy email"
                        title="Copy email"
                      >
                        <Icon name={copiedId === acc.id ? 'check' : 'copy'} size={14} />
                      </button>
                      {confirming ? (
                        <>
                          <button type="button" className="mlbb-btn mlbb-btn-sm mlbb-btn-ghost" onClick={() => setConfirmDeleteId('')} disabled={busy}>Cancel</button>
                          <button type="button" className="mlbb-btn mlbb-btn-sm mlbb-btn-danger" onClick={() => handleDelete(acc)} disabled={busy}>Delete</button>
                        </>
                      ) : (
                        <>
                          {!banned && (
                            <button type="button" className="mlbb-btn mlbb-btn-sm mlbb-btn-amber" onClick={() => handleQuickBan(acc)} disabled={busy} title="Set 30-day ban">
                              <Icon name="ban" size={13} /><span>30d</span>
                            </button>
                          )}
                          {banExpired && (
                            <button type="button" className="mlbb-btn mlbb-btn-sm mlbb-btn-success" onClick={() => handleQuickUnban(acc)} disabled={busy}>Unban</button>
                          )}
                          <button type="button" className="mlbb-icon-btn mlbb-icon-btn-sm" onClick={() => openEditModal(acc)} disabled={busy} title="Edit"><Icon name="edit" size={14} /></button>
                          <button type="button" className="mlbb-icon-btn mlbb-icon-btn-sm mlbb-icon-btn-danger" onClick={() => setConfirmDeleteId(acc.id)} disabled={busy} title="Delete"><Icon name="trash" size={14} /></button>
                        </>
                      )}
                    </div>
                  </article>
                </React.Fragment>
              );
            }

            return (
              <React.Fragment key={acc.id}>
                {firstBanned && index > 0 && (
                  <div className="mlbb-grid-separator" aria-label="Banned accounts">
                    <span>Banned</span>
                  </div>
                )}
                <article className={`mlbb-card ${banned ? 'is-banned' : ''} ${isLastUsed ? 'is-last-used' : ''}`}>
                  <div className="mlbb-card-top">
                    <div className="mlbb-rank-group">
                      <span className={`mlbb-rank-pill ${rankTierClass(acc.current_rank)}`}>
                        {acc.current_rank || 'Unranked'}
                      </span>
                      {mythicStars !== null && (
                        <span className="mlbb-stepper" aria-label="Adjust Mythic stars">
                          <button type="button" className="mlbb-step-btn" disabled={busy || mythicStars <= 0} onClick={() => handleStepStars(acc, -1)} aria-label="Decrease star">−</button>
                          <button type="button" className="mlbb-step-btn" disabled={busy} onClick={() => handleStepStars(acc, 1)} aria-label="Increase star">+</button>
                        </span>
                      )}
                      {acc.season && <span className="mlbb-season-tag">{acc.season}</span>}
                    </div>
                    <div className="mlbb-card-top-right">
                      <button
                        type="button"
                        className={`mlbb-icon-btn mlbb-icon-btn-sm mlbb-icon-btn-pin ${pinned ? 'is-pinned' : ''}`}
                        onClick={() => togglePin(acc.id)}
                        aria-label={pinned ? 'Unpin account' : 'Pin account'}
                        title={pinned ? 'Unpin' : 'Pin to top'}
                      >
                        <Icon name="star" size={14} filled={pinned} />
                      </button>
                      <span className={`mlbb-status-dot-label ${banned ? 'is-banned' : 'is-active'}`}>
                        <span className="mlbb-status-dot" />
                        {banned ? 'Banned' : 'Active'}
                      </span>
                    </div>
                  </div>

                  <div className="mlbb-email-box">
                    <span className="mlbb-email-text" title={acc.email}>{acc.email}</span>
                    <button
                      type="button"
                      className={`mlbb-copy-icon-btn ${copiedId === acc.id ? 'is-copied' : ''}`}
                      onClick={() => handleCopy(acc)}
                      aria-label={copiedId === acc.id ? 'Copied email' : 'Copy email'}
                      title={copiedId === acc.id ? 'Copied' : 'Copy email'}
                    >
                      <Icon name={copiedId === acc.id ? 'check' : 'copy'} size={14} />
                    </button>
                  </div>

                  {banned && (
                    <div className={`mlbb-ban-strip ${banExpired ? 'is-expired' : ''}`}>
                      <div className="mlbb-ban-strip-text">
                        <strong>
                          {banExpired
                            ? 'Ban expired · Ready'
                            : daysLeft !== null
                              ? `${daysLeft}d left · Unbans ${formatDateShort(acc.ban_until)}`
                              : 'Permanent ban'}
                        </strong>
                        {acc.ban_started_at && (
                          <span className="mlbb-ban-strip-sub">
                            Since {formatDateShort(acc.ban_started_at)}
                            {acc.ban_days ? ` (${acc.ban_days}d)` : ''}
                          </span>
                        )}
                      </div>
                      {banExpired && (
                        <button
                          type="button"
                          className="mlbb-btn mlbb-btn-sm mlbb-btn-success"
                          onClick={() => handleQuickUnban(acc)}
                          disabled={busy}
                        >
                          Unban
                        </button>
                      )}
                    </div>
                  )}

                  <div className="mlbb-meta-inline">
                    <span className="mlbb-meta-peak" title="Highest rank">
                      <Icon name="trophy" size={13} />
                      <span>Peak <strong>{acc.highest_rank || '—'}</strong></span>
                    </span>
                    {acc.ign && <span className="mlbb-label-chip">{acc.ign}</span>}
                    {isLastUsed && <span className="mlbb-last-used-tag">Last used</span>}
                  </div>

                  {acc.note && <p className="mlbb-note">{acc.note}</p>}

                  <div className="mlbb-card-footer">
                    <span className="mlbb-updated">{formatDateShort(acc.updated_at)}</span>
                    <div className="mlbb-card-actions">
                      {confirming ? (
                        <>
                          <button
                            type="button"
                            className="mlbb-btn mlbb-btn-sm mlbb-btn-ghost"
                            onClick={() => setConfirmDeleteId('')}
                            disabled={busy}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="mlbb-btn mlbb-btn-sm mlbb-btn-danger"
                            onClick={() => handleDelete(acc)}
                            disabled={busy}
                          >
                            Delete
                          </button>
                        </>
                      ) : (
                        <>
                          {!banned && (
                            <button
                              type="button"
                              className="mlbb-btn mlbb-btn-sm mlbb-btn-amber"
                              onClick={() => handleQuickBan(acc)}
                              disabled={busy}
                              title="Set 30-day ban"
                              aria-label="Ban for 30 days"
                            >
                              <Icon name="ban" size={13} />
                              <span>30d</span>
                            </button>
                          )}
                          <button
                            type="button"
                            className="mlbb-icon-btn mlbb-icon-btn-sm"
                            onClick={() => openEditModal(acc)}
                            disabled={busy}
                            title="Edit account"
                            aria-label="Edit account"
                          >
                            <Icon name="edit" size={14} />
                          </button>
                          <button
                            type="button"
                            className="mlbb-icon-btn mlbb-icon-btn-sm mlbb-icon-btn-danger"
                            onClick={() => setConfirmDeleteId(acc.id)}
                            disabled={busy}
                            title="Delete account"
                            aria-label="Delete account"
                          >
                            <Icon name="trash" size={14} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </article>
              </React.Fragment>
            );
          })}
        </main>
      )}

      {toast && (
        <div className="mlbb-toast" role="status" aria-live="polite">
          <span className="mlbb-toast-msg">{toast.message}</span>
          {toast.undoAction && (
            <button
              type="button"
              className="mlbb-btn mlbb-btn-sm mlbb-btn-primary"
              onClick={async () => {
                const fn = toast.undoAction;
                setToast(null);
                await fn();
              }}
            >
              <Icon name="undo" size={13} />
              <span>Undo</span>
            </button>
          )}
          <button
            type="button"
            className="mlbb-icon-btn mlbb-icon-btn-sm"
            onClick={() => setToast(null)}
            aria-label="Dismiss"
          >
            <Icon name="x" size={14} />
          </button>
        </div>
      )}

      {modalOpen && (
        <div
          className="mlbb-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="mlbb-modal-title"
          onClick={(e) => { if (e.target === e.currentTarget && !saving) setModalOpen(false); }}
        >
          <div className="mlbb-modal">
            <div className="mlbb-modal-head">
              <h2 id="mlbb-modal-title">{form.id ? 'Edit Account' : 'Add Account'}</h2>
              <button
                type="button"
                className="mlbb-icon-btn mlbb-icon-btn-sm"
                onClick={() => setModalOpen(false)}
                disabled={saving}
                aria-label="Close modal"
              >
                <Icon name="x" size={16} />
              </button>
            </div>

            <form className="mlbb-form" onSubmit={handleSave}>
              {formError && <div className="mlbb-banner is-error" role="alert">{formError}</div>}

              <div className="mlbb-field">
                <label htmlFor="mlbb-email">Email</label>
                <input
                  id="mlbb-email"
                  type="email"
                  className="mlbb-input"
                  placeholder="name@duck.com"
                  value={form.email}
                  onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                  required
                />
              </div>

              <div className="mlbb-form-row">
                <RankCombobox
                  id="mlbb-current"
                  label="Current Rank"
                  required
                  value={form.current_rank}
                  placeholder="e.g. Mythic ★13"
                  onChange={(value) => setForm((f) => ({ ...f, current_rank: value }))}
                />
                <RankCombobox
                  id="mlbb-highest"
                  label="Highest Rank"
                  value={form.highest_rank}
                  placeholder="e.g. Mythical Glory ★62"
                  onChange={(value) => setForm((f) => ({ ...f, highest_rank: value }))}
                />
              </div>

              {(currentModalStars !== null || highestModalStars !== null) && (
                <div className="mlbb-star-bar">
                  {currentModalStars !== null && (
                    <>
                      <span>Current ★</span>
                      <input
                        type="number"
                        min="0"
                        max="9999"
                        className="mlbb-input mlbb-star-input"
                        value={currentModalStars}
                        onChange={(e) => {
                          const n = Math.max(0, Number(e.target.value) || 0);
                          setForm((f) => ({ ...f, current_rank: formatMythicRank(n) }));
                        }}
                      />
                    </>
                  )}
                  {highestModalStars !== null && (
                    <>
                      <span>Peak ★</span>
                      <input
                        type="number"
                        min="0"
                        max="9999"
                        className="mlbb-input mlbb-star-input"
                        value={highestModalStars}
                        onChange={(e) => {
                          const n = Math.max(0, Number(e.target.value) || 0);
                          setForm((f) => ({ ...f, highest_rank: formatMythicRank(n) }));
                        }}
                      />
                    </>
                  )}
                  <span className="mlbb-star-hint">Auto: 25 Honor · 50 Glory · 100 Immortal</span>
                </div>
              )}

              <div className="mlbb-form-row">
                <div className="mlbb-field">
                  <label htmlFor="mlbb-season">Season</label>
                  <input
                    id="mlbb-season"
                    className="mlbb-input"
                    placeholder="S42"
                    value={form.season}
                    onChange={(e) => setForm((f) => ({ ...f, season: e.target.value }))}
                  />
                </div>
                <div className="mlbb-field">
                  <label>Status</label>
                  <div className="mlbb-segmented is-full">
                    <button
                      type="button"
                      className={`mlbb-seg-btn ${form.status === 'ACTIVE' ? 'is-active-green' : ''}`}
                      onClick={() => handleStatusChangeInModal('ACTIVE')}
                    >
                      ACTIVE
                    </button>
                    <button
                      type="button"
                      className={`mlbb-seg-btn ${form.status === 'BANNED' ? 'is-active-red' : ''}`}
                      onClick={() => handleStatusChangeInModal('BANNED')}
                    >
                      BANNED
                    </button>
                  </div>
                </div>
              </div>

              {form.status === 'BANNED' && (
                <div className="mlbb-ban-box">
                  <div className="mlbb-ban-box-head">
                    <span className="mlbb-ban-box-title">Ban Tracker</span>
                    <div className="mlbb-segmented">
                      <button
                        type="button"
                        className={`mlbb-seg-btn ${form.ban_mode === 'start' ? 'is-active' : ''}`}
                        onClick={() => setForm((f) => ({ ...f, ban_mode: 'start' }))}
                      >
                        Start Date
                      </button>
                      <button
                        type="button"
                        className={`mlbb-seg-btn ${form.ban_mode === 'left' ? 'is-active' : ''}`}
                        onClick={() => setForm((f) => ({ ...f, ban_mode: 'left' }))}
                      >
                        Days Left
                      </button>
                    </div>
                  </div>

                  {form.ban_mode === 'start' ? (
                    <div className="mlbb-form-row">
                      <div className="mlbb-field">
                        <label htmlFor="mlbb-ban-start">Banned From</label>
                        <input
                          id="mlbb-ban-start"
                          type="date"
                          className="mlbb-input"
                          value={form.ban_started_at}
                          onChange={(e) => setForm((f) => ({ ...f, ban_started_at: e.target.value }))}
                        />
                      </div>
                      <div className="mlbb-field">
                        <label htmlFor="mlbb-ban-days">Duration (Days)</label>
                        <input
                          id="mlbb-ban-days"
                          type="number"
                          min="1"
                          placeholder="Empty = Perm"
                          className="mlbb-input"
                          value={form.ban_days}
                          onChange={(e) => setForm((f) => ({ ...f, ban_days: e.target.value }))}
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="mlbb-field">
                      <label htmlFor="mlbb-ban-left">Days Remaining (from today)</label>
                      <input
                        id="mlbb-ban-left"
                        type="number"
                        min="1"
                        placeholder="e.g. 7 (Empty = Perm)"
                        className="mlbb-input"
                        value={form.ban_days_left}
                        onChange={(e) => setForm((f) => ({ ...f, ban_days_left: e.target.value }))}
                      />
                    </div>
                  )}

                  <div className="mlbb-chip-row">
                    {BAN_DAY_PRESETS.map((p) => {
                      const activeVal = form.ban_mode === 'left' ? form.ban_days_left : form.ban_days;
                      const selected = p.days === null ? !activeVal : String(p.days) === String(activeVal);
                      return (
                        <button
                          key={p.label}
                          type="button"
                          className={`mlbb-chip ${selected ? 'is-selected' : ''}`}
                          onClick={() => {
                            const val = p.days === null ? '' : String(p.days);
                            setForm((f) => (f.ban_mode === 'left'
                              ? { ...f, ban_days_left: val }
                              : { ...f, ban_days: val }));
                          }}
                        >
                          {p.label}
                        </button>
                      );
                    })}
                  </div>

                  {computedBanPreview && (
                    <div className="mlbb-ban-preview">{computedBanPreview.text}</div>
                  )}
                </div>
              )}

              <div className="mlbb-field">
                <label htmlFor="mlbb-ign">Label (Optional)</label>
                <input
                  id="mlbb-ign"
                  className="mlbb-input"
                  placeholder="e.g. MM Mage, Main Mid"
                  value={form.ign}
                  onChange={(e) => setForm((f) => ({ ...f, ign: e.target.value }))}
                />
              </div>

              <div className="mlbb-field">
                <label htmlFor="mlbb-note">Note (Optional)</label>
                <textarea
                  id="mlbb-note"
                  className="mlbb-textarea"
                  placeholder="Skins, server ID, heroes..."
                  value={form.note}
                  onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
                />
              </div>

              <div className="mlbb-modal-footer">
                <button type="button" className="mlbb-btn" onClick={() => setModalOpen(false)} disabled={saving}>
                  Cancel
                </button>
                <button type="submit" className="mlbb-btn mlbb-btn-primary" disabled={saving}>
                  {saving ? 'Saving...' : form.id ? 'Save' : 'Add Account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
