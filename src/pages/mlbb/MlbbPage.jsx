import { useCallback, useEffect, useMemo, useState } from 'react';

const RANK_PRESETS = [
  'Grandmaster',
  'Epic V', 'Epic IV', 'Epic III', 'Epic II', 'Epic I',
  'Legend V', 'Legend IV', 'Legend III', 'Legend II', 'Legend I',
  'Mythic Placement', 'Mythic', 'Mythical Honor', 'Mythical Glory', 'Mythical Immortal',
];
const LOCAL_FALLBACK_KEY = 'starshots_mlbb_accounts_fallback_v1';
const INITIAL_SEED = [{
  id: 'seed-shiny-sip', email: 'shiny-sip-unmixed@duck.com', ign: '',
  current_rank: 'Mythic 13', highest_rank: 'Mythic', season: 'S42',
  status: 'ACTIVE', note: '', updated_at: new Date().toISOString(),
}];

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
  const bareCount = r.match(/\bmythic\s+(\d+)\b/);\n  const stars = starMatch ? Number(starMatch[1] || starMatch[2] || starMatch[3] || 0) : (bareCount ? Number(bareCount[1]) : 0);
  if (r.includes('immortal')) return 900 + stars;
  if (r.includes('glory')) return 800 + stars;
  if (r.includes('honor')) return 700 + stars;
  if (r.includes('mythic placement')) return 550;\n  if (r.includes('mythic')) return 600 + stars;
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
function RankCombobox({ id, label, value, onChange, placeholder, required = false }) {
  const [open, setOpen] = useState(false);
  const query = value || '';
  const options = RANK_PRESETS.filter((rank) => rank.toLowerCase().includes(query.trim().toLowerCase()));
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
        className="mlbb-input"
        placeholder={placeholder}
        value={query}
        onFocus={() => setOpen(true)}
        onChange={(e) => { onChange(e.target.value); setOpen(true); }}
        onBlur={() => setOpen(false)}
        required={required}
      />
      {open && (
        <div id={`${id}-options`} className="mlbb-rank-options" role="listbox">
          {options.length ? options.map((rank) => (
            <button
              key={rank}
              type="button"
              role="option"
              aria-selected={query === rank}
              className="mlbb-rank-option"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => { onChange(rank); setOpen(false); }}
            >{rank}</button>
          )) : <div className="mlbb-rank-no-options">No preset match — keep custom value</div>}
        </div>
      )}
    </div>
  );
}

