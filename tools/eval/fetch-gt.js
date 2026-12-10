// Downloads the 10 example chapters (strip + bubble mask) of the Vasyanator2/cleaned_webtoon_dataset
// (annotations CC BY-NC 4.0; the artwork belongs to its authors — use for local evaluation only)
// and writes an eval list that cuts each strip into 3000 px slices.
// usage: node tools/eval/fetch-gt.js <dir>      then: node tools/eval/run.js <dir>/list.txt <outdir>
const fs = require('fs');
const path = require('path');
const BASE = 'https://huggingface.co/datasets/Vasyanator2/cleaned_webtoon_dataset/resolve/main/examples/';
const IDS = ['131385_302', '570506_196', '641253_141', '651664_112', '670145_145', '671421_148', '701535_160', '717481_124', '724815_1', '730656_11'];
const SLICE = 3000;

async function get(url, file) {
  if (fs.existsSync(file)) return;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
}

(async () => {
  const dir = path.resolve(process.argv[2] || 'eval-data');
  fs.mkdirSync(dir, { recursive: true });
  const sharp = require('sharp');
  const lines = [];
  for (const id of IDS) {
    const img = path.join(dir, `${id}_base.png`), gt = path.join(dir, `${id}_bubble.png`), info = path.join(dir, `${id}_info.json`);
    await get(BASE + id + '/base.png', img);
    await get(BASE + id + '/conf_bubble_seg.png', gt);
    await get(BASE + id + '/info.json', info);   // text boxes, used by bench.js
    const { height } = await sharp(img, { limitInputPixels: false }).metadata();
    for (let y = 0; y < height; y += SLICE) {
      const r = `#${y}-${Math.min(height, y + SLICE)}`;
      lines.push(`${img}${r}\t${gt}${r}\t${info}`);
    }
    console.log(id, height);
  }
  fs.writeFileSync(path.join(dir, 'list.txt'), lines.join('\n') + '\n');
  console.log(lines.length, 'slices ->', path.join(dir, 'list.txt'));
})();
