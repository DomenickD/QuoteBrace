import {findStarters} from './Starter';
import {PriceBook} from './PriceBook';
import React,{useState} from 'react';
import {jobs,calculate,stores,tiers,baskets,choices,fresh,key,productKey,footingLengthField,slabConcreteVolumes,
  readyMixOrderYards,readyMixDeliveryName,stemWallBlockName} from '../../../server/src/quotes/estimate.mjs';
import {materialLineTotal,quantityWithWaste,round2} from '../../../server/src/quotes/calc.mjs';
import {api} from '../api';

export const money=n=>n==null?'—':n.toLocaleString('en-US',{style:'currency',currency:'USD'});
export function Pick({label,value,options,onChange,empty,labels}){
  return <label>{label}<select value={value||''} onChange={e=>onChange(e.target.value)}>
    {empty&&<option value="">{empty}</option>}
    {options.map(option=><option key={option} value={option}>{labels?.[option]??option}</option>)}
  </select></label>;
}
export function Num({label,value,onChange}){
  return <label>{label}<input type="number" min="0" step="any" value={value??''}
    onChange={e=>onChange(e.target.value===''?null:Number(e.target.value))}/></label>;
}
export function LibraryTools({settings,open,run,refresh}){
  const [prefs,set]=useState(settings.prefs||{});
  const [query,search]=useState('');
  const [saved,done]=useState(false);
  function edit(patch){set({...prefs,...patch}); done(false);}
  return <>
    {settings.templates?.length>0&&<section><small>Start from a template</small>
      <div className="actions">{settings.templates.map(template=><button key={template} className="secondary"
        onClick={()=>open(()=>api.post('',{template}))}>{template}</button>)}</div></section>}
    <PriceBook prefs={settings.prefs} catalog={settings.catalog} {...{run,refresh}}/>
    <details className="tool"><summary>Buying preferences & price history</summary>
      <div className="grid">
        <Pick label="Product preference" options={tiers} value={prefs.tier||'Standard'} onChange={tier=>edit({tier})}/>
        <Pick label="Preferred store" options={stores} empty="Any store" value={prefs.store} onChange={store=>edit({store})}/>
        <label>Default store area / ZIP<input value={prefs.area||''} onChange={e=>edit({area:e.target.value})}/></label>
        <label>Favorite brands, comma separated<input value={prefs.brands||''} onChange={e=>edit({brands:e.target.value})}/></label>
      </div>
      <button onClick={()=>run(async()=>{await api.post('/preferences',prefs);await refresh();done(true);})}>Save preferences</button>
      {saved&&<p role="status">Saved for new jobs.</p>}
      <label>Search price history<input value={query} onChange={e=>search(e.target.value)}/></label>
      <p>Confirmed prices and reviewed receipts appear here. Review dates are shown in the price book.</p>
      {settings.catalog?.filter(p=>(p.name+' '+p.brand).toLowerCase().includes(query.toLowerCase())).map(p=>
        <p key={p.id}><b>{p.name} · {money(p.unitPrice)}</b> / {p.packSize} {p.unit} · {describe(p)}</p>)}
    </details>
  </>;
}

const describe=p=>[p.brand,p.sku,p.tier,p.store||'Manual',p.area,p.origin,p.date.slice(0,10),!fresh(p)&&'Historical'].filter(Boolean).join(' · ');
export const usePrice=p=>({starterPrice:false,priceId:p.id,sku:p.sku,productId:p.productId,checkedAt:p.date,unitPrice:p.unitPrice,sourceTitle:p.sourceTitle,sourceUrl:p.sourceUrl,
  store:p.store,tier:p.tier,brand:p.brand,priceStatus:'confirmed'});