function formatDateShort(value) {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' });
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
const EMPTY_FORM = {
  id: '', email: '', ign: '', current_rank: 'Grandmaster', highest_rank: 'Grandmaster',
  season: 'S42', status: 'ACTIVE', note: '',
};
async function requestJson(path, options = {}) {
  const res = await fetch(path, { credentials: 'same-origin', ...options });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
  return data;
}

export function MlbbPage() {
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
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const fetchAccounts = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const data = await requestJson('/api/mlbb-accounts');
      if (data.needsMigration) {
        setNeedsMigration(true); setAccounts(loadLocalFallback());
      } else {
        setNeedsMigration(false); setAccounts(Array.isArray(data.accounts) ? data.accounts : []);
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
    deleted: accounts.filter((a) => a.status === 'DELETED').length,
    mythicPlus: accounts.filter((a) => a.status === 'ACTIVE' && matchesTierFilter(a.current_rank, 'MYTHIC')).length,
  }), [accounts]);
  const filteredAccounts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = accounts.filter((a) => {
      if (statusFilter !== 'ALL' && a.status !== statusFilter) return false;
      if (!matchesTierFilter(a.current_rank, tierFilter)) return false;
      return !q || [a.email, a.ign, a.current_rank, a.highest_rank, a.season, a.note].join(' ').toLowerCase().includes(q);
    });
    return [...list].sort((a, b) => {
      if (sortBy === 'current') return rankScore(b.current_rank) - rankScore(a.current_rank);
      if (sortBy === 'highest') return rankScore(b.highest_rank) - rankScore(a.highest_rank);
      if (sortBy === 'email') return String(a.email).localeCompare(String(b.email));
      return new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime();
    });
  }, [accounts, search, statusFilter, tierFilter, sortBy]);

  const handleCopy = async (acc) => {
    if (await copyToClipboard(acc.email)) {
      setCopiedId(acc.id);
      window.setTimeout(() => setCopiedId((v) => v === acc.id ? '' : v), 1800);
    }
  };
  const openAddModal = () => { setForm(EMPTY_FORM); setFormError(''); setModalOpen(true); };
  const openEditModal = (a) => {
    setForm({ id:a.id || '', email:a.email || '', ign:a.ign || '', current_rank:a.current_rank || '',
      highest_rank:a.highest_rank || '', season:a.season || '', status:a.status === 'DELETED' ? 'DELETED' : 'ACTIVE', note:a.note || '' });
    setFormError(''); setModalOpen(true);
  };
  const handleSave = async (event) => {
    event.preventDefault();
    const email = form.email.trim();
    if (!email) { setFormError('Email is required.'); return; }
    setSaving(true); setFormError('');
    const payload = {
      id: form.id || undefined, email, ign: form.ign.trim(),
      current_rank: form.current_rank.trim() || 'Grandmaster',
      highest_rank: form.highest_rank.trim() || form.current_rank.trim() || 'Grandmaster',
      season: form.season.trim() || 'S42', status: form.status === 'DELETED' ? 'DELETED' : 'ACTIVE', note: form.note.trim(),
    };
    if (needsMigration) {
      const now = new Date().toISOString();
      const next = form.id
        ? accounts.map((a) => a.id === form.id ? { ...a, ...payload, updated_at: now } : a)
        : [{ ...payload, id:`local-${Date.now()}`, created_at:now, updated_at:now }, ...accounts];
      setAccounts(next); saveLocalFallback(next); setSaving(false); setModalOpen(false); return;
    }
    try {
      const data = await requestJson('/api/mlbb-accounts-save', {
        method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify({ account:payload }),
      });
      const saved = data.account;
      if (!saved?.id) throw new Error('The server did not return a saved account.');
      setAccounts((prev) => prev.some((a) => a.id === saved.id)
        ? prev.map((a) => a.id === saved.id ? saved : a) : [saved, ...prev]);
      setModalOpen(false);
    } catch (err) { setFormError(err.message || 'Failed to save account.'); }
    finally { setSaving(false); }
  };
  const handleToggleStatus = async (acc) => {
    const status = acc.status === 'ACTIVE' ? 'DELETED' : 'ACTIVE';
    setBusyId(acc.id);
    if (needsMigration) {
      const next = accounts.map((a) => a.id === acc.id ? { ...a, status, updated_at:new Date().toISOString() } : a);
      setAccounts(next); saveLocalFallback(next); setBusyId(''); return;
    }
    try {
      const data = await requestJson('/api/mlbb-accounts-save', {
        method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify({ account:{ ...acc, status } }),
      });
      setAccounts((prev) => prev.map((a) => a.id === acc.id ? data.account : a));
    } catch (err) { setError(err.message || 'Failed to update status.'); }
    finally { setBusyId(''); }
  };
  const handlePermanentDelete = async (acc) => {
    setBusyId(acc.id);
    if (needsMigration) {
      const next = accounts.filter((a) => a.id !== acc.id);
      setAccounts(next); saveLocalFallback(next); setConfirmDeleteId(''); setBusyId(''); return;
    }
    try {
      await requestJson('/api/mlbb-accounts-delete', {
        method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify({ id:acc.id }),
      });
      setAccounts((prev) => prev.filter((a) => a.id !== acc.id)); setConfirmDeleteId('');
    } catch (err) { setError(err.message || 'Failed to delete account.'); }
    finally { setBusyId(''); }
  };
  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(accounts, null, 2)], { type:'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = `mlbb-accounts-${new Date().toISOString().slice(0,10)}.json`;
    anchor.click(); URL.revokeObjectURL(url);
  };

  return (
    <div className="mlbb-shell">
      <header className="mlbb-header">
        <div className="mlbb-brand">
          <div className="mlbb-title-row"><h1 className="mlbb-title">MLBB Vault</h1><span className="mlbb-badge-pro">Account Manager</span></div>
          <p className="mlbb-subtitle">Quick-copy emails, rank tracking, and season history</p>
        </div>
        <div className="mlbb-header-actions">
          <button type="button" className="mlbb-btn" onClick={handleExportJson} disabled={!accounts.length}>Export JSON</button>
          <button type="button" className="mlbb-btn mlbb-btn-primary" onClick={openAddModal}>+ Add Account</button>
        </div>
      </header>
      <section className="mlbb-stats" aria-label="Account summary">
        <div className="mlbb-stat-card"><span className="mlbb-stat-label">Total Accounts</span><span className="mlbb-stat-value">{stats.total}</span></div>
        <div className="mlbb-stat-card"><span className="mlbb-stat-label">Active</span><span className="mlbb-stat-value is-active">{stats.active}</span></div>
        <div className="mlbb-stat-card"><span className="mlbb-stat-label">Mythic+ Active</span><span className="mlbb-stat-value is-mythic">{stats.mythicPlus}</span></div>
        <div className="mlbb-stat-card"><span className="mlbb-stat-label">Deleted</span><span className="mlbb-stat-value is-deleted">{stats.deleted}</span></div>
      </section>
      {needsMigration && <div className="mlbb-banner" role="status"><strong>Local preview mode:</strong> Run <code>db-migration-part-16.sql</code> in Supabase SQL Editor to enable cross-device cloud sync.</div>}
      {error && <div className="mlbb-banner is-error" role="alert">{error} <button type="button" className="mlbb-btn mlbb-btn-sm" onClick={fetchAccounts}>Retry</button></div>}
      <div className="mlbb-toolbar">
        <div className="mlbb-search-wrap"><input type="search" className="mlbb-input" placeholder="Search email, IGN, rank, season, or note..." value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <div className="mlbb-segmented" role="tablist" aria-label="Status filter">
          {['ACTIVE','DELETED','ALL'].map((s) => <button key={s} type="button" role="tab" aria-selected={statusFilter===s} className={`mlbb-seg-btn ${statusFilter===s?'is-active':''}`} onClick={() => setStatusFilter(s)}>{s==='ALL'?'All':s==='ACTIVE'?'Active':'Deleted'}</button>)}
        </div>
        <select className="mlbb-select mlbb-select-compact" aria-label="Filter by rank tier" value={tierFilter} onChange={(e)=>setTierFilter(e.target.value)}>
          <option value="ALL">All Ranks</option><option value="MYTHIC">Mythic+</option><option value="LEGEND">Legend</option><option value="EPIC">Epic</option><option value="BELOW">GM &amp; Below</option>
        </select>
        <select className="mlbb-select mlbb-select-compact" aria-label="Sort accounts" value={sortBy} onChange={(e)=>setSortBy(e.target.value)}>
          <option value="updated">Recently Updated</option><option value="current">Current Rank (High → Low)</option><option value="highest">Highest Rank (High → Low)</option><option value="email">Email (A → Z)</option>
        </select>
      </div>
      {loading ? <div className="mlbb-empty"><h3>Loading accounts...</h3></div> : filteredAccounts.length===0 ? (
        <div className="mlbb-empty"><h3>No accounts found</h3><p>Try adjusting your filters or add a new MLBB account.</p><button type="button" className="mlbb-btn mlbb-btn-primary" onClick={openAddModal}>+ Add Account</button></div>
      ) : (
        <main className="mlbb-grid">
          {filteredAccounts.map((acc) => {
            const deleted=acc.status==='DELETED'; const busy=busyId===acc.id; const confirming=confirmDeleteId===acc.id;
            return <article key={acc.id} className={`mlbb-card ${deleted?'is-deleted':''}`}>
              <div className="mlbb-card-top"><div className="mlbb-rank-group"><span className={`mlbb-rank-pill ${rankTierClass(acc.current_rank)}`}>{acc.current_rank||'Unranked'}</span>{acc.season&&<span className="mlbb-season-pill">{acc.season}</span>}</div><span className={`mlbb-status-pill ${deleted?'is-deleted':'is-active'}`}><span className="mlbb-status-dot" />{acc.status}</span></div>
              <div className="mlbb-email-box"><span className="mlbb-email-text" title={acc.email}>{acc.email}</span><button type="button" className={`mlbb-copy-btn ${copiedId===acc.id?'is-copied':''}`} onClick={()=>handleCopy(acc)}>{copiedId===acc.id?'Copied ✓':'Copy'}</button></div>
              <div className="mlbb-meta-grid"><div className="mlbb-meta-item"><span className="mlbb-meta-label">Highest Rank</span><span className="mlbb-meta-val">{acc.highest_rank||'—'}</span></div><div className="mlbb-meta-item"><span className="mlbb-meta-label">IGN / Label</span><span className="mlbb-meta-val">{acc.ign||'—'}</span></div></div>
              {acc.note&&<p className="mlbb-note">{acc.note}</p>}
              <div className="mlbb-card-footer"><span className="mlbb-updated">Updated {formatDateShort(acc.updated_at)}</span><div className="mlbb-card-actions">
                <button type="button" className="mlbb-btn mlbb-btn-sm" onClick={()=>openEditModal(acc)} disabled={busy}>Edit</button>
                <button type="button" className="mlbb-btn mlbb-btn-sm mlbb-btn-ghost" onClick={()=>handleToggleStatus(acc)} disabled={busy} title={deleted?'Restore to ACTIVE':'Mark as DELETED'}>{deleted?'Restore':'Archive'}</button>
                {confirming ? <button type="button" className="mlbb-btn mlbb-btn-sm mlbb-btn-danger" onClick={()=>handlePermanentDelete(acc)} disabled={busy}>Confirm</button> : <button type="button" className="mlbb-btn mlbb-btn-sm mlbb-btn-danger" onClick={()=>setConfirmDeleteId(acc.id)} disabled={busy}>Delete</button>}
              </div></div>
            </article>;
          })}
        </main>
      )}
      {modalOpen && <div className="mlbb-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="mlbb-modal-title" onClick={(e)=>{if(e.target===e.currentTarget&&!saving)setModalOpen(false);}}>
        <div className="mlbb-modal">
          <div className="mlbb-modal-head"><h2 id="mlbb-modal-title">{form.id?'Edit Account':'Add Account'}</h2><button type="button" className="mlbb-btn mlbb-btn-sm mlbb-btn-ghost" onClick={()=>setModalOpen(false)} disabled={saving}>Close</button></div>
          <form className="mlbb-form" onSubmit={handleSave}>
            {formError&&<div className="mlbb-banner is-error" role="alert">{formError}</div>}
            <div className="mlbb-field"><label htmlFor="mlbb-email">Email</label><input id="mlbb-email" type="email" className="mlbb-input" placeholder="name@example.com" value={form.email} onChange={(e)=>setForm((f)=>({...f,email:e.target.value}))} required /></div>
            <div className="mlbb-form-row">
              <RankCombobox id="mlbb-current" label="Current Rank" required value={form.current_rank} placeholder="Search or type rank (e.g. Mythic 13)" onChange={(value)=>setForm((f)=>({...f,current_rank:value}))} />
              <RankCombobox id="mlbb-highest" label="Highest Rank" value={form.highest_rank} placeholder="Search or type highest rank" onChange={(value)=>setForm((f)=>({...f,highest_rank:value}))} />
            </div>
            <div className="mlbb-form-row">
              <div className="mlbb-field"><label htmlFor="mlbb-season">Season</label><input id="mlbb-season" className="mlbb-input" placeholder="e.g. S38" value={form.season} onChange={(e)=>setForm((f)=>({...f,season:e.target.value}))} /></div>
              <div className="mlbb-field"><label htmlFor="mlbb-status">Status</label><select id="mlbb-status" className="mlbb-select" value={form.status} onChange={(e)=>setForm((f)=>({...f,status:e.target.value}))}><option value="ACTIVE">ACTIVE</option><option value="DELETED">DELETED</option></select></div>
            </div>
            <div className="mlbb-field"><label htmlFor="mlbb-ign">IGN / Label (Optional)</label><input id="mlbb-ign" className="mlbb-input" placeholder="e.g. Main Mid / Smurf Gold" value={form.ign} onChange={(e)=>setForm((f)=>({...f,ign:e.target.value}))} /></div>
            <div className="mlbb-field"><label htmlFor="mlbb-note">Notes (Optional)</label><textarea id="mlbb-note" className="mlbb-textarea" placeholder="Hero pool, skins, server ID, or binding notes..." value={form.note} onChange={(e)=>setForm((f)=>({...f,note:e.target.value}))} /></div>
            <div className="mlbb-modal-footer"><button type="button" className="mlbb-btn" onClick={()=>setModalOpen(false)} disabled={saving}>Cancel</button><button type="submit" className="mlbb-btn mlbb-btn-primary" disabled={saving}>{saving?'Saving...':form.id?'Save Changes':'Add Account'}</button></div>
          </form>
        </div>
      </div>}
    </div>
  );
}
