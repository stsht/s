import { formatClientContact } from './clientContact.js';

function resolveContactLink(rawContact) {
  const value = String(rawContact || '').trim();
  if (!value) return null;
  if (value.startsWith('@')) {
    const handle = value.slice(1).replace(/[^a-zA-Z0-9._]/g, '');
    if (handle) return { href: `https://instagram.com/${handle}`, label: 'Instagram' };
  }
  if (/^https?:\/\//i.test(value)) {
    return { href: value, label: 'Open link' };
  }
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    return { href: `mailto:${value}`, label: 'Email' };
  }
  const digits = value.replace(/[^\d+]/g, '');
  const cleanDigits = digits.startsWith('+')
    ? digits.slice(1)
    : (digits.startsWith('0') ? `62${digits.slice(1)}` : digits);
  if (/^\d{9,15}$/.test(cleanDigits)) {
    return { href: `https://wa.me/${cleanDigits}`, label: 'WhatsApp' };
  }
  return null;
}

// Client contact/detail rows for the /db Clients detail view.
export function ClientDetailRows({ contact }) {
  const displayContact = formatClientContact(contact);
  if (!displayContact) return null;
  const link = resolveContactLink(displayContact);
  if (!link) return <span>{displayContact}</span>;
  return (
    <a
      className="client-contact-link"
      href={link.href}
      target="_blank"
      rel="noopener noreferrer"
      title={`Open in ${link.label}`}
      onClick={(event) => event.stopPropagation()}
    >
      {displayContact}
    </a>
  );
}
