import React, { useState } from 'react';
import { mailtoHref } from '../email';

export const money = amount => Number(amount).toLocaleString('en-US', {style:'currency', currency:'USD'});
const cents = amount => Math.round(amount * 100);
const total = (rows, amount) => money(rows.reduce((sum, row) => sum + amount(row), 0) / 100);

export function paymentHistory(list, events) {
  const issued = list.filter(invoice => invoice.status === 'issued');
  const byId = new Map(issued.map(invoice => [invoice.id, invoice]));
  const payments = [];
  for (const invoice of issued) {
    if (invoice.deposit > 0) {
      payments.push({invoice, date:invoice.issuedAt.slice(0,10), method:'At issue', cents:cents(invoice.deposit)});
    }
  }
  for (const event of events) {
    const invoice = byId.get(event.invoice);
    if (invoice) payments.push({...event, invoice});
  }
  return payments.sort((a,b) => b.date.localeCompare(a.date));
}

export function received(payments) {
  return total(payments, payment => payment.cents);
}

export function InvoiceReport({list, payments, today}) {
  const [from, setFrom] = useState(today.slice(0,7)+'-01');
  const [to, setTo] = useState(today);
  const valid = from && to && from <= to;
  const inRange = date => date >= from && date <= to;
  const issued = list.filter(invoice => invoice.status === 'issued' && inRange(invoice.issuedAt?.slice(0,10)));
  const collected = payments.filter(payment => inRange(payment.date));

  return <details className="invoice-tools">
    <summary>Invoice report</summary>
    <div className="grid">
      <label>From<input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label>
      <label>Through<input type="date" value={to} onChange={e=>setTo(e.target.value)}/></label>
    </div>
    {!valid ? <p role="alert">Choose both dates with the start on or before the end.</p> : <>
      <p>Both dates included (UTC). Payments include amounts collected on older invoices.</p>
      <div className="report-totals">
        <div>Invoiced<strong>{total(issued, i=>cents(i.totalAmount))}</strong></div>
        <div>Payments received<strong>{received(collected)}</strong></div>
        <div>Still due on these invoices<strong>{total(issued, i=>cents(i.balance))}</strong></div>
      </div>
      <h3>Invoices issued · {issued.length}</h3>
      {issued.map(i=><div className="review-item" key={i.quoteId+i.id}>
        <span>{i.issuedAt.slice(0,10)} · {i.invoiceNumber} · {i.customer.name}</span>
        <span>{money(i.totalAmount)} · {money(i.balance)} still due</span>
      </div>)}
      <h3>Payments received · {collected.length}</h3>
      {collected.map(({invoice,date,method,cents:amount,id})=>
        <div className="review-item" key={invoice.quoteId+invoice.id+(id||'deposit')}>
          <span>{date} · {invoice.invoiceNumber} · {invoice.customer.name}</span>
          <span>{method} · {money(amount/100)}</span>
        </div>)}
    </>}
  </details>;
}

function ReminderEditor({invoice, late, expanded}) {
  const {customer, invoiceNumber, balance, jobType, dueDate, terms, businessProfile} = invoice;
  const [to, setTo] = useState(customer.email || '');
  const [subject, setSubject] = useState((late ? 'Overdue invoice ' : 'Payment reminder · ')+invoiceNumber);
  const [body, setBody] = useState([
    'Hi '+customer.name+',',
    `A quick reminder that ${money(balance)} remains on invoice ${invoiceNumber} for ${jobType}.`+
      (dueDate ? ` Payment ${late?'was':'is'} due on ${dueDate}.` : ''),
    terms,
    'Thank you,\n'+(businessProfile?.businessName || '')
  ].filter(Boolean).join('\n\n'));
  if (!expanded) return null;
  const valid = /^[^\s@,;<>?&#]+@[^\s@,;<>?&#]+\.[^\s@,;<>?&#]+$/.test(to.trim());

  return <div className="reminder-editor">
    <label>Reminder recipient<input type="email" value={to} onChange={e=>setTo(e.target.value)}/></label>
    <label>Reminder subject<input value={subject} onChange={e=>setSubject(e.target.value)}/></label>
    <label>Reminder message<textarea rows={8} value={body} onChange={e=>setBody(e.target.value)}/></label>
    {!valid ? <p>Enter one email address to open the draft.</p> :
      subject.trim() && body.trim() ? <a href={mailtoHref({to:to.trim(),subject,body})}>Open reminder in email</a> :
      <p>Enter a subject and message.</p>}
  </div>;
}

export function Reminder({invoice, late=false}) {
  const [expanded, setExpanded] = useState(false);
  return <div className="reminder">
    <button type="button" className="link" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
      {late ? `${invoice.customer.name} · ${invoice.invoiceNumber} · ${money(invoice.balance)} · Due ${invoice.dueDate}` :
        'Draft payment reminder'}
    </button>
    <ReminderEditor key={invoice.balance} invoice={invoice} late={late} expanded={expanded}/>
  </div>;
}

export function OverdueReminders({invoices}) {
  const sorted = [...invoices].sort((a,b)=>a.dueDate.localeCompare(b.dueDate));
  return <details className="invoice-tools">
    <summary>Overdue reminders · {sorted.length}</summary>
    {sorted.length ? <p>Choose a draft to review before sending it in your email app.</p> :
      <p>No overdue invoices.</p>}
    {sorted.map(invoice=><Reminder key={invoice.quoteId+invoice.id} invoice={invoice} late/>)}
  </details>;
}
