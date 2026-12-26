const {reference}=require('./autofill');
const {stores,tiers,compatible,jobs,calculate} = require('./estimate.mjs');
const crypto = require('crypto');

function blankMaterial(overrides = {}) {
  return {
    id: `mat_${crypto.randomUUID()}`,
    name: 'New material',
    specNotes: '',
    quantityNeeded: 1,
    unit: 'each',
    packSize: 1,
    wastePercent: 0,
    unitPrice: null,
    priceStatus: 'unpriced', // 'unpriced' | 'needs_confirmation' | 'confirmed'
    sourceUrl: null,
    sourceTitle: null,
    store: null,
    checkedAt: null,
    searchCandidates: [],
    ...overrides,
  };
}

// seedMaterialTemplate: the one editable material template the job starts
// with (defaults to a blank line if none is supplied).
function createQuote(ownerUserId, seedMaterialTemplate) {
  const now = new Date().toISOString();
  return {
    id: `quote_${crypto.randomUUID()}`,
    ownerUserId,
    createdAt: now,
    updatedAt: now,
    status: 'draft', // 'draft' | 'finalized'
    finalizedAt: null,

    customer: { name:'', address:'', phone:'', email:'' },
    jobType: '',
    baseDays: null, // forces an explicit entry - no silent default job length
    bufferDays: 0,
    bufferNote: '',
    dimensions: '',
    materialPreferences: null,
    preferredStore: null,

    chatHistory: [], // [{ role: 'user'|'model', text }]
    materials: seedMaterialTemplate ? [blankMaterial(seedMaterialTemplate)] : [],
    crew: [],
    otherCosts: 0,
    targetMarginPercent: 25,
  };
}


function check(condition, publicMessage = 'Check numeric fields and required values.', status = 400) {
  if (!condition) throw Object.assign(new Error(), {publicMessage,status});
}

function number(value, min = 0, max = 10000000, message) {
  check(Number.isFinite(value) && value >= min && value <= max, message);
  return value;
}

function text(value, max = 500) {
  check(typeof value === 'string' && value.length <= max, 'Missing or oversized text field.');
  return value.trim();
}

function validateMaterial(m) {
  m.name = text(m.name);
  m.specNotes = text(m.specNotes);
  m.unit = text(m.unit,50);
  check(m.name && m.unit, 'Enter a material name and unit.');
  number(m.quantityNeeded,0.001);
  number(m.packSize,0.001);
  number(m.wastePercent,0,100);
  check(m.quantityNeeded/m.packSize <= 1000000, 'Check material quantities.');
  return m;
}

function assumptions(q,data) {
  q.otherCosts = number(data.otherCosts);
  q.targetMarginPercent = number(data.targetMarginPercent,0.01,99.99);
}

