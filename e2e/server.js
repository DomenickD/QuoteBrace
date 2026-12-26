const express=require('express');
Object.assign(process.env,{NODE_ENV:'test',SEED_USERNAME:'tester',SEED_PASSWORD:'sample-password',
  SESSION_SECRET:require('crypto').randomUUID(),DATA_DIR:'test-results/session',GEMINI_API_KEY:'mock'});
delete process.env.DATABASE_URL;
require('./database');
const freshbooks=require('./freshbooks');
process.env.FRESHBOOKS_WEBHOOKS_ENABLED='true';
const gmail=require('./gmail');
const gemini=require('../server/src/gemini/client');
const {blankMaterial}=require('../server/src/quotes/model');
gemini.photo=async kind=>kind==='receipt'?{store:'Home Depot',date:new Date().toISOString().slice(0,10),tax:3,
  lines:[{name:'Sample product',count:2,unitPrice:20}]}:{description:'Replace cracked tile'};
gemini.runFullIntakeTurn=async({userMessage})=>userMessage.startsWith('Measured slab')
  ? {reply:'Review the slab',extracted:{jobType:'Slab',dimensions:userMessage,baseDays:2,
      materials:[
        blankMaterial({name:'Form board',unit:'ft',quantityNeeded:40,packSize:8,specNotes:'Lumber'}),
        blankMaterial({name:'Form stake',quantityNeeded:12,packSize:1,specNotes:'Wood'})
      ],
      crew:[{name:'Slab Worker',dayRate:160}],measurements:{job:'Concrete',lengthFt:userMessage.endsWith('12')?12:10,widthFt:10,thicknessIn:4}}}
  :userMessage==='Slab calculator'
  ? {reply:'Review measurements',extracted:{jobType:'Slab',dimensions:'12 x 14 ft',measurements:{job:'Concrete',lengthFt:12,widthFt:14,thicknessIn:5}}}
  : ({reply:'What thickness?',extracted:{
  jobType:'Concrete slab',dimensions:'10 x 10 ft',baseDays:1,
  crew:[{name:'Test Worker',dayRate:300}],materials:[blankMaterial({name:'Forms'})]}});
gemini.runIntakeTurn=async({quote})=>quote.jobType
  ? {reply:'Allow for weather',suggestion:{bufferDays:1,materials:[]}}
  : {reply:'What work is included in the schedule?',suggestion:{materials:[]}};
(async()=>{
  await require('../server/src/db').migrate();
  for (const browser of ['desktop','mobile']) {
    await require('../server/src/auth/users').createUser('autofill'+browser,process.env.SEED_PASSWORD,'Autofill');
    await require('../server/src/auth/users').createUser('starter'+browser,process.env.SEED_PASSWORD,'Empty price book');
    await require('../server/src/auth/users').createUser('settings'+browser,process.env.SEED_PASSWORD,'Settings Test');
    await require('../server/src/auth/users').createUser('billing'+browser,process.env.SEED_PASSWORD,'Billing');
    await require('../server/src/auth/users').createUser('themes'+browser,process.env.SEED_PASSWORD,'Invoice Themes');
    await require('../server/src/auth/users').createUser('gmail'+browser,process.env.SEED_PASSWORD,'Gmail Draft Test');
    const user=await require('../server/src/auth/users').createUser('tester'+browser,process.env.SEED_PASSWORD,'Example');
    await require('../server/src/quotes/workshop').recordPrices(user.id,['Forms','Tile','Trim'].map(name=>({
      name,store:'Home Depot',unit:'each',packSize:1,unitPrice:75
    })));
  }
  const app=express();
  app.use(express.static('client/dist'));
  app.get('/__test/gmail',(_,res)=>res.json({drafts:gmail.drafts,revocations:gmail.revocations}));
  app.get('/__test/freshbooks',(_,res)=>res.json({
    callbacks:[...freshbooks.callbacks.values()], invoiceReads:freshbooks.invoiceReads
  }));
  app.post('/__test/freshbooks',express.json(),(req,res)=>{
    freshbooks.outstanding=req.body.outstanding;
    res.sendStatus(204);
  });
  app.use(require('../server/src/app').createApp());
  const stop=require('../server/src/freshbooks').webhooks.startWorker();
  app.listen(4199,'127.0.0.1').once('close',stop);
})();
