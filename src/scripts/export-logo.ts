/**
 * Render public/logo.svg to PNG at multiple sizes.
 *
 *   npm run export-logo
 *
 * Outputs go to public/icons/logo-{size}.png and public/favicon.ico-equivalent
 * PNG sizes. The SVG itself remains the master asset; PNG is for legacy
 * favicon support, app icons, and OG images.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..', '..');
const svgPath = path.join(root, 'public', 'logo.svg');
const outDir = path.join(root, 'public', 'icons');

// (size, padPx): for square OG/app icons we want a bit of padding so the
// glyph isn't bleeding right to the edges.
const sizes: Array<{ size: number; pad: number; name?: string }> = [
  { size: 16,  pad: 0 },
  { size: 32,  pad: 0 },
  { size: 48,  pad: 2 },
  { size: 64,  pad: 4 },
  { size: 128, pad: 8 },
  { size: 192, pad: 16 },
  { size: 256, pad: 20 },
  { size: 512, pad: 48, name: 'logo-512.png' },
  { size: 512, pad: 64, name: 'og-image.png' },
];

async function main(): Promise<void> {
  await fs.mkdir(outDir, { recursive: true });
  const svg = await fs.readFile(svgPath);

  for (const { size, pad, name } of sizes) {
    const inner = Math.max(1, size - pad * 2);
    const out = name ?? `logo-${size}.png`;
    // Render the SVG into the inner box, then extend with transparent padding
    // so the icon has consistent breathing room.
    const buf = await sharp(svg, { density: Math.max(72, size * 4) })
      .resize(inner, inner, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .extend({ top: pad, bottom: pad, left: pad, right: pad, background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png({ compressionLevel: 9 })
      .toBuffer();
    await fs.writeFile(path.join(outDir, out), buf);
    console.log(`✓ ${out} (${size}×${size}, pad ${pad})`);
  }

  // Also drop a copy of the 32px PNG at /favicon.png and the SVG at /favicon.svg
  // for browsers that look there by default.
  const fav32 = await fs.readFile(path.join(outDir, 'logo-32.png'));
  await fs.writeFile(path.join(root, 'public', 'favicon.png'), fav32);
  await fs.copyFile(svgPath, path.join(root, 'public', 'favicon.svg'));
  console.log('✓ favicon.png and favicon.svg');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
