import React,{useEffect,useState} from 'react';
import {request} from '../api';
import {InvoiceReport, OverdueReminders, Reminder, money, paymentHistory, received} from '../components/InvoiceTools';
import {InvoiceCard} from '../components/InvoiceEditor';
import {ExportPanel,getConnection} from '../components/FreshBooks';

const today=()=>new Date().toISOString().slice(0,10);
const post=(path,data={})=>request('/billing/'+path,{method:'POST',body:JSON.stringify(data)});
const normalized=s=>s?.trim().toLowerCase()||'';
const digits=s=>s?.replace(/\D/g,'');
const similar=(a,b)=>a.directoryId!==b.directoryId&&(
  (a.email&&normalized(a.email)===normalized(b.email)) ||
  (a.name&&normalized(a.name)===normalized(b.name)) ||
  (digits(a.phone)&&digits(a.phone)===digits(b.phone)));
const search=(list,q)=>list.filter(c=>normalized([c.name,c.email,c.phone].join(' ')).includes(normalized(q))||
  (digits(q)&&digits(c.phone)?.includes(digits(q))));
const contact=c=>[c.name,c.email,c.phone,c.address].filter(Boolean).join(' · ');
const open=i=>i.status==='issued'&&i.balance>0;
const overdue=i=>open(i)&&i.dueDate&&i.dueDate<today();
const sum=list=>list.reduce((s,i)=>s+Math.round(i.balance*100),0)/100;
const status=i=>i.status!=='issued'?i.status:!i.balance?'Paid':i.paid?'Partially paid':'Unpaid';
const fields={name:'Name or company',email:'Email',phone:'Phone',address:'Job address',billingAddress:'Billing address',notes:'Private notes'};

export function CustomerPicker({customer,choose}){
  const [list,set]=useState([]);
  const [query,filter]=useState('');
  const [error,report]=useState('');
  const [busy,wait]=useState(false);
  useEffect(()=>{request('/billing/customers').then(set).catch(e=>report(e.message));},[]);
  const matches=list.filter(c=>similar(customer,c));
  function pick(c){
    const {notes,...safe}=c;
    choose({name:'',address:'',phone:'',email:'',...safe});filter('');
  }
  async function save(){
    if(matches.length&&!confirm('Similar customer found. Create a separate record?'))return;
    wait(true);
    try{const c=await post('customers',customer);set([...list,c]);pick(c);}
    catch(e){report(e.message);}
    finally{wait(false);}
  }
  return <>
    {!!list.length&&<div className="grid">
      <label>Find a contact<input type="search" placeholder="Name, phone or email" value={query} onChange={e=>filter(e.target.value)}/></label>
      <label>Saved customers<select value={customer.directoryId||''} onChange={e=>pick(list.find(c=>c.directoryId===e.target.value)||{})}>
        <option value="">New customer</option>
        {search(list,query).map(c=><option key={c.directoryId} value={c.directoryId}>{contact(c)}</option>)}
      </select></label>
    </div>}
    {!customer.directoryId&&customer.name&&<>
      {!!matches.length&&<p>Possible match · {matches.map(contact).join(' / ')}</p>}
      <button disabled={busy} className="secondary" onClick={save}>Save as customer</button>
    </>}
    {error&&<p role="alert">{error}</p>}
  </>;
}

