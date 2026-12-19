import React, { useEffect, useRef, useState } from 'react';
import {LibraryTools,Calculator,Basket,PricePicker} from '../components/Estimator.jsx';
import {JobPanel,Capture} from '../components/FieldTools.jsx';
import {choices,fresh} from '../../../server/src/quotes/estimate.mjs';
import { api } from '../api.js';
import { computeTotals, materialLineTotal } from '../../../server/src/quotes/calc.mjs';

const money = n => n == null ? '—' : n.toLocaleString('en-US',{style:'currency',currency:'USD'});
const shortName = name => {
  const parts = (name||'').trim().split(/\s+/);
  return parts.length>1 ? `${parts[0]} ${parts[parts.length-1][0]}.` : parts[0]||'';
};
const blank = () => ({id:crypto.randomUUID(), name:'', specNotes:'', unit:'each', quantityNeeded:1,
  packSize:1, wastePercent:0, unitPrice:null, priceStatus:'unpriced'});
const planPrompt = 'Plan the extra crew days and missing materials for this job. Explain the risks.';

function Field({label,value,onChange,type='text',...props}) {
  return <label>{label}<input type={type} step={type==='number'?'any':undefined} value={value??''}
    onChange={e=>onChange(type==='number' ? (e.target.value===''?null:Number(e.target.value)) : e.target.value)}
    {...props}/></label>;
}

function StoreLinks({m}) {
  const query=encodeURIComponent([m.name,m.specNotes].filter(Boolean).join(' '));
  const limited=m.searchReport.some(r=>r.status==='Search quota reached');
  return <div className="store-links">
    {limited ? <p role="status">Google’s price search quota is used up. Check stores below and enter the price per pack above, or retry later.
      {!!m.searchCandidates?.length && ' Saved prices may be out of date.'}</p>
      : <p>{new Date(m.searchedAt).toLocaleString()} · {m.searchReport.map(r=>r.store+' — '+r.status).join(' · ')}</p>}
    <div className="actions">
      <a target="_blank" rel="noreferrer" href={'https://www.lowes.com/search?searchTerm='+query}>Lowe’s ↗</a>
      <a target="_blank" rel="noreferrer" href={'https://www.homedepot.com/s/'+query}>Home Depot ↗</a>
      <a target="_blank" rel="noreferrer" href={'https://www.google.com/search?q=site%3Amobilehomedepot.net%20'+query}>Mobile Home Depot ↗</a>
    </div>
  </div>;
}

function Material({m,settings,area,update,remove,search,live,locked}) {
  function field(key,label,type) {
    return <Field {...{label,type}} value={m[key]} onChange={value=>update({[key]:value,priceId:null,unitPrice:null,
      sourceUrl:null,sourceTitle:null,priceStatus:'unpriced',searchCandidates:[],searchReport:[]})}/>;
  }
  const line = m.unitPrice>0 && m.packSize>0 ? materialLineTotal(m) : null;
  return <article>
    <div className="row"><strong>{line ? line.packsToBuy+(line.packsToBuy===1?' pack · ':' packs · ')+money(line.lineTotal) : 'Price needed'}</strong>
      {!locked && <button className="link" onClick={remove}>Remove</button>}</div>
    <div className="grid">
      {field('name','Material')}{field('specNotes','Specification')}
      {field('quantityNeeded','Quantity','number')}{field('unit','Unit')}
      {field('packSize','Units per pack','number')}{field('wastePercent','Waste %','number')}
      <Field label="Confirmed $ / pack" type="number" value={m.unitPrice} onChange={unitPrice=>update({
        unitPrice,priceId:null,priceStatus:unitPrice>0?'confirmed':'unpriced',sourceUrl:null,sourceTitle:null})}/>
      {m.sourceUrl ? <a href={m.sourceUrl} rel="noreferrer" target="_blank">{m.sourceTitle}</a> :
        <Field label="Source note" value={m.sourceTitle} onChange={sourceTitle=>update({sourceTitle})}/>}
    </div>
    {!locked&&<PricePicker {...{m,update,settings,area}}/>}
    {!locked && live && <button className="secondary" onClick={search}>Compare 3 stores</button>}
    {m.searchReport?.length>0 && <StoreLinks m={m}/>}
    {!locked && m.searchCandidates?.map((c,i)=><div key={i} className="candidate">
      <a href={c.sourceUrl} rel="noreferrer" target="_blank">{c.store} ↗</a> {c.productName}
      <button onClick={()=>update({priceId:null,store:c.store,unitPrice:c.unitPrice,sourceUrl:c.sourceUrl,sourceTitle:c.sourceTitle,
        priceStatus:'confirmed'})}>Confirm {money(c.unitPrice)}</button>
    </div>)}
  </article>;
}

