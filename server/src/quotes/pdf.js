const PDFDocument = require('pdfkit');

const money = n => '$' + Number(n ?? 0).toFixed(2);

function drawWatermark(doc) {
  doc.save();
  doc.opacity(0.15).fontSize(80).fillColor('#ff0000')
    .rotate(-45, { origin: [doc.page.width / 2, doc.page.height / 2] })
    .text('DRAFT', 0, doc.page.height / 2 - 40, { align: 'center', width: doc.page.width });
  doc.restore();
}

function drawHeader(doc, invoice) {
  const profile = invoice.businessProfile || {};
  doc.fontSize(18).fillColor('#000').text(profile.businessName || 'Business name not set', 50, 50);
  doc.fontSize(9).fillColor('#444');
  if (profile.address) doc.text(profile.address);
  if (profile.phone) doc.text(profile.phone);
  if (profile.email) doc.text(profile.email);
  doc.fontSize(20).fillColor('#000').text(invoice.status==='void' ? 'VOID' : invoice.invoiceNumber ? 'INVOICE' : 'DRAFT INVOICE', 350, 50, { align: 'right', width: 200 });
  doc.fontSize(10).text(invoice.invoiceNumber || 'Not yet issued', { align: 'right', width: 200 });
  if(invoice.issuedAt) doc.text('Issued '+invoice.issuedAt.slice(0,10),{align:'right',width:200});
  if(invoice.dueDate) doc.text('Due '+invoice.dueDate,{align:'right',width:200});
  doc.y = 140;
}

// Renders a single invoice to a PDF readable stream. Input is the customer-safe
// invoice document only - crew pay, costs and margin never reach this module.
function renderInvoicePdf(invoice) {
  const doc = new PDFDocument({ margin: 50, bufferPages: true, size: 'LETTER' });
  const draft = invoice.status === 'draft';

  function pageFurniture() {
    drawHeader(doc, invoice);
    if (draft) drawWatermark(doc);
  }
  pageFurniture();
  doc.on('pageAdded', pageFurniture);

  doc.fontSize(9).fillColor('#444').text('Bill to', 50, doc.y);
  doc.fontSize(12).fillColor('#000').text(invoice.customer?.name || '');
  doc.fontSize(10).fillColor('#000').text(invoice.customer?.billingAddress || invoice.customer?.address || '');
  if(invoice.customer?.billingAddress && invoice.customer.address) doc.text('Job site: '+invoice.customer.address);
  const contact = [invoice.customer?.email, invoice.customer?.phone].filter(Boolean).join(' · ');
  if (contact) doc.text(contact);

  doc.moveDown();
  doc.fontSize(12).text(invoice.jobType || '');
  if (invoice.dimensions) doc.fontSize(10).fillColor('#444').text(invoice.dimensions);

  doc.moveDown();
  const tableTop = doc.y;
  doc.fontSize(10).fillColor('#000');
  doc.text('Description', 50, tableTop, { width: 300 });
  doc.text('Qty', 360, tableTop, { width: 60, align: 'right' });
  doc.text('Amount', 440, tableTop, { width: 100, align: 'right' });
  doc.moveTo(50, tableTop + 15).lineTo(540, tableTop + 15).stroke();
  let y = tableTop + 20;
  for (const line of invoice.scopeSummary || []) {
    if (y > 680) { doc.addPage(); y = doc.y; }
    doc.fontSize(10).text(line.name, 50, y, { width: 300 });
    doc.text(`${line.quantityNeeded ?? ''} ${line.unit ?? ''}`.trim(), 360, y, { width: 60, align: 'right' });
    doc.text(money(line.amount), 440, y, { width: 100, align: 'right' });
    y += 18;
  }
  doc.moveTo(50, y + 4).lineTo(540, y + 4).stroke();
  y += 14;

  function totalsLine(label, value, big) {
    doc.fontSize(big ? 12 : 10).text(label, 360, y, { width: 100, align: 'right' });
    doc.text(value, 440, y, { width: 100, align: 'right' });
    y += big ? 20 : 16;
  }
  totalsLine('Subtotal', money(invoice.total));
  if (invoice.tax) totalsLine('Tax', money(invoice.tax));
  if (invoice.paid) totalsLine('Paid', '-' + money(invoice.paid));
  totalsLine('BALANCE DUE', money(invoice.balance), true);
  y += 16;

  if (invoice.terms) {
    doc.fontSize(9).fillColor('#444').text('Payment Instructions', 50, y);
    doc.fontSize(9).fillColor('#000').text(invoice.terms, 50, y + 12, { width: 490 });
  }

  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    doc.fontSize(8).fillColor('#888').text(`Page ${i + 1} of ${range.count}`, 50, 728, { width: 490, align: 'center' });
  }

  doc.end();
  return doc;
}

module.exports = { renderInvoicePdf };
