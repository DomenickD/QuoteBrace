const {randomUUID}=require('node:crypto');
const {pool}=require('../db');
const {check,number,text,createQuote,blankMaterial,validateMaterial}=require('./model');
const {stores,tiers}=require('./estimate.mjs');
const {round2}=require('./calc.mjs');

async function catalog(owner){
  const {rows}=await pool.query('SELECT body FROM material_prices WHERE owner=$1 ORDER BY recorded DESC,id',[owner]);
  return rows.map(r=>r.body);
}
async function tools(owner){
  const {rows}=await pool.query('SELECT kind,name,body FROM estimating WHERE owner=$1 ORDER BY name',[owner]);
  return {catalog:await catalog(owner),prefs:rows.find(r=>r.kind==='prefs')?.body||{},
    templates:rows.filter(r=>r.kind==='template').map(r=>r.name)};
}
async function put(owner,kind,name,body){
  await pool.query(`INSERT INTO estimating VALUES($1,$2,$3,$4)
    ON CONFLICT(owner,kind,name) DO UPDATE SET body=excluded.body`,[owner,kind,name,JSON.stringify(body)]);
}
function preferences(data){
  return {store:stores.includes(data.store)?data.store:'',tier:tiers.includes(data.tier)?data.tier:'Standard',
    area:text(data.area||'',100),brands:text(data.brands||'',200)};
}
function template(q){
  const {jobType,dimensions,measurements,calculation,baseDays,bufferDays,crew,otherCosts,targetMarginPercent}=q;
  const materials=q.materials.map(({name,specNotes,unit,packSize,wastePercent,quantityNeeded,brand,tier})=>
    blankMaterial({name,specNotes,unit,packSize,wastePercent,quantityNeeded,brand,tier}));
  return {jobType,dimensions,measurements,calculation,baseDays,bufferDays,crew,otherCosts,targetMarginPercent,materials};
}
async function start(owner,name,source){
  const {rows}=await pool.query('SELECT kind,body FROM estimating WHERE owner=$1 AND (kind=\'prefs\' OR name=$2)',[owner,name]);
  const area=rows.find(r=>r.kind==='prefs')?.body.area||'';
  const copy=source||rows.find(r=>r.kind==='template')?.body;
  check(!name||copy,'Template not found.',404);
  return {...createQuote(owner),preferredStore:area,...(copy?template(copy):{})};
}
function price(m,area,date,origin){
  const {name,specNotes,unit,packSize,unitPrice,store,sourceTitle,sourceUrl}=m;
  return {id:randomUUID(),name,specNotes,unit,packSize,unitPrice,store,sourceTitle,sourceUrl,
    area:area||'',brand:m.brand||'',tier:m.tier||'Standard',date,origin};
}
function ledger(q,data){
  const prices=[];
  if(data.action==='check'){
    check(q.materials.some(m=>m.id===data.id) && typeof data.done==='boolean');
    q.purchased={...q.purchased,[data.id]:data.done};
  } else if(data.action==='actual'){
    q.actual={labor:number(data.labor),other:number(data.other)};
  } else if(data.action==='receipt'){
    const {store,date,lines}=data;
    check(stores.includes(store)&&Array.isArray(lines)&&lines.length&&lines.length<=100,'Check store and receipt items.');
    check(typeof date==='string'&&/^\d{4}-\d\d-\d\d$/.test(date)&&Number.isFinite(Date.parse(date)) &&
      new Date(date).toISOString().startsWith(date)&&Date.parse(date)<=Date.now()+14*3600000,'Check purchase date.');
    const items=lines.map(line=>{
      const match=q.materials.find(m=>m.id===line.materialId);
      check(text(line.name),'Enter each purchased product.');
      const count=number(line.count,0.001);
      const unitPrice=number(line.unitPrice,0.01);
      const m=match||validateMaterial(blankMaterial({name:line.name,unit:'each'}));
      prices.push(price({...m,store,unitPrice,sourceUrl:null,sourceTitle:'Reviewed receipt'},q.preferredStore,date+'T00:00:00Z','Receipt'));
      return {name:text(line.name),count,unitPrice,total:round2(count*unitPrice),materialId:match?.id};
    });
    const tax=number(data.tax);
    const total=round2(items.reduce((sum,i)=>sum+i.total,tax));
    q.receipts=[...(q.receipts||[]),{id:randomUUID(),store,date,items,tax,total}];
  } else check(false,'Unknown job action.');
  return prices;
}
module.exports={catalog,tools,put,preferences,template,start,price,ledger};
