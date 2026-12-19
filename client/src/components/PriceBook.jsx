import {Starter,starterCount,starterFor,starterLink,referenceDate} from './Starter';
import React,{useState} from 'react';
import Papa from 'papaparse';
import {api} from '../api';
import {stores,choices,productKey,storeLink,sameArea,fresh,productUrl} from '../../../server/src/quotes/estimate.mjs';
import {materialLineTotal} from '../../../server/src/quotes/calc.mjs';

const cash=n=>n.toLocaleString('en-US',{style:'currency',currency:'USD'});
const header='store,name,unit,packSize,unitPrice,sku,productId,url,area,brand,tier,specNotes,date';
const fields=header.split(',');
const example=header+'\nHome Depot,Concrete mix,cu ft,0.6,6.25,EXAMPLE,,,12345,Sample,Standard,Bag yield 0.6 cu ft,2025-01-01';
function parse(input){
  const result=Papa.parse(input.trim(),{skipEmptyLines:'greedy',header:true,
    delimitersToGuess:[',','\t',';'],transformHeader:h=>fields.find(f=>f.toLowerCase()===h.trim().toLowerCase())||h});
  if(result.errors.length||Object.keys(result.meta.renamedHeaders||{}).length||
    !fields.slice(0,5).every(f=>result.meta.fields?.includes(f))||result.meta.fields.some(f=>!fields.includes(f))){
    throw Error('Check the header and column count. Use the sample format below.');
  }
  if(!result.data.length||result.data.length>250) throw Error('Choose 1–250 rows per import.');
  return result.data.map((row,i)=>{
    const values=Object.fromEntries(Object.entries(row).map(([k,v])=>[k,v.trim()]));
    const store=stores.find(s=>s.toLowerCase()===values.store.replace('’',"'").toLowerCase());
    const unitPrice=Number(values.unitPrice.replace(/^\$/,''));
    const packSize=Number(values.packSize);
    if(!store||!values.name||!values.unit||!(packSize>0&&unitPrice>0&&Number.isFinite(unitPrice)&&Number.isFinite(packSize)))
      throw Error('Check supplier, material, pack and price in row '+(i+1)+'.');
    return {...values,store,unitPrice,packSize};
  });
}

export function PriceSheet({q,settings}){
  const [store,select]=useState(settings.prefs.store||stores[0]);
  const products=new Map();
  for(const m of q.materials){
    const saved=choices(m,settings.catalog,settings.prefs,q.preferredStore)
      .find(p=>p.store===store&&sameArea(p.area,q.preferredStore));
    const source=saved||(m.store===store?m:starterFor(m)?.products[store]||{});
    const row={store,name:m.name,specNotes:m.specNotes,unit:m.unit,packSize:m.packSize,
      sku:source.sku,productId:source.productId,url:productUrl(store,source.sourceUrl),
      brand:source.brand||m.brand,tier:source.tier||m.tier,area:q.preferredStore};
    products.set(productKey(row),fields.map(f=>row[f]??''));
  }
  const csv=Papa.unparse({fields,data:[...products.values()]},{escapeFormulae:true});
  return <details>
    <summary>Download a pricing sheet</summary>
    <p>Fill in the verified pack prices, remove unused rows and import this CSV in the price book on the Quotes page.</p>
    <label>Sheet store<select value={store} onChange={e=>select(e.target.value)}>
      {stores.map(s=><option key={s}>{s}</option>)}
    </select></label>
    <a download="material-prices.csv" href={'data:text/csv;charset=utf-8,'+encodeURIComponent(csv)}>Download material CSV</a>
  </details>;
}

