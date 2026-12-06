export default async (page, shot) => {
  await page.getByText('New game').click();
  await page.getByText('Trouble Brewing').click();
  await page.getByText('7 unnamed').click();
  await page.getByText(/Next: choose characters/).click();
  // pick a fixed bag
  for (const n of ['Imp','Poisoner','Empath','Fortune Teller','Monk','Washerwoman','Butler']) {
    await page.locator('.char-pick', { hasText: n }).first().click();
  }
  await page.getByText(/Create the grimoire|Create anyway/).click();
  await shot('10-setup');
  const task = page.locator('.step-btn').first();
  await task.click();
  await shot('11-task');
  await page.locator('.sheet .player-pick').first().click().catch(()=>{});
  await page.locator('.sheet .char-pick').first().click().catch(()=>{});
  await shot('11b-task-picked');
  await page.locator('.sheet .btn.primary').last().click();
  await page.getByText('Begin the first night').click();
  await page.waitForTimeout(300);
  if (await page.getByText('Start the night').isVisible().catch(()=>false)) await page.getByText('Start the night').click();
  await shot('12-night-dusk');
  await page.getByText('Everyone is asleep').click();
  await shot('13-night-step');
  for (let i=0;i<6;i++) {
    const title = await page.locator('.step-hero h3').first().textContent();
    console.log('step:', title);
    // pick if needed: click first non-disabled seat
    const pick = page.locator('.pick-banner');
    if (await pick.isVisible().catch(()=>false)) {
      const seats = page.locator('.grim-seat:not(.disabled)');
      await seats.nth(2).click();
      if ((await page.locator('.pick-status .chip.on').count()) < 2 && /Fortune/.test(title||'')) await seats.nth(3).click();
    }
    await shot(`14-step-${i}`);
    const done = page.locator('.dock-foot .btn.primary');
    if (await done.isDisabled()) { console.log('done disabled'); break; }
    if (/Dawn/.test(title||'')) break;
    await done.click();
  }
  await shot('15-after');
};