function Directory({data,customers,refresh,go}){
  const [query,filter]=useState('');
  const [c,edit]=useState(null);
  const [message,report]=useState('');
  const [busy,wait]=useState(false);
  const duplicates=c?customers.filter(x=>similar(c,x)):[];
  const linked=x=>c?.directoryId&&x.customer?.directoryId===c.directoryId;
  const bills=data.list.filter(linked);
  async function save(){
    if(duplicates.length&&!confirm('Keep these customer records separate?'))return;
    wait(true);report('');
    try{edit(await post('customers',c));await refresh();report('Customer saved.');}
    catch(e){report(e.message);}
    finally{wait(false);}
  }
  function select(customer){edit(customer);report('');}
  return <>
    <header><h1>Customers</h1><button onClick={()=>select({})}>New customer</button></header>
    <section>
      <label>Search customers<input type="search" value={query} placeholder="Name, phone or email" onChange={e=>filter(e.target.value)}/></label>
      <label>Customer directory<select value={c?.directoryId||''} onChange={e=>select(customers.find(x=>x.directoryId===e.target.value))}>
        <option value="">Choose customer</option>
        {search(customers,query).map(x=><option value={x.directoryId} key={x.directoryId}>{contact(x)}</option>)}
      </select></label>
      {!c&&<p>Save contacts here or use Save as customer on a quote. Select the saved customer on each job to link its history.</p>}
      {c&&<fieldset disabled={busy}>
        <div className="grid">{Object.entries(fields).map(([key,label])=>
          <label key={key}>{label}<input maxLength={500} value={c[key]||''} onChange={e=>edit({...c,[key]:e.target.value})}/></label>)}</div>
        {!!duplicates.length&&<p>Possible duplicates · {duplicates.map(contact).join(' / ')}</p>}
        <button onClick={save}>Save customer</button>
        <p role="status">{message}</p>
      </fieldset>}
    </section>
    {c?.directoryId&&<section>
      <h2>Outstanding {money(sum(bills.filter(open)))}</h2>
      <h3>Invoices</h3>
      {bills.map(i=><p key={i.id}>{i.invoiceNumber||'Draft'} · {i.jobType} · {status(i)} · {money(i.balance)} balance</p>)}
      <h3>Quotes</h3>
      {data.quotes.filter(linked).map(q=><button key={q.id} className="entry" onClick={()=>go('quotes',q.id)}>{q.job||'Untitled job'}</button>)}
    </section>}
  </>;
}

function Ledger({invoice:i,events,refresh,onCopy}){
  const [id,reset]=useState(()=>crypto.randomUUID());
  const [error,report]=useState('');
  const [busy,wait]=useState(false);
  async function act(path,data){
    wait(true);report('');
    try{await post(i.id+'/'+path,data);await refresh();if(path==='copy')onCopy();reset(crypto.randomUUID());}
    catch(e){report(e.message);}
    finally{wait(false);}
  }
  const receipt=key=><a href={'/api/billing/'+i.id+'/receipt/'+key} download>Download receipt</a>;
  if(i.legacy)return <p>Historical invoice · read only</p>;
  return <fieldset disabled={busy}>
    {i.status==='issued'&&<>
      <h3>Payment history</h3>
      {!i.paid&&<p>No payments yet.</p>}
      {!!i.deposit&&<p>At issue · {money(i.deposit)} · {receipt('deposit')}</p>}
      {events.map(e=><p key={e.id}>{e.date} · {e.method} · {money(e.cents/100)} · {e.reference} {e.notes} {receipt(e.id)}</p>)}
      {open(i)&&<>
        <form key={id} onSubmit={e=>{
          e.preventDefault();
          const data=Object.fromEntries(new FormData(e.currentTarget));
          if(confirm('Record '+money(data.amount)+'? Posted payments are permanent.'))act('payment',{...data,amount:Number(data.amount),id});
        }}>
          <div className="grid">
            <label>Payment amount<input name="amount" type="number" required min=".01" step=".01" max={i.balance}/></label>
            <label>Payment date<input name="date" type="date" required defaultValue={today()} max={today()}/></label>
            <label>Method<select name="method">{['Cash','Check','Card','Bank transfer','Other'].map(x=><option key={x}>{x}</option>)}</select></label>
            <label>Reference<input name="reference" maxLength={500}/></label>
            <label>Private payment notes<input name="notes" maxLength={500}/></label>
          </div>
          <button>Record payment</button>
        </form>
        <Reminder invoice={i}/>
      </>}
    </>}
    <div className="actions">
      {!i.integration&&<button className="secondary" onClick={()=>act('copy')}>Duplicate as draft</button>}
      {i.status==='issued'&&!i.paid&&<button className="link danger" onClick={()=>confirm('Void this invoice permanently?')&&act('void')}>Void invoice</button>}
    </div>
    {error&&<p role="alert">{error}</p>}
  </fieldset>;
}

