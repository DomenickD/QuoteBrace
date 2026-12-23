const {test,expect}=require('@playwright/test');

test('connects Gmail and creates an editable invoice draft with the saved PDF',async({page},info)=>{
  page.setDefaultTimeout(7000);
  const click = name=>page.getByRole('button',{name,exact:true}).click();
  const fill = (name,value)=>page.getByLabel(name,{exact:true}).fill(value);
  async function login(prefix) {
    await fill('Username',prefix+info.project.name);
    await fill('Password','sample-password');
    await click('Sign in');
  }
  const mock = async()=> (await page.request.get('/__test/gmail')).json();
  const initial = await mock();
  let callback;
  await page.route('https://accounts.google.com/o/oauth2/v2/auth*',route=>{
    const url = new URL(route.request().url());
    expect(url.searchParams.get('scope')).toBe('openid email https://www.googleapis.com/auth/gmail.compose');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    callback = new URL('/api/integrations/gmail/callback','http://127.0.0.1:4199');
    callback.search = new URLSearchParams({state:url.searchParams.get('state'),code:url.searchParams.get('code_challenge')});
    return route.fulfill({status:302,headers:{Location:callback.href}});
  });

  await page.goto('/');
  await login('gmail');
  await click('Settings');
  await expect(page.getByText('Gmail invoice drafts',{exact:true})).toBeVisible();
  await expect(page.getByRole('link',{name:'Gmail setup'})).toHaveAttribute('href','#gmail-settings');
  await expect(page.getByText('How to connect Gmail and make a draft')).toBeVisible();
  await expect(page.getByText(/Google Testing mode requires an approved test address/)).toBeVisible();
  await click('Connect Gmail');
  await expect(page.getByText('Connected to owner@example.test')).toBeVisible();
  await page.getByText('How to connect Gmail and make a draft').click();
  await expect(page.getByText(/Back here, check that your work email/)).toBeVisible();
  expect((await page.request.get(callback.href,{maxRedirects:0})).status()).toBe(400);
  await fill('Business name','Gmail Test Co');
  await page.getByLabel('Default invoice PDF theme').selectOption('ledger');
  await click('Save business profile');
  await expect(page.getByText('Saved.')).toBeVisible();

  await click('Quotes');
  await click('+ New quote');
  await fill('Customer name','Taylor Morgan');
  await fill('Email','customer@example.test');
  await fill('Describe the job to Gemini','one day concrete slab 10x10');
  await click('Send');
  await fill('Confirmed $ / pack','75');
  await click('Finalize quote');
  await click('Create invoice draft');
  const draftCard = page.locator('article.entry').filter({hasText:'Draft invoice'});
  await expect(draftCard.getByRole('button',{name:'Issue invoice'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Create Gmail draft'})).toHaveCount(0);
  page.once('dialog',dialog=>dialog.accept());
  await click('Issue invoice');
  await expect(page.getByText(/Invoice INV-/)).toBeVisible();
  await click('Invoices');
  await page.locator('.bill summary').click();
  await click('Create Gmail draft');
  await expect(page.getByLabel('Gmail draft recipient')).toHaveValue('customer@example.test');
  await expect(page.getByLabel('Gmail draft subject')).toHaveValue(/Invoice INV-.*Gmail Test Co/);
  await expect(page.getByLabel('Gmail draft message')).toHaveValue(/500\.00/);
  const filename = await page.getByRole('link',{name:'Download PDF'}).getAttribute('download');
  await fill('Gmail draft recipient','review@example.test');
  const subject = 'Invoice for fence repair — résumé';
  const message = 'Thanks for the job.\nHere is your invoice.';
  await fill('Gmail draft subject',subject);
  await page.getByRole('textbox',{name:'Gmail draft message',exact:true}).fill(message);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
  const link = await page.getByRole('link',{name:'Download PDF'}).getAttribute('href');
  const endpoint = link.replace(/\/pdf$/,'/gmail-draft');
  const reject = await page.request.post(endpoint,{data:{
    to:'a@example.test\r\nBcc: b@example.test',subject,body:message,mailbox:'owner@example.test'
  }});
  expect(reject.status()).toBe(400);
  expect((await mock()).drafts).toHaveLength(initial.drafts.length);

  await click('Save draft to Gmail');
  await expect(page.getByText('Draft created in owner@example.test with '+filename+' attached.')).toBeVisible();
  await expect(page.getByRole('link',{name:'Open Gmail Drafts'})).toHaveAttribute('href',/mail\.google\.com.*#drafts/);
  const result = await mock();
  expect(result.drafts).toHaveLength(initial.drafts.length+1);
  expect(result.drafts.at(-1)).toEqual({to:'review@example.test',subject,
    body:message.replace('\n','\r\n'),filename,theme:'Ledger'});

  await click('Sign out');
  await login('themes');
  await click('Settings');
  await expect(page.getByRole('button',{name:'Connect Gmail',exact:true})).toBeVisible();
  const foreign = await page.request.post(endpoint,{data:{to:'review@example.test',subject,body:message,mailbox:'owner@example.test'}});
  expect(foreign.status()).toBe(403);
  await click('Sign out');
  await login('gmail');
  await click('Settings');
  await click('Disconnect Gmail');
  await expect(page.getByText('Gmail disconnected.')).toBeVisible();
  expect((await mock()).revocations).toBe(initial.revocations+1);
});
