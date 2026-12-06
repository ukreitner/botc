// Renders the SVG app icon to the PNG sizes PWAs and Android need.
import sharp from 'sharp';
for (const size of [192, 512]) {
  await sharp('public/appicon.svg').resize(size, size).png().toFile(`public/appicon-${size}.png`);
}
// Maskable: full-bleed background, logo inside the safe zone.
await sharp({ create: { width: 512, height: 512, channels: 4, background: '#0b0911' } })
  .composite([{ input: await sharp('public/appicon.svg').resize(400, 400).png().toBuffer(), top: 56, left: 56 }])
  .png()
  .toFile('public/appicon-maskable.png');
console.log('icons written');

// Android launcher icons + splash for the Capacitor build.
import fs from 'node:fs';
const res = 'android/app/src/main/res';
if (fs.existsSync(res)) {
  const moon = (size) =>
    sharp(Buffer.from(fs.readFileSync('public/appicon.svg', 'utf8').replace(/<rect[^>]*rx="112"[^>]*\/>/, '')))
      .resize(size, size)
      .png()
      .toBuffer();
  const dens = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
  for (const [d, k] of Object.entries(dens)) {
    const dir = `${res}/mipmap-${d}`;
    fs.mkdirSync(dir, { recursive: true });
    await sharp('public/appicon.svg').resize(48 * k, 48 * k).png().toFile(`${dir}/ic_launcher.png`);
    await sharp('public/appicon.svg').resize(48 * k, 48 * k).composite([{ input: Buffer.from(`<svg width="${48 * k}" height="${48 * k}"><circle cx="${24 * k}" cy="${24 * k}" r="${24 * k}" fill="#fff"/></svg>`), blend: 'dest-in' }]).png().toFile(`${dir}/ic_launcher_round.png`);
    // Adaptive foreground: 108dp canvas, logo in the inner 66dp.
    const fg = Math.round(108 * k);
    const inner = Math.round(70 * k);
    await sharp({ create: { width: fg, height: fg, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: await moon(inner), top: Math.round((fg - inner) / 2), left: Math.round((fg - inner) / 2) }])
      .png()
      .toFile(`${dir}/ic_launcher_foreground.png`);
  }
  fs.writeFileSync(`${res}/values/ic_launcher_background.xml`, '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#0B0911</color>\n</resources>\n');
  // Splash screens: dark night with the moon in the middle.
  for (const dir of fs.readdirSync(res).filter((x) => x.startsWith('drawable'))) {
    const f = `${res}/${dir}/splash.png`;
    if (!fs.existsSync(f)) continue;
    const meta = await sharp(f).metadata();
    const m = Math.round(Math.min(meta.width, meta.height) * 0.28);
    await sharp({ create: { width: meta.width, height: meta.height, channels: 4, background: '#0b0911' } })
      .composite([{ input: await moon(m), top: Math.round((meta.height - m) / 2), left: Math.round((meta.width - m) / 2) }])
      .png()
      .toFile(f + '.tmp');
    fs.renameSync(f + '.tmp', f);
  }
  console.log('android icons written');
}
