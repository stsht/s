import React from 'react';

export const FilmstripThumb = React.memo(function FilmstripThumb({
  id,
  name,
  thumbUrl,
  flag,
  edited,
  isActive,
  isSelected,
  onSelect,
}) {
  return (
    <button
      type="button"
      data-photo-id={id}
      className={`edit-thumb ${isActive ? 'is-active' : ''} ${isSelected ? 'is-selected' : ''} ${flag === 'rejected' ? 'is-rejected' : ''}`}
      onClick={(e) => {
        e.currentTarget.blur();
        onSelect(id, e);
      }}
      title={name}
    >
      {thumbUrl ? <img src={thumbUrl} alt={name} loading="lazy" /> : null}
      {flag === 'picked' ? <span className="edit-strip-flag is-picked" /> : null}
      {flag === 'rejected' ? <span className="edit-strip-flag is-rejected" /> : null}
      {edited ? <span className="edit-thumb-dot" title="Edited" /> : null}
    </button>
  );
});
