# Manhwa Night

**Night mode for manhwa, webtoons and manga that leaves the artwork alone.**

Browser extensions that "dark-mode" a page invert or filter whole images, so skin turns green, skies turn orange and every panel looks like a photo negative. Manhwa Night instead finds the parts of each image that are *paper*: the white gutters between panels and the white inside speech bubbles. It paints only those dark and turns the lettering on them light. Every artwork pixel stays exactly as drawn.

![Original on the left, Manhwa Night on the right: the gutter and the speech bubble are dark, the artwork is unchanged](docs/demo.png)

<sub>Left: original. Right: with Manhwa Night. The sample panel belongs to its authors and is shown only to demonstrate the extension.</sub>

[ภาษาไทย](README.th.md)

## Features

- **Gutters** (the white space between panels) → dark. White-to-color gradients fading into them are blended instead of cut.
- **Speech bubbles and narration boxes** → dark gray, with the text inverted to light (anti-aliasing kept). This includes jagged shout bubbles, burst bubbles whose spikes leave gaps, bubbles cut by the image edge, and bubbles crossing a panel border.
- **Text written directly on the gutter** → inverted.
- **Artwork is protected.** Eye highlights, white shirts, pale skin, glare, haze, clouds, white hair and art that breaks out of a panel are left as drawn.
- **Black & white manga pages** are detected automatically (no color, screentone) and inverted as a whole, the usual dark mode for manga. There is no color to protect on those pages. This can be switched off.
- **Protection box.** A panel that fades into the page keeps its white inside a straight box, so the dark page stops at a clean line instead of creeping into the drawing. The popup has three modes: *Auto* (only panels that fade into the page, the default), *All panels* (every panel keeps its white; more white is left) and *Off*.
- Works per site (toolbar button or `Alt+Shift+N`). You can set the threshold, the colors, and whether bubbles and manga pages are converted.
- The popup follows the browser's language, or the one you pick in it: English, ไทย, 한국어, 日本語, 简体中文, 繁體中文, Español, Português (Brasil), Bahasa Indonesia, Français.
- Chrome, Edge, Brave, Arc, Opera, and Gecko browsers (Firefox, Zen, Floorp, LibreWolf).
- No data collection and no remote servers. Images are only re-read from the addresses the page itself loaded them from.

## Install

