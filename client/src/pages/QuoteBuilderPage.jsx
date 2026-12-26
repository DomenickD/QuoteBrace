import React, { useEffect, useRef, useState } from 'react';
import {LibraryTools,Calculator,Basket,PricePicker,ConcreteBreakdown} from '../components/Estimator.jsx';
import QuickAddMaterials from '../components/QuickAddMaterials.jsx';
import {JobPanel,Capture} from '../components/FieldTools.jsx';
import {starterFor} from '../components/Starter';
import {Comparison,ChangeNotice,PriceSheet} from '../components/PriceBook';
import {CustomerPicker} from './Billing';
import InvoiceEditor from '../components/InvoiceEditor.jsx';
import { api } from '../api.js';
import { computeTotals, materialLineTotal, crewMemberCost, crewHours, crewTotal } from '../../../server/src/quotes/calc.mjs';
import { quoteConcreteBreakdown } from '../../../server/src/quotes/estimate.mjs';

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

function PriceReview({materials,change}) {
  const pending=materials.filter(m=>m.priceStatus==='needs_confirmation');
  if(!pending.length)return null;
  const missing=materials.filter(m=>!m.unitPrice);
  const total=materials.reduce((sum,m)=>sum+(m.unitPrice&&m.packSize>0?materialLineTotal(m).lineTotal:0),0);
  return <div className="price-review">
    <h3>Review material prices</h3>
    <p>Check pack sizes and local costs. Starter prices are dated estimates. Approving them applies them to this quote only.</p>
    {pending.map(m=>{
      const {packsToBuy,lineTotal}=materialLineTotal(m);
      return <div key={m.id} className="review-item">
        <div><strong>{m.name}</strong> · {m.specNotes} {m.brand} {m.starterPrice&&starterFor(m)?.detail}
          <div>{m.starterPrice?'Starter reference':'Saved price'} · {m.store||'Manual'} · {m.checkedAt?.slice(0,10)}</div>
          <div>{m.quantityNeeded?.toLocaleString('en-US',{maximumFractionDigits:3})} {m.unit} + {m.wastePercent}% waste</div>
          {m.sourceUrl&&<a href={m.sourceUrl} target="_blank" rel="noreferrer">Check listing ↗</a>}
        </div>
        <div>{packsToBuy} {packsToBuy===1?'pack':'packs'} of {m.packSize} {m.unit} × {money(m.unitPrice)} · <b>{money(lineTotal)}</b>
          <button className="link" aria-label={'Edit '+m.name} onClick={()=>{
            const line=document.getElementById('material-'+m.id);
            line.scrollIntoView({block:'center'});
            line.querySelector('input')?.focus({preventScroll:true});
          }}>Edit</button>
        </div>
      </div>;
    })}
    {missing.length>0&&<p>Still needs a price · {missing.map(m=>m.name).join(', ')}</p>}
    <p><strong>{missing.length?'Priced materials only':'Material subtotal'} · {money(total)}</strong></p>
    <button onClick={()=>change({materials:materials.map(m=>m.priceStatus==='needs_confirmation'?{...m,priceStatus:'confirmed'}:m)})}>
      Approve suggested prices ({pending.length})</button>
  </div>;
}

