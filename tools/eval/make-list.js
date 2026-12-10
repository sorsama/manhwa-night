// Writes a bench list for a folder of unpacked chapters of the Vasyanator2/cleaned_webtoon_dataset
// (each chapter folder holds base.png, conf_bubble_seg.png and info.json), cut into 3000 px slices.
// usage: node tools/eval/make-list.js <datasetDir> <list.txt> [skipChapter,skipChapter...]
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const SLICE = 3000;
(async () => {
  const [dir, out, skip = ''] = process.argv.slice(2);
  if (!dir || !out) { console.error('usage: make-list.js <datasetDir> <list.txt> [skip,...]'); process.exit(1); }
  const skipSet = new Set(skip.split(',').filter(Boolean)), lines = [];
  let chapters = 0;
  for (const name of fs.readdirSync(dir).sort()) {
    const d = path.resolve(dir, name), img = path.join(d, 'base.png'), gt = path.join(d, 'conf_bubble_seg.png'), info = path.join(d, 'info.json');
    if (skipSet.has(name) || !fs.existsSync(img) || !fs.existsSync(gt) || !fs.existsSync(info)) continue;
    let height;
    try { ({ height } = await sharp(img, { limitInputPixels: false }).metadata()); } catch (e) { console.error('skipped (unreadable):', name); continue; }
    chapters++;
    for (let y = 0; y < height; y += SLICE) {
      if (height - y < 200) break;                    // a sliver left over at the end of the strip
      const r = `#${y}-${Math.min(height, y + SLICE)}`;
      lines.push(`${img}${r}\t${gt}${r}\t${info}`);
    }
  }
  fs.writeFileSync(out, lines.join('\n') + '\n');
  console.log(chapters, 'chapters,', lines.length, 'slices ->', out);
})();