function updateDraft(q,data,workers,catalog=[]) {
  check(data?.version === q.version,'Quote changed elsewhere. Reopen it before editing.',409);
  for (const key of ['name','phone','email','address']) q.customer[key] = text(data.customer?.[key]);
  for(const key of ['directoryId','billingAddress']) {
    if(data.customer?.[key]) q.customer[key]=text(data.customer[key]);
    else delete q.customer[key];
  }
  check(!q.customer.email || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(q.customer.email), 'Check the contact email.');
  if(q.jobType!==data.jobType||q.dimensions!==data.dimensions) delete q.measurements;
  if (data.calculation) {
    const {job,length,width,waste,values,footingRuns,stemWall}=data.calculation;
    check(typeof job==='string'&&Object.hasOwn(jobs,job)&&values,'Unknown calculator.');
    if(job==='Concrete'&&values['Stakes per pack']===undefined)values['Stakes per pack']=1;
    const inputs=Object.fromEntries(Object.keys(jobs[job]).map(k=>[k,values[k]]));
    check(calculate(job,length,width,waste,inputs,footingRuns,stemWall).length,'Check calculator measurements.');
    q.calculation={job,length,width,waste,values:inputs};
    if(job==='Footer Slab'&&footingRuns?.length){
      q.calculation.footingRuns=footingRuns.map(({lengthFt,widthIn,depthIn})=>({lengthFt,widthIn,depthIn}));
    }
    if(job==='Footer Slab'&&stemWall!=null){
      const {lengthFt=null,heightIn,blockLengthIn,blockHeightIn}=stemWall;
      q.calculation.stemWall={lengthFt,heightIn,blockLengthIn,blockHeightIn};
    }
  } else delete q.calculation;
  q.jobType = text(data.jobType,4000);
  q.dimensions = text(data.dimensions);
  q.preferredStore = text(data.preferredStore || '',100);
  q.baseDays = data.baseDays==null ? null : number(data.baseDays,0.01,3650,'Enter how many days the job will take.');
  q.bufferDays = number(data.bufferDays,0,3650);
  q.bufferNote = text(data.bufferNote || '',2000);
  assumptions(q,data);
  check(Array.isArray(data.crew) && Array.isArray(data.materials) && data.materials.length<=100);
  const seen = new Set();
  q.crew = data.crew.map(c => {
    const worker = workers.find(w=>w.id===c.id);
    check(worker && !seen.has(c.id),'Select each saved worker only once.');
    seen.add(c.id);
    const payType=c.payType??worker.payType??'daily';
    check(['daily','hourly','weekly'].includes(payType),'Choose a pay type.');
    const hoursMode=payType==='hourly'?(c.hoursMode??'daily'):'daily';
    check(['daily','job'].includes(hoursMode),'Choose how to count hours.');
    const hoursPerDay=number(c.hoursPerDay===undefined?(worker.hoursPerDay??8):c.hoursPerDay,0.01,24,'Enter hours per day up to 24.');
    const totalHours=hoursMode==='job'&&c.totalHours!=null?number(c.totalHours,0.01,7300*24,'Enter positive job hours.'):null;
    return {id:worker.id,name:worker.name,payType,hoursMode,hoursPerDay,totalHours,
      dayRate:number(c.dayRate,0.01),days:q.baseDays==null?null:q.baseDays+q.bufferDays};
  });
  q.materials = data.materials.map(item => {
    const old = q.materials.find(m=>m.id===item.id);
    const m = blankMaterial();
    if (old && !seen.has(old.id)) m.id = old.id;
    seen.add(m.id);
    const fields = ['name','specNotes','unit','quantityNeeded','packSize','wastePercent'];
    for (const key of fields) m[key] = item[key];
    validateMaterial(m);
    if (old && fields.every(k=>old[k]===m[k])) Object.assign(m,old);
    m.brand=text(item.brand||'',100);
    m.tier=tiers.slice(0,3).includes(item.tier)?item.tier:'Standard';
    m.store=stores.includes(item.store)?item.store:null;
    if (old && (fields.some(k=>old[k]!==m[k]) || item.store!==old.store)) delete q.purchased?.[old.id];
    const status=item.priceStatus==='needs_confirmation'?'needs_confirmation':'confirmed';
    m.starterPrice=false;
    if(item.starterPrice&&item.unitPrice!=null&&!item.priceId){
      // Only the bundled listing can supply reference metadata. Never treat it as a local observation.
      if(old?.starterPrice&&m.sourceUrl===old.sourceUrl&&m.store===old.store&&old.unitPrice===item.unitPrice&&m.unitPrice===old.unitPrice){
        return {...m,starterPrice:true,priceStatus:status,brand:old.brand,tier:old.tier};
      }
      const ref=reference(m,m.store);
      check(ref&&ref.unitPrice===item.unitPrice,'Starter price changed. Check the listing or enter a local price.');
      return Object.assign(m,ref,{priceStatus:status});
    }
    if (item.priceId && item.unitPrice!=null) {
      const p=catalog.find(v=>v.id===item.priceId);
      check(p && compatible(m,p) && p.unitPrice===item.unitPrice,'Price no longer matches. Select it again.');
      return Object.assign(m,{priceId:p.id,sku:p.sku,productId:p.productId,store:p.store,brand:p.brand,tier:p.tier,unitPrice:p.unitPrice,
        priceStatus:status,sourceTitle:p.sourceTitle,sourceUrl:p.sourceUrl,checkedAt:p.date});
    }
    m.priceId=null;
    m.sku=null; m.productId=null;
    if (item.unitPrice == null) {
      Object.assign(m,{unitPrice:null,priceStatus:'unpriced',sourceUrl:null,sourceTitle:null});
    } else {
      const price = number(item.unitPrice,0.01);
      m.priceStatus=status;
      if (old?.store!==m.store || old?.brand!==m.brand || old?.tier!==m.tier || price !== m.unitPrice || item.sourceUrl !== m.sourceUrl || item.sourceTitle !== m.sourceTitle) {
        const match = m.searchCandidates.find(c=>!c.isFixture && c.sourceUrl && c.sourceUrl===item.sourceUrl && c.unitPrice===price);
        check(!item.sourceUrl || match,'Refresh the price for the changed specification.');
        Object.assign(m,{unitPrice:price,priceStatus:'confirmed',sourceUrl:match?.sourceUrl || null,
          store:match?.store || m.store,sourceTitle:match?.sourceTitle || text(item.sourceTitle || 'Manual price'),
          checkedAt:new Date().toISOString()});
      }
    }
    return m;
  });
}

module.exports = {createQuote,blankMaterial,check,text,number,validateMaterial,assumptions,updateDraft};