export default function Billing({view,go}){
  const [data,set]=useState(null);
  const [connection,connect]=useState(null);
  const [customers,store]=useState([]);
  const [filter,select]=useState('All');
  const [error,report]=useState('');
  async function refresh(){
    set(await request('/billing'));
    if(view==='customers')store(await request('/billing/customers'));
  }
  useEffect(()=>{
    refresh().then(()=>{
      if(view==='invoices')getConnection().then(connect).catch(()=>report('FreshBooks status unavailable.'));
    }).catch(e=>report(e.message));
  },[]);
  useEffect(()=>{
    if(view!=='invoices' || connection?.webhooks?.state!=='active')return;
    let active=true;
    const timer=setInterval(async()=>{
      if(document.hidden)return;
      try {
        const updated=await request('/billing');
        if(!active)return;
        const snapshots=new Map(updated.list.map(i=>[i.id,i.integration]));
        // Update read-only provider snapshots without replacing editable draft forms.
        set(current=>current && {...current,list:current.list.map(i=>{
          const snapshot=snapshots.get(i.id);
          return (snapshot?.fbSyncedAt||'')>(i.integration?.fbSyncedAt||'')
            ? {...i,integration:snapshot} : i;
        })});
      } catch { /* The next visible poll can retry. */ }
    },3000);
    return ()=>{active=false;clearInterval(timer);};
  },[view,connection]);
  if(!data)return <p>{error||'Loading…'}</p>;
  if(view==='customers')return <>{error&&<p role="alert">{error}</p>}<Directory {...{data,customers,refresh,go}}/></>;
  const {list,events}=data;
  const unpaid=list.filter(open);
  const month=today().slice(0,7);
  const payments=paymentHistory(list,events);
  const pastDue=unpaid.filter(overdue);
  const filters={All:()=>true,Drafts:i=>i.status==='draft',Unpaid:i=>status(i)==='Unpaid',
    'Partially paid':i=>status(i)==='Partially paid',Paid:i=>status(i)==='Paid',Overdue:overdue,Void:i=>i.status==='void'};
  const visible=list.filter(filters[filter]);
  return <>
    <header><h1>Invoices</h1></header>
    {error&&<p role="alert">{error}</p>}
    <section>
      <div className="grid">
        <div>Outstanding · {unpaid.length}<h2>{money(sum(unpaid))}</h2></div>
        <div>Overdue<h2>{money(sum(pastDue))}</h2></div>
        <div>Received this month<h2>{received(payments.filter(payment=>payment.date.startsWith(month)))}</h2></div>
        <div>Drafts<h2>{list.filter(filters.Drafts).length}</h2></div>
      </div>
      <OverdueReminders invoices={pastDue}/>
      <InvoiceReport list={list} payments={payments} today={today()}/>
      <label>Invoice status<select value={filter} onChange={e=>select(e.target.value)}>
        {Object.keys(filters).map(k=><option key={k}>{k}</option>)}</select></label>
      {!visible.length&&<p>No invoices in this view.</p>}
      {visible.map(i=><details key={i.quoteId+i.id} className="bill">
        <summary><strong>{i.invoiceNumber||'Draft'} · {i.customer.name}</strong> · {status(i)} {overdue(i)?'· Overdue':''} {i.integration&&'· FreshBooks '+i.integration.status}
          <p>{i.jobType} · Issued {i.issuedAt?.slice(0,10)||'—'} · Due {i.dueDate||'—'}</p>
          Total {money(i.totalAmount)} · Paid {money(i.paid)} · Balance {money(i.balance)}
        </summary>
        <InvoiceCard dashboard invoice={i} quoteId={i.quoteId} refresh={refresh} preferred={connection?.preferred}/>
        <ExportPanel invoice={i} connection={connection} refresh={refresh}/>
        <Ledger invoice={i} onCopy={()=>select('Drafts')} events={events.filter(e=>e.invoice===i.id)} refresh={refresh}/>
      </details>)}
    </section>
  </>;
}
