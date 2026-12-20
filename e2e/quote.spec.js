const {test,expect}=require('@playwright/test');
test.beforeEach(async({page})=>{
  await page.goto('/');
  await page.getByLabel('Username').fill('tester'+test.info().project.name);
  await page.getByLabel('Password').fill('sample-password');
  await page.getByRole('button',{name:'Sign in'}).click();
  await page.getByText('+ New quote').click();
});
test('chat, pricing, payroll, finalization and invoice history',async({page},info)=>{
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  const fill=(label,value)=>page.getByLabel(label,{exact:true}).fill(value);
  const customer='Example '+info.project.name;
  await fill('Customer name',customer);
  await fill('Describe the job to Gemini','one day concrete slab 10x10');
  await click('Send');
  await click('Confirm $75.00');
  await expect(page.getByLabel('Customer name')).toHaveValue(customer);
  await click('Suggest buffer & materials');
  await click('Apply to draft');
  await expect(page.locator('.summary h1')).toHaveText('$900.00');
  await click('Finalize quote');
  await click('Customer view');
  await expect(page.locator('.preview')).toContainText('$900.00');
  await click('Back to quote');
  await page.request.post('/api/quotes/business-profile',{data:{businessName:'Example Contracting'}});
  await click('Create invoice draft');
  await fill('Tax ($)','50');
  await fill('Already paid ($)','100');
  page.once('dialog',d=>d.accept());
  await click('Issue invoice');
  const invoiceCard=page.locator('.entry').filter({hasText:'Invoice INV-'});
  await expect(invoiceCard).toContainText('Balance due $850.00');
  await expect(invoiceCard).not.toContainText('Test Worker');
  await expect(invoiceCard.getByRole('link',{name:'Download PDF'})).toBeVisible();
  await expect(invoiceCard.getByRole('link',{name:'Print'})).toBeVisible();
  const emailHref=await invoiceCard.getByRole('link',{name:'Open email draft'}).getAttribute('href');
  expect(emailHref).toContain('Example%20Contracting');
  expect(decodeURIComponent(emailHref)).toMatch(/Invoice INV-/);
  await expect(invoiceCard.getByRole('button',{name:'Share invoice'})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
  await page.reload();
  await fill('Search quotes',customer);
  await page.locator('.entry').first().click();
  await expect(page.locator('.entry').filter({hasText:'Invoice INV-'})).toContainText('Balance due $850.00');
  await click('Edit quote');
  await fill('Customer name','Changed name');
  await click('Save draft');
  await click('Sign out');
  await expect(page.getByLabel('Username')).toBeVisible();
});
test('manual entry, roster, incomplete schedule, bulk search and discard',async({page})=>{
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  await click('Hide');
  await page.getByLabel('Customer name').fill('Example');
  await page.getByLabel('Scope of work').fill('Repair');
  await click('+ Add worker');
  await page.getByLabel('Worker name').fill('Bob Example');
  await page.locator('dialog select').selectOption('daily');
  await page.getByLabel('Pay ($/day)').fill('100');
  await click('Save & select');
  await click('+ Add material');
  await page.getByLabel('Material',{exact:true}).fill('Tile');
  await click('Compare 3 stores');
  await click('Use saved $75.00');
  await expect(page.getByText('Finalize quote')).toBeDisabled();
  await page.getByLabel('Days without delays').fill('7');
  await expect(page.locator('.summary')).toContainText('$700.00');
  await click('Save draft');
  await click('+ Add material');
  await page.getByLabel('Material',{exact:true}).last().fill('Trim');
  await click('Compare all prices');
  await expect(page.locator('.store-links')).toHaveCount(2);
  await page.getByText('Remove',{exact:true}).last().click();
  await click('Discard edits');
  await expect(page.locator('article')).toHaveCount(2);
  await page.getByLabel('Message Gemini').fill('Any risks?');
  await click('Send message');
  await click('Dismiss');
});

test('hourly pay type computes labor as rate x hours per day x days',async({page})=>{
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  await page.getByLabel('Customer name').fill('Hourly Example');
  await page.getByLabel('Scope of work').fill('Paint fence');
  await click('+ Add worker');
  await page.getByLabel('Worker name').fill('Hourly Worker');
  await page.getByLabel('Pay type').selectOption('hourly');
  await page.getByLabel('Pay ($/hr)').fill('20');
  await page.getByLabel('Hours per day').fill('6');
  await click('Save & select');
  await page.getByLabel('Days without delays').fill('2');
  await expect(page.locator('.summary')).toContainText('$240.00');
});

test('first intake from a pre-deployment tab works, stale edits stay blocked',async({page})=>{
  const message='I need a quote for a quick 10 x 10 cement slab with 1 worker paid at 20 an hour and it should take 2 days';
  await page.route('**/intake-chat',route=>route.continue({postData:JSON.stringify({message})}));
  await page.getByLabel('Describe the job to Gemini').fill(message);
  const response=page.waitForResponse(r=>r.url().endsWith('/intake-chat'));
  await page.getByRole('button',{name:'Send',exact:true}).click();
  const first=await response;
  expect(first.status()).toBe(200);
  await expect(page.getByLabel('Scope of work')).toHaveValue('Concrete slab');
  await expect(page.locator('.intake .model')).toContainText('What thickness?');
  await expect(page.getByRole('button',{name:/^(Confirm|Use saved) \$75.00/})).toBeEnabled();
  for(const data of [{message},{message,version:1}]){
    const res=await page.request.post(first.url(),{data});
    expect(res.status()).toBe(409);
  }
  await page.unroute('**/intake-chat');
  await page.getByLabel('Describe the job to Gemini').fill('4 inches');
  const next=page.waitForResponse(r=>r.url().endsWith('/intake-chat'));
  await page.getByRole('button',{name:'Send',exact:true}).click();
  expect((await next).status()).toBe(200);
});

test('theme, chat spacing, free comparisons and confirmed deletion',async({page},info)=>{
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  await click('Dark mode');
  const name='Temporary '+info.project.name;
  await page.getByLabel('Customer name').fill(name);
  const message=page.getByLabel('Message Gemini');
  await message.fill('Keep this message');
  for (const id of ['.intake','#chat-body']) {
    const gap=await page.locator(id+' textarea').evaluate(el=>el.nextElementSibling.getBoundingClientRect().top-el.getBoundingClientRect().bottom);
    expect(gap).toBeGreaterThanOrEqual(14);
  }
  await click('Minimize');
  await expect(message).toBeHidden();
  await click('Expand');
  await expect(message).toHaveValue('Keep this message');
  await click('+ Add material');
  await page.getByLabel('Material',{exact:true}).fill('Concrete');
  await click('Compare 3 stores');
  await expect(page.locator('.store-links')).toContainText('Saved prices');
  await expect(page.locator('.store-links a')).toHaveCount(3);
  await page.getByLabel('Confirmed $ / pack').fill('12.25');
  await click('Save draft');
  await expect(page.getByText('Draft saved')).toBeVisible();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  await page.locator('.entry').filter({hasText:name}).click();
  await expect(page.getByLabel('Confirmed $ / pack')).toHaveValue('12.25');
  page.once('dialog',d=>d.dismiss());
  await click('Delete quote');
  await expect(page.getByLabel('Customer name')).toHaveValue(name);
  page.once('dialog',d=>d.accept());
  await click('Delete quote');
  await expect(page.getByLabel('Search quotes')).toBeVisible();
  await expect(page.locator('.entry').filter({hasText:name})).toHaveCount(0);
});

test('buffer adds full shifts while a helper has fixed job hours after reload',async({page})=>{
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  await click('Hide');
  await page.getByLabel('Customer name').fill('Labor check');
  await page.getByLabel('Days without delays').fill('3');
  await page.getByLabel('Extra buffer days').fill('1');
  for(const [name,rate] of [['Lead Test','20'],['Jan Test','30']]){
    await click('+ Add worker');
    const modal=page.locator('dialog[open]');
    await modal.getByLabel('Worker name').fill(name);
    await modal.getByLabel('Pay ($/hr)').fill(rate);
    await click('Save & select');
  }
  await expect(page.locator('.summary')).toContainText('$1,600.00');
  await page.getByLabel('Schedule for Jan Test').selectOption('job');
  await expect(page.getByText('Enter missing job hours to calculate labor')).toBeVisible();
  await page.getByLabel('Jan Test total job hours').fill('3');
  await expect(page.locator('.summary')).toContainText('$730.00');
  await click('Save draft');
  await expect(page.getByText('Draft saved')).toBeVisible();
  await page.reload();
  await page.locator('.entry').filter({hasText:'Labor check'}).first().click();
  await expect(page.locator('.crew-line').first()).toContainText('32 hours · $640.00');
  await expect(page.locator('.crew-line').last()).toContainText('3 hours · $90.00');
  await page.getByLabel('Extra buffer days').fill('2');
  await expect(page.locator('.summary')).toContainText('$890.00');
});
