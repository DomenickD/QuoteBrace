const test=require('node:test');
const assert=require('node:assert/strict');
const {jobs,calculate,baskets,choices}=require('../src/quotes/estimate.mjs');
const {materialLineTotal}=require('../src/quotes/calc.mjs');
const {template,ledger}=require('../src/quotes/workshop');
const {blankMaterial,createQuote}=require('../src/quotes/model');

test('ten foot square and ten percent waste round up once at checkout',()=>{
  for (const [job,expected] of Object.entries({Concrete:62,Painting:1,Flooring:6,Deck:21,Drywall:4,Fencing:2,Roofing:4,Tile:11})){
    const [m]=calculate(job,10,10,10,jobs[job]);
    assert.equal(materialLineTotal({...m,unitPrice:1}).packsToBuy,expected,job);
    assert.deepEqual(calculate(job,0,10,10,jobs[job]),[]);
  }
});
test('ignore old, other region and wrong pack, honor tier and brand and compare complete baskets only',()=>{
  const item=blankMaterial({name:'Tile',packSize:10,quantityNeeded:21});
  const base={...item,date:new Date().toISOString(),store:'Home Depot',brand:'First',unitPrice:4,area:'12345',tier:'Standard'};
  const alt={...base,store:"Lowe's",brand:'Second',tier:'Premium',unitPrice:5};
  const catalog=[base,alt,{...base,area:'remote',unitPrice:1},{...base,packSize:2,unitPrice:0.01},
    {...base,store:'Mobile Home Depot',date:'2000-01-01',unitPrice:0.1}];
  assert.deepEqual(baskets([item],catalog,{tier:'Budget'},base.area).map(b=>b.total),[12,15,12]);
  assert.equal(choices(item,catalog,{tier:'Premium'},base.area)[0],alt);
  assert.equal(choices(item,catalog,{tier:'My preferred products',brands:'second'},base.area)[0],alt);
  assert.deepEqual(baskets([item,{...item,name:'Other'}],catalog,{},base.area),[]);
});
test('templates isolate customers and financial history, reviewed receipt updates prices separately',()=>{
  const q=createQuote('owner');
  q.materials=[blankMaterial({name:'Tile',unitPrice:4,priceStatus:'confirmed',packSize:10})];
  const prices=ledger(q,{action:'receipt',date:'2025-01-01',store:'Home Depot',tax:2,
    lines:[{name:'Tile',materialId:q.materials[0].id,count:3,unitPrice:8}]});
  assert.equal(q.receipts[0].total,26);
  assert.equal(prices[0].packSize,10);
  assert.equal(q.materials[0].unitPrice,4);
  const copy=template(q);
  assert.equal(copy.materials[0].unitPrice,null);
  for(const field of ['receipts','customer','chatHistory','invoices']) assert.ok(!(field in copy));
});

test('review windows and store identifiers respect pack units and supplier boundaries',()=>{
  const {interval,compatible,storeLink,productKey}=require('../src/quotes/estimate.mjs');
  assert.deepEqual(['Plywood','Concrete mix','Deck screw','Paint'].map(name=>interval({name})),[1,3,14,7]);
  const p={store:'Home Depot',name:'Hinge',unit:'each',packSize:2,sku:'001'};
  assert.equal(compatible(p,{...p,name:'New label'}),true);
  for(const change of [{sku:'002'},{packSize:1},{unit:'box'},{name:'Other',store:"Lowe's"}]){
    assert.equal(compatible(p,{...p,...change}),false);
  }
  assert.notEqual(productKey(p),productKey({...p,sku:'',productId:'001'}));
  assert.equal(storeLink(p.store,p),'https://www.homedepot.com/s/001');
});