export default function QuoteBuilderPage() {
  const [list,setList]=useState([]);
  const [q,setQ]=useState(null);
  const [settings,setSettings]=useState({workers:[],live:false});
  const [worker,setWorker]=useState({});
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const [dirty,setDirty]=useState(false);
  const [message,setMessage]=useState('');
  const [proposal,setProposal]=useState(null);
  const [preview,setPreview]=useState(null);
  const [filter,setFilter]=useState('');
  const [intakeMsg,setIntakeMsg]=useState('');
  const [intakeOpen,setIntakeOpen]=useState(false);
  const [billing,setBilling]=useState(null);
  const [collapsed,setCollapsed]=useState(false);
  const addWorkerRef=useRef(null);
  const {workers,live}=settings;

  async function run(task,label='Saving…') {
    setBusy(label);
    setError('');
    try { await task(); }
    catch(e) { setError(e.status===401?'Session expired. Reload to sign in.':e.message); }
    finally { setBusy(''); }
  }
  async function refresh(){setSettings(await api.settings());}
  async function library() {
    const [data,config]=await Promise.all([api.listQuotes(),api.settings()]);
    setList(data);
    setSettings(config);
    setQ(null);
    setFilter('');
  }
  useEffect(()=>{run(library,'Loading…');},[]);
  useEffect(()=>{
    if(!dirty) return;
    const warn=e=>{e.preventDefault();e.returnValue=true;};
    window.addEventListener('beforeunload',warn);
    return ()=>window.removeEventListener('beforeunload',warn);
  },[dirty]);

  function saved(data) { setQ(data); setDirty(false); return data; }
  function open(request) {
    run(async()=>{
      const data=await request();
      saved(data);
      setBilling(null); setProposal(null); setWorker({}); setMessage(''); setIntakeMsg('');
      setIntakeOpen(!data.jobType);
      window.scrollTo(0,0);
    },'Opening…');
  }
  const notice = (busy || error) && <div className={error?'notice error':'notice'} role="status">
    {busy && <span className="spinner" aria-hidden="true"/>}{busy || error}</div>;
  if (!q) return <fieldset disabled={!!busy}>{notice}
    <header><div><small>Workspace</small><h1>Quotes</h1></div>
      <button onClick={()=>open(api.createQuote)}>+ New quote</button></header>
    {settings.prefs&&<LibraryTools {...{settings,open,run,refresh}}/>}
    <section>
      <input type="search" placeholder="Search customers and jobs" aria-label="Search quotes" value={filter} onChange={e=>setFilter(e.target.value)}/>
      {!list.length && !busy && <div className="empty"><h2>Start your first estimate</h2>
        <p>Enter the job, choose your crew and review material costs.</p></div>}
      {list.filter(x=>(x.customer+' '+x.jobType).toLowerCase().includes(filter.toLowerCase())).map(x=>
        <button key={x.id} className="entry" onClick={()=>open(()=>api.getQuote(x.id))}>
          <span><strong>{x.customer || 'Unnamed customer'}</strong><br/>{x.jobType || 'Untitled job'}</span>
          <span>{x.status} · {new Date(x.updatedAt).toLocaleDateString()} ›</span>
        </button>)}
    </section></fieldset>;

  const locked=q.status==='finalized';
  const days=(q.baseDays||0)+(q.bufferDays||0);
  const labor=q.crew.reduce((n,w)=>n+w.dayRate*days,0);
  const totals=computeTotals({...q,crew:q.crew.map(w=>({...w,days}))});
  const ready=totals.readyToFinalize.ready && q.baseDays>0 && q.bufferDays!=null && q.targetMarginPercent>0 &&
    q.targetMarginPercent<100 && q.otherCosts>=0 && q.crew.every(w=>w.dayRate>0);
  function change(patch) { setQ({...q,...patch}); setDirty(true); }
  function field(key,label,type) {
    return <Field {...{label,type}} value={q[key]} onChange={value=>change({[key]:value,...(['baseDays','bufferDays'].includes(key)?{bufferNote:''}:{})})}/>;
  }
  async function save() {
    if(!dirty) return q;
    const data=saved(await api.save(q));
    await refresh();
    return data;
  }
  function select(w) {
    change({crew:q.crew.some(c=>c.id===w.id)?q.crew.filter(c=>c.id!==w.id):[...q.crew,w]});
  }
  function saveWorker() {
    run(async()=>{
      const w=await api.worker(worker);
      setSettings(await api.settings());
      setWorker({});
      change({crew:[...q.crew.filter(c=>c.id!==w.id),w]});
      addWorkerRef.current?.close();
    });
  }
  function ask(plan) {
    setCollapsed(false);
    run(async()=>{
      await save();
      const result=await api.chat(q.id,plan?planPrompt:message,plan);
      saved(result.quote);
      if (!plan) setMessage('');
      const s=result.suggestion;
      setProposal(s.bufferDays!=null || s.materials.length?s:null);
      document.getElementById('chat').scrollIntoView({block:'nearest'});
    },'Gemini is reviewing the job…');
  }
  function sendIntake() {
    run(async()=>{
      const draft=await save();
      const result=await api.intakeChat(q.id,intakeMsg,draft.version);
      saved(result.quote);
      setIntakeMsg('');
      setSettings(await api.settings());
      await priceMissing(result.quote,result.newMaterials||[]);
    },'Gemini is filling out the form…');
  }
  async function priceMissing(data,ids){
    for(const id of ids){
      const m=data.materials.find(item=>item.id===id);
      if(!m||m.unitPrice||choices(m,settings.catalog,settings.prefs,data.preferredStore)
          .some(p=>fresh(p)&&p.area===(data.preferredStore||''))) continue;
      setBusy('Draft saved · Comparing prices for '+m.name+'…');
      await api.searchMaterialPrice(data.id,id);
      saved(await api.getQuote(data.id));
    }
  }
  function applyAndPrice(patch){
    run(async()=>{
      const data=saved(await api.save({...q,...patch}));
      setProposal(null);
      await refresh();
      await priceMissing(data,data.materials.filter((m,i)=>i>=q.materials.length || patch.materials[i]!==q.materials[i]).map(m=>m.id));
    },'Saving material list…');
  }
  function compare(index) {
    run(async()=>{
      const data=await save();
      for (const [i,m] of data.materials.entries()) {
        if (index!=null && i!==index) continue;
        setBusy('Checking three stores for '+m.name+'…');
        await api.searchMaterialPrice(q.id,m.id);
        saved(await api.getQuote(q.id));
      }
    },'Preparing search…');
  }
  const invoices=q.invoices || [];
  const current=invoices.find(i=>i.finalizedAt===q.finalizedAt);
  function issueInvoice(e) {
    e.preventDefault();
    run(async()=>{
      const data=saved(await api.invoice(q.id,{...billing,version:q.version}));
      setBilling(null);
      setPreview(data.invoices.at(-1));
    });
  }
  if (preview) return <section className="preview">
    <div className="row"><button onClick={()=>setPreview(null)}>Back to quote</button>
      <button onClick={()=>window.print()}>Print / PDF</button></div>
    {preview.number ? <>
      <small>{preview.issuer}</small><h1>Invoice {preview.number}</h1>
      <p>Issued {new Date(preview.generatedAt).toLocaleDateString()}</p>
      <small>Bill to</small><h2>{preview.customer.name}</h2>
    </> : <><small>QuoteBrace · Estimate</small><h1>{preview.customer.name}</h1></>}
    <p>{preview.customer.address}<br/>{preview.customer.email} {preview.customer.phone}</p>
    <h2>{preview.jobType}</h2><p>{preview.dimensions}</p>
    {preview.scopeSummary.map((m,i)=><p key={i}>{m.name} · {m.quantityNeeded} {m.unit}</p>)}
    <hr/>
    <h2>Pre-tax total {money(preview.total)}</h2>
    {preview.number && <>
      <p>Includes labor and materials · USD</p>
      <p>Tax {money(preview.tax)} · Paid {money(preview.paid)}</p>
      <h2>Balance due {money(preview.balance)}</h2>
      <p style={{whiteSpace:'pre-wrap'}}>{preview.terms}</p>
    </>}
  </section>;

  return <fieldset disabled={!!busy}>{notice}
    <header>
      <div><button className="link" onClick={()=>run(async()=>{await save();await library();})}>‹ All quotes</button>
        <h1>{q.customer.name || 'New quote'}</h1><small>{dirty?'Unsaved changes':locked?'Finalized':'Draft saved'}</small></div>
      <div className="actions">
        <button className="secondary" onClick={()=>open(async()=>{await save();return api.post('/'+q.id+'/copy',{});})}>Duplicate job</button>
        <button className="link" onClick={()=>{
          const name=window.prompt('Template name (no customer or prices copied)',q.jobType.slice(0,100))?.trim();
          if(!name) return;
          if(settings.templates.some(t=>t.toLowerCase()===name.toLowerCase())&&!window.confirm('Replace this template?')) return;
          run(async()=>{await save();await api.post('/'+q.id+'/template',{name});await refresh();window.alert('Saved to templates on the Quotes page.');});
        }}>Save template</button>
        {!invoices.length && <button className="link danger" onClick={()=>{
          if (!window.confirm('Permanently delete '+(q.customer.name || 'this quote')+' · '+(q.jobType || 'Untitled job')+'? This includes unsaved changes and cannot be undone.')) return;
          run(async()=>{await api.deleteQuote(q.id,q.version); setDirty(false); await library();},'Deleting quote…');
        }}>Delete quote</button>}
        {dirty && <button className="link" onClick={()=>open(()=>api.getQuote(q.id))}>Discard edits</button>}
        {locked ? <>
          <button className="secondary" onClick={()=>run(async()=>{saved(await api.reopen(q.id));setBilling(null);})}>Edit quote</button>
          {!current && !billing && <button onClick={()=>setBilling({issuer:invoices.at(-1)?.issuer||'',tax:0,paid:0,terms:''})}>Create invoice</button>}
          <button onClick={()=>run(async()=>setPreview(await api.getCustomerView(q.id)),'Opening…')}>Customer view</button>
        </> : <button onClick={()=>run(save)}>Save draft</button>}
      </div>
    </header>
    {!!invoices.length && <div className="actions">{invoices.map(i=>
      <button className="secondary" key={i.number} onClick={()=>setPreview(i)}>View invoice {i.number}</button>)}</div>}
    {locked&&<JobPanel key={q.id} {...{q,run,saved,totals,live,refresh}}/>}
    {locked && billing && <section><form onSubmit={issueInvoice}>
      <small>Invoice · {q.customer.name}</small>
      <h2>Quoted work · {money(totals.preTaxQuote)}</h2>
      <p>{q.jobType}</p>
      <p>Includes labor and materials. Issuing saves a permanent copy. Review amounts before printing.</p>
      <Field label="Business name" required maxLength={200} value={billing.issuer} onChange={issuer=>setBilling({...billing,issuer})}/>
      <div className="grid">
        <Field label="Tax ($)" type="number" required min="0" step="0.01" value={billing.tax} onChange={tax=>setBilling({...billing,tax})}/>
        <Field label="Already paid ($)" type="number" required min="0" step="0.01" value={billing.paid} onChange={paid=>setBilling({...billing,paid})}/>
      </div>
      <label>Payment terms and contact details<textarea maxLength={500} value={billing.terms} onChange={e=>setBilling({...billing,terms:e.target.value})}/></label>
      <h2>Balance due {money(totals.preTaxQuote+billing.tax-billing.paid)}</h2>
      <div className="actions"><button>Issue invoice</button><button type="button" className="secondary" onClick={()=>setBilling(null)}>Cancel</button></div>
    </form></section>}
    {!locked && live && <section className="intake">
      <div className="row"><div><small>Gemini</small><h2>✦ Fill out with Gemini</h2></div>
        <button className="link" onClick={()=>setIntakeOpen(o=>!o)}>{intakeOpen?'Hide':'Talk to Gemini'}</button></div>
      {intakeOpen && <>
        <p>Describe the job in your own words - customer, address, scope, dimensions, crew and rates,
          materials - I'll fill in the form as we go and ask if anything essential is missing.</p>
        {[...q.chatHistory].reverse().find(t=>t.role==='model') &&
          <div className="bubble model">{[...q.chatHistory].reverse().find(t=>t.role==='model').text}</div>}
        {q.measurements&&<button className="secondary" onClick={()=>{
          const calculator=document.getElementById('calculator');
          calculator.open=true; calculator.scrollIntoView({block:'start'});
        }}>Review measurements · {q.measurements.job}</button>}
        <Capture {...{q,run}} append={text=>setIntakeMsg(old=>(old+' '+text).trim())}/>
        <textarea aria-label="Describe the job to Gemini" value={intakeMsg} onChange={e=>setIntakeMsg(e.target.value)}
          placeholder="e.g. Quote for the Smiths at 123 Main St, replacing a deck, about 12x16, probably a week for me and Bob at $200/day"/>
        <button disabled={!intakeMsg.trim()} onClick={sendIntake}>Send</button>
      </>}
    </section>}
    <div className="layout">
    <fieldset disabled={locked}>
      <section><small>01 / Intake</small><h2>Customer & job</h2>
        <div className="grid">{[['name','Customer name'],['address','Job address'],['phone','Phone','tel'],['email','Email','email']].map(([k,label,type])=>
          <Field key={k} {...{label,type}} value={q.customer[k]} onChange={value=>change({customer:{...q.customer,[k]:value}})}/>)}</div>
        <label>Scope of work<textarea value={q.jobType} placeholder="What needs to be done?" onChange={e=>change({jobType:e.target.value})}/></label>
        <div className="grid">{field('dimensions','Dimensions (optional)')}{field('preferredStore','Store area / ZIP (optional)')}</div>
      </section>
      <section><small>02 / Labor</small><h2>Crew & schedule</h2>
        {!workers.length && <p>Add a worker to start your roster.</p>}
        <div className="worker-bubbles">
          {workers.map(w=><button type="button" key={w.id}
            className={'bubble-select'+(q.crew.some(c=>c.id===w.id)?' selected':'')}
            onClick={()=>select(w)}>{shortName(w.name)}</button>)}
          {!locked && <button type="button" className="bubble-select add" onClick={()=>addWorkerRef.current?.showModal()}>+ Add worker</button>}
        </div>
        <dialog ref={addWorkerRef} className="worker-dialog">
          <h2>Add or update worker</h2>
          <p>Use an existing name to update the saved rate and this job.</p>
          <div className="grid"><Field label="Worker name" value={worker.name} onChange={name=>setWorker({...worker,name})}/>
            <Field label="Daily pay ($)" type="number" value={worker.dayRate} onChange={dayRate=>setWorker({...worker,dayRate})}/></div>
          <div className="row"><button type="button" onClick={saveWorker}>Save & select</button>
            <button type="button" className="link" onClick={()=>addWorkerRef.current?.close()}>Cancel</button></div>
        </dialog>
        <div className="grid">{q.crew.map(w=><Field key={w.id} label={w.name+' · $/day this job'} type="number" value={w.dayRate}
          onChange={dayRate=>change({crew:q.crew.map(c=>c.id===w.id?{...c,dayRate}:c)})}/>)}</div>
        <div className="grid">{field('baseDays','Days without delays','number')}{field('bufferDays','Extra buffer days','number')}</div>
        <p>{+days.toFixed(3)} days per worker · {money(labor)} labor</p>
        {q.bufferNote && <p>{q.bufferNote}</p>}
        {!locked && live && <button onClick={()=>ask(true)}>Suggest buffer & materials</button>}
        {!locked && !live && <p>Manual mode · Set GEMINI_API_KEY on the server for planning, store searches and chat.</p>}
      </section>
      <section><small>03 / Supplies</small><h2>Materials</h2>
        <p>Check pack sizes and local prices before confirming. Changes to specifications or quantities clear the price.</p>
        {!locked&&<><Calculator key={q.id+JSON.stringify(q.measurements)} {...{q,change,live,applyAndPrice}}/><Basket {...{q,settings,change}}/></>}
        {q.materials.map((m,i)=><Material key={m.id} area={q.preferredStore} {...{m,live,locked,settings}} search={()=>compare(i)}
          remove={()=>change({materials:q.materials.filter(x=>x!==m)})}
          update={patch=>change({materials:q.materials.map(x=>x===m?{...x,...patch}:x)})}/>)}
        {!locked && <div className="actions"><button className="secondary" onClick={()=>change({materials:[...q.materials,blank()]})}>+ Add material</button>
          {live && q.materials.length>1 && <button onClick={()=>compare()}>Compare all prices</button>}</div>}
        <p>Lowe’s · Home Depot · Mobile Home Depot</p>
      </section>
    </fieldset>
    <aside>
      <section className="summary"><small>Estimate / USD</small><h1>{money(ready?totals.preTaxQuote:null)}</h1>
        <p>Pre-tax customer price</p>
        <fieldset disabled={locked}><div className="grid">{field('otherCosts','Other costs ($)','number')}{field('targetMarginPercent','Margin %','number')}</div></fieldset>
        <div className="row">Labor <b>{money(labor)}</b></div>
        <div className="row">Materials <b>{money(totals.materialsTotal)}</b></div>
        <div className="row">Total cost <b>{money(ready?totals.estimatedCost:null)}</b></div>
        <div className="row profit">Est. profit <b>{money(ready?totals.estimatedProfit:null)}</b></div>
        {!locked && <>
          <p>Include delivery, disposal, overhead and your own time. {q.bufferDays===0 && 'No time buffer included.'}</p>
          {!ready && <p>{totals.readyToFinalize.errors[0] || 'Check days, rates and margin.'}</p>}
          <button disabled={!ready || !q.jobType.trim() || !q.customer.name.trim()} onClick={()=>run(async()=>{await save();saved(await api.finalize(q.id));})}>Finalize quote</button>
          {(!q.jobType.trim() || !q.customer.name.trim()) && <p>Add a customer name and scope to finalize.</p>}
        </>}
      </section>
      <section id="chat"><small>Gemini</small>
        <div className="row chat-heading"><h2>Quote assistant</h2>
          <button className="link" aria-expanded={!collapsed} aria-controls="chat-body" onClick={()=>setCollapsed(!collapsed)}>{collapsed?'Expand':'Minimize'}</button>
        </div>
        <div id="chat-body" hidden={collapsed}>
        {q.chatHistory.map((t,i)=><div className={'bubble '+t.role} key={i}>{t.text}</div>)}
        {proposal && !locked && <article>
          {proposal.bufferDays!=null && <p>Set buffer to {proposal.bufferDays} days · {proposal.bufferNote}</p>}
          {proposal.materials.map(m=><p key={m.id}>+ {m.quantityNeeded} {m.unit} · {m.name}</p>)}
          <button onClick={()=>{
            const {materials,...patch}=proposal;
            change({...patch,materials:[...q.materials,...materials]});
            setProposal(null);
          }}>Apply to draft</button>
          {!!proposal.materials.length&&<button className="secondary" onClick={()=>
            applyAndPrice({...proposal,materials:[...q.materials,...proposal.materials]})}>Apply & price</button>} <button className="link" onClick={()=>setProposal(null)}>Dismiss</button>
        </article>}
        {!locked && live ? <>
          <textarea aria-label="Message Gemini" value={message} onChange={e=>setMessage(e.target.value)} placeholder="What costs might I be missing?"/>
          <button disabled={!message.trim()} onClick={()=>ask(false)}>Send message</button>
        </> : <p>{locked?'Reopen to refine this quote.':'Connect Gemini to discuss this estimate.'}</p>}
        </div>
      </section>
    </aside>
    </div>
  </fieldset>;
}
