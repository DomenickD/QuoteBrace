// Synthetic intake only. Does not access the database or initiate retail searches.
const {createQuote} = require('../server/src/quotes/model');
const {runFullIntakeTurn} = require('../server/src/gemini/client');
if (!process.env.GEMINI_API_KEY) throw Error('Missing Gemini key');
console.time('intake');
runFullIntakeTurn({quote:createQuote('example'),knownWorkers:[],
  userMessage:'quoate fora 1 day job where we lay a 10 x 10 cement slab?'
}).then(({reply,extracted})=>{
  console.timeEnd('intake');
  console.log(reply, extracted.baseDays, extracted.dimensions, extracted.materials.length);
  if (extracted.baseDays!==1 || !extracted.jobType) process.exitCode=1;
}).catch(err=>{console.error(err.publicMessage || err.name); process.exitCode=1;});