function Material({m,settings,area,update,remove,showPrices,run,refresh,locked}) {
  const pending=m.priceStatus==='needs_confirmation';
  const [expanded,expand]=useState(false);
  React.useEffect(()=>{if(showPrices)expand(true);},[showPrices]);
  function field(key,label,type) {
    return <Field {...{label,type}} value={m[key]} onChange={value=>update(
      (key==='quantityNeeded'||key==='wastePercent')&&(m.priceId||m.starterPrice)
        ?{[key]:value,priceStatus:'needs_confirmation'}
        :{[key]:value,starterPrice:false,priceId:null,sku:null,productId:null,unitPrice:null,
      sourceUrl:null,sourceTitle:null,priceStatus:'unpriced',searchCandidates:[],searchReport:[]})}/>;
  }
  const line = m.unitPrice>0 && m.packSize>0 ? materialLineTotal(m) : null;
  return <article id={'material-'+m.id}>
    <div className="row"><strong>{line ? line.packsToBuy+(line.packsToBuy===1?' pack · ':' packs · ')+money(line.lineTotal) : 'Price needed'}</strong>
      {!locked && <button className="link" onClick={remove}>Remove</button>}</div>
    <div className="grid">
      {field('name','Material')}{field('specNotes','Specification')}
      {field('quantityNeeded','Quantity','number')}{field('unit','Unit')}
      {field('packSize','Units per pack','number')}{field('wastePercent','Waste %','number')}
      <Field label={pending?'Suggested $ / pack':'Confirmed $ / pack'} type="number" value={m.unitPrice} onChange={unitPrice=>update({
        unitPrice,starterPrice:false,sku:null,productId:null,priceId:null,priceStatus:unitPrice>0?'confirmed':'unpriced',sourceUrl:null,sourceTitle:null})}/>
      {m.sourceUrl ? <a href={m.sourceUrl} rel="noreferrer" target="_blank">{m.sourceTitle}</a> :
        <Field label="Source note" value={m.sourceTitle} onChange={sourceTitle=>update({sourceTitle})}/>}
    </div>
    {pending&&!locked&&<button onClick={()=>update({priceStatus:'confirmed'})}>Confirm {money(m.unitPrice)}</button>}
    {!locked&&<PricePicker {...{m,update,settings,area}}/>}
    <ChangeNotice m={m} catalog={settings.catalog} area={area}/>
    {!locked&&<button className="secondary" aria-expanded={expanded} onClick={()=>expand(!expanded)}>
      {expanded?'Hide comparison':'Compare 3 stores'}</button>}
    {!locked&&expanded&&<Comparison {...{m,settings,area,run,refresh}}/>}
  </article>;
}

