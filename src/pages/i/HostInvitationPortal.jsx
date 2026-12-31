import React, { useEffect, useMemo, useState } from 'react';
import {
  buildGroupInvitationUrl,
  buildGuestWhatsAppShareUrl,
  formatInvitationDisplayName,
} from '../../utils/invitationHelpers.js';
import './HostInvitationPortal.css';

function csvCell(val) {
  const s = String(val ?? '').replace(/"/g, '""');
  return `"${s}"`;
}

function downloadRsvpCsv(rsvps, slug) {
  const headers = ['Display Name', 'Base Name', 'Group', 'Attendance', 'Adults', 'Kids', 'Total Pax', 'Wish', 'Created At'];
  const rows = (rsvps || []).map((r) => [
    r.display_name,
    r.guest_name,
    r.guest_group || 'General',
    r.attendance,
    r.adults_count,
    r.kids_count,
    r.total_pax,
    r.wish_message || '',
    r.created_at || '',
  ].map(csvCell).join(','));
  const csv = [headers.map(csvCell).join(','), ...rows].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${slug || 'invitation'}-rsvps.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function HostInvitationPortal({ slug, hostKey }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [data, setData] = useState(null);
  const [activeTab, setActiveTab] = useState('rsvps'); // 'rsvps' | 'share'
  const [groupFilter, setGroupFilter] = useState('ALL');
  const [copiedId, setCopiedId] = useState('');

  // Group Link builder
  const [customGroup, setCustomGroup] = useState('');

  // Bulk WA Guest Generator
  const [bulkText, setBulkText] = useState('');
  const [defaultHonorific, setDefaultHonorific] = useState('Mr.');
  const [defaultGroup, setDefaultGroup] = useState('');
  const [defaultPax, setDefaultPax] = useState(2);

  useEffect(() => {
    if (!slug || !hostKey) {
      setError('Missing host access link.');
      setLoading(false);
      return undefined;
    }
    let active = true;
    setLoading(true);
    fetch(`/api/host-invitation?slug=${encodeURIComponent(slug)}&k=${encodeURIComponent(hostKey)}`, {
      cache: 'no-store',
    })
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json?.ok) throw new Error(json?.error || 'Unauthorized host link.');
        return json;
      })
      .then((json) => {
        if (!active) return;
        setData(json);
        if (json.invitation?.title) {
          document.title = `Host Portal · ${json.invitation.title}`;
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(err?.message || 'Could not load host dashboard.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [slug, hostKey]);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://starshots.id';
  const rsvps = data?.rsvps || [];
  const summary = data?.summary || { attendingCount: 0, unableCount: 0, totalAdults: 0, totalKids: 0, totalPax: 0, byGroup: {} };
  const invitation = data?.invitation || null;

  const groupNames = useMemo(() => Object.keys(summary.byGroup || {}).sort(), [summary.byGroup]);
  const filteredRsvps = useMemo(() => {
    if (groupFilter === 'ALL') return rsvps;
    return rsvps.filter((r) => (r.guest_group || 'General') === groupFilter);
  }, [rsvps, groupFilter]);

  const parsedBulkGuests = useMemo(() => {
    const lines = String(bulkText || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    return lines.slice(0, 150).map((line, idx) => {
      // Format supported: "Name" or "Name | Group" or "Name | Group | MaxPax"
      const parts = line.split('|').map((p) => p.trim());
      const rawName = parts[0] || '';
      const grp = parts[1] || defaultGroup;
      const pax = parts[2] ? Math.max(1, Math.min(10, Number(parts[2]) || defaultPax)) : defaultPax;
      const display = formatInvitationDisplayName({
        honorific: defaultHonorific,
        name: rawName,
        adultsCount: 1,
        kidsCount: 0,
        autoSuffix: false,
      });
      const waUrl = buildGuestWhatsAppShareUrl({
        slug,
        honorific: defaultHonorific,
        guestName: rawName,
        guestGroup: grp,
        maxPax: pax,
        eventTitle: invitation?.title || 'our celebration',
        origin,
      });
      const directParams = new URLSearchParams();
      if (display) directParams.set('to', display);
      if (grp) directParams.set('grp', grp);
      if (pax) directParams.set('pax', String(pax));
      const directUrl = `${origin}/i/${encodeURIComponent(slug)}?${directParams.toString()}`;
      return { id: `${idx}-${rawName}`, display, grp, pax, waUrl, directUrl };
    });
  }, [bulkText, defaultHonorific, defaultGroup, defaultPax, slug, invitation?.title, origin]);

  async function copyText(id, text) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(''), 1800);
    } catch {}
  }

  async function toggleWishHidden(rsvp) {
    const nextHidden = !rsvp.is_hidden;
    setData((prev) => prev ? {
      ...prev,
      rsvps: prev.rsvps.map((item) => (item.id === rsvp.id ? { ...item, is_hidden: nextHidden } : item)),
    } : prev);
    await fetch('/api/host-invitation-wish-toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug, k: hostKey, rsvpId: rsvp.id, isHidden: nextHidden }),
    }).catch(() => {});
  }

  if (loading) {
    return <main className="hp-center">Loading Host Portal…</main>;
  }
  if (error || !invitation) {
    return (
      <main className="hp-center">
        <div className="hp-err-card">
          <h1>Host Portal Unavailable</h1>
          <p>{error || 'Invalid or expired host portal link.'}</p>
        </div>
      </main>
    );
  }

  const presetGroups = ['Family', 'Friends', 'School', 'Colleagues'];
  const liveUrl = `${origin}/i/${invitation.slug}`;

  return (
    <div className="hp-shell">
      <header className="hp-header">
        <div>
          <span className="hp-eyebrow">StarShots Host Portal</span>
          <h1>{invitation.title}</h1>
        </div>
        <div className="hp-header-actions">
          <a href={liveUrl} target="_blank" rel="noopener noreferrer" className="hp-btn hp-btn--outline">
            View Live Page
          </a>
          <button type="button" className="hp-btn hp-btn--primary" onClick={() => copyText('live', liveUrl)}>
            {copiedId === 'live' ? 'Copied Link' : 'Copy Universal Link'}
          </button>
        </div>
      </header>

      <section className="hp-kpis">
        <div className="hp-kpi"><strong>{summary.attendingCount}</strong><span>Attending</span></div>
        <div className="hp-kpi"><strong>{summary.totalAdults}</strong><span>Adults</span></div>
        <div className="hp-kpi"><strong>{summary.totalKids}</strong><span>Kids</span></div>
        <div className="hp-kpi is-accent"><strong>{summary.totalPax}</strong><span>Total Pax</span></div>
        <div className="hp-kpi"><strong>{summary.unableCount}</strong><span>Unable</span></div>
      </section>

      <nav className="hp-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'rsvps'}
          className={activeTab === 'rsvps' ? 'is-active' : ''}
          onClick={() => setActiveTab('rsvps')}
        >
          Guest RSVPs ({rsvps.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'share'}
          className={activeTab === 'share' ? 'is-active' : ''}
          onClick={() => setActiveTab('share')}
        >
          WhatsApp &amp; Group Links
        </button>
      </nav>

      {activeTab === 'rsvps' ? (
        <section className="hp-panel">
          <div className="hp-panel-bar">
            <div className="hp-chips">
              <button
                type="button"
                className={`hp-chip${groupFilter === 'ALL' ? ' is-active' : ''}`}
                onClick={() => setGroupFilter('ALL')}
              >
                All ({rsvps.length})
              </button>
              {groupNames.map((g) => (
                <button
                  key={g}
                  type="button"
                  className={`hp-chip${groupFilter === g ? ' is-active' : ''}`}
                  onClick={() => setGroupFilter(g)}
                >
                  {g} ({summary.byGroup[g].totalPax} pax)
                </button>
              ))}
            </div>
            <button
              type="button"
              className="hp-btn hp-btn--outline"
              disabled={rsvps.length === 0}
              onClick={() => downloadRsvpCsv(filteredRsvps, invitation.slug)}
            >
              Export CSV
            </button>
          </div>

          {filteredRsvps.length === 0 ? (
            <p className="hp-empty">No RSVP responses yet.</p>
          ) : (
            <div className="hp-rsvp-list">
              {filteredRsvps.map((r) => (
                <article key={r.id} className="hp-rsvp-card">
                  <div className="hp-rsvp-top">
                    <div>
                      <strong>{r.display_name}</strong>
                      <span className="hp-rsvp-group">{r.guest_group || 'General'}</span>
                    </div>
                    <span className={`hp-att is-${r.attendance}`}>
                      {r.attendance === 'yes'
                        ? `${r.adults_count}A${r.kids_count > 0 ? ` + ${r.kids_count}K` : ''} (${r.total_pax})`
                        : 'Unable'}
                    </span>
                  </div>
                  {r.wish_message ? (
                    <div className="hp-wish-row">
                      <p className={r.is_hidden ? 'is-hidden-wish' : ''}>{r.wish_message}</p>
                      <button
                        type="button"
                        className="hp-link-btn"
                        onClick={() => toggleWishHidden(r)}
                      >
                        {r.is_hidden ? 'Show Wish' : 'Hide Wish'}
                      </button>
                    </div>
                  ) : null}
                </article>
              ))}
            </div>
          )}
        </section>
      ) : (
        <section className="hp-panel hp-share-panel">
          <div className="hp-card">
            <h2>Group Links (for WhatsApp Groups)</h2>
            <p>Share one link per WhatsApp group so guests are automatically tagged by group when they RSVP.</p>
            <div className="hp-group-links">
              {presetGroups.map((g) => {
                const url = buildGroupInvitationUrl({ slug, groupName: g, origin });
                return (
                  <div key={g} className="hp-group-row">
                    <div>
                      <strong>{g}</strong>
                      <span>{url.replace(/^https?:\/\//, '')}</span>
                    </div>
                    <button
                      type="button"
                      className="hp-btn hp-btn--outline"
                      onClick={() => copyText(`grp-${g}`, url)}
                    >
                      {copiedId === `grp-${g}` ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                );
              })}
              <div className="hp-custom-group">
                <input
                  type="text"
                  placeholder="Custom group (e.g. Teman SMA)"
                  value={customGroup}
                  onChange={(e) => setCustomGroup(e.target.value)}
                  maxLength={40}
                />
                <button
                  type="button"
                  className="hp-btn hp-btn--primary"
                  disabled={!customGroup.trim()}
                  onClick={() => copyText('grp-custom', buildGroupInvitationUrl({ slug, groupName: customGroup.trim(), origin }))}
                >
                  {copiedId === 'grp-custom' ? 'Copied' : 'Copy Group Link'}
                </button>
              </div>
            </div>
          </div>

          <div className="hp-card">
            <h2>Personal WhatsApp Guest Links</h2>
            <p>Paste one guest per line. Optional format: <code>Name | Group | MaxPax</code> (e.g. <code>Daniel Chen | High School | 2</code>).</p>
            <div className="hp-bulk-opts">
              <label>
                Default Title
                <select value={defaultHonorific} onChange={(e) => setDefaultHonorific(e.target.value)}>
                  <option value="Mr.">Mr.</option>
                  <option value="Ms.">Ms.</option>
                  <option value="Mrs.">Mrs.</option>
                  <option value="">None</option>
                </select>
              </label>
              <label>
                Default Group
                <input
                  type="text"
                  placeholder="e.g. Friends"
                  value={defaultGroup}
                  onChange={(e) => setDefaultGroup(e.target.value)}
                />
              </label>
              <label>
                Default Max Pax
                <select value={defaultPax} onChange={(e) => setDefaultPax(Number(e.target.value))}>
                  {[1, 2, 3, 4, 6, 10].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
            </div>
            <textarea
              className="hp-bulk-input"
              rows={4}
              placeholder={'Daniel Chen | High School | 2\nClaire Lin | Office | 4'}
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
            />
            {parsedBulkGuests.length > 0 ? (
              <div className="hp-bulk-list">
                {parsedBulkGuests.map((g) => (
                  <div key={g.id} className="hp-bulk-row">
                    <div>
                      <strong>{g.display}</strong>
                      <span>{[g.grp || 'General', `Max ${g.pax} pax`].join(' · ')}</span>
                    </div>
                    <div className="hp-bulk-actions">
                      <button
                        type="button"
                        className="hp-btn hp-btn--outline"
                        onClick={() => copyText(g.id, g.directUrl)}
                      >
                        {copiedId === g.id ? 'Copied' : 'Copy'}
                      </button>
                      <a
                        href={g.waUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="hp-btn hp-btn--primary"
                      >
                        Send WA
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </section>
      )}
    </div>
  );
}
