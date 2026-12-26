const test = require('node:test');
const assert = require('node:assert/strict');
process.env.GEMINI_API_KEY = 'test-only';
const {runIntakeTurn} = require('../src/gemini/realClient');
const {createQuote} = require('../src/quotes/model');

test('production Gemini clients have no price search method',()=>{
  for(const name of ['client','realClient']) assert.equal(require('../src/gemini/'+name).searchMaterialPrice,undefined);
});

test('planning excludes contact and worker names, returns an unpriced proposal only',async()=>{
  const quote=createQuote('owner');
  quote.customer.name='Private Client';
  quote.crew=[{name:'Private Worker',dayRate:300,days:1}];
  const result=await runIntakeTurn({quote,plan:true,userMessage:'Plan'},{
    async generateContent({contents}) {
      assert.ok(!JSON.stringify(contents).includes('Private'));
      return {text:JSON.stringify({reply:'Allow for cleanup',bufferDays:0.5,materials:[
        {name:'Boards',quantityNeeded:4,packSize:1,unit:'each',wastePercent:5,unitPrice:10}
      ]})};
    }
  });
  assert.equal(quote.bufferDays,0);
  assert.equal(result.suggestion.bufferDays,0.5);
  assert.equal(result.suggestion.materials[0].unitPrice,null);
});

test('planning can ask for scope details without proposing extra days or materials',async()=>{
  const quote={...createQuote('owner'),baseDays:2,bufferDays:0.5};
  const reply='You have 2.5 days scheduled. What work is included?';
  const result=await runIntakeTurn({quote,plan:true,userMessage:'Review the schedule'}, {
    async generateContent({contents}){
      const {context}=JSON.parse(contents.at(-1).parts[0].text);
      assert.equal(context.job,'');
      assert.equal(context.idealDays,2);
      assert.equal(context.bufferDays,0.5);
      return {text:JSON.stringify({reply})};
    }
  });
  assert.deepEqual(result,{reply,suggestion:{materials:[]}});
});
test('autofill retries a deadline once and preserves quota errors',async()=>{
  const {runFullIntakeTurn}=require('../src/gemini/realClient');
  const args={quote:createQuote('tester'),userMessage:'one day slab'};
  let calls=0;
  const result=await runFullIntakeTurn(args,{async generateContent(){
    if (!calls++) throw Object.assign(new Error(),{status:504});
    return {text:JSON.stringify({reply:'Thickness?',baseDays:1})};
  }});
  assert.equal(result.extracted.baseDays,1);
  assert.equal(calls,2);
  await assert.rejects(runFullIntakeTurn(args,{async generateContent(){
    throw Object.assign(new Error(),{status:429});
  }}),{status:429});
});

test('intake can select starter packs without receiving catalog prices or setting its own price',async()=>{
  const {runFullIntakeTurn}=require('../src/gemini/realClient');
  const {extracted}=await runFullIntakeTurn({quote:createQuote('tester'),userMessage:'Glue two joints'},{
    async generateContent({contents}){
      const {context}=JSON.parse(contents.at(-1).parts[0].text);
      assert.ok(context.starterPacks.length>=110);
      assert.ok(!JSON.stringify(context.starterPacks).includes('sourceUrl'));
      const [starterId,name,unit,packSize]=context.starterPacks.find(p=>p[1]==='Wood glue');
      return {text:JSON.stringify({reply:'Check the glue',materials:[
        {starterId,name,unit,packSize,quantityNeeded:2,wastePercent:0,unitPrice:0.01,priceStatus:'confirmed'},
        {starterId,name,unit,packSize,quantityNeeded:1,wastePercent:0,specNotes:'32 oz'}
      ]})};
    }
  });
  const [glue,other]=extracted.materials;
  assert.equal(glue.unitPrice,null);
  assert.equal(glue.specNotes,'8 oz');
  assert.equal(other.specNotes,'32 oz');
});

test('partial slab dimensions require follow-up before the calculator runs',async()=>{
  const {runFullIntakeTurn}=require('../src/gemini/realClient');
  const {extracted}=await runFullIntakeTurn({quote:createQuote('owner'),userMessage:'10 x 10 slab'},{
    async generateContent(){return {text:JSON.stringify({reply:'Thickness?',measurements:{job:'Concrete',lengthFt:10,widthFt:10}})};}
  });
  assert.equal(extracted.measurements,undefined);
});

test('hourly crew preserve pay units and distinguish short jobs from full shifts',async()=>{
  const {runFullIntakeTurn}=require('../src/gemini/realClient');
  const {extracted}=await runFullIntakeTurn({quote:createQuote('tester'),userMessage:'schedule'},{
    async generateContent(){return {text:JSON.stringify({reply:'Review hours',crew:[
      {name:'Sam',hourlyRate:20},{name:'Jan',hourlyRate:30,totalHours:3},
      {name:'Helper',hourlyRate:25,hoursMode:'job'}]})};}
  });
  assert.equal(extracted.crew[0].payType,'hourly');
  assert.equal(extracted.crew[1].dayRate,30);
  assert.equal(extracted.crew[1].hoursMode,'job');
  assert.equal(extracted.crew[1].totalHours,3);
  assert.equal(extracted.crew[2].totalHours,undefined);
});
