export const INQUIRY_STATUS_OPTIONS = [
  { id: 'all', label: 'All' },
  { id: 'new', label: 'New' },
  { id: 'replied', label: 'Replied' },
  { id: 'converted', label: 'Converted' },
  { id: 'spam', label: 'Spam' },
];

export const INQUIRY_STATUS_LABELS = {
  new: 'New',
  replied: 'Replied',
  converted: 'Converted',
  spam: 'Spam',
};

export function buildInquiryContactLink(inquiry = {}) {
  const channel = String(inquiry.contact_channel || '').trim().toLowerCase();
  const value = String(inquiry.contact_value || '').trim();
  if (!value) return { channel: '', display: '', url: '', label: 'Open' };

  if (channel === 'instagram') {
    const handle = value.replace(/^@+/, '').toLowerCase();
    return {
      channel: 'instagram',
      display: `@${handle}`,
      url: `https://instagram.com/${encodeURIComponent(handle)}`,
      label: 'Open Instagram',
    };
  }

  const digits = value.replace(/[^\d]/g, '');
  const prefill = [
    `Hi ${inquiry.name || 'there'}!`,
    inquiry.occasion ? `Thanks for reaching out to StarShots about your ${inquiry.occasion}.` : 'Thanks for reaching out to StarShots.',
  ].join(' ');
  return {
    channel: 'whatsapp',
    display: digits ? `+${digits}` : value,
    url: digits ? `https://wa.me/${digits}?text=${encodeURIComponent(prefill)}` : '',
    label: 'Chat on WhatsApp',
  };
}

export function formatInquiryTimestamp(iso = '') {
  const raw = String(iso || '').trim();
  if (!raw) return '';
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'Asia/Jakarta',
    }).format(date);
  } catch {
    return raw.slice(0, 16).replace('T', ' ');
  }
}

export function countNewInquiries(inquiries = []) {
  return (Array.isArray(inquiries) ? inquiries : []).filter(
    (item) => String(item?.status || 'new').toLowerCase() === 'new'
  ).length;
}

export function filterInquiries(inquiries = [], { filter = 'all', query = '' } = {}) {
  const activeFilter = String(filter || 'all').toLowerCase();
  const q = String(query || '').trim().toLowerCase();

  return (Array.isArray(inquiries) ? inquiries : []).filter((item) => {
    const status = String(item?.status || 'new').toLowerCase();
    if (activeFilter === 'all') {
      if (status === 'spam') return false;
    } else if (status !== activeFilter) {
      return false;
    }

    if (!q) return true;
    const hay = [
      item?.name,
      item?.occasion,
      item?.event_date,
      item?.contact_value,
      item?.contact_channel,
      item?.notes,
    ].map((v) => String(v || '').toLowerCase()).join(' ');
    return hay.includes(q);
  });
}
