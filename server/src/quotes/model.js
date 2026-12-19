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

function updateDraft(q,data,workers) {
  check(data?.version === q.version,'Quote changed elsewhere. Reopen it before editing.',409);
  for (const key of Object.keys(q.customer)) q.customer[key] = text(data.customer?.[key]);
  check(!q.customer.email || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(q.customer.email), 'Check the contact email.');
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
    return {id:worker.id,name:worker.name,dayRate:number(c.dayRate,0.01),days:q.baseDays+q.bufferDays};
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
    if (item.unitPrice == null) {
      Object.assign(m,{unitPrice:null,priceStatus:'unpriced',sourceUrl:null,sourceTitle:null,store:null});
    } else {
      const price = number(item.unitPrice,0.01);
      if (price !== m.unitPrice || item.sourceUrl !== m.sourceUrl || item.sourceTitle !== m.sourceTitle) {
        const match = m.searchCandidates.find(c=>!c.isFixture && c.sourceUrl && c.sourceUrl===item.sourceUrl && c.unitPrice===price);
        check(!item.sourceUrl || match,'Refresh the price for the changed specification.');
        Object.assign(m,{unitPrice:price,priceStatus:'confirmed',sourceUrl:match?.sourceUrl || null,
          store:match?.store || null,sourceTitle:match?.sourceTitle || text(item.sourceTitle || 'Manual price'),
          checkedAt:new Date().toISOString()});
      }
    }
    return m;
  });
}

module.exports = {createQuote,blankMaterial,check,text,number,validateMaterial,assumptions,updateDraft};
