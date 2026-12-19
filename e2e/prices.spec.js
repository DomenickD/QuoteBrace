const {test,expect}=require('@playwright/test');

test('price book imports, store checks, alerts and repricing without AI',async({page},info)=>{
  const calls=[];
  page.on('request',req=>{
    if(/\/(search|chat|intake-chat|photo|suggest|intake)(\?|$)/.test(req.url())) calls.push(req.url());
  });
  await page.route('**/api/quotes/settings',async route=>{
    const response=await route.fetch();
    await route.fulfill({response,json:{...await response.json(),live:false}});
  });
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  await page.goto('/');
  await page.getByLabel('Username').fill('tester'+info.project.name);
  await page.getByLabel('Password').fill('sample-password');
  await click('Sign in');
  await page.getByText(/^Price book ·/).click();
  await page.getByText('Import or update prices').click();
  const header='store,name,unit,packSize,unitPrice,sku,url,date';
  const link='https://www.homedepot.com/p/example/123';
  await page.getByLabel('Supplier CSV').setInputFiles({
    name:'supplier.csv',mimeType:'text/csv',buffer:Buffer.from([
      header,'Home Depot,Gate hinge,each,1,8,001,'+link+',2020-01-02',
      'Home Depot,Gate hinge,each,1,10,001,'+link+','
    ].join('\n'))
  });
  await click('Preview prices');
  await click('Save 2 prices');
  await expect(page.getByText(/Prices added: 2/)).toBeVisible();
  await page.getByText(/Gate hinge · Home Depot.*25.0%/).click();
  await expect(page.locator('.price-bar:visible')).toHaveCount(2);
  await click('Update price');
  await expect(page.locator('#prices-csv')).toHaveValue(/001/);
  await page.locator('#prices-csv').fill(header+'\nMobile Home Depot,Gate hinge,each,1,7,002,,2020-01-01');
  await click('Preview prices');
  await click('Save 1 prices');
  await expect(page.getByText(/Prices added: 1/)).toBeVisible();
  await expect(page.getByText(/Gate hinge · Mobile Home Depot.*Check price/)).toBeVisible();
  await click('+ New quote');
  await expect(page.getByText(/Manual mode/)).toBeVisible();
  await page.getByLabel(/Store area \/ ZIP/).fill('');
  await click('+ Add material');
  await page.getByLabel('Material',{exact:true}).fill('Gate hinge');
  await page.getByLabel('Quantity',{exact:true}).fill('3');
  await page.getByText('Download a pricing sheet').click();
  await page.getByLabel('Sheet store').selectOption('Home Depot');
  const sheet=page.getByText('Download material CSV');
  const download=page.waitForEvent('download');
  await sheet.click();
  const file=await download;
  const contents=await require('node:fs/promises').readFile(await file.path(),'utf8');
  expect(contents).toContain('Home Depot,Gate hinge,each,1,,001');
  expect(contents).toContain(link);
  await click('Compare 3 stores');
  await expect(page.locator('.store-links a')).toHaveCount(3);
  await expect(page.locator('.store-links a').nth(1)).toHaveAttribute('href',link);
  await expect(page.getByText('Best matches · $30.00')).toBeVisible();
  await click('Use saved $10.00');
  await click('Save draft');
  await expect(page.getByText('Draft saved')).toBeVisible();
  if(!await page.locator('.store-links').isVisible()) await click('Compare 3 stores');
  await page.getByRole('button',{name:'Record price'}).nth(1).click();
  await expect(page.getByLabel('Store SKU')).toHaveValue('001');
  await page.getByLabel('Verified pack price').fill('12');
  await click('Save to price book');
  await expect(page.locator('.price-alert')).toContainText('+$6.00');
  await expect(page.getByLabel('Confirmed $ / pack')).toHaveValue('10');
  await click('Use saved $12.00');
  await expect(page.locator('.price-alert')).toHaveCount(0);
  await click('Save draft');
  await expect(page.getByText('Draft saved')).toBeVisible();
  await expect(page.getByLabel('Confirmed $ / pack')).toHaveValue('12');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
  expect(calls).toEqual([]);
});
