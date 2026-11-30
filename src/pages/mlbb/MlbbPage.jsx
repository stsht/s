import React, { useCallback, useEffect, useMemo, useState } from 'react';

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
const INITIAL_SEED = [{
  id: 'seed-shiny-sip', email: 'shiny-sip-unmixed@duck.com', ign: '',
  current_rank: 'Mythic 13', highest_rank: 'Mythic', season: 'S42',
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

function rankTierClass(rank = '') {
  const r = String(rank).toLowerCase();
  if (r.includes('immortal')) return 'tier-immortal';
  if (r.includes('glory')) return 'tier-glory';
  if (r.includes('honor')) return 'tier-honor';
  if (r.includes('mythic')) return 'tier-mythic';
  if (r.includes('legend')) return 'tier-legend';
  if (r.includes('epic')) return 'tier-epic';
  return 'tier-low';
}

function rankScore(rank = '') {
  const r = String(rank).toLowerCase();
  const starMatch = r.match(/(\d+)\s*\*|★\s*(\d+)|(\d+)\s*star/);
  const bareCount = r.match(/\bmythic\s+(\d+)\b/);
  const stars = starMatch
    ? Number(starMatch[1] || starMatch[2] || starMatch[3] || 0)
    : (bareCount ? Number(bareCount[1]) : 0);
  if (r.includes('immortal')) return 900 + stars;
  if (r.includes('glory')) return 800 + stars;
  if (r.includes('honor')) return 700 + stars;
  if (r.includes('mythic placement')) return 550;
  if (r.includes('mythic')) return 600 + stars;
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
          )) : <div className="mlbb-rank-no-options">No preset match. You can keep “{query}” as a custom rank.</div>}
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
  try {
    const raw = localStorage.getItem(LOCAL_FALLBACK_KEY);
    if (!raw) return INITIAL_SEED;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length ? parsed : INITIAL_SEED;
  } catch { return INITIAL_SEED; }
}

function saveLocalFallback(rows) {
  try { localStorage.setItem(LOCAL_FALLBACK_KEY, JSON.stringify(rows)); } catch { /* ignore */ }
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
    ban_mode: 'start', // 'start' | 'left'
    ban_started_at: todayLocalIso(),
    ban_days: '',
    ban_days_left: '',
    note: '',
  };
}

