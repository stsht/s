import { useEffect, useMemo, useRef, useState } from 'react';
import { plainEventDate } from '../dbHelpers.js';
import {
  resolveDeliveryShortCode,
  buildShortUrl,
  groupAccessLogsByVisitor,
  partitionAccessVisitors,
  summarizeAccessLogs,
  pluralCount,
  copyToClipboard,
  SERVICE_LABELS,
} from './deliveryHelpers.js';
import { DeliveryHeader } from './DeliveryHeader.jsx';
import { DeliveryLinkCards } from './DeliveryLinkCards.jsx';
import { DeliveryPasswordTools } from './DeliveryPasswordTools.jsx';
import { DeliveryLinkEditor } from './DeliveryLinkEditor.jsx';
import { DeliveryMessageBox } from './DeliveryMessageBox.jsx';
import { DeliveryHighlightsSection } from './DeliveryHighlightsSection.jsx';
import { DeliveryStorageSection } from './DeliveryStorageSection.jsx';
import { DeliveryGuestShareSection } from './DeliveryGuestShareSection.jsx';
import { DeliveryAccessLogs } from './DeliveryAccessLogs.jsx';
import { buildDeliveryMessage, buildPaymentMessage } from '../../../features/deliveries/deliveryMessages.js';
import { readUseLastNamePref, writeUseLastNamePref, SALUTATION_PREF_EVENT } from '../../../utils/salutationPrefs.js';
import { normalizeFolderName } from '../../l/linkHelpers.js';

function findLinkedClientInvoice(delivery = {}, invoices = []) {
  if (!Array.isArray(invoices) || !invoices.length) return null;
  if (String(delivery?.type || '').trim().toLowerCase() === 'vendor') return null;

  const delId = String(delivery?.id || '').trim();
  const delEventKey = String(delivery?.event_key || '').trim();
  const delClientId = String(delivery?.client_id || '').trim();
  const delClientName = String(delivery?.client_name || '').trim().toLowerCase();
  const delDate = plainEventDate(delivery?.event_date);

  const clientInvoices = invoices.filter((inv) => {
    const data = inv?.invoice_data && typeof inv.invoice_data === 'object' ? inv.invoice_data : {};
    return String(inv?.invoice_type || data.invoiceType || '').trim().toLowerCase() !== 'vendor';
  });

  if (delId) {
    const byDelId = clientInvoices.find((inv) => {
      const data = inv?.invoice_data && typeof inv.invoice_data === 'object' ? inv.invoice_data : {};
      return String(data.delivery_id || '').trim() === delId;
    });
    if (byDelId) return byDelId;
  }

  if (delEventKey) {
    const byEventKey = clientInvoices.find((inv) => {
      const data = inv?.invoice_data && typeof inv.invoice_data === 'object' ? inv.invoice_data : {};
      return String(inv?.event_key || data.event_key || '').trim() === delEventKey;
    });
    if (byEventKey) return byEventKey;
  }

  // Date-only matching is allowed only when it identifies exactly one invoice.
  // Ambiguous same-day sessions must never borrow another event's payment figures.
  if (delDate) {
    const byClientDate = clientInvoices.filter((inv) => {
      const invDate = plainEventDate(inv?.event_date);
      if (invDate !== delDate) return false;
      const invClientId = String(inv?.client_id || '').trim();
      const invClientName = String(inv?.client_name || '').trim().toLowerCase();
      if (delClientId && invClientId) return delClientId === invClientId;
      return !!delClientName && delClientName === invClientName;
    });
    if (byClientDate.length === 1) return byClientDate[0];
  }

  return null;
}

function summarizeInvoiceBalance(invoice) {
  if (!invoice) return null;
  const data = invoice?.invoice_data && typeof invoice.invoice_data === 'object' ? invoice.invoice_data : {};
  const status = String(invoice?.status || 'invoice').toLowerCase();
  const grandTotal = Math.max(0, Math.round(Number(invoice?.grand_total || invoice?.total || invoice?.price) || 0));
  const depositPayments = Array.isArray(data.depositPayments) ? data.depositPayments : [];
  const paidFromArray = depositPayments
    .filter((p) => p?.paid)
    .reduce((sum, p) => sum + Math.max(0, Math.round(Number(p.amount) || 0)), 0);
  const paidSoFar = status === 'paid'
    ? grandTotal
    : (paidFromArray > 0 ? paidFromArray : Math.max(0, Math.round(Number(invoice?.paid_amount) || 0)));
  const remainingBalance = status === 'paid'
    ? 0
    : Math.max(0, grandTotal - paidSoFar);
  return { status, grandTotal, paidSoFar, remainingBalance };
}

