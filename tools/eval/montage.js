// Contact sheet of bench.js crops. usage: node tools/eval/montage.js <rundir> <prefix> <out.jpg> [cols] [cellW] [cellH] [start] [count]
const fs = require('fs'), path = require('path'), sharp = require('sharp');
(async () => {
  const [dir, prefix, out, cols = 4, cw = 400, ch = 220, start = 0, count = 24] = process.argv.slice(2);
  const files = fs.readdirSync(dir).filter(f => f.startsWith(prefix) && f.endsWith('.jpg')).sort().slice(+start, +start + +count);
  if (!files.length) { console.log('no crops'); return; }
  const parts = [];
  for (let i = 0; i < files.length; i++) {
    const buf = await sharp(path.join(dir, files[i])).resize(+cw - 6, +ch - 6, { fit: 'inside' }).toBuffer();
    parts.push({ input: buf, left: (i % cols) * cw + 3, top: Math.floor(i / cols) * ch + 3 });
  }
  await sharp({ create: { width: cols * cw, height: Math.ceil(files.length / cols) * ch, channels: 3, background: '#404040' } }).composite(parts).jpeg({ quality: 85 }).toFile(out);
  console.log(files.join(' '));
})();
