import React,{useEffect,useRef,useState} from 'react';
import {api} from '../api';
import {stores} from '../../../server/src/quotes/estimate.mjs';
import {materialLineTotal,round2} from '../../../server/src/quotes/calc.mjs';
import {Num,Pick,money} from './Estimator';

function buyLink(m){
  const query=encodeURIComponent([m.brand,m.name,m.specNotes].filter(Boolean).join(' '));
  return m.sourceUrl || [
    'https://www.lowes.com/search?searchTerm=',
    'https://www.homedepot.com/s/',
    'https://www.google.com/search?q=site%3Amobilehomedepot.net%20'
  ][stores.indexOf(m.store)]+query;
}

function Scan({q,kind,run,review}){
  const input=useRef();
  function scan(file){
    if(!file) return;
    run(async()=>{
      if(file.size>20000000) throw Error('Use an image smaller than 20 MB.');
      const bitmap=await createImageBitmap(file);
      const canvas=document.createElement('canvas');
      const scale=Math.min(1,1600/Math.max(bitmap.width,bitmap.height));
      canvas.width=Math.round(bitmap.width*scale);
      canvas.height=Math.round(bitmap.height*scale);
      canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);
      bitmap.close();
      let image;
      for(const quality of [.86,.68,.48,.3]){
        image=canvas.toDataURL('image/jpeg',quality).split(',')[1];
        if(image.length<460000) break;
      }
      if(!image||image.length>=460000) throw Error('Crop your photo and try again.');
      review(await api.post('/'+q.id+'/photo',{kind,image}));
    },'Reading photo…');
  }
  return <div>
    <input hidden aria-label={kind+' image'} type="file" accept="image/*" ref={input}
      onChange={e=>{scan(e.target.files[0]);e.target.value='';}}/>
    <button className="secondary" onClick={()=>input.current.click()}>{kind==='site'?'Analyze job photo':'Scan receipt'}</button>
    <p>Sends this photo to Gemini. Crop out private details. Review before saving.</p>
  </div>;
}

