import React from 'react';

const LABELS = {
  unpriced: { text: 'Unpriced', className: 'badge badge-gray' },
  needs_confirmation: { text: 'Needs confirmation', className: 'badge badge-yellow' },
  confirmed: { text: 'Confirmed', className: 'badge badge-green' },
};

export default function PriceStatusBadge({ status }) {
  const info = LABELS[status] || LABELS.unpriced;
  return <span className={info.className}>{info.text}</span>;
}
