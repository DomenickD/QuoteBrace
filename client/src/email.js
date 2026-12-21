// Deterministic invoice email templating + desktop/mobile send-paths.
// Never sends anything itself - every path here only opens a draft/share sheet
// that the contractor must explicitly confirm or send from.

export function buildInvoiceEmail({ businessProfile = {}, invoice }) {
  const customerFirstName = (invoice.customer?.name || '').trim().split(/\s+/)[0] || 'there';
  const subject = `Invoice ${invoice.invoiceNumber || 'Draft'} — ${businessProfile.businessName || ''}`.trim();
  const lines = [
    `Hi ${customerFirstName},`,
    '',
    `Thank you for choosing ${businessProfile.businessName || 'us'}.`,
    '',
    `I've attached your invoice for ${invoice.jobType || 'the completed work'}` +
      (invoice.customer?.address ? ` at ${invoice.customer.address}` : '') + '.',
    '',
    invoice.invoiceNumber ? `Invoice number: ${invoice.invoiceNumber}` : null,
    `Invoice total: $${Number(invoice.totalAmount ?? invoice.total ?? 0).toFixed(2)}`,
    invoice.paid ? `Amount paid: $${Number(invoice.paid).toFixed(2)}` : null,
    `Balance due: $${Number(invoice.balance ?? 0).toFixed(2)}`,
    '',
    invoice.dueDate ? 'Due: '+invoice.dueDate : null,
    invoice.terms || businessProfile.defaultTerms || null,
    businessProfile.defaultTerms ? '' : null,
    'If you have any questions about the invoice or the work completed, please feel free to reach out.',
    '',
    'Thank you again for your business!',
    '',
    businessProfile.businessName || null,
    businessProfile.phone || null,
    businessProfile.email || null,
  ].filter(line => line !== null);
  return { subject, body: lines.join('\n') };
}

export function mailtoHref({ to, subject, body }) {
  return `mailto:${encodeURIComponent(to || '')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export async function sharePdf({ file, title, text }) {
  if (navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file], title, text });
    return true;
  }
  return false;
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

// Builds a minimal RFC822 message/rfc822 blob with the PDF embedded as a real
// attachment - the fix for mailto's inability to carry an attachment at all.
export function buildEmlBlob({ to, subject, body, attachmentName, attachmentBytes }) {
  const boundary = 'qb_' + Math.random().toString(36).slice(2);
  const base64 = arrayBufferToBase64(attachmentBytes).replace(/(.{76})/g, '$1\r\n');
  const lines = [
    `To: ${to || ''}`,
    `Subject: ${subject}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="utf-8"',
    'Content-Transfer-Encoding: 7bit',
    '',
    body,
    '',
    `--${boundary}`,
    `Content-Type: application/pdf; name="${attachmentName}"`,
    'Content-Transfer-Encoding: base64',
    `Content-Disposition: attachment; filename="${attachmentName}"`,
    '',
    base64,
    '',
    `--${boundary}--`,
    '',
  ];
  return new Blob([lines.join('\r\n')], { type: 'message/rfc822' });
}