export function Capture({q,run,append}){
  const [listening,set]=useState(false);
  const [error,warn]=useState('');
  const speech=useRef();
  useEffect(()=>()=>{speech.current?.abort();},[]);
  function voice(){
    if(listening) return speech.current.stop();
    const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;
    if(!Recognition) return warn('Use keyboard dictation in this browser.');
    const mic=speech.current=new Recognition();
    mic.lang='en-US';
    mic.onresult=e=>append(e.results[0][0].transcript);
    mic.onend=()=>set(false);
    mic.onerror=()=>{warn('Voice unavailable. Check microphone access or use keyboard dictation.');set(false);};
    try{warn('');mic.start();set(true);}catch{mic.onerror();}
  }
  return <details><summary>Voice & job photos</summary>
    <p>Browser dictation may send audio to your browser provider. Review the text before sending.</p>
    <button className="secondary" onClick={voice}>{listening?'Stop listening':'Start dictation'}</button>
    {error&&<p>{error}</p>}
    <Scan {...{q,run}} kind="site" review={r=>r.description?append(r.description):warn('No visible scope detected.')}/>
  </details>;
}
const blank=()=>({store:'',date:new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10),tax:0,lines:[]});
const sum=values=>round2(values.reduce((n,x)=>n+x,0));
export function JobPanel({q,run,saved,totals,live,refresh}){
  const [receipt,set]=useState(blank);
  const [actual,edit]=useState(q.actual||{labor:null,other:null});
  const receipts=q.receipts||[];
  const materials=sum(receipts.map(r=>r.total));
  const cost=q.actual?sum([materials,q.actual.labor,q.actual.other]):null;
  function post(action,data){
    run(async()=>{
      saved(await api.post('/'+q.id+'/job',{action,version:q.version,...data}));
      if(action==='receipt'){set(blank());await refresh();}
    });
  }
  function patch(data){set({...receipt,...data});}
  function update(i,data){patch({lines:receipt.lines.map((item,j)=>i===j?{...item,...data}:item)});}
  function review(result){
    const lines=(result.lines||[]).slice(0,100).map(item=>({name:item.name||'',count:item.count??null,unitPrice:item.unitPrice??null}));
    if(!lines.length) throw Error('No items detected. Enter the receipt manually.');
    set({store:stores.includes(result.store)?result.store:'',date:result.date||'',tax:result.tax??null,lines});
  }
  return <section className="job-panel"><small>Field tools · Private</small>
    <details><summary>Shopping list · {q.materials.filter(m=>q.purchased?.[m.id]).length} / {q.materials.length} purchased</summary>
      {[...stores,'Unassigned'].map(store=>{
        const lines=q.materials.filter(m=>(m.store||'Unassigned')===store);
        return lines.length>0&&<article key={store}><h2>{store} · {money(sum(lines.map(m=>materialLineTotal(m).lineTotal)))}</h2>
          {lines.map(m=><div key={m.id}>
            <label className="check"><input type="checkbox" checked={!!q.purchased?.[m.id]} onChange={e=>post('check',{id:m.id,done:e.target.checked})}/>
              {materialLineTotal(m).packsToBuy} × {m.name} · {m.packSize} {m.unit} / pack · {money(materialLineTotal(m).lineTotal)}</label>
            <p>{m.brand} {m.specNotes} {(m.sourceUrl||m.store)&&<a href={buyLink(m)} target="_blank" rel="noreferrer">{m.sourceUrl?'Product':'Find in store'} ↗</a>}</p>
          </div>)}
        </article>;
      })}
    </details>
    <details><summary>Receipts & expenses · {money(materials)}</summary>
      {receipts.map(r=><details key={r.id}><summary>{r.date} · {r.store} · {money(r.total)}</summary>
        {r.items.map((i,j)=><p key={j}>{i.count} × {i.name} · {money(i.total)}</p>)}Tax {money(r.tax)}</details>)}
      {live&&!receipt.lines.length&&<Scan {...{q,run,review}} kind="receipt"/>}
      <div className="grid">
        <Pick label="Receipt store" value={receipt.store} options={stores} empty="Choose store" onChange={store=>patch({store})}/>
        <label>Purchase date<input type="date" value={receipt.date} onChange={e=>patch({date:e.target.value})}/></label>
      </div>
      {receipt.lines.map((line,i)=><article key={i}>
        <label>Purchased product<input value={line.name} onChange={e=>update(i,{name:e.target.value})}/></label>
        <label>Match exact pack<select value={line.materialId||''} onChange={e=>update(i,{materialId:e.target.value})}>
          <option value="">New item · each</option>
          {q.materials.map(m=><option key={m.id} value={m.id}>{m.name} · {m.specNotes} · {m.packSize} {m.unit}</option>)}
        </select></label>
        <div className="grid">
          <Num label="Pack count" value={line.count} onChange={count=>update(i,{count})}/>
          <Num label="Paid per pack ($)" value={line.unitPrice} onChange={unitPrice=>update(i,{unitPrice})}/>
        </div>
        <button className="link" onClick={()=>patch({lines:receipt.lines.filter((_,j)=>i!==j)})}>Remove item</button>
      </article>)}
      <button className="secondary" onClick={()=>patch({lines:[...receipt.lines,{name:'',count:1,unitPrice:null}]})}>Add receipt item</button>
      {!!receipt.lines.length&&<>
        <Num label="Receipt tax ($)" value={receipt.tax} onChange={tax=>patch({tax})}/>
        <p>Check item names, packs and prices. Posting adds costs to this job and prices to your catalog.</p>
        <button disabled={!receipt.store||!receipt.date||receipt.tax==null||receipt.tax<0||receipt.lines.some(l=>!l.name.trim()||!(l.count>0&&l.unitPrice>0))}
          onClick={()=>post('receipt',receipt)}>Post receipt · {money(sum([receipt.tax,...receipt.lines.map(l=>round2(l.count*l.unitPrice))]))}</button>
      </>}
    </details>
    <details><summary>Estimated vs actual profit</summary>
      <p>Enter total job costs. Materials include posted receipts and purchase tax. Profit uses the pre-tax quote, not payments collected.</p>
      <div className="grid">
        <Num label="Actual labor ($)" value={actual.labor} onChange={labor=>edit({...actual,labor})}/>
        <Num label="Actual other costs ($)" value={actual.other} onChange={other=>edit({...actual,other})}/>
      </div>
      <button disabled={actual.labor==null||actual.other==null} onClick={()=>post('actual',actual)}>Save actual costs</button>
      <table><thead><tr><th>Job</th><th>Estimate</th><th>Actual</th></tr></thead>
        <tbody>{[['Materials',totals.materialsTotal,materials],['Labor',totals.crewTotal,q.actual?.labor],['Other',q.otherCosts,q.actual?.other],
          ['Total',totals.estimatedCost,cost],['Profit',totals.estimatedProfit,cost==null?null:round2(totals.preTaxQuote-cost)]].map(([label,a,b])=>
          <tr key={label}><th>{label}</th><td>{money(a)}</td><td>{money(b)}</td></tr>)}</tbody>
      </table>
    </details>
  </section>;
}