Packaged builds of every version are on the [Releases](https://github.com/sorsama/manhwa-night/releases) page. To build from source:

```bash
npm install
npm run build        # -> dist/chrome/, dist/firefox/, dist/manhwa-night-chrome.zip, dist/manhwa-night-firefox.xpi
```

### Chrome / Edge / Brave / Arc
1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and pick `dist/chrome/` (or `extension/`).

### Firefox / Zen / Floorp / LibreWolf
Gecko browsers only install signed add-ons permanently. Pick one of these:

1. **Temporary install** (removed when the browser restarts): open `about:debugging#/runtime/this-firefox`, click *Load Temporary Add-on…* and pick `dist/manhwa-night-firefox.xpi`.
2. **Unsigned install** (Developer Edition, Nightly and some Zen builds): set `xpinstall.signatures.required` to `false` in `about:config`, then use `about:addons` → ⚙ → *Install Add-on From File…*.
3. **Signed for personal use** (free, not published): create API keys at addons.mozilla.org (Developer Hub → *Manage API Keys*), then run `WEB_EXT_API_KEY=… WEB_EXT_API_SECRET=… npm run sign:firefox`. The signed `.xpi` is written to `dist/`.

After installing, open a reader site, click the toolbar icon and switch it on for that site (or press `Alt+Shift+N`). If nothing happens in Firefox/Zen, check `about:addons` → Manhwa Night → *Permissions* and allow access to websites.

## How it works

Each image is decoded, analysed in a Web Worker and replaced with a lossless PNG of the result. Images with nothing to change are left untouched.

1. **Classify.** A pixel is "white" if its luminance is ≥ the threshold (232 by default) and it has almost no color.
2. **Panel borders.** Long, straight ink lines with white on one side are panel borders. Short gaps in them, where art breaks through, are closed, so white inside the panel is not merged with the gutter. Gaps between two panel corners are real gutter and stay open.
3. **White areas.** White pixels are grouped into connected areas, and an area is split where it passes through a narrow neck (under 6 px), such as white leaking out of a shirt through a gap in the line art. An area is a **gutter** if it reaches at least two image edges. Only flat, hard-edged "printed" white counts, which protects skin, haze, clouds and glare. The exception is the bare page: printed white that holds blank bands running from the left edge of the strip to the right one is the page, whatever fades into it (a blurred or vignetted panel edge, a figure drawn on the page, a drop shadow). The fade is then blended into the dark page, only downhill and only for a short distance.
4. **Panels without a border.** A panel drawn without a border still ends on a straight line. From each blank band, the depth at which every column first meets content is measured; the depth most columns agree on is the panel's edge. Columns that run deeper (a cloud, a white shirt or a blown-out sky touching the edge) are closed with a wall there, so that white stays art, unless the gap is a real gutter (too wide, next to a margin, or a slot of constant width between two panels). A line of large lettering also starts on a straight line, but the page is back a stroke further in, so it gets no wall.
5. **Panels that fade into the page.** Where a panel ends in a fade, a blur or haze there is no line to stop at. The drawing on the page is cut into boxes (a recursive X-Y cut at the blank bands and margins between panels), and a box keeps all of its white when the page ends softly along a good part of its sides, it is mostly drawing, and it holds no lines of page text. The page is then painted up to the straight sides of the box instead of creeping into the fade. A fade that ends in ink a few pixels on (a fuzzy bubble outline, a brush stroke) does not count as soft. This is the *Auto* mode of the popup's "Panel protection box"; *All panels* drops the soft-edge condition, so every box that is mostly drawing keeps its white, and *Off* skips the step. Before that, a page with soft edges is opened morphologically from its blank bands, so it cannot pour through a narrow opening into a wide white room such as a blown-out background.
6. **Text.** Small dark blobs surrounded by one white area are glyph candidates. The flood fill stops as soon as a blob grows past glyph size, so large artwork is never walked. Candidates are grouped into lines; this handles Hangul and CJK, whose characters are built from separate strokes. On a gutter, dark shapes are inverted only when they form a line of letters, so hair, debris and sparks spilling out of a panel stay black.
7. **Bubbles.** An enclosed white area is a bubble when real lines of text sit near its middle and its outline is roughly an oval or a box. Areas that collect several doubts (uneven shading, soft or tinted edges, almost no text, specks instead of letters) are left alone; this is what keeps pale faces and the white between speed lines from being taken as bubbles.
8. **Open bubbles.** For text sitting in a white area that leaks into the gutter (burst bubbles, broken outlines), 180 rays are cast from the paragraph to find the outline, smoothed against outliers and clamped to a fitted ellipse. That region is then carved out and painted as a bubble.
9. **Light gray bubbles.** Some series print their bubbles on light gray paper. A flat printed tone shows in the histogram of the page's light grays as a narrow peak, while shaded art spreads over many levels. For each such peak (two at most) the page is analysed once more with only that tone's band counting as paper, for bubbles alone, and with stricter proof: at least three letters in real lines, and no lettering with a white stroke (a caption style that does not invert well).
10. **Write.** Gutters and bubbles get their colors, text is inverted through its luminance, anti-aliased edge pixels are unmixed from the paper, and every other pixel keeps its exact original value.

## Quality

Measured with the eval tools in `tools/eval`:

| | v1.6.1 | now |
|---|---|---|
| Bubbles found, tuning set (239 slices of 10 chapters, 776 annotated bubbles) | 637 (82.1%) | **662 (85.3%)** |
| Bubbles found, held-out set (589 slices of chapters never used for tuning, 1,406 bubbles) | 1,221 (86.8%) | **1,270 (90.3%)** |
| Bubbles lost against v1.6.1, both sets | | 0 |
| White removed from the page, tuning / held-out | 84.2% / 83.7% | **86.5% / 88.2%** |
| Colored pixels changed, both sets | 0 | 0 |
| Time per megapixel in Chromium (30 slices, best of 3) | 54 ms | 58 ms |

The "now" column is the default (protection box on *Auto*). With *All panels* the held-out set gives 1,266 bubbles found and 85.0% of the white removed: more white stays, which is what that mode is for.

A bubble counts as found when at least 70% of its paper turned dark (`tools/eval/bench.js`). The held-out set is the number to trust: the tuning set is what the rules were adjusted on.

Besides these numbers, every change is checked by eye on contact sheets of the pages whose output changed, and on several hundred more pages: English scanlations, Korean raws, B&W manga and an SFX set. Each problem found there gets a synthetic regression test (56 unit tests).

Known limits: translucent bubbles that let the panel show through are only partly converted or left alone; a panel so pale that it is almost white (a washed-out sky) can still be taken for the page; a bubble cut by the image edge with a hatched outline may keep a white box around it.

## Resources

| | |
|---|---|
| Output | PNG (lossless): artwork pixels are bit-identical to the decoded original (checked in E2E) |
| Work | In a Web Worker. Pages whose CSP blocks workers fall back to the main thread, found through a ping handshake so no image is lost |
| Scheduling | Only images within 1,500 px of the viewport, closest first, dropped from the queue when scrolled away |
| Memory | LRU cache of 60 processed images; blob URLs are revoked on eviction or when switched off |
| Network | Same-origin images are read from the decoded `<img>`. Cross-origin images come from the HTTP cache or are fetched by the background script with the reader page as `Referer` (for hotlink-protected CDNs) |
| Gecko | Images are fetched and processed in the background page, and the result URL is created in the page's own context |

## Development

```bash
npm install
npm test               # unit tests (Node, no browser)
npm run test:e2e       # E2E in Chromium with the extension loaded (once: npx playwright-core install chromium)
npm run lint:firefox   # build + Mozilla web-ext lint
npm run eval:fetch     # download the annotated eval set (≈290 MB) into eval-data/
npm run eval           # run it -> eval-runs/latest/ (side-by-side sheets + results.json)
```

All the image logic is in `extension/processor.js`, which is plain JavaScript with no dependencies. It runs unchanged in the page, in a worker, in the Firefox background page and in Node. See [CONTRIBUTING.md](CONTRIBUTING.md) for the workflow used to change it without regressions, and [RELEASING.md](RELEASING.md) for how a version tag is published to GitHub and Firefox Add-ons.

## Limitations

- Only `<img>` elements. `<canvas>` readers and CSS background images are not handled.
- Pure white art that is not closed by line art (a sketchy arm drawn as an open outline on a borderless panel) merges with the gutter and turns dark.
- Gray bubbles on black pages are below the default threshold. Lower the slider for those series.
- Grayscale webtoon panels with smooth shading are processed like color pages (only paper is changed). Only screentone-style B&W pages are inverted as a whole.

## License

[MIT](LICENSE). The eval set downloaded by `npm run eval:fetch` is not part of this repository: its annotations are CC BY-NC 4.0 and the artwork belongs to its authors. The sample panel in `docs/demo.png` also belongs to its authors and is not covered by the MIT license.
