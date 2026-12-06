// QA driver: node tools/qa/run.mjs <steps.mjs> [url] [w] [h]
// steps.mjs exports default async (page, shot) => {...}; shot(name) saves /tmp/qa/<name>.png
import { chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';

const [stepsFile, url = 'http://localhost:5182/', w = '412', h = '915'] = process.argv.slice(2);
fs.mkdirSync('/tmp/qa', { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: +w, height: +h }, deviceScaleFactor: 2, hasTouch: true, isMobile: +w < 700 });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await page.goto(url);
const shot = async (name) => {
  await page.waitForTimeout(250);
  await page.screenshot({ path: `/tmp/qa/${name}.png` });
  console.log('shot', name);
};
const steps = (await import(path.resolve(stepsFile))).default;
try {
  await steps(page, shot);
} catch (e) {
  console.log('STEP FAILED', e.message);
  await shot('error');
}
if (errors.length) console.log('PAGE ERRORS:\n' + errors.join('\n'));
await browser.close();
