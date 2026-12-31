import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRemoteList } from './useRemoteList.js';
import { subscribeDbRefresh } from '../../utils/dbSync.js';
import { jakartaTodayISO } from './dbHelpers.js';
import {
  sortClientsByName,
  filterCrmClients,
  getEventDatesByClient,
  buildSortedCrmClients,
  buildClientToneByRowId,
  buildClientActionFlagsByRowId,
  filterCrmEntriesByQuickFilter,
  countClientQuickFilters,
  buildActivityRows,
  getSelectedClient,
  getSelectedDelivery,
} from './databasePageDerivations.js';
import { createDatabasePageActions } from './databasePageActions.js';
import { countNewInquiries, filterInquiries } from './inquiries/inquiryHelpers.js';

export function useDatabasePageState() {
  const [tab, setTab] = useState('clients');
  const [quickFilter, setQuickFilter] = useState('all');
  const [query, setQuery] = useState('');
  // `query` drives the input and the local Activity filter, so it
  // stays instant. The /api/db request is built from `debouncedQuery`
  // instead, so typing one word sends one request rather than one
  // per keystroke. Clearing the box applies immediately.
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [selected, setSelected] = useState(null);
  const [draft, setDraft] = useState({ title: 'Ms.', name: '', contact: '' });
  const [saveStatus, setSaveStatus] = useState('');
  const [inquiryFilter, setInquiryFilter] = useState('all');
  const [inquiryBusy, setInquiryBusy] = useState(false);
  const [mobileView, setMobileView] = useState('left');
  const mobileViewRef = useRef(mobileView);
  mobileViewRef.current = mobileView;
  const handlingDbPopRef = useRef(false);
  useEffect(() => {
    if (!query.trim()) {
      setDebouncedQuery('');
      return undefined;
    }
    const timer = setTimeout(() => setDebouncedQuery(query), 300);
    return () => clearTimeout(timer);
  }, [query]);
  const endpoint = `/api/db${debouncedQuery.trim() ? `?q=${encodeURIComponent(debouncedQuery.trim())}` : ''}`;
  const { data, status, refetch, refresh } = useRemoteList(endpoint);
  const {
    data: inquiriesData,
    status: inquiriesStatus,
    refetch: refetchInquiries,
  } = useRemoteList('/api/booking-inquiries');
  const {
    data: invitationsData,
    status: invitationsStatus,
    refetch: refetchInvitations,
  } = useRemoteList('/api/admin-invitations');
  const [invitationFilter, setInvitationFilter] = useState('all');
  const [invitationBusy, setInvitationBusy] = useState(false);
  useEffect(() => subscribeDbRefresh(() => refetch()), [refetch]);
  const rawClients = data?.clients || [];
  const invoices = data?.invoices || [];
  const deliveriesAll = data?.items || [];
  const todayIso = useMemo(() => jakartaTodayISO(), []);

  const eventDatesByClient = useCallback(
    (client) => getEventDatesByClient(client, invoices, deliveriesAll),
    [invoices, deliveriesAll],
  );

  const clients = useMemo(() => sortClientsByName(rawClients), [rawClients]);
  const crmClients = useMemo(() => filterCrmClients(clients), [clients]);

  const sortedCrmClients = useMemo(
    () => buildSortedCrmClients({ crmClients, eventDatesByClient, invoices, deliveriesAll, todayIso }),
    [crmClients, eventDatesByClient, invoices, deliveriesAll, todayIso],
  );

  const clientToneByRowId = useMemo(
    () => buildClientToneByRowId(sortedCrmClients),
    [sortedCrmClients],
  );

  const clientFlagsByRowId = useMemo(
    () => buildClientActionFlagsByRowId({ sortedCrmClients, invoices, deliveriesAll }),
    [sortedCrmClients, invoices, deliveriesAll],
  );

  const quickFilterCounts = useMemo(
    () => countClientQuickFilters(sortedCrmClients, clientFlagsByRowId),
    [sortedCrmClients, clientFlagsByRowId],
  );

  const filteredCrmClients = useMemo(
    () => filterCrmEntriesByQuickFilter(sortedCrmClients, quickFilter, clientFlagsByRowId),
    [sortedCrmClients, quickFilter, clientFlagsByRowId],
  );

  const inquiries = inquiriesData?.inquiries || [];
  const newInquiryCount = useMemo(() => countNewInquiries(inquiries), [inquiries]);
  const filteredInquiries = useMemo(
    () => filterInquiries(inquiries, { filter: inquiryFilter, query }),
    [inquiries, inquiryFilter, query],
  );

  const activityRows = useMemo(
    () => buildActivityRows({ deliveriesAll, query }),
    [deliveriesAll, query],
  );

  const invitations = invitationsData?.invitations || [];
  const pendingInvitationCount = useMemo(
    () => invitations.filter((inv) => String(inv.status || '').toLowerCase() === 'pending').length,
    [invitations],
  );
  const filteredInvitations = useMemo(() => {
    const q = String(query || '').trim().toLowerCase();
    return invitations.filter((inv) => {
      const s = String(inv.status || 'pending').toLowerCase();
      if (invitationFilter !== 'all' && s !== invitationFilter) return false;
      if (!q) return true;
      const hay = [inv.title, inv.slug, inv.host_name, inv.host_contact, inv.venue_name, inv.event_type]
        .filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    });
  }, [invitations, invitationFilter, query]);

  const activeRows = tab === 'invitations'
    ? filteredInvitations
    : tab === 'inquiries'
      ? filteredInquiries
      : tab === 'activity'
        ? activityRows
        : filteredCrmClients.map((entry) => entry.client);
  const selectedClient = getSelectedClient(selected, clients);
  const selectedDelivery = useMemo(
    () => getSelectedDelivery(selected, data),
    [selected, data],
  );

  const back = useCallback(() => {
    let leavingToMobileList = false;
    setSelected((cur) => {
      if (!cur) {
        if (mobileViewRef.current === 'right') leavingToMobileList = true;
        setMobileView('left');
        return null;
      }
      if (cur.parent) {
        return cur.parent;
      }
      leavingToMobileList = true;
      setMobileView('left');
      return null;
    });
    if (
      leavingToMobileList
      && !handlingDbPopRef.current
      && typeof window !== 'undefined'
      && window.matchMedia?.('(max-width: 1023px)').matches
      && window.history.state?.ssDbDetail
    ) {
      queueMicrotask(() => {
        if (window.history.state?.ssDbDetail) window.history.back();
      });
    }
  }, []);

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const target = event.target;
      const tag = target && typeof target.tagName === 'string' ? target.tagName.toUpperCase() : '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
      if (typeof document !== 'undefined' && document.querySelector(
        '[role="dialog"], [aria-modal="true"], .print-modal-backdrop, .payment-proof-modal, .payment-proof-full-preview, .cull-modal-backdrop',
      )) {
        return;
      }
      back();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [back]);

  useEffect(() => {
    if (selected) setMobileView('right');
  }, [selected]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    if (
      mobileView === 'right'
      && window.matchMedia?.('(max-width: 1023px)').matches
      && !window.history.state?.ssDbDetail
    ) {
      try {
        window.history.pushState({ ...(window.history.state || {}), ssDbDetail: true }, '', window.location.href);
      } catch {
        // ignore history errors
      }
    }
    return undefined;
  }, [mobileView]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handlePopState = () => {
      if (
        mobileViewRef.current === 'right'
        && window.matchMedia?.('(max-width: 1023px)').matches
        && !window.history.state?.ssDbDetail
      ) {
        handlingDbPopRef.current = true;
        back();
        queueMicrotask(() => {
          handlingDbPopRef.current = false;
        });
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [back]);

  const {
    saveClient,
    openNewClient,
    deleteClient,
    deleteRecord,
    handleSelectRow,
    handleDeleteRow,
  } = createDatabasePageActions({
    draft,
    query,
    tab,
    selected,
    setTab,
    setDraft,
    setSaveStatus,
    setSelected,
    setMobileView,
    back,
    refetch,
  });

  const updateInquiryStatus = useCallback(async (id, nextStatus) => {
    if (!id || !nextStatus) return;
    setInquiryBusy(true);
    try {
      const resp = await fetch('/api/booking-inquiries-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ id, status: nextStatus }),
      });
      const json = await resp.json().catch(() => ({}));
      if (resp.ok && json?.ok) {
        refetchInquiries();
        setSelected((cur) => (cur?.type === 'inquiry' && cur.id === id ? { ...cur, data: json.inquiry || { ...cur.data, status: nextStatus } } : cur));
      }
    } finally {
      setInquiryBusy(false);
    }
  }, [refetchInquiries]);

  const updateInvitationStatus = useCallback(async (invitationId, patch) => {
    if (!invitationId || invitationBusy) return null;
    setInvitationBusy(true);
    try {
      const resp = await fetch('/api/admin-invitations-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ id: invitationId, ...patch }),
      });
      const json = await resp.json().catch(() => ({}));
      if (resp.ok && json?.ok) {
        if (json.invitation) {
          setSelected((cur) => (cur?.type === 'invitation' && cur.id === invitationId
            ? { ...cur, data: json.invitation }
            : cur));
        }
        refetchInvitations();
      }
      return json;
    } finally {
      setInvitationBusy(false);
    }
  }, [invitationBusy, refetchInvitations]);

  const deleteInvitation = useCallback(async (invitationId) => {
    if (!invitationId || invitationBusy) return;
    setInvitationBusy(true);
    try {
      const resp = await fetch('/api/admin-invitations-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ id: invitationId }),
      });
      if (resp.ok) {
        setSelected(null);
        setMobileView('left');
        refetchInvitations();
      }
    } finally {
      setInvitationBusy(false);
    }
  }, [invitationBusy, refetchInvitations]);

  const deleteInquiry = useCallback(async (id) => {
    if (!id) return;
    if (typeof window !== 'undefined' && !window.confirm('Delete this booking inquiry?')) return;
    setInquiryBusy(true);
    try {
      const resp = await fetch('/api/booking-inquiries-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ id }),
      });
      if (resp.ok) {
        refetchInquiries();
        setSelected((cur) => (cur?.type === 'inquiry' && cur.id === id ? null : cur));
        setMobileView('left');
      }
    } finally {
      setInquiryBusy(false);
    }
  }, [refetchInquiries]);

  const convertInquiryToClient = useCallback(async (inquiry) => {
    if (!inquiry) return;
    const rawContact = String(inquiry.contact_value || '').trim();
    const formattedContact = String(inquiry.contact_channel || '').toLowerCase() === 'instagram'
      ? (rawContact ? `@${rawContact.replace(/^@+/, '')}` : '')
      : (rawContact ? `+${rawContact.replace(/[^\d]/g, '')}` : '');
    setDraft({
      title: 'Ms.',
      name: String(inquiry.name || '').trim(),
      contact: formattedContact,
    });
    setSaveStatus('');
    setTab('clients');
    setSelected({ type: 'new', data: { fromInquiryId: inquiry.id } });
    setMobileView('right');
    if (String(inquiry.status || 'new').toLowerCase() !== 'converted') {
      await updateInquiryStatus(inquiry.id, 'converted');
    }
  }, [updateInquiryStatus]);

  return {
    tab,
    setTab,
    inquiryFilter,
    setInquiryFilter,
    inquiryBusy,
    inquiriesStatus,
    invitationsStatus,
    invitationFilter,
    setInvitationFilter,
    invitationBusy,
    pendingInvitationCount,
    refetchInvitations,
    updateInvitationStatus,
    deleteInvitation,
    newInquiryCount,
    refetchInquiries,
    updateInquiryStatus,
    deleteInquiry,
    convertInquiryToClient,
    quickFilter,
    setQuickFilter,
    quickFilterCounts,
    query,
    setQuery,
    selected,
    setSelected,
    draft,
    setDraft,
    saveStatus,
    setSaveStatus,
    mobileView,
    setMobileView,
    data,
    status,
    refetch,
    refresh,
    invoices,
    activeRows,
    clientToneByRowId,
    selectedClient,
    selectedDelivery,
    back,
    saveClient,
    openNewClient,
    deleteClient,
    deleteRecord,
    handleSelectRow,
    handleDeleteRow,
  };
}