function History({rows,verify}){
  const [p,last]=rows;
  const high=Math.max(...rows.map(r=>r.unitPrice));
  const percent=last?100*(p.unitPrice/last.unitPrice-1):0;
  return <details className="history">
    <summary>{p.name} · {p.store||'Manual'} · {cash(p.unitPrice)}
      {percent!==0&&' · '+(percent>0?'+':'')+percent.toFixed(1)+'%'}{!fresh(p)&&' · Check price'}</summary>
    <p>{[p.specNotes,p.brand,p.sku&&'SKU '+p.sku,p.productId,p.area,p.tier].filter(Boolean).join(' · ')} · {p.packSize} {p.unit} / pack</p>
    {p.store&&<div className="actions"><a href={storeLink(p.store,p)} target="_blank" rel="noreferrer">Open store ↗</a>
      <button className="secondary" onClick={()=>verify(p)}>Update price</button></div>}
    {rows.map(r=><div className="price-bar" key={r.id}>
      <span>{r.date.slice(0,10)} · {r.origin}</span><span>{cash(r.unitPrice)}</span>
      <i style={{width:100*r.unitPrice/high+'%'}}/>
    </div>)}
  </details>;
}

export function PriceBook({catalog,prefs,refresh,run}){
  const [csv,set]=useState(''),[rows,preview]=useState([]),[filter,find]=useState(''),[notice,say]=useState('');
  const groups=new Map();
  for(const p of catalog){
    const id=productKey(p);
    if(!groups.has(id)) groups.set(id,[]);
    groups.get(id).push(p);
  }
  const items=[...groups.values()].sort(([a],[b])=>Number(fresh(a))-Number(fresh(b)));
  const due=items.filter(([p])=>!fresh(p)).length;
  function load(text){set(text);preview([]);say('');}
  function verify(p){
    load(Papa.unparse({fields,data:[fields.map(f=>f==='url'?productUrl(p.store,p.sourceUrl):f==='date'?'':p[f]??'')]}));
    document.getElementById('price-import').open=true;
    document.getElementById('prices-csv').focus();
  }
  return <details className="tool"><summary>Price book · {items.length} saved · {starterCount} starter materials · {due} due for review</summary>
    <p>Check retailer links to verify local costs. Review lumber daily, concrete every 3 days, hardware every 14 and other items weekly.</p>
    <label>Search materials, store or SKU<input value={filter} onChange={e=>find(e.target.value)}/></label>
    <Starter {...{catalog,prefs,refresh,run,filter}}/>
    <details id="price-import"><summary>Import or update prices</summary>
      <p>Choose a CSV or paste spreadsheet rows with headers. The first five columns are required. Blank dates mean checked today. Use YYYY-MM-DD for older prices.</p>
      <a download="price-book.csv" href={'data:text/csv;charset=utf-8,'+encodeURIComponent(header+'\n')}>Download blank CSV</a>
      <pre>{example}</pre>
      <label>Supplier CSV<input type="file" accept=".csv,.tsv" onChange={e=>{
        const file=e.target.files[0];e.target.value='';
        if(file)run(async()=>{load('');if(file.size>300000)throw Error('Split the file into smaller batches.');load(await file.text());},'Reading file…');
      }}/></label>
      <label>Paste price rows<textarea id="prices-csv" value={csv} onChange={e=>load(e.target.value)}/></label>
      <button disabled={!csv.trim()} onClick={()=>{try{preview(parse(csv));say('');}catch(e){say(e.message);}}}>Preview prices</button>
      {rows.length>0&&<>
        <div className="price-preview">{rows.map((p,i)=><p key={i}>{p.store} · {p.name} · {p.specNotes} · {p.brand} · {p.tier} · {p.sku||p.productId} · {p.area} · {p.date||'Today'} · {cash(p.unitPrice)} / {p.packSize} {p.unit}</p>)}</div>
        <button onClick={()=>run(async()=>{
          const result=await api.post('/prices',{rows});
          load('');say('Prices added: '+result.added+'. Existing quotes unchanged.');await refresh();
        })}>Save {rows.length} prices</button>
      </>}
      {notice&&<p role="status">{notice}</p>}
    </details>

    {items.filter(([p])=>[p.name,p.store,p.brand,p.sku,p.productId].join(' ').toLowerCase().includes(filter.toLowerCase()))
      .map(group=><History key={group[0].id} rows={group} verify={verify}/>)}
  </details>;
}

