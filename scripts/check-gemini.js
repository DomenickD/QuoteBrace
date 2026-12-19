// Synthetic intake only. Does not access the database or initiate retail searches.
const {createQuote} = require('../server/src/quotes/model');
const {runFullIntakeTurn} = require('../server/src/gemini/client');
if (!process.env.GEMINI_API_KEY) throw Error('Missing Gemini key');
console.time('intake');
runFullIntakeTurn({quote:createQuote('example'),knownWorkers:[],
  userMessage:'I need a quote for a quick 10 x 10 cement slab with 1 worker paid at 20 an hour and it should take 2 days'
}).then(({reply,extracted})=>{
  console.timeEnd('intake');
  console.log(reply, extracted.baseDays, extracted.dimensions, extracted.materials.length);
  if (extracted.baseDays!==2 || !extracted.jobType || !extracted.dimensions || extracted.crew?.length) process.exitCode=1;
}).catch(err=>{console.error(err.publicMessage || err.name); process.exitCode=1;});
