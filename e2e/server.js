const express=require('express');
Object.assign(process.env,{NODE_ENV:'test',SEED_USERNAME:'tester',SEED_PASSWORD:'sample-password',
  SESSION_SECRET:require('crypto').randomUUID(),DATA_DIR:'test-results/session',GEMINI_API_KEY:'mock'});
delete process.env.DATABASE_URL;
require('./database');
const gemini=require('../server/src/gemini/client');
const {blankMaterial}=require('../server/src/quotes/model');
gemini.runFullIntakeTurn=async()=>({reply:'What thickness?',extracted:{
  jobType:'Concrete slab',dimensions:'10 x 10 ft',baseDays:1,
  crew:[{name:'Test Worker',dayRate:300}],materials:[blankMaterial({name:'Forms'})]}});
gemini.runIntakeTurn=async()=>({reply:'Allow for weather',suggestion:{bufferDays:1,materials:[]}});
gemini.searchMaterialPrice=async({material})=>material.name==='Concrete'
  ? {report:[{store:'Home Depot',status:'Search quota reached'}],candidates:[]}
  : ({report:[{store:'Home Depot',status:'Found'}],
  candidates:[{store:'Home Depot',productName:'Forms',sourceTitle:'Forms',sourceUrl:'https://homedepot.com/',unitPrice:75}]});
(async()=>{
  await require('../server/src/db').migrate();
  await require('../server/src/auth/users').ensureSeedUser();
  const app=express();
  app.use(express.static('client/dist'));
  app.use(require('../server/src/app').createApp());
  app.listen(4199,'127.0.0.1');
})();