export function ChangeNotice({m,catalog,area}){
  if(!m.unitPrice||!m.store) return null;
  const latest=catalog.find(p=>productKey({...m,area})===productKey(p)&&sameArea(p.area,area));
  if(!latest||latest.unitPrice===m.unitPrice||Date.parse(latest.date)<=(Date.parse(m.checkedAt)||0))return null;
  const diff=materialLineTotal({...m,unitPrice:latest.unitPrice}).lineTotal-materialLineTotal(m).lineTotal;
  return <p className="price-alert">Newer saved price {cash(latest.unitPrice)} · {diff>0?'+':''}{cash(diff)} in material cost.
    Your quote still uses {cash(m.unitPrice)}.</p>;
}

export function Comparison({m,settings,area,run,refresh}){
  const [editing,set]=useState(null);
  React.useEffect(()=>set(null),[m.name,m.specNotes,m.unit,m.packSize,m.store,m.brand,m.tier,area]);
  const options=choices(m,settings.catalog,settings.prefs,area);
  function patch(change){set({...editing,...change});}
  return <div className="store-links">
    <p>Saved prices per pack · {area||'No area selected'}. Check the local listing before confirming.</p>
    {stores.map(store=>{
      const prices=options.filter(p=>p.store===store&&sameArea(p.area,area));
      const p=prices[0];
      const starter=!p&&!(m.store===store&&(m.sku||m.productId||m.sourceUrl))?starterFor(m):null;
      const listing=starter?.products[store];
      const ref=m.brand&&listing?.brand&&m.brand.toLowerCase()!==listing.brand.toLowerCase()?null:listing;
      const product=p||ref||(m.store===store?m:{name:m.name,specNotes:m.specNotes,brand:m.brand});
      return <div key={store} className="store-price">
        <a target="_blank" rel="noreferrer" href={starter&&listing===ref?starterLink(store,starter):storeLink(store,product)}>{store} ↗</a>
        <span>{p?cash(p.unitPrice)+' · '+p.date.slice(0,10)+(fresh(p)?'':' · Check price'):ref?.price?
          'Reference '+cash(ref.price)+' · '+[ref.brand,starter.detail,referenceDate].filter(Boolean).join(' · '):'No saved price'}</span>
        <button className="link" onClick={()=>set({store,sku:product.sku||'',productId:product.productId||'',
          url:productUrl(store,product.sourceUrl)||'',brand:product.brand||'',tier:product.tier||'Standard',value:ref?.price?.toFixed(2)||''})}>Record price</button>
        {editing?.store===store&&<div className="price-edit">
          <p>{m.name} · {m.packSize} {m.unit} per pack. Only enter a price verified today for this pack.</p>
          <label>Verified pack price ($)<input inputMode="decimal" value={editing.value} onChange={e=>patch({value:e.target.value})}/></label>
          <div className="grid">
            <label>Store SKU<input value={editing.sku} onChange={e=>patch({sku:e.target.value})}/></label>
            <label>Product ID<input value={editing.productId} onChange={e=>patch({productId:e.target.value})}/></label>
          </div>
          <label>Product brand<input value={editing.brand} onChange={e=>patch({brand:e.target.value})}/></label>
          <label>Retailer product URL<input type="url" value={editing.url} onChange={e=>patch({url:e.target.value})}/></label>
          <div className="actions"><button onClick={()=>run(async()=>{
            const {value,...record}=editing;
            const unitPrice=Number(value.trim().replace(/^\$/,''));
            const result=await api.post('/prices',{rows:[{...record,name:m.name,specNotes:m.specNotes,packSize:m.packSize,unit:m.unit,area,unitPrice}]});
            if(!result.added) throw Error('This price is already recorded for today.');
            await refresh();set(null);
          })}>Save to price book</button><button className="link" onClick={()=>set(null)}>Cancel</button></div>
        </div>}
      </div>;
    })}
  </div>;
}
