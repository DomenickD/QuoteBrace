const {test,expect}=require('@playwright/test');

test.beforeEach(async({page},info)=>{
  await page.addInitScript(()=>{
    window.SpeechRecognition=class {
      start(){setTimeout(()=>{this.onresult({results:[[{transcript:'Two days'}]]});this.onend();},20);}
      abort(){}
    };
  });
  await page.goto('/');
  await page.getByLabel('Username').fill('tester'+info.project.name);
  await page.getByLabel('Password').fill('sample-password');
  await page.getByRole('button',{name:'Sign in'}).click();
  await expect(page.getByText('+ New quote')).toBeEnabled();
});

async function upload(page,kind){
  const buffer=await page.screenshot({type:'jpeg'});
  await page.getByLabel(kind+' image').setInputFiles({name:'example.jpg',mimeType:'image/jpeg',buffer});
}
const click=(page,name)=>page.getByRole('button',{name,exact:true}).click();
const fit=async page=>expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();

for(const [job,product] of Object.entries({'Mono Slab':'Concrete mix','Footer Slab':'Concrete mix',Painting:'Paint',Flooring:'Flooring',
    Drywall:'Drywall',Tile:'Tile',Deck:'Deck board',Fencing:'Fence panel',Roofing:'Shingles'})){
  test(job+' measurement to persisted draft',async({page})=>{
    await click(page,'+ New quote');
    await page.getByText('Calculate materials from measurements').click();
    await page.getByLabel('Calculator').selectOption({label:job});
    await page.getByLabel('Length (ft)',{exact:true}).fill('10');
    if(job!=='Fencing') await page.getByLabel('Width (ft)').fill('10');
    if(job==='Mono Slab'){
      for(const label of [/\bdepth\b/i,/bag yield/i,/stake spacing/i,/stakes per pack/i]){
        await expect(page.getByLabel(label)).toHaveCount(0);
      }
      await expect(page.getByText(/62 bags or 1.36 cu yd/)).toBeVisible();
      await page.getByLabel('Bag price').fill('6');
      await page.getByLabel('Ready mix per yard').fill('120');
      await page.getByLabel('Delivery fee').fill('50');
      await expect(page.getByText(/Use delivered mix/)).toContainText('$213.20');
    }
    if(job==='Footer Slab'){
      await expect(page.getByRole('button',{name:'Add calculated materials'})).toBeDisabled();
      await page.getByLabel('Footing width (in)').fill('12');
      await page.getByLabel('Footing depth below slab (in)').fill('12');
      await expect(page.getByText(/128 bags or 2.83 cu yd/)).toBeVisible();
      const footingLength=page.getByLabel('Footing length (linear ft)',{exact:true});
      await footingLength.fill('12');
      await expect(page.getByText(/84 bags or 1.85 cu yd/)).toBeVisible();
      await footingLength.clear();
      await expect(page.getByText(/128 bags or 2.83 cu yd/)).toBeVisible();
      await click(page,'Add footing run');
      const run=page.getByRole('group',{name:'Additional footing run 1'});
      await run.getByLabel('Length (linear ft)').fill('8');
      await run.getByLabel('Width (in)').fill('18');
      await expect(page.getByRole('button',{name:'Add calculated materials'})).toBeDisabled();
      await run.getByLabel('Depth below slab (in)').fill('6');
      await expect(page.getByText(/139 bags or 3.07 cu yd/)).toBeVisible();
      const breakdown=page.locator('#calculator').getByRole('table',{name:'Concrete volume'});
      await expect(breakdown.getByRole('row',{name:'Slab 33.33 1.23'})).toBeVisible();
      await expect(breakdown.getByRole('row',{name:'Primary footing 36 1.33'})).toBeVisible();
      await expect(breakdown.getByRole('row',{name:'Additional footing run 1 6 0.22'})).toBeVisible();
      await click(page,'Add footing run');
      const secondRun=page.getByRole('group',{name:'Additional footing run 2'});
      await secondRun.getByLabel('Length (linear ft)').fill('4');
      await secondRun.getByLabel('Width (in)').fill('6');
      await secondRun.getByLabel('Depth below slab (in)').fill('12');
      await expect(breakdown.getByRole('row',{name:'Additional footing run 2 2 0.07'})).toBeVisible();
      await click(page,'Remove footing run 2');
      await footingLength.fill('12');
      await expect(breakdown.getByRole('row',{name:'Total before waste 51.33 1.9'})).toBeVisible();
      await expect(breakdown.getByRole('row',{name:'Total with 10% waste 56.47 2.09'})).toBeVisible();
      await expect(page.getByText(/95 bags or 2\.1 cu yd/)).toBeVisible();
      await page.getByLabel('Include block stem wall').check();
      await expect(page.getByRole('button',{name:'Add calculated materials'})).toBeDisabled();
      await page.getByLabel('Stem wall height (in)').fill('24');
      await page.getByLabel('Stem wall length (linear ft)').fill('20');
      await expect(page.getByText(/50 blocks to buy/)).toBeVisible();
      await expect(page.getByText(/95 bags or 2\.1 cu yd/)).toBeVisible();
    }
    await click(page,'Add calculated materials');
    await expect(page.getByLabel('Material',{exact:true}).first()).toHaveValue(product);
    const quoteBreakdown=page.locator('#supplies > .concrete-breakdown');
    if(job==='Footer Slab'){
      await expect(quoteBreakdown.getByRole('row',{name:'Total with 10% waste 56.47 2.09'})).toBeVisible();
      await click(page,'Preview quote');
      const draftBreakdown=page.locator('.preview').getByRole('table',{name:'Concrete volume'});
      await expect(draftBreakdown.getByRole('row',{name:'Additional footing run 1 6 0.22'})).toBeVisible();
      await click(page,'Back to quote');
    }
    await fit(page);
    const saved=page.waitForResponse(r=>r.request().method()==='PUT');
    await click(page,'Save draft');
    const res=await saved;
    expect(res.status()).toBe(200);
    const quote=await res.json();
    expect(quote.materials[0].name).toBe(product);
    if(job==='Footer Slab'){
      expect(quote.calculation).toMatchObject({job,values:{'Footing width (in)':12,'Footing depth below slab (in)':12,
        'Total footing length (linear ft)':12},footingRuns:[{lengthFt:8,widthIn:18,depthIn:6}],
        stemWall:{lengthFt:20,heightIn:24,blockLengthIn:16,blockHeightIn:8}});
      expect(quote.materials[0].quantityNeeded).toBeCloseTo(51.33,2);
      expect(quote.materials).toContainEqual(expect.objectContaining({name:'Stem wall concrete block',quantityNeeded:45,wastePercent:10}));
      expect(quote.dimensions).toContain('12 linear ft of footing');
      await click(page,'‹ All quotes');
      await page.getByRole('button',{name:/Footer Slab/}).click();
      await expect(quoteBreakdown.getByRole('row',{name:'Additional footing run 1 6 0.22'})).toBeVisible();
      await page.getByText('Calculate materials from measurements').click();
      const run=page.getByRole('group',{name:'Additional footing run 1'});
      await expect(run.getByLabel('Length (linear ft)')).toHaveValue('8');
      await expect(run.getByLabel('Width (in)')).toHaveValue('18');
      await expect(run.getByLabel('Footing thickness (in)')).toHaveValue('6');
      await expect(page.getByLabel('Stem wall height (in)')).toHaveValue('24');
      await page.getByLabel('Customer name',{exact:true}).fill('Slab customer');
      await page.getByLabel('Days without delays').fill('1');
      await click(page,'+ Add worker');
      await page.getByLabel('Worker name').fill('Slab installer');
      await page.locator('dialog select').selectOption('daily');
      await page.getByLabel('Pay ($/day)').fill('100');
      await click(page,'Save & select');
      for(const price of await page.getByLabel('Confirmed $ / pack',{exact:true}).all()) await price.fill('5');
      await click(page,'Preview quote');
      await expect(page.locator('.preview').getByRole('heading',{name:/^Pre-tax total \$/})).toBeVisible();
      await click(page,'Back to quote');
      await click(page,'Finalize quote');
      await click(page,'Customer view');
      const customerBreakdown=page.locator('.preview').getByRole('table',{name:'Concrete volume'});
      await expect(customerBreakdown.getByRole('row',{name:'Slab 33.33 1.23'})).toBeVisible();
      await expect(customerBreakdown.getByRole('row',{name:'Primary footing 12 0.44'})).toBeVisible();
      await expect(customerBreakdown.getByRole('row',{name:'Additional footing run 1 6 0.22'})).toBeVisible();
      await page.emulateMedia({media:'print'});
      await expect(customerBreakdown.getByRole('row',{name:'Total with 10% waste 56.47 2.09'})).toBeVisible();
    }
  });
}
test('dictation, photo to editable scope and delivered concrete',async({page})=>{
  await click(page,'+ New quote');
  await page.getByText('Voice & job photos').click();
  await click(page,'Start dictation');
  const input=page.getByLabel('Describe the job to Gemini');
  await expect(input).toHaveValue('Two days');
  await upload(page,'site');
  await expect(input).toHaveValue('Two days Replace cracked tile');
  await expect(page.getByLabel('Scope of work')).toHaveValue('');
  await page.getByLabel('Dimensions (optional)').fill('10 x 10');
  await page.getByText('Calculate materials from measurements').click();
  await click(page,'Use 10 × 10 feet');
  await page.getByLabel('Ready mix per yard').fill('120');
  await page.getByLabel('Delivery fee').fill('50');
  await page.getByLabel(/Use delivered mix/).check();
  await click(page,'Add calculated materials');
  await expect(page.getByLabel('Confirmed $ / pack').first()).toHaveValue('213.2');
});
test('preferences, receipt, shopping, actual profit, template, catalog and duplication',async({page})=>{
  const fill=(name,value)=>page.getByLabel(name,{exact:true}).fill(value);
  const press=name=>click(page,name);
  await page.getByText(/Buying preferences/).click();
  await page.getByLabel('Product preference').selectOption('My preferred products');
  await page.getByLabel('Preferred store').selectOption('Home Depot');
  await fill('Default store area / ZIP','12345');
  await fill('Favorite brands, comma separated','Example');
  await press('Save preferences');
  await expect(page.getByText('Saved for new jobs.')).toBeVisible();
  await press('+ New quote');
  await expect(page.getByLabel('Store area / ZIP')).toHaveValue('12345');
  await fill('Customer name','Private Owner');
  await fill('Scope of work','Repair sink');
  await fill('Days without delays','2');
  await press('+ Add worker');
  await fill('Worker name','Reader');
  await page.locator('dialog select').selectOption('daily');
  await fill('Pay ($/day)','100');
  await press('Save & select');
  await press('+ Add material');
  await fill('Material','Sink fitting');
  await page.getByText(/Store, brand/).click();
  await page.getByLabel('Supplier').selectOption('Home Depot');
  await fill('Brand','Example');
  await fill('Confirmed $ / pack','25');
  await press('Finalize quote');
  await page.getByText(/Shopping list/).click();
  await page.getByLabel(/× Sink fitting/).click();
  await expect(page.getByText(/1 \/ 1 purchased/)).toBeVisible();
  await page.getByText(/Receipts & expenses/).click();
  await upload(page,'receipt');
  await expect(page.getByLabel('Purchased product')).toHaveValue('Sample product');
  await page.getByLabel('Match exact pack').selectOption({index:1});
  await fill('Paid per pack ($)','21');
  await press('Post receipt · $45.00');
  await expect(page.getByText(/Receipts & expenses/)).toContainText('$45.00');
  await page.getByText('Estimated vs actual profit').click();
  await fill('Actual labor ($)','190');
  await fill('Actual other costs ($)','5');
  await press('Save actual costs');
  await expect(page.getByRole('row',{name:/Profit/})).toContainText('$60.00');
  await fit(page);
  await press('Customer view');
  await expect(page.locator('.preview')).not.toContainText('Receipt');
  await press('Back to quote');
  page.on('dialog',d=>d.type()==='prompt'?d.accept('Sink repair'):d.accept());
  await press('Save template');
  await press('Duplicate job');
  await expect(page.getByLabel('Customer name')).toHaveValue('');
  await expect(page.getByLabel('Confirmed $ / pack')).toHaveValue('');
  await press('‹ All quotes');
  await page.getByText(/Buying preferences/).click();
  await expect(page.getByText(/Sink fitting.*Receipt/).filter({visible:true}).first()).toBeVisible();
  await press('Sink repair');
  await expect(page.getByLabel('Days without delays')).toHaveValue('2');
  await page.getByText(/Home Depot · \$/).filter({visible:true}).first().click();
  await page.getByRole('button',{name:'Confirm basket'}).filter({visible:true}).first().click();
  await expect(page.getByLabel('Confirmed $ / pack')).not.toHaveValue('');
  await press('Save draft');
  await expect(page.getByText('Draft saved')).toBeVisible();
  await press('‹ All quotes');
  await press('+ New quote');
  await page.getByText('Add from price catalog').click();
  await fill('Find a product','Sink fitting');
  await page.locator('.catalog-item').first().click();
  await expect(page.getByLabel('Material',{exact:true})).toHaveValue('Sink fitting');
});


