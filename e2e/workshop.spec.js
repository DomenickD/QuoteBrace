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

for(const [job,product] of Object.entries({Concrete:'Concrete mix',Painting:'Paint',Flooring:'Flooring',
    Drywall:'Drywall',Tile:'Tile',Deck:'Deck board',Fencing:'Fence panel',Roofing:'Shingles'})){
  test(job+' measurement to persisted draft',async({page})=>{
    await click(page,'+ New quote');
    await page.getByText('Calculate materials from measurements').click();
    await page.getByLabel('Calculator').selectOption({label:job});
    await page.getByLabel('Length (ft)',{exact:true}).fill('10');
    if(job!=='Fencing') await page.getByLabel('Width (ft)').fill('10');
    if(job==='Concrete'){
      await expect(page.getByText(/62 bags or 1.36 cu yd/)).toBeVisible();
      await page.getByLabel('Bag price').fill('6');
      await page.getByLabel('Ready mix per yard').fill('120');
      await page.getByLabel('Delivery fee').fill('50');
      await expect(page.getByText(/Use delivered mix/)).toContainText('$213.20');
    }
    await click(page,'Add calculated materials');
    await expect(page.getByLabel('Material',{exact:true}).first()).toHaveValue(product);
    await fit(page);
    const saved=page.waitForResponse(r=>r.request().method()==='PUT');
    await click(page,'Save draft');
    const res=await saved;
    expect(res.status()).toBe(200);
    expect((await res.json()).materials[0].name).toBe(product);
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
