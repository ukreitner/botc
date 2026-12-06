export default async (page, shot) => {
  await page.getByText('Scripts & characters').click();
  await page.getByText('Salt & Lantern').click();
  await shot('40-sl-ref');
  await page.getByText('First night').click();
  await shot('41-sl-first');
  await page.goBack(); await page.waitForTimeout(200); await page.goBack();
  await page.getByText('New game').click();
  await page.getByText('Salt & Lantern').click();
  await page.getByText('12 unnamed').click();
  await page.getByText(/Next: choose characters/).click();
  for (const n of ['Chef','Empath','Cartographer','Fortune Teller','Lighthouse Keeper','Pearl Diver','Harbourmaster','Drunk','Stowaway','Wrecker','Smuggler','Siren']) await page.locator('.char-pick', { hasText: n }).first().click();
  await shot('42-sl-bag');
  await page.getByText(/Create the grimoire|Create anyway/).click();
  await shot('43-sl-setup');
  // do all setup tasks with suggestions
  for (let i=0;i<4;i++){
    const t = page.locator('.step-btn .check-step:not(.done)', { hasText: 'Choose' }).first();
    if (!(await t.count())) break;
    await t.click();
    await page.waitForTimeout(150);
    if (!(await page.locator('.sheet .player-pick.on').count())) await page.locator('.sheet .player-pick:not(.off)').first().click().catch(()=>{});
    if (await page.locator('.sheet .char-pick').count() && !(await page.locator('.sheet .char-pick.on').count())) await page.locator('.sheet .char-pick').first().click();
    await page.locator('.sheet .btn.primary').last().click();
  }
  await shot('44-sl-setup-done');
  await page.getByText('Begin the first night').click();
  if (await page.getByText('Start the night').isVisible().catch(()=>false)) await page.getByText('Start the night').click();
  await page.getByText('Everyone is asleep').click();
  for (let i=0;i<12;i++){
    const title = (await page.locator('.step-hero h3').first().textContent()) || '';
    console.log('step', title);
    if (/Dawn/.test(title)) break;
    const banner = await page.locator('.pick-status').count();
    if (banner) { const seats = page.locator('.grim-seat:not(.disabled)'); await seats.nth(4).click(); await seats.nth(7).click().catch(()=>{}); }
    await shot(`45-sl-${i}`);
    const done = page.locator('.dock-foot .btn.primary');
    if (await done.isDisabled()) { await page.getByText('Skip').click(); continue; }
    await done.click();
  }
  await shot('46-sl-dawn');
};