test('chat measurements open an editable calculator and price new lines',async({page})=>{
  await click(page,'+ New quote');
  await page.getByLabel('Describe the job to Gemini').fill('Slab calculator');
  await click(page,'Send');
  await click(page,'Review measurements · Concrete');
  await expect(page.getByLabel('Thickness (in)')).toHaveValue('5');
  await expect(page.getByLabel('Width (ft)')).toHaveValue('14');
  await click(page,'Apply & price');
  await expect(page.getByLabel('Material',{exact:true}).first()).toHaveValue('Concrete mix');
  await expect(page.locator('.store-links').last()).toBeVisible();
});

test('copied calculator updates matching lines without duplicating supplies',async({page})=>{
  const press=name=>click(page,name);
  await press('+ New quote');
  await page.getByText('Calculate materials from measurements').click();
  await page.getByLabel('Calculator').selectOption({label:'Flooring'});
  await page.getByLabel('Length (ft)',{exact:true}).fill('10');
  await page.getByLabel('Width (ft)').fill('10');
  await page.getByLabel('Box coverage').fill('22');
  await press('Add calculated materials');
  await press('Duplicate job');
  await expect(page.getByText('Draft saved')).toBeVisible();
  await page.getByText('Calculate materials from measurements').click();
  await expect(page.getByLabel('Box coverage')).toHaveValue('22');
  await page.getByLabel('Width (ft)').fill('20');
  page.once('dialog',d=>d.accept());
  await press('Add calculated materials');
  await expect(page.getByLabel('Quantity',{exact:true})).toHaveCount(3);
  await expect(page.getByLabel('Quantity',{exact:true}).first()).toHaveValue('200');
  await press('Save draft');
  await expect(page.getByText('Draft saved')).toBeVisible();
});
