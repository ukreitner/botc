export default async (page, shot) => {
  await page.getByText('New game').click();
  await page.getByText('Trouble Brewing').click();
  await page.getByText('7 unnamed').click();
  await page.getByText(/Next: choose characters/).click();
  for (const n of ['Imp','Poisoner','Empath','Saint','Monk','Washerwoman','Virgin']) await page.locator('.char-pick', { hasText: n }).first().click();
  await page.getByText('I\'ll assign seats').click();
  await page.getByText(/Create the grimoire|Create anyway/).click();
  await shot('20-manual-setup');
  // assign seat 1 manually via seat sheet
  await page.locator('.grim-seat').first().click();
  await shot('21-seat-sheet-empty');
  await page.getByText('Assign a character').click();
  await page.locator('.sheet .char-pick', { hasText: 'Virgin' }).first().click();
  await page.waitForTimeout(200);
  await shot('22-seat-sheet-virgin');
  await page.keyboard.press('Escape');
  await page.goBack();
  await page.getByText('Deal the rest of the bag').click();
  await shot('23-dealt');
  await page.getByText('Begin the first night').click();
  if (await page.getByText('Start the night').isVisible().catch(()=>false)) await page.getByText('Start the night').click();
  // skip to dawn: open list and pick Dawn
  await page.getByLabel('Night order').click();
  await shot('24-night-list');
  await page.locator('.night-row', { hasText: 'Dawn' }).click();
  await shot('25-dawn');
  await page.getByText('Wake the town').click();
  await shot('26-day');
  await page.getByText('New nomination').click();
  await page.locator('.grim-seat').nth(1).click();
  await page.locator('.grim-seat').nth(0).click();
  await shot('27-nominated');
  await page.getByText(/Count the votes/).click();
  await shot('28-vote');
  for (let i=0;i<5;i++) await page.getByText('Hand up', { exact: false }).last().click();
  await shot('29-vote-hands');
  await page.getByText(/record/i).click();
  await shot('30-after-vote');
  const ex = page.getByText(/^Execute/);
  if (await ex.isVisible().catch(()=>false)) { await ex.click(); await shot('31-executed'); }
};