export default function QuoteBuilderPage({initial,dirtyRef}) {
  const [showPrices,show]=useState(0);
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
  // Age saved prices while a tab stays open without polling any supplier.
  useEffect(()=>{
    const tick=()=>setSettings(current=>({...current}));
    const timer=setInterval(tick,60000);
    document.addEventListener('visibilitychange',tick);
    return ()=>{clearInterval(timer);document.removeEventListener('visibilitychange',tick);};
  },[]);
  useEffect(()=>{if(initial)open(()=>api.getQuote(initial));else run(library,'Loading…');},[]);
  useEffect(()=>{dirtyRef.current=dirty;},[dirty]);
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
      await refresh();show(0);
      saved(data);
      setProposal(null); setWorker({}); setMessage(''); setIntakeMsg('');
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
  const scheduled=q.crew.map(w=>({...w,days}));
  const incomplete=scheduled.some(w=>w.payType==='hourly'&&w.hoursMode==='job'&&!w.totalHours);
  const labor=incomplete?null:crewTotal(scheduled);
  function editCrew(id,patch){
    change({crew:q.crew.map(w=>w.id===id?{...w,...patch}:w)});
  }
  const payUnit={daily:'day',hourly:'hr',weekly:'wk'};
  const totals=computeTotals({...q,crew:scheduled});
  const toReview=q.materials.filter(m=>m.priceStatus==='needs_confirmation').length;
  const missingPrices=q.materials.filter(m=>!m.unitPrice).length;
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
      const w=await api.worker({payType:'hourly',...worker});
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
      show(0);
    },'Gemini is filling out the form…');
  }
  function applyAndPrice(patch){
    run(async()=>{
      saved(await api.save({...q,...patch}));
      setProposal(null);
      await refresh();
      show(n=>n+1);
    },'Saving material list...');
  }
  function compare() {
    run(async()=>{
      await save();
      await refresh();
      show(n=>n+1);
    },'Checking saved prices...');
  }
  const concreteBreakdown=quoteConcreteBreakdown(q);
  const draftPreview=preview==='draft';
  const previewQuote=draftPreview?{
    customer:q.customer,jobType:q.jobType,dimensions:q.dimensions,scopeSummary:q.materials,
    total:ready?totals.preTaxQuote:null,concreteBreakdown,
  }:preview;
  return <>
  {previewQuote&&<section className="preview">
    <div className="row"><button onClick={()=>setPreview(null)}>Back to quote</button>
      <button onClick={()=>window.print()}>Print / PDF</button></div>
    <small>QuoteBrace · {draftPreview?'Draft estimate':'Estimate'}</small>
    <h1>{previewQuote.customer.name?.trim()||'Unnamed customer'}</h1>
    {(previewQuote.customer.address||previewQuote.customer.email||previewQuote.customer.phone)&&<p>
      {previewQuote.customer.address}{previewQuote.customer.address&&<br/>}{previewQuote.customer.email} {previewQuote.customer.phone}
    </p>}
    {previewQuote.jobType?.trim()&&<h2>{previewQuote.jobType}</h2>}
    {previewQuote.dimensions&&<p>{previewQuote.dimensions}</p>}
    {previewQuote.scopeSummary.map((m,i)=><p key={i}>{m.name?.trim()||'Unnamed material'}
      {m.quantityNeeded!=null&&<> · {m.quantityNeeded} {m.unit}</>}</p>)}
    {previewQuote.concreteBreakdown&&<ConcreteBreakdown {...previewQuote.concreteBreakdown}/>}
    {draftPreview&&<>
      <h2>Crew &amp; schedule</h2>
      <p><strong>Assigned crew</strong> · {q.crew.length?q.crew.map(worker=>worker.name).join(', '):'No crew assigned'}</p>
      <p><strong>Work days</strong> · {q.baseDays??'Not entered'}</p>
      <p><strong>Buffer days</strong> · {q.bufferDays??'Not entered'}</p>
    </>}
    <hr/>
    <h2>Pre-tax total {Number.isFinite(previewQuote.total)?money(previewQuote.total):'pending'}</h2>
  </section>}
  <fieldset hidden={!!previewQuote} disabled={!!busy}>{notice}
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
        <button className="link danger" onClick={()=>{
          if (!window.confirm('Permanently delete '+(q.customer.name || 'this quote')+' · '+(q.jobType || 'Untitled job')+'? This includes unsaved changes and cannot be undone.')) return;
          run(async()=>{await api.deleteQuote(q.id,q.version); setDirty(false); await library();},'Deleting quote…');
        }}>Delete quote</button>
        {dirty && <button className="link" onClick={()=>open(()=>api.getQuote(q.id))}>Discard edits</button>}
        {locked ? <>
          <button className="secondary" onClick={()=>run(async()=>saved(await api.reopen(q.id)))}>Edit quote</button>
          <button onClick={()=>run(async()=>setPreview(await api.getCustomerView(q.id)),'Opening…')}>Customer view</button>
        </> : <>
          <button className="secondary" onClick={()=>setPreview('draft')}>Preview quote</button>
          <button onClick={()=>run(save)}>Save draft</button>
        </>}
      </div>
    </header>
    {locked&&<JobPanel key={q.id} {...{q,run,saved,totals,live,refresh}}/>}
    {locked&&<InvoiceEditor key={'inv_'+q.id} quoteId={q.id} version={q.version} revision={q.finalizedAt} run={run}/>}
    {!locked && live && <section className="intake">
      <div className="row"><div><small>Gemini</small><h2>✦ Fill out with Gemini</h2></div>
        <button className="link" onClick={()=>setIntakeOpen(o=>!o)}>{intakeOpen?'Hide':'Talk to Gemini'}</button></div>
      {intakeOpen && <>
        <p>Describe the job in your own words - customer, address, scope, dimensions, crew and rates,
          materials - I'll fill in the form as we go and ask if anything essential is missing.</p>
        {[...q.chatHistory].reverse().find(t=>t.role==='model') &&
          <div className="bubble model">{[...q.chatHistory].reverse().find(t=>t.role==='model').text}</div>}
        {(toReview>0||missingPrices>0)&&<button onClick={()=>document.getElementById('supplies').scrollIntoView({block:'start'})}>
          Review materials · {toReview} suggested prices · {missingPrices} missing</button>}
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
        {!locked&&<CustomerPicker customer={q.customer} choose={customer=>change({customer})}/>}
        <div className="grid">{[['name','Customer name'],['billingAddress','Billing address (if different)'],['address','Job address'],['phone','Phone','tel'],['email','Email','email']].map(([k,label,type])=>
          <Field key={k} {...{label,type}} value={q.customer[k]||''} onChange={value=>change({customer:{...q.customer,[k]:value,
            ...(['name','email'].includes(k)?{directoryId:''}:{})}})}/>)}</div>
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
            <label>Pay type
              <select value={worker.payType||'hourly'} onChange={e=>setWorker({...worker,payType:e.target.value})}>
                <option value="daily">Daily</option>
                <option value="hourly">Hourly</option>
                <option value="weekly">Weekly</option>
              </select>
            </label>
            <Field label={'Pay ($/'+payUnit[worker.payType||'hourly']+')'} type="number" value={worker.dayRate} onChange={dayRate=>setWorker({...worker,dayRate})}/>
            {(worker.payType||'hourly')==='hourly' && <Field label="Hours per day" type="number" value={worker.hoursPerDay??8} onChange={hoursPerDay=>setWorker({...worker,hoursPerDay})}/>}
          </div>
          <div className="row"><button type="button" onClick={saveWorker}>Save & select</button>
            <button type="button" className="link" onClick={()=>addWorkerRef.current?.close()}>Cancel</button></div>
        </dialog>
        <div className="grid">{field('baseDays','Days without delays','number')}{field('bufferDays','Extra buffer days','number')}</div>
        <p>{q.baseDays||0} work days + {q.bufferDays||0} buffer days = {+days.toFixed(3)} days · {+(days*8).toFixed(3)} hours at 8 hours/day</p>
        {scheduled.map(w=>{
          const hourly=w.payType==='hourly',fixed=w.hoursMode==='job';
          const hours=crewHours(w);
          return <div key={w.id} className="crew-line">
            <strong>{w.name}</strong>
            <div className="grid">
              <label>Pay type for {w.name}<select value={w.payType||'daily'} onChange={e=>editCrew(w.id,{payType:e.target.value,hoursMode:'daily',totalHours:null})}>
                <option value="hourly">Hourly</option><option value="daily">Daily</option><option value="weekly">Weekly</option>
              </select></label>
              <Field label={w.name+' · $/'+payUnit[w.payType||'daily']+' this job'} type="number" value={w.dayRate}
                onChange={dayRate=>editCrew(w.id,{dayRate})}/>
              {hourly&&<>
                <label>Schedule for {w.name}<select value={w.hoursMode||'daily'} onChange={e=>editCrew(w.id,{hoursMode:e.target.value,totalHours:null,hoursPerDay:w.hoursPerDay??8})}>
                  <option value="daily">Hours per day including buffer</option>
                  <option value="job">Total hours for this job</option>
                </select></label>
                {fixed?<Field label={w.name+' total job hours'} type="number" value={w.totalHours} onChange={totalHours=>editCrew(w.id,{totalHours})}/>:
                  <Field label={w.name+' hours per day'} type="number" value={w.hoursPerDay===undefined?8:w.hoursPerDay} onChange={hoursPerDay=>editCrew(w.id,{hoursPerDay})}/>}
              </>}
            </div>
            <p>{hourly&&!hours?'Enter hours and job days':<>{hourly?(+hours.toFixed(3)+' hours'):days+' days'} · {money(crewMemberCost(w))}</>}</p>
          </div>;
        })}
        <p>{incomplete?'Enter missing job hours to calculate labor':money(labor)+' labor'}</p>
        {q.bufferNote && <p>{q.bufferNote}</p>}
        {!locked && live && <button onClick={()=>ask(true)}>Suggest buffer & materials</button>}
        {!locked && !live && <p>Manual mode · Set GEMINI_API_KEY on the server for planning and chat. Saved prices work without a key.</p>}
      </section>
      <section id="supplies"><small>03 / Supplies</small><h2>Materials</h2>
        {!locked&&<QuickAddMaterials key={q.id} {...{q,settings,change}}/>}
        <p>Check pack sizes and local prices before confirming. Changes to specifications clear the price. Review prices after changing quantities.</p>
        {!locked&&<PriceReview materials={q.materials} change={change}/>}
        {concreteBreakdown&&<ConcreteBreakdown {...concreteBreakdown}/>}
        {!locked&&<><Calculator key={q.id+JSON.stringify(q.measurements)} {...{q,change,applyAndPrice}}/><Basket {...{q,settings,change}}/></>}
        {q.materials.map((m,i)=><Material key={m.id} area={q.preferredStore} {...{m,showPrices,run,refresh,locked,settings}}
          remove={()=>change({materials:q.materials.filter(x=>x!==m)})}
          update={patch=>change({materials:q.materials.map(x=>x===m?{...x,...patch}:x)})}/>)}
        {!locked && <div className="actions"><button className="secondary" onClick={()=>change({materials:[...q.materials,blank()]})}>+ Add material</button>
          {q.materials.length>1 && <button onClick={()=>compare()}>Compare all prices</button>}</div>}
        {!locked&&q.materials.length>0&&<PriceSheet {...{q,settings}}/>}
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
          {proposal.materials.map(m=><p key={m.id}>+ {m.quantityNeeded} {m.unit} · {m.name} {m.unitPrice?money(m.unitPrice)+' per pack for review':' · Price needed'}</p>)}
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
  </fieldset>
  </>;
}
