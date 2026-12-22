const {test,expect}=require('@playwright/test');

test('previews all invoice themes and snapshots the saved default',async({page},info)=>{
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  const login=async prefix=>{
    await page.getByLabel('Username').fill(prefix+info.project.name);
    await page.getByLabel('Password').fill('sample-password');
    await click('Sign in');
  };
  const select=page.getByLabel('Default invoice PDF theme');
  const checkPdf=async(url,theme)=>{
    const response=await page.request.get(url);
    expect(response.ok()).toBeTruthy();
    expect(response.headers()['content-type']).toContain('application/pdf');
    const pdf=(await response.body()).toString('latin1');
    expect(pdf).toMatch(/^%PDF/);
    expect(pdf).toContain(theme+' invoice layout');
  };

  await page.goto('/');
  await login('themes');
  await click('Settings');
  await page.getByLabel('Business name').fill('Theme Test Co');
  await page.getByText('Preview invoice layout',{exact:true}).click();
  for (const theme of ['Classic','Modern','Ledger']) {
    await select.selectOption(theme.toLowerCase());
    const preview=page.getByRole('img',{name:theme+' invoice preview'});
    await expect(preview).toBeVisible();
    const pixels=await preview.evaluate(canvas => {
      const {data}=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height);
      return data.some((channel,index)=>index%4===0 && channel<180);
    });
    expect(pixels).toBeTruthy();
    await checkPdf(await page.getByRole('link',{name:'Open sample PDF'}).getAttribute('href'),theme);
  }
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
  await click('Save business profile');
  await expect(page.getByText('Saved.')).toBeVisible();
  await page.reload();
  await click('Settings');
  await expect(select).toHaveValue('ledger');

  await click('Quotes');
  await click('+ New quote');
  await page.getByLabel('Customer name').fill('Sample Customer');
  await page.getByLabel('Describe the job to Gemini').fill('one day concrete slab 10x10');
  await click('Send');
  await page.getByLabel('Confirmed $ / pack').fill('75');
  await click('Finalize quote');
  await click('Create invoice draft');
  page.once('dialog',dialog=>dialog.accept());
  await click('Issue invoice');
  await expect(page.getByText(/Invoice INV-/)).toBeVisible();
  const url=await page.getByRole('link',{name:'Download PDF'}).getAttribute('href');
  await checkPdf(url,'Ledger');

  await click('Settings');
  await select.selectOption('modern');
  await click('Save business profile');
  await expect(page.getByText('Saved.')).toBeVisible();
  await checkPdf(url,'Ledger');
  await click('Sign out');
  await login('autofill');
  await click('Settings');
  await expect(select).toHaveValue('classic');
});
