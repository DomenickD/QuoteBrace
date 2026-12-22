import React,{useState,useEffect} from 'react';
import {request} from '../api';
import {money} from './InvoiceTools';

const base='/integrations/freshbooks';
const post=(path,data={})=>request(base+path,{method:'POST',body:JSON.stringify(data)});
export const getConnection=()=>request(base+'/status');
export function FreshBooksSettings(){
  const [c,set]=useState(null);
  const [notice,report]=useState({failed:'Connection failed. Check app settings and permissions.',cancelled:'Connection cancelled.'}[new URLSearchParams(location.search).get('freshbooks')]);
  const [busy,wait]=useState(false);
  const [account,setAccount]=useState(null);
  const selected=account ?? c?.account ?? '';
  async function run(task){
    wait(true);
    try {if(task) report(await task()); set(await getConnection()); setAccount(null);}
    catch(e){report(e.message);}
    finally{wait(false);}
  }
  useEffect(()=>{run();},[]);
  return <section><h2>FreshBooks</h2>
    {notice&&<p role="status">{notice}</p>}
    {c&&!c.enabled&&<p>Optional draft export is disabled. You can still issue invoices in QuoteBrace.</p>}
    {c?.enabled&&<fieldset disabled={busy}>
      <p>One-way draft export. Review and send in FreshBooks. Payments and edits stay in their original system.</p>
      <a href={'/api'+base+'/connect'}>{c.connected?'Reconnect':'Connect'} FreshBooks</a>
      {c.connected&&<>
        <label>FreshBooks business<select value={selected} onChange={e=>setAccount(e.target.value)}>
          <option value="">Choose business</option>
          {c.businesses.map(b=><option key={b.account} value={b.account}>{b.name} · {b.account}</option>)}
        </select></label>
        <label>Preferred invoicing system<select value={c.preferred?'fb':'qb'} onChange={e=>set({...c,preferred:e.target.value==='fb'})}>
          <option value="qb">QuoteBrace</option><option value="fb">FreshBooks</option></select></label>
        <div className="actions">
          <button disabled={!selected} onClick={()=>run(async()=>{await post('/business',{account:selected,preferred:c.preferred});return 'Saved. Review drafts under Invoices.';})}>Save connection</button>
          <button className="secondary" onClick={()=>run(async()=>(await post('/disconnect')).warning||'Disconnected.')}>Disconnect</button>
        </div>
        {c.account && selected===c.account && c.webhooks?.enabled && <PaymentWebhooks connection={c} run={run}/>}
      </>}
    </fieldset>}
  </section>;
}

function PaymentWebhooks({connection,run}) {
  const state=connection.webhooks.state;
  const action=(name,message)=>run(async()=>{
    const result=await post('/webhooks/'+name,{account:connection.account});
    return result.removed===false ? 'Stopped locally. Remove the payment subscription in FreshBooks.' : message;
  });
  return <div>
    <h3>Automatic payment updates</h3>
    <p>{state==='active' ? 'FreshBooks payment updates are active.' :
      state==='off' ? 'Get payment status updates for invoices exported to this business.' :
      'Verify the subscription after FreshBooks delivers its callback.'}</p>
    <div className="actions">
      {state==='off' ? <button onClick={()=>action('register','Subscription registered. Verify it to activate updates.')}>
        Enable payment updates</button> : <>
        {state!=='active' && <button onClick={()=>action('verify','Payment updates verified.')}>Verify payment updates</button>}
        <button className="secondary" onClick={()=>action('remove','Payment updates stopped.')}>Stop payment updates</button>
      </>}
    </div>
  </div>;
}

export function ExportPanel({invoice:i,connection:c,refresh}){
  const [review,set]=useState(null);
  const [selected,select]=useState('');
  const [error,report]=useState('');
  const [busy,wait]=useState(false);
  const s=i.integration;
  const business=c?.businesses?.find(b=>b.account===c.account);
  async function run(action){
    report('');wait(true);
    try{
      const result=await post('/'+i.id+'/'+action,{account:c.account,client:selected,create:selected==='new',
        revision:review?.revision,date:review?.date});
      if(action==='matches'){set(result);select('');}
      else {set(null);await refresh();}
    }catch(e){report(e.message);set(null);await refresh();}
    finally{wait(false);}
  }
  if(i.status!=='draft'||(!business&&!s))return null;
  return <fieldset disabled={busy} className="export">
    {s?<><strong>FreshBooks · {s.number} · {s.status}</strong>
      <p>Account {s.account} · {s.updated.slice(0,10)} {s.externalId&&'· ID '+s.externalId}</p>
      <p>{s.status==='exported'?'Total verified. Review the draft in FreshBooks before sending.':
        s.status==='review'?'Client, status or total differs. Review in FreshBooks before sending. Reported total '+(s.remoteTotal??'unknown'):
        'Awaiting confirmation. Check FreshBooks before taking further action.'}</p>
      {s.account===c?.account&&s.status!=='exported'&&<button onClick={()=>run('reconcile')}>Check export status</button>}
      {s.status==='exported'&&<>
        <button onClick={()=>run('sync-payments')}>Sync payment status</button>
        {s.fbSyncedAt&&<p>FreshBooks reports {money(s.fbPaidCents/100)} paid of{' '}
          {money((s.fbPaidCents+s.fbOutstandingCents)/100)} · {s.fbStatus} · Synced{' '}
          {s.fbSyncedAt.slice(0,16).replace('T',' ')}</p>}
      </>}
    </>:<>
      <p>Export a draft to {business.name} · {business.account}. No email will be sent.</p>
      {!review?<button className={c.preferred?'':'secondary'} onClick={()=>run('matches')}>Export to FreshBooks</button>:<>
        <strong>Review {review.number} · USD {review.total.toFixed(2)}</strong>
        <p>{review.customer.name} · {review.customer.email}<br/>{review.date} → {review.due}</p>
        <p style={{whiteSpace:'pre-line'}}>{review.notes}</p>
        {review.lines.map((l,n)=><p key={n}>{l.name} · {l.description} · {l.qty} × ${l.unit_cost.amount}</p>)}
        <p>{review.terms}</p>
        <label>Confirm client<select value={selected} onChange={e=>select(e.target.value)}>
          <option value="">Choose a client</option>
          {review.clients.map(x=><option key={x.id} value={x.id}>{x.saved?'Linked · ':''}{x.name} · {x.email} · #{x.id}</option>)}
          {!review.clients.length&&<option value="new">Create new client · {review.customer.email}</option>}
        </select></label>
        <p>Export locks this quote revision for issuance in FreshBooks.</p>
        <div className="actions"><button disabled={!selected} onClick={()=>run('export')}>Create FreshBooks draft</button>
          <button className="secondary" onClick={()=>set(null)}>Cancel</button></div>
      </>}
    </>}
    {error&&<p role="alert">{error}</p>}
  </fieldset>;
}
