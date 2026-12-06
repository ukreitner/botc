// Devil's Advocate protects a player; executing them should default to "survives".
export default async (page, shot) => {
  await page.getByText('New game').click();
  await page.getByText('Bad Moon Rising').click();
  await page.getByText('7 unnamed').click();
  await page.getByText(/Next: choose characters/).click();
  for (const n of ['Pukka', "Devil's Advocate", 'Chambermaid', 'Gossip', 'Innkeeper', 'Exorcist', 'Gambler']) await page.locator('.char-pick', { hasText: n }).first().click();
  await page.getByText("I'll assign seats").click();
  await page.getByText(/Create the grimoire|Create anyway/).click();
  await page.getByText('Deal the rest of the bag').click().catch(() => {});
  await page.getByText('Begin the first night').click();
  if (await page.getByText('Start the night').isVisible().catch(() => false)) await page.getByText('Start the night').click();
  await page.getByText('Everyone is asleep').click();
  // walk to the Devil's Advocate step
  for (let i = 0; i < 10; i++) {
    const title = (await page.locator('.step-hero h3').first().textContent()) || '';
    if (/Devil/.test(title)) break;
    if (/Dawn/.test(title)) throw new Error('no DA step');
    const done = page.locator('.dock-foot .btn.primary');
    if (await done.isDisabled()) await page.getByText('Skip').click();
    else await done.click();
  }
  // pick the first legal living seat
  await page.locator('.grim-seat:not(.disabled)').first().click();
  const picked = await page.locator('.pick-status .chip.on').first().textContent();
  console.log('DA picked', picked);
  await page.locator('.dock-foot .btn.primary').click();
  await page.getByLabel('Night order').click();
  await page.locator('.night-row', { hasText: 'Dawn' }).click();
  await page.getByText('Wake the town').click();
  await page.getByText('New nomination').click();
  const seats = page.locator('.grim-seat');
  const names = await seats.allTextContents();
  const target = names.findIndex((t) => t.includes(picked.trim()));
  await seats.nth((target + 1) % names.length).click();
  await seats.nth(target).click();
  await page.getByText(/Count the votes/).click();
  for (let i = 0; i < 5; i++) await page.getByText('Hand up').last().click();
  await page.getByText(/record/i).click();
  await page.getByRole('button', { name: /Execute Player/ }).click();
  await shot('da-executed');
};
