const test = require('node:test');
const assert = require('node:assert/strict');
process.env.GEMINI_API_KEY = 'test-only';
const {runIntakeTurn,searchMaterialPrice} = require('../src/gemini/realClient');
const {createQuote} = require('../src/quotes/model');

test('three independent searches ignore unrelated sources and tolerate provider failure',async()=>{
  const domains = [];
  const result = await searchMaterialPrice({material:{name:'Boards'}},{
    async generateContent({contents}) {
      const domain = contents.split('site:')[1].split(' ')[0];
      domains.push(domain);
      if (domain==='mobilehomedepot.net') throw new Error('Unavailable');
      return {candidates:[{groundingMetadata:{
        groundingChunks:[{web:{uri:'https://www.lowes.com/product'}}],
        groundingSupports:[
          {segment:{text:'Board $12.99'},groundingChunkIndices:[0]},
          {segment:{text:'Board $1.99'},groundingChunkIndices:[]}
        ]
      }}]};
    }
  });
  assert.deepEqual(domains,['lowes.com','homedepot.com','mobilehomedepot.net']);
  assert.deepEqual(result.report.map(r=>r.status),['Found','No cited price','Search failed']);
  assert.deepEqual(result.candidates.map(c=>c.unitPrice),[12.99]);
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

test('quota exhaustion stops the remaining lookups without inventing prices',async()=>{
  let requests=0;
  const result=await searchMaterialPrice({material:{name:'Concrete'}},{
    async generateContent(){requests++; throw Object.assign(new Error(),{status:429});}
  });
  assert.equal(requests,1);
  assert.equal(result.report.length,3);
  assert.ok(result.report.every(r=>r.status==='Search quota reached'));
  assert.deepEqual(result.candidates,[]);
});
