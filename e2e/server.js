const express=require('express');
Object.assign(process.env,{NODE_ENV:'test',SEED_USERNAME:'tester',SEED_PASSWORD:'sample-password',
  SESSION_SECRET:require('crypto').randomUUID(),DATA_DIR:'test-results/session',GEMINI_API_KEY:'mock'});
delete process.env.DATABASE_URL;
require('./database');
const gemini=require('../server/src/gemini/client');
const {blankMaterial}=require('../server/src/quotes/model');
gemini.photo=async kind=>kind==='receipt'?{store:'Home Depot',date:new Date().toISOString().slice(0,10),tax:3,
  lines:[{name:'Sample product',count:2,unitPrice:20}]}:{description:'Replace cracked tile'};
gemini.runFullIntakeTurn=async({userMessage})=>userMessage==='Slab calculator'
  ? {reply:'Review measurements',extracted:{jobType:'Slab',dimensions:'12 x 14 ft',measurements:{job:'Concrete',lengthFt:12,widthFt:14,thicknessIn:5}}}
  : ({reply:'What thickness?',extracted:{
  jobType:'Concrete slab',dimensions:'10 x 10 ft',baseDays:1,
  crew:[{name:'Test Worker',dayRate:300}],materials:[blankMaterial({name:'Forms'})]}});
gemini.runIntakeTurn=async()=>({reply:'Allow for weather',suggestion:{bufferDays:1,materials:[]}});
gemini.searchMaterialPrice=async({material})=>material.name==='Concrete'
  ? {report:[{store:'Home Depot',status:'Search quota reached'}],candidates:[]}
  : ({report:[{store:'Home Depot',status:'Found'}],
  candidates:[{store:'Home Depot',productName:'Forms',sourceTitle:'Forms',sourceUrl:'https://homedepot.com/',unitPrice:75}]});
(async()=>{
  await require('../server/src/db').migrate();
  for (const browser of ['desktop','mobile']) {
    await require('../server/src/auth/users').createUser('tester'+browser,process.env.SEED_PASSWORD,'Example');
  }
  const app=express();
  app.use(express.static('client/dist'));
  app.use(require('../server/src/app').createApp());
  app.listen(4199,'127.0.0.1');
})();
