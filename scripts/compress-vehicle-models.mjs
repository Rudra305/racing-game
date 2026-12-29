import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { draco, prune, textureCompress } from '@gltf-transform/functions';
import draco3d from 'draco3dgltf';
import sharp from 'sharp';

const VEHICLES_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../public/assets/models/vehicles'
);
const MAX_TEXTURE_SIZE = 1024;
const COLOR_QUALITY = 82;
const NORMAL_QUALITY = 90;

const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({
    'draco3d.decoder': await draco3d.createDecoderModule(),
    'draco3d.encoder': await draco3d.createEncoderModule(),
  });

const requested = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
const files = (
  requested.length > 0
    ? requested
    : (await fs.readdir(VEHICLES_DIR)).filter((name) => name.endsWith('.glb'))
).sort();

let totalBefore = 0;
let totalAfter = 0;

for (const file of files) {
  const filePath = path.join(VEHICLES_DIR, path.basename(file));
  const before = (await fs.stat(filePath)).size;

  const doc = await io.read(filePath);

  await doc.transform(
    prune({ keepAttributes: true }),
    textureCompress({
      encoder: sharp,
      targetFormat: 'webp',
      resize: [MAX_TEXTURE_SIZE, MAX_TEXTURE_SIZE],
      slots: /^(?!normalTexture$).*$/,
      quality: COLOR_QUALITY,
    }),
    textureCompress({
      encoder: sharp,
      targetFormat: 'webp',
      resize: [MAX_TEXTURE_SIZE, MAX_TEXTURE_SIZE],
      slots: /^normalTexture$/,
      quality: NORMAL_QUALITY,
    }),
    draco({ method: 'edgebreaker' })
  );

  const outPath = `${filePath}.tmp`;
  await fs.writeFile(outPath, await io.writeBinary(doc));
  const after = (await fs.stat(outPath)).size;

  if (after < before) {
    await fs.rename(outPath, filePath);
  } else {
    await fs.rm(outPath);
  }

  const kept = after < before ? after : before;
  totalBefore += before;
  totalAfter += kept;
  const pct = (1 - kept / before) * 100;
  console.log(
    `${path.basename(file).padEnd(34)} ${(before / 1048576).toFixed(2).padStart(6)} MB -> ${(kept / 1048576)
      .toFixed(2)
      .padStart(6)} MB  (-${pct.toFixed(0)}%)${after < before ? '' : '  [kept original]'}`
  );
}

console.log(
  `\nTotal: ${(totalBefore / 1048576).toFixed(2)} MB -> ${(totalAfter / 1048576).toFixed(2)} MB (-${(
    (1 - totalAfter / totalBefore) *
    100
  ).toFixed(0)}%)`
);
