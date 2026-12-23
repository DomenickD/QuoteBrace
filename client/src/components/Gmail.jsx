import React, {createContext, useContext, useEffect, useRef, useState} from 'react';
import {request} from '../api';

const base = '/integrations/gmail';
const post = (path, data={}) => request(base+path,{method:'POST',body:JSON.stringify(data)});
const GmailContext = createContext(null);

export function GmailProvider({children}) {
  const [status,setStatus] = useState(null);
  const [unavailable,setUnavailable] = useState(false);
  useEffect(()=>{
    let active = true;
    request(base+'/status').then(value=>{
      if (active) setStatus(value);
    }).catch(()=>{
      if (active) setUnavailable(true);
    });
    return ()=>{active=false;};
  },[]);
  return <GmailContext.Provider value={{status,setStatus,unavailable}}>{children}</GmailContext.Provider>;
}

export function GmailSettings() {
  const {status,setStatus,unavailable} = useContext(GmailContext);
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState(()=>{
    const result = new URLSearchParams(location.search).get('gmail');
    return {
      connected:'Gmail connected.',
      cancelled:'Gmail connection cancelled.',
      failed:'Gmail could not connect. Check your Google account and permissions, then try again.'
    }[result] || '';
  });

  useEffect(()=>{
    const url = new URL(location.href);
    if (url.searchParams.has('gmail')) {
      url.searchParams.delete('gmail');
      history.replaceState(history.state,'',url);
    }
  },[]);

  async function connect() {
    setBusy(true);
    try {
      const {url} = await post('/connect');
      location.assign(url);
    } catch(error) {
      setNotice(error.message);
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    try {
      const {revoked} = await post('/disconnect');
      setStatus({...status,email:null});
      setNotice(revoked ? 'Gmail disconnected.' :
        'Gmail disconnected here. To remove access from Google, open your Google Account settings.');
    } catch(error) {
      setNotice(error.message);
    } finally {
      setBusy(false);
    }
  }

  return <section id="gmail-settings" aria-labelledby="gmail-heading">
    <h2 id="gmail-heading">Gmail invoice drafts</h2>
    {notice && <p role="status">{notice}</p>}
    {unavailable && <p>Gmail settings are unavailable. Reload to try again.</p>}
    {status && !status.enabled && <p>Gmail draft creation is disabled.</p>}
    {status?.enabled && <>
      <p>Connect your mailbox to create invoice drafts with the PDF attached. Open Gmail to review and send them.</p>
      {status.email && <p>Connected to {status.email}</p>}
      <details className="integration-guide" open={!status.email}>
        <summary>How to connect Gmail and make a draft</summary>
        <ol>
          <li>Choose <strong>{status.email ? 'Reconnect Gmail' : 'Connect Gmail'}</strong> and select the Google account you use for work.</li>
          <li>Review the QuoteBrace request on Google. Allow <strong>Manage drafts and send emails</strong> to create drafts in Gmail. You choose when to send them from Gmail.</li>
          <li>Back here, check that your work email is displayed.</li>
          <li>Open an issued invoice under <strong>Invoices</strong>, choose <strong>Create Gmail draft</strong>, review the details, then choose <strong>Save draft to Gmail</strong>. Open Gmail Drafts to check the attached PDF.</li>
        </ol>
        {status.testing && <p>Google Testing mode requires an approved test address and expires access after seven days.
          If Google blocks your address, ask your QuoteBrace administrator to add it as a test user.
          If access expires, choose <strong>Reconnect Gmail</strong>.</p>}
      </details>
      <div className="actions">
        <button type="button" disabled={busy} onClick={connect}>{status.email ? 'Reconnect Gmail' : 'Connect Gmail'}</button>
        {status.email && <button type="button" className="secondary" disabled={busy} onClick={disconnect}>Disconnect Gmail</button>}
      </div>
    </>}
  </section>;
}

export function GmailDraft({quoteId,invoice,email,filename}) {
  const {status} = useContext(GmailContext);
  if (!status?.email || invoice.status!=='issued') return null;
  return <GmailDraftEditor key={status.email} quoteId={quoteId} invoice={invoice}
    email={email} filename={filename} mailbox={status.email}/>;
}

function GmailDraftEditor({quoteId,invoice,email,filename,mailbox}) {
  const [open,setOpen] = useState(false);
  const [to,setTo] = useState('');
  const [subject,setSubject] = useState('');
  const [body,setBody] = useState('');
  const [status,setStatus] = useState('');
  const [created,setCreated] = useState(false);
  const [busy,setBusy] = useState(false);
  const sending = useRef(false);

  function review() {
    setTo(invoice.customer?.email || '');
    setSubject(email.subject);
    setBody(email.body);
    setStatus('');
    setOpen(true);
  }

  async function submit(event) {
    event.preventDefault();
    if (sending.current || created) return;
    sending.current = true;
    setBusy(true);
    setStatus('');
    try {
      await request('/quotes/'+encodeURIComponent(quoteId)+'/invoices/'+encodeURIComponent(invoice.id)+'/gmail-draft',{
        method:'POST',body:JSON.stringify({to:to.trim(),subject,body,mailbox})
      });
      setCreated(true);
    } catch(error) {
      setStatus(error.message);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  if (created) return <div>
    <p role="status">Draft created in {mailbox} with {filename} attached.</p>
    <a href={"https://mail.google.com/mail/?authuser="+encodeURIComponent(mailbox)+"#drafts"} target="_blank" rel="noreferrer">Open Gmail Drafts</a>
  </div>;
  if (!open) return <button type="button" className="secondary" onClick={review}>Create Gmail draft</button>;
  return <form onSubmit={submit} aria-label="Gmail invoice draft">
    <fieldset disabled={busy}>
      <p>Draft mailbox · {mailbox}<br/>Attachment · {filename}</p>
      <label>Gmail draft recipient<input type="email" value={to} required maxLength={254} onChange={e=>setTo(e.target.value)}/></label>
      <label>Gmail draft subject<input value={subject} required maxLength={250} onChange={e=>setSubject(e.target.value)}/></label>
      <label>Gmail draft message<textarea rows={8} value={body} required maxLength={12000} onChange={e=>setBody(e.target.value)}/></label>
      <div className="actions">
        <button type="submit">{busy?'Creating…':'Save draft to Gmail'}</button>
        <button type="button" className="secondary" onClick={()=>setOpen(false)}>Cancel Gmail draft</button>
      </div>
      {status && <p role="alert">{status}</p>}
    </fieldset>
  </form>;
}
