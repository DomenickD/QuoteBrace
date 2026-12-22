import React, { useEffect, useState } from 'react';
import {GmailDraft} from './Gmail';
import {getConnection} from './FreshBooks';
import { api } from '../api.js';
import { buildInvoiceEmail, mailtoHref, sharePdf, buildEmlBlob } from '../email.js';

const money = n => n == null ? '—' : n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const pdfUrl = (quoteId, invoiceId) => `/api/quotes/${quoteId}/invoices/${invoiceId}/pdf`;

async function fetchPdfBytes(quoteId, invoiceId) {
  const res = await fetch(pdfUrl(quoteId, invoiceId), { credentials: 'include' });
  if (!res.ok) throw new Error('Could not load the PDF.');
  return res.arrayBuffer();
}

// Each card runs its own saves locally rather than through the page-wide
// busy/disable mechanism. Autosaving one field on blur must never disable (and
// so discard mid-type input in) a sibling field the user tabs into next.
export function InvoiceCard({ quoteId, invoice, refresh, dashboard=false, preferred=false }) {
  const [draft, setDraft] = useState(invoice);
  useEffect(() => setDraft(invoice), [invoice]);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const pending=React.useRef(Promise.resolve());
  const canEdit = draft.status === 'draft' && !draft.legacy && !invoice.integration;
  function persist(value) {
    const {tax,paid,terms,dueDate}=value;
    const task=pending.current.then(()=>api.updateInvoiceDraft(quoteId,invoice.id,{tax,paid,terms,dueDate}));
    pending.current=task.catch(()=>{});
    return task;
  }
  const filename = (draft.invoiceNumber || 'draft-invoice').replace(/[^a-zA-Z0-9.-]/g, '_') + '.pdf';
  const email = buildInvoiceEmail({ businessProfile: draft.businessProfile, invoice: draft });

  async function act(task) {
    setError('');
    try { await task(); } catch (e) { setError(e.message); }
  }

  // Merge back only the server-computed field (balance) rather than replacing
  // the whole draft, so a slow response here can't clobber a newer edit the
  // user already made to a different field while this request was in flight.
  function save(patch) {
    const merged = { ...draft, ...patch };
    setDraft(merged);
    act(async () => {
      const updated = await persist(merged);
      setDraft(prev => ({ ...prev, balance: updated.balance, totalAmount:updated.totalAmount }));
    });
  }

  function issue() {
    if (!window.confirm((preferred?'FreshBooks is preferred. Issue here instead? ':'')+'Issue this invoice? It gets a permanent invoice number and can no longer be edited.')) return;
    act(async () => {
      // Flush whatever is in the fields right now first - a blur-triggered save
      // from a moment ago may still be in flight, and issuing must never use a
      // stale tax/paid/terms snapshot from the database.
      await persist(draft);
      await api.issueInvoice(quoteId, invoice.id);
      await refresh();
    });
  }

  function remove() {
    if (!window.confirm('Delete this draft invoice?')) return;
    act(async () => { await api.deleteInvoiceDraft(quoteId, invoice.id); await refresh(); });
  }

  function downloadEml() {
    act(async () => {
      const buffer = await fetchPdfBytes(quoteId, invoice.id);
      const blob = buildEmlBlob({ to: draft.customer?.email, subject: email.subject, body: email.body, attachmentName: filename, attachmentBytes: buffer });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename.replace(/\.pdf$/, '') + '.eml';
      a.click();
      URL.revokeObjectURL(a.href);
    });
  }

  function share() {
    act(async () => {
      const buffer = await fetchPdfBytes(quoteId, invoice.id);
      const file = new File([buffer], filename, { type: 'application/pdf' });
      const shared = await sharePdf({ file, title: email.subject, text: email.body });
      setStatus(shared ? '' : 'Sharing is not supported on this device. Use Download PDF instead.');
    });
  }

  return <article className="entry" style={{ display: 'block' }}>
    <div className="row">
      <strong>{draft.invoiceNumber ? 'Invoice ' + draft.invoiceNumber : 'Draft invoice'}{draft.legacy ? ' · Legacy' : ''}</strong>
      <span>{draft.status}</span>
    </div>
    {error && <p className="error-text">{error}</p>}
    <p>{draft.customer?.name} · {draft.jobType}</p>
    <div className="grid">
      <label>Tax ($)<input type="number" min="0" step="0.01" value={draft.tax ?? 0} disabled={!canEdit}
        onChange={e => setDraft({ ...draft, tax: Number(e.target.value) })} onBlur={() => canEdit && save({ tax: draft.tax })} /></label>
      <label>Already paid ($)<input type="number" min="0" step="0.01" value={draft.paid ?? 0} disabled={!canEdit}
        onChange={e => setDraft({ ...draft, paid: Number(e.target.value) })} onBlur={() => canEdit && save({ paid: draft.paid })} /></label>
    </div>
    <label>Due date<input type="date" value={draft.dueDate||''} disabled={!canEdit}
      onChange={e=>setDraft({...draft,dueDate:e.target.value})} onBlur={()=>canEdit&&save({dueDate:draft.dueDate})}/></label>
    <label>Payment terms and contact details<textarea maxLength={500} value={draft.terms || ''} disabled={!canEdit}
      onChange={e => setDraft({ ...draft, terms: e.target.value })} onBlur={() => canEdit && save({ terms: draft.terms })} /></label>
    {invoice.integration&&!dashboard&&<p>FreshBooks · {invoice.integration.status} · See Invoices for details.</p>}
    {canEdit&&preferred&&<p>FreshBooks preferred. Export from Invoices before issuing here.</p>}
    <h2>Balance due {money(draft.balance)}</h2>
    <div className="actions">
      {canEdit&&dashboard&&<button onClick={()=>act(async()=>{await persist(draft);await refresh();})}>Save draft changes</button>}
      {canEdit && <button className={preferred?'secondary':''} onClick={issue}>Issue invoice</button>}
      {canEdit && <button type="button" className="link danger" onClick={remove}>Delete draft</button>}
      <a className="secondary" href={pdfUrl(quoteId, invoice.id)} download={filename}>Download PDF</a>
      <a className="secondary" href={pdfUrl(quoteId, invoice.id)} target="_blank" rel="noreferrer">Print</a>
      {draft.status!=='void'&&<>
      <a className="secondary" href={mailtoHref({ to: draft.customer?.email, subject: email.subject, body: email.body })}>Open email draft</a>
      <button type="button" className="secondary" onClick={downloadEml}>Download .eml</button>
      <button type="button" className="secondary" onClick={share}>Share invoice</button></>}
    </div>
    {draft.status!=='void'&&<p>Mailto links can't carry an attachment - remember to attach {filename}, or use Download .eml / Share invoice instead.</p>}
    <GmailDraft quoteId={quoteId} invoice={draft} email={email} filename={filename}/>
    {status && <p role="status">{status}</p>}
  </article>;
}

export default function InvoiceEditor({ quoteId, version, revision, run }) {
  const [preferred,prefer]=useState(false);
  const [list, setList] = useState(null);

  async function load() { setList(await api.listInvoices(quoteId)); }
  useEffect(() => {
    run(async()=>{
      await load();
      getConnection().then(c=>prefer(c.preferred)).catch(()=>{});
    });
  }, [quoteId]);

  const open = (list || []).find(i => i.quoteRevision===revision && i.status!=='void');

  function createDraft() {
    run(async () => { await api.createInvoiceDraft(quoteId, version); await load(); });
  }

  if (list === null) return null;
  return <section>
    <h2>Invoices</h2>
    {!open && <button onClick={createDraft}>Create invoice draft</button>}
    {!list.length && <p>No invoices yet.</p>}
    {list.map(i => <InvoiceCard key={i.id} quoteId={quoteId} invoice={i} preferred={preferred} refresh={load} />)}
  </section>;
}
