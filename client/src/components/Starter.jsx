import React,{useState} from 'react';
import {api} from '../api';
import materials from '../starter.json';
import {key,stores,storeLink,sameArea} from '../../../server/src/quotes/estimate.mjs';

const byKey=new Map(materials.map(m=>[key(m),m]));
const categories=[...new Set(materials.map(m=>m.category))];
const mobile=stores[2];
export const starterCount=materials.length;
export const starterFor=m=>byKey.get(key(m));
export function findStarters(query){
  const terms=query.toLowerCase().trim().split(/\s+/);
  return materials.filter(m=>{
    const text=[m.category,m.name,m.specNotes,m.detail,...Object.keys(m.products),...Object.values(m.products).flatMap(p=>[p.brand,p.sku,p.model])].join(' ').toLowerCase();
    return terms.every(t=>text.includes(t));
  });
}
export function starterLink(store,m){
  if(store===mobile)return 'https://www.mobilehomedepot.net/';
  return m.products[store]?.sourceUrl||storeLink(store,{...m,specNotes:m.specNotes||m.detail});
}
const dollars=value=>'$'+value.toFixed(2);
export const referenceDate='2026-12-19';

export function Starter({catalog,prefs,run,refresh,filter}){
  const [store,choose]=useState(prefs.store||'Home Depot');
  const [area,locate]=useState(prefs.area||'');
  const [group,filterGroup]=useState('');
  const [selected,set]=useState({});
  const [message,say]=useState('');
  const [limit,show]=useState(12);
  const [review,setReview]=useState(false);
  const count=Object.keys(selected).length;
  const items=review?materials.filter(m=>Object.hasOwn(selected,key(m))):findStarters(filter).filter(m=>!group||m.category===group);
  const saved=new Map();
  for(const p of catalog){
    if(p.store===store&&sameArea(p.area,area)&&!saved.has(key(p)))saved.set(key(p),p);
  }
  items.sort((a,b)=>score(b)-score(a));
  function score(m){
    if(store===mobile)return Number(m.category==='Mobile home');
    return m.products[store]?.price?2:m.products[store]?1:0;
  }
  function edit(m,value){
    const next={...selected};
    if(value===undefined)delete next[key(m)];
    else next[key(m)]=value;
    if(!Object.keys(next).length)setReview(false);
    set(next);say('');
  }
  function save(){
    run(async()=>{
      const rows=Object.entries(selected).map(([id,value])=>{
        const {name,unit,packSize,specNotes,products}=byKey.get(id);
        const product=products[store];
        return {name,unit,packSize,specNotes,store,area,brand:product?.brand,sku:product?.sku,
          url:product?.sourceUrl,unitPrice:Number(value)};
      });
      const result=await api.post('/prices',{rows});
      setReview(false);set({});say('Added '+result.added+' local prices. Existing quotes unchanged.');
      await refresh();
    });
  }
  return <details className="starter" open={filter.trim()?true:undefined}>
    <summary>Starter materials · {items.length} matches</summary>
    <p>Check your local pack and price before selecting. Reference prices from public listings reviewed {referenceDate} may vary by location. Only checked rows are saved.</p>
    <div className="grid">
      <label>Starter store<select disabled={!!count} value={store} onChange={e=>{choose(e.target.value);show(12);say('');}}>
        {stores.map(s=><option key={s}>{s}</option>)}
      </select></label>
      <label>Price area / ZIP<input disabled={!!count} value={area} onChange={e=>{locate(e.target.value);say('');}}/></label>
      <label>Trade<select disabled={review} aria-label="Trade" value={group} onChange={e=>{filterGroup(e.target.value);show(12);}}>
        <option value="">All trades</option>{categories.map(c=><option key={c}>{c}</option>)}
      </select></label>
    </div>
    {store===mobile&&<p>Contact your local Mobile Home Depot for stock, size and price. Mobile home parts appear first.</p>}
    {count>0&&<div className="actions starter-save">
      <button disabled={Object.values(selected).some(v=>!(Number(v)>0))} onClick={save}>Save verified prices ({count})</button>
      <button className="link" onClick={()=>setReview(!review)}>{review?'Show all':'Review selected'}</button>
      <button className="link" onClick={()=>{set({});setReview(false);}}>Clear selections</button>
    </div>}
    {message&&<p role="status">{message}</p>}
    {items.slice(0,review?count:limit).map(m=>{
      const id=key(m),product=m.products[store],old=saved.get(id);
      const checked=Object.hasOwn(selected,id);
      return <div className="starter-row" key={id}>
        <div><strong>{m.name}</strong> · {m.packSize} {m.unit}
          <div>{[m.specNotes,m.detail,product?.brand,product?.model&&'Model '+product.model,product?.sku&&'SKU '+product.sku].filter(Boolean).join(' · ')}</div>
          <a href={starterLink(store,m)} target="_blank" rel="noreferrer">{store===mobile?'Contact store':product?'Check listing':'Search store'} ↗</a>
          {product?.price&&' · Reference '+dollars(product.price)}
        </div>
        {old?<strong>Saved {dollars(old.unitPrice)} · {old.date.slice(0,10)}</strong>:<>
          <label className="check"><input type="checkbox" checked={checked} onChange={e=>edit(m,e.target.checked?(product?.price?.toFixed(2)??''):undefined)}/>Verify {m.name} {m.specNotes}</label>
          {checked&&<label>Local price per pack ($)<input inputMode="decimal" value={selected[id]} onChange={e=>edit(m,e.target.value)}/></label>}
        </>}
      </div>;
    })}
    {!review&&items.length>limit&&<button className="secondary" onClick={()=>show(limit+24)}>Show more materials</button>}
  </details>;
}
