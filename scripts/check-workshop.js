// Optional live checks. Uses synthetic data only. Makes three Gemini calls, no database writes.
const assert=require('node:assert/strict');
const {chromium}=require('@playwright/test');
const gemini=require('../server/src/gemini/client');
const {createQuote}=require('../server/src/quotes/model');
async function main(){
  assert.ok(!gemini.isUsingFixtures(),'Set GEMINI_API_KEY');
  const result=await gemini.runFullIntakeTurn({quote:createQuote('test'),knownWorkers:[],
    userMessage:'New rectangular concrete slab 10 feet by 10 feet, 4 inches thick. 2 days.'});
  assert.deepEqual(result.extracted.measurements,{job:'Concrete',lengthFt:10,widthFt:10,thicknessIn:4});
  console.log('Slab measurements OK');
  const browser=await chromium.launch({channel:'chrome'});
  try {
    const page=await browser.newPage({viewport:{width:650,height:500}});
    await page.setContent('<pre style="font-size:27px">Home Depot<br>2025-05-02<br>Concrete mix 80 lb<br>2 @ $5.00    $10.00<br>TAX $0.70<br>TOTAL $10.70</pre>');
    const receipt=await gemini.photo('receipt',(await page.screenshot({type:'jpeg'})).toString('base64'));
    assert.equal(receipt.lines[0].count,2);
    assert.equal(receipt.lines[0].unitPrice,5);
    assert.equal(receipt.tax,0.7);
    console.log('Receipt OK');
    await page.setContent('<svg width="620" height="400"><rect width="600" height="380" fill="silver"/><path stroke="black" stroke-width="5" fill="none" d="M300 0L270 80L330 150L275 210L320 380"/></svg>');
    const site=await gemini.photo('site',(await page.screenshot({type:'jpeg'})).toString('base64'));
    assert.ok(site.description?.length);
    console.log('Job image response OK');
  } finally {await browser.close();}
}
main().catch(err=>{console.error(err.publicMessage||err.message);process.exitCode=1;});
