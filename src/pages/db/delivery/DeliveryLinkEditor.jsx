import { DateTimeField } from '../../../components/ui/index.js';
import { SERVICE_LABELS } from './deliveryHelpers.js';
import { eventDateFromFolderName, normalizeFolderName, syncFolderNameWithEventDate } from '../../l/linkHelpers.js';

export function DeliveryLinkEditor({
  linkDraft,
  setLinkDraft,
  savingLinks,
  repairStatus,
  handleSaveLinks,
  setEditingLinks,
  isVendorDelivery = false,
}) {
  return (
            <form className="dd-link-editor" onSubmit={handleSaveLinks}>
              <p className="eyebrow">Edit Links</p>
              <div className="dd-link-fields">
                {isVendorDelivery ? (
                  <label key="clientName">
                    <span>Vendor Name</span>
                    <input
                      type="text"
                      value={linkDraft.clientName || ''}
                      onChange={(event) => setLinkDraft((draft) => ({ ...draft, clientName: event.target.value }))}
                      placeholder="Vendor name"
                    />
                  </label>
                ) : null}
                <label key="folderName">
                  <span>Folder Name</span>
                  <input
                    type="text"
                    value={linkDraft.folderName || ''}
                    onChange={(event) => {
                      const nextFolder = event.target.value;
                      const parsedDate = eventDateFromFolderName(nextFolder);
                      setLinkDraft((draft) => ({
                        ...draft,
                        folderName: nextFolder,
                        ...(parsedDate ? { eventDate: parsedDate } : {}),
                      }));
                    }}
                    onBlur={(event) => {
                      const next = normalizeFolderName(event.target.value);
                      const parsedDate = eventDateFromFolderName(next);
                      if (next !== (linkDraft.folderName || '') || (parsedDate && parsedDate !== (linkDraft.eventDate || ''))) {
                        setLinkDraft((draft) => ({
                          ...draft,
                          folderName: next,
                          ...(parsedDate ? { eventDate: parsedDate } : {}),
                        }));
                      }
                    }}
                    placeholder="e.g. 260524 Sahputra, Mr. ( Birthday )"
                  />
                </label>
                <label key="eventDate">
                  <span>Event Date</span>
                  <DateTimeField
                    value={linkDraft.eventDate || ''}
                    onChange={(value) => setLinkDraft((draft) => ({
                      ...draft,
                      eventDate: value,
                      folderName: value
                        ? syncFolderNameWithEventDate(draft.folderName, value)
                        : draft.folderName,
                    }))}
                    ariaLabel="Event date"
                  />
                </label>
                {SERVICE_LABELS.map(({ key, label }) => (
                  <div key={key} className="dd-link-field-row" style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <span style={{ color: 'var(--muted)', fontSize: '11px', fontWeight: 900 }}>{label}</span>
                    <input
                      type="url"
                      value={linkDraft[key] || ''}
                      onChange={(event) => setLinkDraft((draft) => ({ ...draft, [key]: event.target.value }))}
                      placeholder="https://..."
                    />
                  </div>
                ))}
              </div>
              <div className="dd-message-actions">
                <button type="submit" className="ghost-button compact" disabled={savingLinks}>
                  {savingLinks ? 'Saving...' : 'Save Links'}
                </button>
                <button type="button" className="ghost-button compact" onClick={() => setEditingLinks(false)}>
                  Cancel
                </button>
              </div>
              {repairStatus ? <span className="dd-card-hint">{repairStatus}</span> : null}
            </form>
  );
}
