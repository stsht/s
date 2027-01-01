import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { InvitationCanvas } from '../../components/invitations/InvitationCanvas.jsx';
import { HostInvitationPortal } from './HostInvitationPortal.jsx';

function parseInvitationRoute() {
  const path = window.location.pathname || '';
  const hostMatch = path.match(/^\/i\/([^/]+)\/host\/?$/i);
  const m = hostMatch || path.match(/^\/i\/([^/]+)\/?$/i);
  const slug = m ? decodeURIComponent(m[1]).trim() : '';
  const params = new URLSearchParams(window.location.search || '');
  return {
    isHostPortal: Boolean(hostMatch),
    hostKey: String(params.get('k') || '').trim(),
    slug,
    guestTo: String(params.get('to') || '').trim(),
    guestGroup: String(params.get('grp') || '').trim(),
    guestPax: Math.max(0, Math.round(Number(params.get('pax') || 0) || 0)),
    guestToken: String(params.get('g') || '').trim(),
  };
}

function GuestInvitationApp() {
  const route = parseInvitationRoute();
  if (route.isHostPortal) {
    return <HostInvitationPortal slug={route.slug} hostKey={route.hostKey} />;
  }
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [invitation, setInvitation] = useState(null);
  const [wishes, setWishes] = useState([]);
  const [guestPass, setGuestPass] = useState(null);

  useEffect(() => {
    if (!route.slug) {
      setError('Invitation not found.');
      setLoading(false);
      return undefined;
    }
    let active = true;
    setLoading(true);
    setError('');
    const qs = new URLSearchParams({ slug: route.slug });
    if (route.guestToken) qs.set('g', route.guestToken);

    fetch(`/api/public-invitation?${qs.toString()}`, {
      credentials: 'same-origin',
      cache: 'no-store',
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.ok) {
          throw new Error(data?.error || 'Invitation not found.');
        }
        return data;
      })
      .then((data) => {
        if (!active) return;
        setInvitation(data.invitation || null);
        setWishes(Array.isArray(data.wishes) ? data.wishes : []);
        setGuestPass(data.guestPass || null);
        if (data.invitation?.title) {
          document.title = `${data.invitation.title} · StarShots`;
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(err?.message || 'Could not load invitation.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [route.slug, route.guestToken]);

  const handleSubmitRsvp = async (payload) => {
    const res = await fetch('/api/public-invitation-rsvp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({
        slug: route.slug,
        guestToken: route.guestToken || undefined,
        ...payload,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.ok && data.rsvp) {
      if (data.rsvp.wishMessage) {
        setWishes((prev) => [
          {
            id: data.rsvp.id || `local-${Date.now()}`,
            displayName: data.rsvp.displayName,
            attendance: data.rsvp.attendance,
            message: data.rsvp.wishMessage,
            createdAt: data.rsvp.createdAt,
          },
          ...prev,
        ]);
      }
      return data;
    }
    return { ok: false, error: data?.error || 'Could not submit RSVP.' };
  };

  if (loading) {
    return (
      <main style={{
        minHeight: '100dvh',
        display: 'grid',
        placeItems: 'center',
        padding: 24,
        background: '#F6F2E9',
        fontFamily: "'Plus Jakarta Sans', -apple-system, sans-serif",
        color: '#6E6A63',
      }}>
        <div style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 12,
        }}>
          <div style={{
            width: 44,
            height: 44,
            borderRadius: '50%',
            border: '1px solid rgba(44, 42, 39, 0.16)',
            display: 'grid',
            placeItems: 'center',
            fontFamily: "'Cormorant Garamond', Georgia, serif",
            fontSize: 20,
            color: '#2C2A27',
            background: '#FAF8F2',
          }}>
            S
          </div>
          <span style={{ fontSize: 12, letterSpacing: '0.14em', textTransform: 'uppercase' }}>
            Preparing Invitation
          </span>
        </div>
      </main>
    );
  }

  if (error || !invitation) {
    return (
      <main style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 24, textAlign: 'center', fontFamily: 'Plus Jakarta Sans, sans-serif', color: '#2C2A27' }}>
        <div style={{ maxWidth: 360 }}>
          <h1 style={{ margin: '0 0 8px', fontSize: 22 }}>Invitation Unavailable</h1>
          <p style={{ margin: '0 0 18px', fontSize: 14, color: '#6E6A63' }}>
            {error || 'This invitation link is not active or has expired.'}
          </p>
          <a
            href="https://starshots.id"
            style={{ display: 'inline-block', padding: '10px 18px', borderRadius: 9, background: '#1D1D1F', color: '#FFFFFF', textDecoration: 'none', fontSize: 13.5, fontWeight: 600 }}
          >
            Visit StarShots
          </a>
        </div>
      </main>
    );
  }

  return (
    <InvitationCanvas
      invitation={invitation}
      wishes={wishes}
      guestTo={route.guestTo}
      guestGroup={route.guestGroup}
      guestPax={route.guestPax}
      guestPass={guestPass}
      onSubmitRsvp={handleSubmitRsvp}
    />
  );
}

createRoot(document.getElementById('root')).render(<GuestInvitationApp />);
