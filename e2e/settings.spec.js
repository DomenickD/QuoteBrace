const {test,expect}=require('@playwright/test');

async function signIn(page,username){
  await page.goto('/');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill('sample-password');
  await page.getByRole('button',{name:'Sign in'}).click();
}

test('business profile persists across reload and stays private to the account',async({page},info)=>{
  const name='settings'+info.project.name;
  await signIn(page,name);
  await page.getByRole('button',{name:'Settings'}).click();
  await page.getByLabel('Business name').fill("Dana's Handyman Co");
  await page.getByLabel('Owner / contact phone').fill('555-0100');
  await page.getByLabel('Default payment terms / invoice notes').fill('Due within 15 days');
  await page.getByRole('button',{name:'Save business profile'}).click();
  await expect(page.getByText('Saved.')).toBeVisible();

  await page.reload();
  await page.getByRole('button',{name:'Settings'}).click();
  await expect(page.getByLabel('Business name')).toHaveValue("Dana's Handyman Co");
  await expect(page.getByLabel('Owner / contact phone')).toHaveValue('555-0100');

  await page.getByRole('button',{name:'Quotes'}).click();
  await expect(page.getByText('+ New quote')).toBeVisible();
  await page.getByRole('button',{name:'Sign out'}).click();

  // A different account never sees this profile.
  await signIn(page,'tester'+info.project.name);
  await page.getByRole('button',{name:'Settings'}).click();
  await expect(page.getByLabel('Business name')).not.toHaveValue("Dana's Handyman Co");
  await page.getByRole('button',{name:'Sign out'}).click();
});