export function MlbbPage() {
  const [theme, setTheme] = useState(getInitialTheme);
  const [accounts, setAccounts] = useState([]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem(THEME_STORAGE_KEY, theme); } catch { /* ignore */ }
  }, [theme]);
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

  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState(makeEmptyForm);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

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

  const stats = useMemo(() => ({
    total: accounts.length,
    active: accounts.filter((a) => a.status === 'ACTIVE').length,
    banned: accounts.filter((a) => a.status === 'BANNED').length,
    mythicPlus: accounts.filter((a) => a.status === 'ACTIVE' && matchesTierFilter(a.current_rank, 'MYTHIC')).length,
  }), [accounts]);

  const filteredAccounts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = accounts.filter((a) => {
      if (statusFilter !== 'ALL' && a.status !== statusFilter) return false;
      if (!matchesTierFilter(a.current_rank, tierFilter)) return false;
      return !q || [a.email, a.ign, a.current_rank, a.highest_rank, a.season, a.note]
        .join(' ').toLowerCase().includes(q);
    });
    return [...list].sort((a, b) => {
      if (sortBy === 'current') return rankScore(b.current_rank) - rankScore(a.current_rank);
      if (sortBy === 'highest') return rankScore(b.highest_rank) - rankScore(a.highest_rank);
      if (sortBy === 'email') return String(a.email).localeCompare(String(b.email));
      return new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime();
    });
  }, [accounts, search, statusFilter, tierFilter, sortBy]);

  const groupedFilteredAccounts = useMemo(() => {
    const active = filteredAccounts.filter((account) => account.status !== 'BANNED');
    const banned = filteredAccounts.filter((account) => account.status === 'BANNED');
    return [...active, ...banned];
  }, [filteredAccounts]);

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
      window.setTimeout(() => setCopiedId((v) => (v === acc.id ? '' : v)), 1800);
    }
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
    const payload = {
      id: form.id || undefined,
      email,
      ign: form.ign.trim(),
      current_rank: form.current_rank.trim() || 'Grandmaster',
      highest_rank: form.highest_rank.trim() || form.current_rank.trim() || 'Grandmaster',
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
      setAccounts(next); saveLocalFallback(next); setSaving(false); setModalOpen(false); return;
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
    setBusyId(acc.id);
    const updated = { ...acc, status: 'ACTIVE', ban_started_at: null, ban_days: null, ban_until: null };
    if (needsMigration) {
      const next = accounts.map((a) => (a.id === acc.id ? { ...updated, updated_at: new Date().toISOString() } : a));
      setAccounts(next); saveLocalFallback(next); setBusyId(''); return;
    }
    try {
      const data = await requestJson('/api/mlbb-accounts-save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account: updated }),
      });
      const saved = { ...data.account, status: normalizeStatus(data.account.status) };
      setAccounts((prev) => prev.map((a) => (a.id === acc.id ? saved : a)));
    } catch (err) {
      setError(err.message || 'Failed to unban account.');
    } finally { setBusyId(''); }
  };

  const handleQuickBan = async (acc) => {
    if (acc.status === 'BANNED') return;
    setBusyId(acc.id);
    const startedAt = todayLocalIso();
    const until = addDaysToIso(startedAt, 30);
    const updated = {
      ...acc,
      status: 'BANNED',
      ban_started_at: startedAt,
      ban_days: 30,
      ban_until: until,
    };
    if (needsMigration) {
      const next = accounts.map((a) => (a.id === acc.id ? { ...updated, updated_at: new Date().toISOString() } : a));
      setAccounts(next); saveLocalFallback(next); setBusyId(''); return;
    }
    try {
      const data = await requestJson('/api/mlbb-accounts-save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account: updated }),
      });
      const saved = { ...data.account, status: normalizeStatus(data.account.status) };
      setAccounts((prev) => prev.map((a) => (a.id === acc.id ? saved : a)));
    } catch (err) {
      setError(err.message || 'Failed to ban account.');
    } finally { setBusyId(''); }
  };

  const handleDelete = async (acc) => {
    setBusyId(acc.id);
    if (needsMigration) {
      const next = accounts.filter((a) => a.id !== acc.id);
      setAccounts(next); saveLocalFallback(next); setConfirmDeleteId(''); setBusyId(''); return;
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

  return (
    <div className="mlbb-shell">
      <header className="mlbb-header">
        <h1 className="mlbb-title">MLBB Vault</h1>
        <div className="mlbb-header-actions">
          <button
            type="button"
            className="mlbb-btn"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            aria-label="Toggle color theme"
          >
            {theme === 'dark' ? 'Light' : 'Dark'}
          </button>
          <button type="button" className="mlbb-btn" onClick={handleExportJson} disabled={!accounts.length}>
            Export
          </button>
          <button type="button" className="mlbb-btn mlbb-btn-primary" onClick={openAddModal}>
            + Add
          </button>
        </div>
      </header>

      <section className="mlbb-stats" aria-label="Account summary">
        <button type="button" className="mlbb-stat-card" onClick={() => { setStatusFilter('ALL'); setTierFilter('ALL'); }}>
          <span className="mlbb-stat-label">Total</span>
          <span className="mlbb-stat-value">{stats.total}</span>
        </button>
        <button type="button" className="mlbb-stat-card" onClick={() => { setStatusFilter('ACTIVE'); setTierFilter('ALL'); }}>
          <span className="mlbb-stat-label">Active</span>
          <span className="mlbb-stat-value is-active">{stats.active}</span>
        </button>
        <button type="button" className="mlbb-stat-card" onClick={() => { setStatusFilter('BANNED'); setTierFilter('ALL'); }}>
          <span className="mlbb-stat-label">Banned</span>
          <span className="mlbb-stat-value is-banned">{stats.banned}</span>
        </button>
        <button type="button" className="mlbb-stat-card" onClick={() => { setStatusFilter('ACTIVE'); setTierFilter('MYTHIC'); }}>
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
          <input
            type="search"
            className="mlbb-input"
            placeholder="Search email, label, rank, season..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="mlbb-segmented" role="tablist" aria-label="Status filter">
          {['ACTIVE', 'BANNED', 'ALL'].map((s) => (
            <button
              key={s}
              type="button"
              role="tab"
              aria-selected={statusFilter === s}
              className={`mlbb-seg-btn ${statusFilter === s ? 'is-active' : ''}`}
              onClick={() => setStatusFilter(s)}
            >
              {s === 'ALL' ? 'All' : s === 'ACTIVE' ? 'Active' : 'Banned'}
            </button>
          ))}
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
      ) : filteredAccounts.length === 0 ? (
        <div className="mlbb-empty">
          <h3>No accounts</h3>
          <p>Adjust filters or add a new account.</p>
          <button type="button" className="mlbb-btn mlbb-btn-primary" onClick={openAddModal}>+ Add Account</button>
        </div>
      ) : (
        <main className="mlbb-grid">
          {groupedFilteredAccounts.map((acc, index) => {
            const banned = acc.status === 'BANNED';
            const busy = busyId === acc.id;
            const confirming = confirmDeleteId === acc.id;
            const daysLeft = banned && acc.ban_until ? daysUntilIso(acc.ban_until) : null;
            const banExpired = banned && daysLeft !== null && daysLeft <= 0;
            const firstBanned = banned && (index === 0 || groupedFilteredAccounts[index - 1]?.status !== 'BANNED');

            return (
              <React.Fragment key={acc.id}>
              {firstBanned && index > 0 && <div className="mlbb-grid-separator" aria-hidden="true" />}
              <article key={acc.id} className={`mlbb-card ${banned ? 'is-banned' : ''}`}>
                <div className="mlbb-card-top">
                  <div className="mlbb-rank-group">
                    <span className={`mlbb-rank-pill ${rankTierClass(acc.current_rank)}`}>
                      {acc.current_rank || 'Unranked'}
                    </span>
                    {acc.season && <span className="mlbb-season-pill">{acc.season}</span>}
                  </div>
                  <span className={`mlbb-status-pill ${banned ? 'is-banned' : 'is-active'}`}>
                    <span className="mlbb-status-dot" />
                    {banned ? 'BANNED' : 'ACTIVE'}
                  </span>
                </div>

                <div className="mlbb-email-box">
                  <span className="mlbb-email-text" title={acc.email}>{acc.email}</span>
                  <button
                    type="button"
                    className={`mlbb-copy-btn ${copiedId === acc.id ? 'is-copied' : ''}`}
                    onClick={() => handleCopy(acc)}
                  >
                    {copiedId === acc.id ? 'Copied ✓' : 'Copy'}
                  </button>
                </div>

                {banned && (
                  <div className={`mlbb-ban-strip ${banExpired ? 'is-expired' : ''}`}>
                    <div className="mlbb-ban-strip-text">
                      <strong>
                        {banExpired
                          ? 'Ban expired · Ready to play'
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
                        Set Active
                      </button>
                    )}
                  </div>
                )}

                <div className="mlbb-meta-grid">
                  <div className="mlbb-meta-item">
                    <span className="mlbb-meta-label">Highest</span>
                    <span className="mlbb-meta-val">{acc.highest_rank || '—'}</span>
                  </div>
                  <div className="mlbb-meta-item">
                    <span className="mlbb-meta-label">Label</span>
                    <span className="mlbb-meta-val">{acc.ign || '—'}</span>
                  </div>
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
                          Confirm
                        </button>
                      </>
                    ) : (
                      <>
                        {!banned && (
                          <button
                            type="button"
                            className="mlbb-btn mlbb-btn-sm mlbb-btn-danger"
                            onClick={() => handleQuickBan(acc)}
                            disabled={busy}
                            title="Immediately set a 30-day ban"
                          >
                            Ban 30d
                          </button>
                        )}
                        <button
                          type="button"
                          className="mlbb-btn mlbb-btn-sm"
                          onClick={() => openEditModal(acc)}
                          disabled={busy}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="mlbb-btn mlbb-btn-sm mlbb-btn-danger"
                          onClick={() => setConfirmDeleteId(acc.id)}
                          disabled={busy}
                        >
                          Delete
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
                className="mlbb-btn mlbb-btn-sm mlbb-btn-ghost"
                onClick={() => setModalOpen(false)}
                disabled={saving}
              >
                Close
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
                  placeholder="e.g. Legend II"
                  onChange={(value) => setForm((f) => ({ ...f, current_rank: value }))}
                />
                <RankCombobox
                  id="mlbb-highest"
                  label="Highest Rank"
                  value={form.highest_rank}
                  placeholder="e.g. Mythic"
                  onChange={(value) => setForm((f) => ({ ...f, highest_rank: value }))}
                />
              </div>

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
