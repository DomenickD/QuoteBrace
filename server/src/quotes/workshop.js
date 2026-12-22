const {randomUUID}=require('node:crypto');
const {pool}=require('../db');
const invoiceThemes=require('./invoice-themes.json');
const {check,number,text,createQuote,blankMaterial,validateMaterial}=require('./model');
const {stores,tiers,productUrl,productKey}=require('./estimate.mjs');
const {round2}=require('./calc.mjs');

async function catalog(owner){
  const {rows}=await pool.query("SELECT body FROM material_prices WHERE owner=$1 ORDER BY recorded DESC, body->>'addedAt' DESC NULLS LAST,id",[owner]);
  return rows.map(r=>r.body);
}
async function tools(owner){
  const {rows}=await pool.query('SELECT kind,name,body FROM estimating WHERE owner=$1 ORDER BY name',[owner]);
  return {catalog:await catalog(owner),prefs:rows.find(r=>r.kind==='prefs')?.body||{},
    profile:rows.find(r=>r.kind==='profile'&&r.name==='business')?.body||{},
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
function businessProfile(data){
  const invoiceTheme=data.invoiceTheme ?? 'classic';
  check(typeof invoiceTheme==='string' && Object.hasOwn(invoiceThemes,invoiceTheme),'Choose an invoice PDF theme.');
  return {businessName:text(data.businessName||'',200), address:text(data.address||'',500),
    phone:text(data.phone||'',50), email:text(data.email||'',200),
    website:text(data.website||'',200), license:text(data.license||'',100),
    defaultTerms:text(data.defaultTerms||'',2000), invoiceTheme};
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
    sku:m.sku||'',productId:m.productId||'',area:area||'',brand:m.brand||'',tier:m.tier||'Standard',date,origin};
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
      prices.push(price({...m,store,unitPrice,sku:m.store===store?m.sku:'',productId:m.store===store?m.productId:'',sourceUrl:m.store===store?m.sourceUrl:null,sourceTitle:'Reviewed receipt'},q.preferredStore,date+'T00:00:00Z','Receipt'));
      return {name:text(line.name),count,unitPrice,total:round2(count*unitPrice),materialId:match?.id};
    });
    const tax=number(data.tax);
    const total=round2(items.reduce((sum,i)=>sum+i.total,tax));
    q.receipts=[...(q.receipts||[]),{id:randomUUID(),store,date,items,tax,total}];
  } else check(false,'Unknown job action.');
  return prices;
}
async function recordPrices(owner,rows){
  check(Array.isArray(rows)&&rows.length>0&&rows.length<=250,'Submit 1–250 prices.');
  const prices=rows.map((row,index)=>{
    check(row&&typeof row==='object');
    const {store,date}=row;
    const prefix='Price row '+(index+1)+': ';
    check(stores.includes(store),prefix+'choose a supported supplier.');
    check(typeof row.name==='string'&&typeof row.unit==='string'&&Number.isFinite(row.packSize),prefix+'name, unit and pack are required.');
    const sourceUrl=productUrl(store,text(row.url||'',1500));
    check(!row.url||sourceUrl,prefix+'use an HTTPS product link from the selected retailer.');
    check(!date||(typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(date))
      &&new Date(date).toISOString().startsWith(date)&&Date.parse(date)<=Date.now()),prefix+'check the date.');
    const unitPrice=number(row.unitPrice,0.01);
    check(round2(unitPrice)===unitPrice,prefix+'enter dollars and cents.');
    const m=validateMaterial(blankMaterial({name:row.name,specNotes:row.specNotes||'',unit:row.unit,
      packSize:row.packSize,unitPrice,store,sku:text(row.sku||'',100),productId:text(row.productId||'',100),
      brand:text(row.brand||'',100),tier:row.tier||'Standard',sourceUrl,sourceTitle:store}));
    check(tiers.slice(0,3).includes(m.tier),prefix+'unknown quality.');
    return price(m,text(row.area||'',100),date&&date!==new Date().toISOString().slice(0,10)?date+'T00:00:00.000Z':new Date().toISOString(),'Price book');
  });
  const seen=new Set();
  for(const p of prices){
    const id=productKey(p)+p.date.slice(0,10);
    check(!seen.has(id),'Duplicate product and date. Review the list before saving.');
    seen.add(id);
  }
  const {rowCount}=await pool.query(`INSERT INTO material_prices(id,owner,recorded,body)
    SELECT p->>'id',$1,(p->>'date')::timestamptz,p FROM jsonb_array_elements($2::jsonb) p
    ON CONFLICT(id) DO NOTHING`,[owner,JSON.stringify(prices.map(p=>({...p,addedAt:new Date().toISOString(),
      id:require('node:crypto').createHash('sha256').update(JSON.stringify([owner,productKey(p),p.date.slice(0,10),p.unitPrice,p.productId,p.sourceUrl,p.name,p.brand,p.tier,p.specNotes])).digest('hex')
    })))]);
  return {added:rowCount};
}
module.exports={recordPrices,catalog,tools,put,preferences,businessProfile,template,start,price,ledger};