test('starter catalog covers standard calculator packs, has unique keys and links only to the selected store',()=>{
  const catalog=require('../../client/src/starter.json');
  const {key,productUrl,stores}=require('../src/quotes/estimate.mjs');
  const keys=new Set(catalog.map(key));
  assert.equal(keys.size,catalog.length);
  for(const [job,values] of Object.entries(jobs)){
    for(const m of calculate(job,10,10,10,values))assert.ok(keys.has(key(m)),key(m));
  }
  for(const m of catalog){
    assert.ok(m.name&&m.unit&&m.packSize>0&&!m.unitPrice);
    for(const [store,p] of Object.entries(m.products)){
      assert.ok(stores.includes(store));
      assert.equal(productUrl(store,p.sourceUrl),p.sourceUrl);
      assert.ok(p.price===null||p.price>0);
    }
  }
});

test('autofill uses recent local prices before references and never prices an incompatible pack',()=>{
  const {suggest}=require('../src/quotes/autofill');
  const glue=blankMaterial({name:'Wood glue',specNotes:'8 oz',unit:'bottle'});
  const saved={...glue,store:'Home Depot',date:new Date().toISOString(),area:'40404',unitPrice:7};
  const tools={prefs:{store:"Lowe's"},catalog:[saved]};
  const match=suggest(glue,tools,'40404');
  assert.equal(match.unitPrice,7);
  assert.equal(match.priceId,saved.id);
  assert.equal(match.priceStatus,'needs_confirmation');
  const fallback=suggest(glue,tools,'99999');
  assert.ok(fallback.starterPrice);
  assert.equal(fallback.store,"Lowe's");
  assert.equal(fallback.unitPrice,5.68);
  saved.date='2000-01-01';
  assert.equal(suggest(glue,tools,'40404').starterPrice,true);
  assert.equal(suggest({...glue,packSize:2},tools,'40404').unitPrice,null);
  assert.equal(suggest(blankMaterial({name:'Vinyl skirting panel'}),tools,'40404').unitPrice,null);
});

test('draft saves cannot promote a pending starter price or change its source',()=>{
  const {updateDraft}=require('../src/quotes/model');
  const {suggest}=require('../src/quotes/autofill');
  const q=createQuote('owner');
  const m=suggest(blankMaterial({name:'Wood glue',specNotes:'8 oz',unit:'bottle'}),{prefs:{},catalog:[]},'');
  updateDraft(q,{...q,materials:[{...m,sourceUrl:'https://example.com'}]},[]);
  assert.equal(q.materials[0].priceStatus,'needs_confirmation');
  assert.notEqual(q.materials[0].sourceUrl,'https://example.com');
  assert.throws(()=>updateDraft(q,{...q,materials:[{...m,unitPrice:1}]},[]),{status:400});
});

test('concrete and paint jobs respect stated inputs and individual stake pricing',()=>{
  const {measuredJob}=require('../src/quotes/autofill');
  const slab={job:'Concrete',lengthFt:10,widthFt:10,thicknessIn:4,wastePercent:0};
  const tools={prefs:{},catalog:[]};
  const {lines}=measuredJob(slab,null,tools,'');
  assert.equal(lines[0].wastePercent,0);
  assert.equal(lines.at(-1).packSize,20);
  tools.catalog.push({...lines.at(-1),packSize:1,date:new Date().toISOString(),unitPrice:1});
  assert.equal(measuredJob(slab,null,tools,'').lines.at(-1).packSize,1);
  const painted=measuredJob({job:'Painting',lengthFt:35,widthFt:10,coats:3});
  assert.equal(painted.lines[0].quantityNeeded,3);
});

test('calculated lines take precedence over repeated Gemini packs while distinct extras survive',()=>{
  const {extras}=require('../src/quotes/autofill');
  const lines=calculate('Concrete',10,10,10,jobs.Concrete);
  const additional=[{name:'Wood glue'},{name:'Gravel base'}];
  const returned=[{name:'Form board',specNotes:'2x6'},{name:'Form stake',packSize:20,specNotes:'wood'},
    {name:'Wooden form stakes'},{name:'Concrete bags'},...additional];
  assert.deepEqual(extras(returned,lines),additional);
  assert.deepEqual(extras(returned,[]),returned);
});