export function PricePicker({m,settings,area,update}){
  const options=choices(m,settings.catalog,settings.prefs,area);
  const manual=patch=>update({...patch,starterPrice:false,priceId:null,sku:null,productId:null,sourceUrl:null,sourceTitle:null,unitPrice:null,priceStatus:'unpriced'});
  return <>
    <details><summary>Store, brand & quality {m.store?'· '+m.store:''}</summary>
      <Pick label="Supplier" options={stores} empty="Unassigned" value={m.store} onChange={store=>manual({store})}/>
      <label>Brand<input value={m.brand||''} onChange={e=>manual({brand:e.target.value})}/></label>
      <Pick label="Product quality" value={m.tier||'Standard'} options={tiers.slice(0,3)} onChange={tier=>manual({tier})}/>
      <p>Set before entering the price. Changes clear the old price.</p>
    </details>
    {options.filter(p=>p.id!==m.priceId&&(!m.unitPrice||p.unitPrice!==m.unitPrice)).slice(0,5).map(p=><div key={p.id} className="candidate">
      <p>{describe(p)} {p.area!==(area||'')&&' · Check location'}</p>
      <button className="secondary" onClick={()=>update(usePrice(p))}>Use saved {money(p.unitPrice)}</button>
    </div>)}
  </>;
}
export function Basket({q,settings,change}){
  const pending=q.materials.filter(m=>!m.unitPrice);
  const plans=baskets(pending,settings.catalog,settings.prefs,q.preferredStore);
  const [filter,set]=useState('');
  const seen=new Set();
  const products=settings.catalog.filter(p=>{
    const id=productKey(p);
    if(seen.has(id)) return false;
    seen.add(id);
    return [p.name,p.sku,p.productId,p.brand,p.store].join(' ').toLowerCase().includes(filter.toLowerCase());
  });
  return <>
    <details><summary>Add from price catalog</summary>
      <label>Find a product<input value={filter} onChange={e=>set(e.target.value)}/></label>
      {products.slice(0,20).map(p=><button key={p.id} className="link catalog-item" onClick={()=>
        change({materials:[...q.materials,{id:crypto.randomUUID(),name:p.name,specNotes:p.specNotes,unit:p.unit,
          quantityNeeded:p.packSize,packSize:p.packSize,wastePercent:0,priceStatus:'unpriced'}]})}>
        + {p.name} · {p.specNotes} · {p.packSize} {p.unit} · {describe(p)}</button>)}
      {findStarters(filter).filter(m=>!products.some(p=>key(p)===key(m))).slice(0,filter?30:8).map(m=>
        <button className="link catalog-item" key={key(m)} disabled={q.materials.length>=100} onClick={()=>
          change({materials:[...q.materials,{id:crypto.randomUUID(),name:m.name,specNotes:m.specNotes,unit:m.unit,
            quantityNeeded:m.packSize,packSize:m.packSize,wastePercent:0,priceStatus:'unpriced'}]})}>
          + {m.name} · {m.specNotes||m.detail||m.category} · {m.packSize} {m.unit} · Starter</button>)}
      <p>Search by material or trade for more. Use Compare 3 stores to check prices.</p>
    </details>
    {!!plans.length&&<details open className="tool"><summary>Review saved prices · {pending.length} unpriced items</summary>
      <p>Recent matches for this area. Choose a complete basket for the remaining items. Already confirmed prices stay unchanged.</p>
      {plans.map(plan=><details key={plan.store}><summary>{plan.store} · {money(plan.total)}</summary>
        {plan.picks.map((p,i)=><p key={i}>{p.name} · {money(p.unitPrice)} per pack · {describe(p)}</p>)}
        <button onClick={()=>change({materials:q.materials.map(m=>m.unitPrice?m:{...m,...usePrice(plan.picks[pending.indexOf(m)])})})}>Confirm basket</button>
      </details>)}
    </details>}
  </>;
}

const calculatorLabels={Concrete:'Mono Slab'};
const hiddenCalculatorFields=new Set(['Base depth (in)','Bag yield (cu ft)','Stake spacing (ft)','Stakes per pack']);
const primaryFootingFields=[footingLengthField,'Footing width (in)','Footing depth below slab (in)'];
const runFields={lengthFt:'Length (linear ft)',widthIn:'Width (in)',depthIn:'Depth below slab (in)'};
const stemWallFields={heightIn:'Stem wall height (in)',lengthFt:'Stem wall length (linear ft)',
  blockLengthIn:'Nominal block length (in)',blockHeightIn:'Nominal block height (in)'};
const stemWallDefaults={heightIn:null,lengthFt:null,blockLengthIn:16,blockHeightIn:8};

export function ConcreteBreakdown({volumes,totalWithWaste,waste}){
  const parts=[['Slab',volumes.slab],...volumes.footings.map((volume,index)=>[
    index===0?'Primary footing':`Additional footing run ${index}`,volume])];
  const totals=[['Total before waste',volumes.total],[`Total with ${waste}% waste`,totalWithWaste]];
  const row=([label,cuFt])=><tr key={label}><th scope="row">{label}</th><td>{round2(cuFt)}</td><td>{round2(cuFt/27)}</td></tr>;
  return <table className="concrete-breakdown">
    <caption>Concrete volume</caption>
    <thead><tr><th scope="col">Part</th><th scope="col">cu ft</th><th scope="col">cu yd</th></tr></thead>
    <tbody>{parts.map(row)}</tbody>
    <tfoot>{totals.map(row)}</tfoot>
  </table>;
}