export function DeliveryDetail({ delivery, invoices = [], onClose, onRepaired, onDeleted, onRefresh }) {
  const [currentDelivery, setCurrentDelivery] = useState(delivery || {});
  const salutationKeys = [
    currentDelivery?.client_id ? `cli:${currentDelivery.client_id}` : '',
    currentDelivery?.event_key ? `evt:${currentDelivery.event_key}` : '',
    currentDelivery?.id ? `del:${currentDelivery.id}` : '',
  ].filter(Boolean);
  const [lastNamePreference, setLastNamePreference] = useState(() => ({
    deliveryId: String(delivery?.id || ''),
    enabled: readUseLastNamePref([
      delivery?.client_id ? `cli:${delivery.client_id}` : '',
      delivery?.event_key ? `evt:${delivery.event_key}` : '',
      delivery?.id ? `del:${delivery.id}` : '',
    ]),
  }));
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onPrefChange = () => {
      const keys = [
        currentDelivery?.client_id ? `cli:${currentDelivery.client_id}` : '',
        currentDelivery?.event_key ? `evt:${currentDelivery.event_key}` : '',
        currentDelivery?.id ? `del:${currentDelivery.id}` : '',
      ].filter(Boolean);
      setLastNamePreference({
        deliveryId: String(currentDelivery?.id || ''),
        enabled: readUseLastNamePref(keys),
      });
    };
    window.addEventListener(SALUTATION_PREF_EVENT, onPrefChange);
    return () => window.removeEventListener(SALUTATION_PREF_EVENT, onPrefChange);
  }, [currentDelivery?.client_id, currentDelivery?.event_key, currentDelivery?.id]);
  const useLastName = lastNamePreference.deliveryId === String(currentDelivery?.id || '')
    ? lastNamePreference.enabled
    : readUseLastNamePref(salutationKeys);
  function handleUseLastNameChange(enabled) {
    const next = Boolean(enabled);
    writeUseLastNamePref(salutationKeys, next);
    setLastNamePreference({ deliveryId: String(currentDelivery?.id || ''), enabled: next });
  }
  const [messageMode, setMessageMode] = useState('delivery');
  const [flash, setFlash] = useState('');
  const [repairing, setRepairing] = useState(false);
  const [rotatingPassword, setRotatingPassword] = useState(false);
  const [editingLinks, setEditingLinks] = useState(false);
  const [linkDraft, setLinkDraft] = useState({});
  const [savingLinks, setSavingLinks] = useState(false);
  const [repairStatus, setRepairStatus] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [markingDone, setMarkingDone] = useState(false);
  const [printMeta, setPrintMeta] = useState({ count: 0, limit: null, submittedAt: null });
  const [confirmRotatePassword, setConfirmRotatePassword] = useState(false);
  const [editingPassword, setEditingPassword] = useState(false);
  const [customPasswordValue, setCustomPasswordValue] = useState('');
  const [passwordEditError, setPasswordEditError] = useState('');
  const [deletingVisitor, setDeletingVisitor] = useState(false);
  const noButtonRef = useRef(null);

  useEffect(() => {
    if (confirmRotatePassword && noButtonRef.current) noButtonRef.current.focus();
  }, [confirmRotatePassword]);

  useEffect(() => {
    if (!confirmRotatePassword) return undefined;
    function handleKeyDown(e) {
      if (e.key === 'Escape') setConfirmRotatePassword(false);
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [confirmRotatePassword]);

  useEffect(() => {
    const incoming = delivery || {};
    setCurrentDelivery((prev) => {
      const sameRow = String(prev?.id || '') === String(incoming.id || '');
      const incomingPwd = String(incoming.password || '').trim();
      const prevPwd = String(prev?.password || '').trim();
      if (sameRow && !incomingPwd && prevPwd) return { ...incoming, password: prev.password };
      return incoming;
    });
  }, [delivery]);

  useEffect(() => {
    const keys = [
      delivery?.client_id ? `cli:${delivery.client_id}` : '',
      delivery?.event_key ? `evt:${delivery.event_key}` : '',
      delivery?.id ? `del:${delivery.id}` : '',
    ].filter(Boolean);
    setLastNamePreference({ deliveryId: String(delivery?.id || ''), enabled: readUseLastNamePref(keys) });
    setRepairStatus('');
    setConfirmDelete(false);
    setConfirmRotatePassword(false);
    setEditingPassword(false);
    setCustomPasswordValue('');
    setPasswordEditError('');
  }, [delivery?.id]);

  useEffect(() => {
    if (!confirmDelete) return undefined;
    const id = setTimeout(() => setConfirmDelete(false), 4000);
    return () => clearTimeout(id);
  }, [confirmDelete]);

  const title = String(currentDelivery?.title ?? 'Ms.').trim() ?? 'Ms.';
  const clientName = String(currentDelivery?.client_name || 'Client').trim() || 'Client';
  const isVendorDelivery =
    String(currentDelivery?.type || '').toLowerCase() === 'vendor'
    || String(currentDelivery?.title ?? '').trim() === '';
  const folder =
    String(currentDelivery?.folder_name || '').trim() ||
    String(currentDelivery?.gallery_code || '').trim() ||
    String(currentDelivery?.base_slug || '').trim();
  const password = String(currentDelivery?.password || '').trim();
  const shortCode = resolveDeliveryShortCode(currentDelivery);
  const shortUrl = buildShortUrl(shortCode);
  const adminOpenUrl = currentDelivery?.id ? `/api/admin-open-delivery?id=${encodeURIComponent(currentDelivery.id)}` : shortUrl;
  const shortDisplay = shortUrl.replace(/^https?:\/\//, '');

  const linkRows = Array.isArray(currentDelivery?.links) ? currentDelivery.links : [];
  const byService = new Map();
  for (const link of linkRows) {
    const service = String(link?.service || '').toLowerCase();
    const url = String(link?.original_url || '').trim();
    if (service && url && !byService.has(service)) byService.set(service, url);
  }
  const services = SERVICE_LABELS
    .filter(({ key }) => byService.has(key))
    .map((service) => ({ ...service, url: byService.get(service.key) }));

  useEffect(() => {
    const next = {};
    for (const { key } of SERVICE_LABELS) next[key] = byService.get(key) || '';
    next.folderName = String(currentDelivery?.folder_name || '').trim();
    next.eventDate = plainEventDate(currentDelivery?.event_date);
    next.clientName = String(currentDelivery?.client_name || '').trim();
    setLinkDraft(next);
    setMessageMode('delivery');
  }, [currentDelivery]);

  useEffect(() => {
    if (!currentDelivery?.id || isVendorDelivery) {
      setPrintMeta({ count: 0, limit: null, submittedAt: null });
      return undefined;
    }
    let active = true;
    fetch(`/api/print-photos?deliveryId=${encodeURIComponent(currentDelivery.id)}`, { credentials: 'same-origin' })
      .then((res) => res.json())
      .then((data) => {
        if (!active || !data?.ok) return;
        setPrintMeta({
          count: Array.isArray(data.photos) ? data.photos.length : 0,
          limit: data.printLimit ?? null,
          submittedAt: data.printSubmittedAt || null,
        });
      })
      .catch(() => {});
    return () => { active = false; };
  }, [currentDelivery?.id, isVendorDelivery]);

  const deliveryDone = !!currentDelivery?.delivery_done;
  const messageInput = {
    title,
    clientName,
    folderName: folder || 'TBA',
    eventDate: plainEventDate(currentDelivery?.event_date),
    link: shortUrl || '(link unavailable)',
    password,
    deliveryDone,
    useLastName,
    hasPrintSelection: printMeta.count > 0 && !printMeta.submittedAt,
    printLimit: printMeta.limit,
  };
  const linkedInvoice = useMemo(
    () => findLinkedClientInvoice(currentDelivery, invoices),
    [currentDelivery, invoices]
  );
  const invoiceBalance = useMemo(() => summarizeInvoiceBalance(linkedInvoice), [linkedInvoice]);
  const hasPaymentMessage = Boolean(
    invoiceBalance && invoiceBalance.status !== 'paid' && invoiceBalance.remainingBalance > 0
  );
  const activeMessageMode = hasPaymentMessage && messageMode === 'payment' ? 'payment' : 'delivery';
  const messageText = activeMessageMode === 'payment'
    ? buildPaymentMessage({
        title,
        clientName,
        link: shortUrl || '',
        password,
        useLastName,
        grandTotal: invoiceBalance.grandTotal,
        paidSoFar: invoiceBalance.paidSoFar,
        remainingBalance: invoiceBalance.remainingBalance,
      })
    : buildDeliveryMessage(messageInput);
  const hasAnyDetail = !!password || !!shortUrl || services.length > 0;

  const accessLogs = Array.isArray(currentDelivery?.stats?.logs) ? currentDelivery.stats.logs : [];
  const accessVisitors = useMemo(() => groupAccessLogsByVisitor(accessLogs), [accessLogs]);
  const { human: humanVisitors } = useMemo(() => partitionAccessVisitors(accessVisitors), [accessVisitors]);
  const accessStats = useMemo(() => summarizeAccessLogs(accessLogs, { excludeNoise: true }), [accessLogs]);
  const accessSummaryText = [
    pluralCount(humanVisitors.length, 'visitor'),
    pluralCount(accessStats.opens, 'open'),
    pluralCount(accessStats.clicks, 'click'),
    accessStats.lastActivity ? `Last activity ${accessStats.lastActivity}` : '',
  ].filter(Boolean).join(' · ');

  const flashTarget = (target) => {
    setFlash(target);
    setTimeout(() => setFlash((cur) => (cur === target ? '' : cur)), 700);
  };

  async function handleShortLinkClick() {
    if (!shortUrl) return;
    await copyToClipboard(shortUrl);
    flashTarget('short');
  }

  async function handlePasswordClick() {
    if (!password) return;
    await copyToClipboard(password);
    flashTarget('pass');
  }

  async function handleCopyMessage() {
    if (!messageText) return;
    await copyToClipboard(messageText);
    flashTarget('msg');
  }

  async function handleCopyFolder() {
    if (!folder) return;
    await copyToClipboard(folder);
    flashTarget('folder');
  }

  async function handleRefresh() {
    if (refreshing || !currentDelivery?.id) return;
    setRefreshing(true);
    setRepairStatus('Refreshing…');
    try {
      await onRefresh?.();
      setRepairStatus('Delivery refreshed.');
    } catch (error) {
      setRepairStatus(error?.message || 'Refresh failed.');
    } finally {
      setRefreshing(false);
    }
  }

  async function handleRepairDelivery(options = {}) {
    if (!currentDelivery?.id) return;
    const rotatePassword = Boolean(options.rotatePassword);
    const customPassword = typeof options.customPassword === 'string' ? options.customPassword.trim() : '';
    if (rotatePassword || customPassword) setRotatingPassword(true);
    else setRepairing(true);
    setRepairStatus('');
    try {
      const response = await fetch('/api/db-repair-delivery', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: currentDelivery.id,
          rotatePassword,
          ...(customPassword ? { customPassword } : {}),
        }),
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok || !json.ok) throw new Error(json.error || `Repair failed (${response.status}).`);
      const repaired = {
        ...currentDelivery,
        ...(json.delivery || {}),
        password: json.password || json.delivery?.password || currentDelivery.password || '',
        short_code: json.shortCode || json.delivery?.short_code || currentDelivery.short_code || '',
        short_url: json.shortUrl || json.delivery?.short_url || '',
        delivery_url: json.shortUrl || json.delivery?.delivery_url || '',
        generated_text_whatsapp: json.generatedText || json.delivery?.generated_text_whatsapp || currentDelivery.generated_text_whatsapp || '',
        generated_text_instagram: json.delivery?.generated_text_instagram || json.generatedText || currentDelivery.generated_text_instagram || '',
        needs_secure_repair: false,
      };
      setCurrentDelivery(repaired);
      if (customPassword) {
        setEditingPassword(false);
        setCustomPasswordValue('');
        setPasswordEditError('');
      }
      setRepairStatus(customPassword ? 'Custom password saved.' : (rotatePassword ? 'Password regenerated and hashed.' : 'Secure short link repaired.'));
      onRepaired?.(repaired);
    } catch (error) {
      setRepairStatus(error?.message || 'Repair failed.');
    } finally {
      setRepairing(false);
      setRotatingPassword(false);
    }
  }

  function startEditPassword() {
    setCustomPasswordValue(password);
    setPasswordEditError('');
    setEditingPassword(true);
  }

  function cancelEditPassword() {
    setEditingPassword(false);
    setCustomPasswordValue('');
    setPasswordEditError('');
  }

  function submitCustomPassword() {
    const value = String(customPasswordValue || '').trim();
    if (!value) {
      setPasswordEditError('Password cannot be empty.');
      return;
    }
    if (value.length > 72) {
      setPasswordEditError('Use 72 characters or fewer.');
      return;
    }
    setPasswordEditError('');
    handleRepairDelivery({ customPassword: value });
  }

  async function handleSaveLinks(event) {
    event.preventDefault();
    if (!currentDelivery?.id) return;
    setSavingLinks(true);
    setRepairStatus('');
    try {
      const trimmedFolder = normalizeFolderName(linkDraft.folderName);
      const draftEventDate = String(linkDraft.eventDate || '').trim();
      const trimmedVendorName = String(linkDraft.clientName || '').trim();
      const response = await fetch('/api/db-update-delivery', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: currentDelivery.id,
          folderName: trimmedFolder,
          eventDate: /^\d{4}-\d{2}-\d{2}$/.test(draftEventDate) ? draftEventDate : '',
          ...(isVendorDelivery && trimmedVendorName ? { clientName: trimmedVendorName } : {}),
          links: SERVICE_LABELS.map(({ key }) => ({
            service: key,
            originalUrl: linkDraft[key] || '',
            link_done: !!currentDelivery?.delivery_done,
          })),
        }),
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok || !json.ok) throw new Error(json.error || `Save failed (${response.status}).`);
      const updated = {
        ...currentDelivery,
        ...(json.delivery || {}),
        links: Array.isArray(json.delivery?.links) ? json.delivery.links : currentDelivery.links,
      };
      setCurrentDelivery(updated);
      setEditingLinks(false);
      setRepairStatus('Delivery links updated.');
      onRepaired?.(updated);
    } catch (error) {
      setRepairStatus(error?.message || 'Save failed.');
    } finally {
      setSavingLinks(false);
    }
  }

  async function handleDeleteLinks() {
    if (!currentDelivery?.id || deleting) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setConfirmDelete(false);
    setDeleting(true);
    setRepairStatus('');
    try {
      const response = await fetch('/api/db-delete', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: currentDelivery.id }),
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok || !json.ok) throw new Error(json.error || `Delete failed (${response.status}).`);
      onDeleted?.(currentDelivery);
    } catch (error) {
      setRepairStatus(error?.message || 'Delete failed.');
      setDeleting(false);
    }
  }

  async function handleDeleteVisitor(target) {
    const logIds = (target?.events || []).map((event) => event.id).filter(Boolean);
    if (!currentDelivery?.id || !logIds.length || deletingVisitor) return;
    setDeletingVisitor(true);
    setRepairStatus('');
    try {
      const response = await fetch('/api/db-clear-logs', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: currentDelivery.id, logIds }),
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok || !json.ok) throw new Error(json.error || `Delete failed (${response.status}).`);
      const removeSet = new Set(logIds);
      setCurrentDelivery((prev) => {
        const logs = Array.isArray(prev?.stats?.logs) ? prev.stats.logs : [];
        return { ...prev, stats: { ...(prev?.stats || {}), logs: logs.filter((log) => !removeSet.has(log.id)) } };
      });
    } catch (error) {
      setRepairStatus(error?.message || 'Delete failed.');
    } finally {
      setDeletingVisitor(false);
    }
  }

  async function handleToggleDone() {
    if (!currentDelivery?.id || markingDone) return;
    const nextDone = !currentDelivery.delivery_done;
    setMarkingDone(true);
    setRepairStatus('');
    try {
      const response = await fetch('/api/db-update-delivery', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: currentDelivery.id, deliveryDone: nextDone }),
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok || !json.ok) throw new Error(json.error || `Update failed (${response.status}).`);
      const updated = {
        ...currentDelivery,
        ...(json.delivery || {}),
        delivery_done: json.delivery?.delivery_done ?? nextDone,
        links: Array.isArray(json.delivery?.links) ? json.delivery.links : currentDelivery.links,
      };
      setCurrentDelivery(updated);
      setRepairStatus(updated.delivery_done ? 'Delivery marked done.' : 'Delivery reopened.');
      onRepaired?.(updated);
    } catch (error) {
      setRepairStatus(error?.message || 'Update failed.');
    } finally {
      setMarkingDone(false);
    }
  }

  return (
    <>
      <DeliveryHeader
        title={title}
        clientName={clientName}
        folder={folder}
        currentDelivery={currentDelivery}
        deliveryDone={deliveryDone}
        handleRefresh={handleRefresh}
        refreshing={refreshing}
        handleToggleDone={handleToggleDone}
        markingDone={markingDone}
        editingLinks={editingLinks}
        setEditingLinks={setEditingLinks}
        handleDeleteLinks={handleDeleteLinks}
        confirmDelete={confirmDelete}
        deleting={deleting}
        onClose={onClose}
      />
      {!hasAnyDetail ? (
        <p className="empty-state">No delivery details available.</p>
      ) : (
        <div className="dd-stack">
          <DeliveryLinkCards
            shortUrl={shortUrl}
            adminOpenUrl={adminOpenUrl}
            shortDisplay={shortDisplay}
            flash={flash}
            handleShortLinkClick={handleShortLinkClick}
            currentDelivery={currentDelivery}
            handleRepairDelivery={handleRepairDelivery}
            repairing={repairing}
            repairStatus={repairStatus}
            services={services}
            editingLinks={editingLinks}
            folderName={folder}
            isVendorDelivery={isVendorDelivery}
            onDriveSynced={(linkedDriveUrl) => {
              const cleanUrl = String(linkedDriveUrl || '').trim();
              const prevLinks = Array.isArray(currentDelivery?.links) ? currentDelivery.links : [];
              let nextLinks = prevLinks;
              if (cleanUrl) {
                const hasGd = prevLinks.some((l) => String(l?.service || '').toLowerCase() === 'gd');
                nextLinks = hasGd
                  ? prevLinks.map((l) => (
                    String(l?.service || '').toLowerCase() === 'gd'
                      ? { ...l, original_url: cleanUrl }
                      : l
                  ))
                  : [...prevLinks, { service: 'gd', original_url: cleanUrl }];
              }
              const next = { ...currentDelivery, links: nextLinks };
              setCurrentDelivery(next);
              onRepaired?.(next);
            }}
            passwordTools={(
              <DeliveryPasswordTools
                password={password}
                flash={flash}
                editingPassword={editingPassword}
                customPasswordValue={customPasswordValue}
                setCustomPasswordValue={setCustomPasswordValue}
                submitCustomPassword={submitCustomPassword}
                cancelEditPassword={cancelEditPassword}
                rotatingPassword={rotatingPassword}
                handlePasswordClick={handlePasswordClick}
                startEditPassword={startEditPassword}
                setConfirmRotatePassword={setConfirmRotatePassword}
                confirmRotatePassword={confirmRotatePassword}
                noButtonRef={noButtonRef}
                handleRepairDelivery={handleRepairDelivery}
                currentDelivery={currentDelivery}
                passwordEditError={passwordEditError}
              />
            )}
          />
          {editingLinks ? (
            <DeliveryLinkEditor
              linkDraft={linkDraft}
              setLinkDraft={setLinkDraft}
              savingLinks={savingLinks}
              repairStatus={repairStatus}
              handleSaveLinks={handleSaveLinks}
              setEditingLinks={setEditingLinks}
              isVendorDelivery={isVendorDelivery}
            />
          ) : null}
          {!isVendorDelivery && currentDelivery?.id ? (
            <>
              <DeliveryHighlightsSection
                deliveryId={currentDelivery.id}
                folderName={folder}
                driveUrl={byService.get('gd') || ''}
              />
              <DeliveryGuestShareSection
                delivery={currentDelivery}
                onUpdated={(patch) => {
                  const next = { ...currentDelivery, ...patch };
                  setCurrentDelivery(next);
                  onRepaired?.(next);
                }}
              />
              <DeliveryStorageSection
                deliveryId={currentDelivery.id}
              />
            </>
          ) : null}
          <DeliveryMessageBox
            useLastName={useLastName}
            setUseLastName={handleUseLastNameChange}
            messageMode={activeMessageMode}
            onMessageModeChange={setMessageMode}
            hasPaymentMessage={hasPaymentMessage}
            messageText={messageText}
            folderName={folder}
            flash={flash}
            handleCopyFolder={handleCopyFolder}
            handleCopyMessage={handleCopyMessage}
          />
          <DeliveryAccessLogs
            accessSummaryText={accessSummaryText}
            accessVisitors={accessVisitors}
            handleDeleteVisitor={handleDeleteVisitor}
          />
        </div>
      )}
    </>
  );
}
