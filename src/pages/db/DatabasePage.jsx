import { WorkspacePanels } from '../../components/WorkspacePanels.jsx';
import { DatabaseList } from './DatabaseList.jsx';
import { Segmented } from '../../components/ui/index.js';
import { DatabaseRightPanel } from './DatabaseRightPanel.jsx';
import { useDatabasePageState } from './useDatabasePageState.js';

export function DatabasePage() {
  const {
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
  } = useDatabasePageState();

  const tabs = [
    { value: 'clients', label: 'Clients' },
    { value: 'activity', label: 'Activity' },
    { value: 'inquiries', label: newInquiryCount > 0 ? `Inquiries (${newInquiryCount})` : 'Inquiries' },
    { value: 'invitations', label: pendingInvitationCount > 0 ? `Invites (${pendingInvitationCount})` : 'Invites' },
  ];

  const tabHeading = tab === 'invitations'
    ? 'Digital Invitations'
    : tab === 'inquiries'
    ? 'Booking Inquiries'
    : tab === 'activity'
      ? 'Recent Activity'
      : 'Choose A Client';

  const left = (
    <DatabaseList
      tab={tab}
      quickFilter={quickFilter}
      onQuickFilterChange={setQuickFilter}
      quickFilterCounts={quickFilterCounts}
      query={query}
      onQueryChange={setQuery}
      inquiryFilter={inquiryFilter}
      onInquiryFilterChange={setInquiryFilter}
      invitationFilter={invitationFilter}
      onInvitationFilterChange={setInvitationFilter}
      status={tab === 'invitations' ? invitationsStatus : (tab === 'inquiries' ? inquiriesStatus : status)}
      activeRows={activeRows}
      selected={selected}
      clientToneByRowId={clientToneByRowId}
      onSelectRow={(row) => {
        if (tab === 'invitations') {
          setSelected({ type: 'invitation', id: row.id, data: row });
          setMobileView('right');
          return;
        }
        if (tab === 'inquiries') {
          setSelected({ type: 'inquiry', id: row.id, data: row });
          setMobileView('right');
          return;
        }
        handleSelectRow(row);
      }}
      onDeleteRow={handleDeleteRow}
      onCreateClient={openNewClient}
    />
  );

  const right = (
    <DatabaseRightPanel
      status={tab === 'invitations' ? invitationsStatus : (tab === 'inquiries' ? inquiriesStatus : status)}
      invitationBusy={invitationBusy}
      onUpdateInvitationStatus={updateInvitationStatus}
      onDeleteInvitation={deleteInvitation}
      tabHeading={tabHeading}
      inquiryBusy={inquiryBusy}
      onSetInquiryStatus={updateInquiryStatus}
      onConvertInquiry={convertInquiryToClient}
      onDeleteInquiry={deleteInquiry}
      selected={selected}
      selectedClient={selectedClient}
      selectedDelivery={selectedDelivery}
      draft={draft}
      setDraft={setDraft}
      saveStatus={saveStatus}
      setSaveStatus={setSaveStatus}
      back={back}
      saveClient={saveClient}
      deleteClient={deleteClient}
      deleteRecord={deleteRecord}
      refetch={refetch}
      refresh={refresh}
      setSelected={setSelected}
      data={data}
      invoices={invoices}
    />
  );

  return (
    <WorkspacePanels
      active="/db/"
      showNav={false}
      pills={
        <div className="db-pills-row">
          <Segmented
            value={tab}
            onChange={(next) => {
              refetch();
              refetchInquiries();
              refetchInvitations();
              if (next !== tab) {
                setTab(next);
                setSelected(null);
                setMobileView('left');
              }
            }}
            options={tabs}
            ariaLabel="Database section"
          />
          <a
            className="db-cull-shortcut"
            href="/edit/"
            target="_blank"
            rel="noopener noreferrer"
            title="Open Photo Editor & Culling Studio"
          >
            Edit
          </a>
        </div>
      }
      left={left}
      right={right}
      mobileView={mobileView}
      onMobileViewChange={(view) => {
        if (view === 'left') setSelected(null);
        setMobileView(view);
      }}
      mobileTabs={{ left: 'List', right: 'Detail' }}
    />
  );
}
