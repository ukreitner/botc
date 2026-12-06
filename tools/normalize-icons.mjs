// Converts every fetched icon (png/webp, mixed sizes) into a uniform
// 256px square WebP in public/icons/<id>.webp.
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const [src, out] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
let n = 0;
for (const f of fs.readdirSync(src)) {
  const m = f.match(/^([a-z0-9]+)\.(png|webp)$/);
  if (!m) continue;
  const dest = path.join(out, `${m[1]}.webp`);
  const srcPath = path.join(src, f);
  if (fs.existsSync(dest) && fs.statSync(dest).mtimeMs >= fs.statSync(srcPath).mtimeMs) { n++; continue; }
  await sharp(srcPath)
    .trim({ threshold: 1 })
    .resize(256, 256, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .webp({ quality: 82, alphaQuality: 90 })
    .toFile(dest);
  n++;
}
console.log(`Normalised ${n} icons into ${out}`);