export function Calculator({q,change,applyAndPrice}){
  const previous=q.calculation;
  const measured=q.measurements;
  const [job,select]=useState(previous?.job||measured?.job||'Concrete');
  const [values,edit]=useState(()=>({...jobs[job],...(job==='Concrete'&&measured?{'Thickness (in)':measured.thicknessIn}:{}),...previous?.values}));
  const [footingRuns,setFootingRuns]=useState(()=>previous?.footingRuns??[]);
  const [stemWall,setStemWall]=useState(()=>previous?.stemWall??null);
  const [length,L]=useState(previous?.length??measured?.lengthFt??null),[width,W]=useState(previous?.width??measured?.widthFt??null),[waste,extra]=useState(previous?.waste??10);
  const [bag,B]=useState(null),[yard,Y]=useState(null),[delivery,D]=useState(0);
  const [ready,R]=useState(false);
  const [note,setNote]=useState('');
  const fence=job==='Fencing';
  const footer=job==='Footer Slab';
  const result=calculate(job,length,fence?1:width,waste,values,footingRuns,stemWall);
  const slab=(job==='Concrete'||footer)&&result.length>0;
  const totalWithWaste=slab?quantityWithWaste(result[0].quantityNeeded,waste):0;
  const volume=readyMixOrderYards(totalWithWaste);
  const breakdown=footer&&slab?slabConcreteVolumes(job,length,width,values,footingRuns):null;
  const bagCount=slab?materialLineTotal({...result[0],unitPrice:1}).packsToBuy:0;
  const offer=slab&&ready&&yard>0&&delivery!=null&&delivery>=0;
  if(offer) result[0]={name:'Ready-mix concrete',unit:'cu yd',quantityNeeded:volume,packSize:0.01,wastePercent:0,
    specNotes:'Includes waste. Confirm delivery minimum and supplier increment.'};
  const match=q.dimensions?.match(/(\d+(?:\.\d+)?)\s*(?:ft|')?\s*[x×]\s*(\d+(?:\.\d+)?)/i);
  function choose(name){select(name);edit(jobs[name]);setFootingRuns([]);setStemWall(null);R(false);setNote('');}
  function add(auto){
    const lines=result.map(m=>({...m,id:crypto.randomUUID(),priceStatus:'unpriced'}));
    if(slab&&!offer&&bag>0) Object.assign(lines[0],{unitPrice:bag,priceStatus:'confirmed'});
    // Ready mix uses a single quoted lot, avoiding per-hundredth currency rounding.
    if(offer) Object.assign(lines[0],{name:readyMixDeliveryName(volume),quantityNeeded:1,packSize:1,unit:'lot',
      unitPrice:round2(volume*yard+delivery),priceStatus:'confirmed',specNotes:'Delivered price including '+money(delivery)+' delivery'});
    const existing=q.materials.slice();
    const unique=[];
    let count=0;
    for(const m of lines){
      const index=existing.findIndex(old=>key(old)===key(m));
      if(index<0) unique.push(m);
      else if(existing[index].quantityNeeded!==m.quantityNeeded||existing[index].wastePercent!==m.wastePercent||m.unitPrice>0){
        existing[index]={...m,id:existing[index].id};
        count++;
      }
    }
    if(count&&!window.confirm('Replace quantities and reset prices on '+count+' matching lines? Other lines stay unchanged.')) return;
    let dimensions=fence?length+' ft':length+' x '+width+' ft';
    if(slab) dimensions+=' · '+values['Thickness (in)']+' in thick';
    if(footer){
      const footing=values[footingLengthField]==null?'Perimeter footing':`${values[footingLengthField]} linear ft of footing`;
      const footingDepth=stemWall?'thick':'below slab';
      dimensions+=` · ${footing}, ${values['Footing width (in)']} in wide, ${values['Footing depth below slab (in)']} in ${footingDepth}`;
      if(footingRuns.length) dimensions+=` · Additional footing runs (${footingRuns.length})`;
      if(stemWall){
        dimensions+=` · Block stem wall, ${stemWall.heightIn} in from top of footing to finished floor`;
        if(stemWall.lengthFt!=null) dimensions+=`, ${stemWall.lengthFt} linear ft`;
      }
    }
    const apply=auto?applyAndPrice:change;
    apply({materials:[...existing,...unique],jobType:q.jobType||(calculatorLabels[job]??job),dimensions,
      calculation:{job,length,width:fence?1:width,waste,values,...(footer&&footingRuns.length?{footingRuns}:{}),
        ...(footer&&stemWall?{stemWall}:{})}});
    setNote('Added '+unique.length+' and updated '+count+' matching lines. Review other packs and previously added items separately.');
  }
  return <details id="calculator" className="tool"><summary>Calculate materials from measurements</summary>
    <Pick label="Calculator" options={Object.keys(jobs)} value={job} onChange={choose} labels={calculatorLabels}/>
    <p>Use actual surface dimensions in feet. Check coverage, supports, fastening, cuts and local requirements against your plans. Defaults are editable allowances.</p>
    {match&&!fence&&<button className="secondary" onClick={()=>{L(+match[1]);W(+match[2]);}}>Use {match[1]} × {match[2]} feet</button>}
    <div className="grid">
      <Num label="Length (ft)" value={length} onChange={L}/>
      {!fence&&<Num label="Width (ft)" value={width} onChange={W}/>}
      {Object.entries(values)
        .filter(([field])=>!hiddenCalculatorFields.has(field)&&!primaryFootingFields.includes(field))
        .map(([field,value])=><Num key={field} label={field}
          value={value} onChange={v=>edit({...values,[field]:v})}/>)}
      <Num label="Waste allowance (%)" value={waste} onChange={extra}/>
    </div>
    {footer&&<>
      <p>Use the slab’s outside dimensions. {stemWall?'Enter the thickness of the concrete footing itself.':'Measure footing depth from the underside of the slab.'} Leave the primary length blank for a full perimeter. Where runs meet, exclude any overlap from the added lengths.</p>
      <fieldset>
        <legend>Primary footing</legend>
        {values[footingLengthField]==null&&length>0&&width>0&&values['Footing width (in)']>=6*Math.min(length,width)&&
          <p>For a full perimeter, footing width must be under half the slab’s shortest side.</p>}
        <div className="grid">
          {primaryFootingFields.map(field=>{
            const label=field===footingLengthField?'Footing length (linear ft)':field;
            return <Num key={field} label={stemWall&&field==='Footing depth below slab (in)'?'Footing thickness (in)':label}
              value={values[field]} onChange={value=>edit({...values,[field]:value})}/>;
          })}
        </div>
      </fieldset>
      {footingRuns.map((run,index)=><fieldset key={index}>
        <legend>Additional footing run {index+1}</legend>
        <div className="grid">
          {Object.entries(runFields).map(([field,label])=><Num key={field} label={stemWall&&field==='depthIn'?'Footing thickness (in)':label}
            value={run[field]} onChange={value=>setFootingRuns(runs=>runs.map((item,i)=>i===index?{...item,[field]:value}:item))}/>)}
        </div>
        <button type="button" className="secondary" onClick={()=>setFootingRuns(runs=>runs.filter((_,i)=>i!==index))}>
          Remove footing run {index+1}
        </button>
      </fieldset>)}
      <button type="button" className="secondary" onClick={()=>setFootingRuns(runs=>[...runs,{lengthFt:null,widthIn:null,depthIn:null}])}>
        Add footing run
      </button>
      <label className="check"><input type="checkbox" checked={stemWall!=null}
        onChange={e=>setStemWall(e.target.checked?stemWallDefaults:null)}/>Include block stem wall</label>
      {stemWall&&<fieldset>
        <legend>Block stem wall</legend>
        <p>Measure wall height from the top of the footing to the finished floor. Leave wall length blank to use the primary footing’s centerline. Use nominal block dimensions including the mortar joints.</p>
        <div className="grid">
          {Object.entries(stemWallFields).map(([field,label])=><Num key={field} label={label} value={stemWall[field]}
            onChange={value=>setStemWall({...stemWall,[field]:value})}/>)}
        </div>
      </fieldset>}
    </>}
    {slab&&<>
      {breakdown&&<ConcreteBreakdown volumes={breakdown} {...{totalWithWaste,waste}}/>}
      <p>{footer&&'Order estimate · '}{bagCount} bags or {volume} cu yd including waste. Verify base, reinforcement and order minimums.</p>
      <div className="grid"><Num label="Bag price ($)" value={bag} onChange={B}/>
        <Num label="Ready mix per yard ($)" value={yard} onChange={Y}/>
        <Num label="Delivery fee ($)" value={delivery} onChange={D}/></div>
      {bag>0&&<p>Bagged {money(bagCount*bag)}</p>}
      {yard>0&&delivery>=0&&delivery!=null&&<label className="check"><input type="checkbox" checked={ready} onChange={e=>R(e.target.checked)}/>Use delivered mix · {money(volume*yard+delivery)}</label>}
    </>}
    {result.map(m=>{
      const packs=materialLineTotal({...m,unitPrice:1}).packsToBuy;
      const order=m.name===stemWallBlockName?`${packs} blocks to buy`:`${packs} packs of ${m.packSize}`;
      return <p key={m.name}><b>{m.name}</b> · {round2(m.quantityNeeded)} {m.unit} · {m.wastePercent}% waste · {offer&&m===result[0]?'1 lot':order}</p>;
    })}
    <p>Applying replaces the job dimensions with the measurements above. For multi-part jobs, edit the final scope to include all areas.</p>
    <button disabled={!result.length||result.length+q.materials.length>100} onClick={()=>add(false)}>Add calculated materials</button>
    <button className="secondary" disabled={!result.length||result.length+q.materials.length>100}
      onClick={()=>add(true)}>Apply & price</button>
    {note&&<p role="status">{note}</p>}
  </details>;
}
