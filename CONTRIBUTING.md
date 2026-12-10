# Contributing

Thanks for helping. The extension is small; almost every change of substance is to `extension/processor.js`, and almost every bug report is "this page came out wrong". Here is how to turn one into a fix that does not break other pages.

## Reporting a bad result

Open an issue with:

- the reader site, and the series and chapter if it is public;
- a screenshot of the result next to the original;
- what you expected (for example, "the white shirt should stay white" or "this bubble should be dark").

Please do not attach whole chapters. A cropped panel is enough.

## Workflow for processor changes

1. **Reproduce in Node.** `processPixels(rgbaData, width, height, options)` runs the same in Node as in the browser. `options.debug = {}` fills in what the processor decided per white area (`comps`: type, flatness, text lines, shape and doubt scores), per open bubble (`open`), per soft-edged page checked for bubble shadows (`shadows`) and per pass for bubbles on light gray paper (`tones`).
2. **Write a failing synthetic test** in `test/processor.test.js`. Draw the case with the small raster helpers there (`canvas`, `rect`, `ellipse`, `text`). Do not commit real artwork.
3. **Fix it**, then run `npm test`.
4. **Check that nothing else moved.** Run the benchmark before and after your change, on real pages with hand-made bubble masks:

   ```bash
   npm run eval:fetch                                           # once: 10 chapters, 239 slices
   git show HEAD:extension/processor.js > eval-runs/old.js
   MN_PROCESSOR=eval-runs/old.js node tools/eval/bench.js eval-data/list.txt eval-runs/before
   node tools/eval/bench.js eval-data/list.txt eval-runs/after --ref eval-runs/old.js --sheets 40
   node tools/eval/summary.js eval-runs/before eval-runs/after
   ```

   `bench.js` counts, per run: the bubbles found (a bubble counts when at least 70% of its paper turned dark), the white left on the page, colored pixels changed (must stay 0), dark pixels turned light outside text, and bubble paint outside the masks. `summary.js` puts two runs side by side and lists every bubble gained or lost. With `--ref`, each slice whose pixels differ from the other version is saved as `diff_*.jpg` (original | other | this one), the largest differences first; `node tools/eval/montage.js eval-runs/after diff_ sheet.jpg` puts them on one sheet. **Look at them**: the numbers cannot see white art that turned dark, and a bubble gained is worth less than a shirt lost.

   The 10 chapters are what the processor was tuned on. For a number that means something, also run a set it has never seen: unpack more chapters of the same dataset (each a folder with `base.png`, `conf_bubble_seg.png`, `info.json`) and list them with `node tools/eval/make-list.js <folder> eval-data/holdout.txt`.
5. **Check the speed in a browser**, when you touched a per-pixel pass. Node and Bun time differently from each other; what counts is V8 in a page:

   ```bash
   node tools/eval/browser-bench.js eval-data/list.txt --every 8 --reps 3 --ref eval-runs/old.js
   ```

   It runs both versions on the same slices in headless Chromium (Playwright's, or an installed Edge or Chrome) and prints the time per megapixel and per stage.
6. If you can, also run `npm run test:e2e` (needs Playwright's Chromium: `npx playwright-core install chromium`) and `npm run lint:firefox`.

## Rules the processor follows

- **Never change an artwork pixel.** Only white areas typed as gutter or bubble, the text on them, and anti-aliasing at their edges may change. When unsure, leave the pixel alone: a white bubble left white is a smaller problem than a face turned dark.
- **No dependencies.** The same file runs in a page, a worker, a Gecko background page and Node.
- **Keep hot loops in small functions.** V8 does not optimise very large functions well, so the per-pixel passes live in their own helpers (`classify`, `labelWhite`, `panelWalls`, `neckSplit`, `carvePaper`, `openPaper`, `compStats`, `findGlyphs`, `boxCut`, `shadowEdges`, `softEdges`, `paint`).

## Adding or fixing a translation

The texts are in `extension/_locales/<code>/messages.json`, one folder per language (`en` is the default and carries a note for each message).

1. Copy `extension/_locales/en/` to a folder named after the [locale code](https://developer.chrome.com/docs/extensions/reference/api/i18n#locales) (for example `de` or `pt_BR`) and translate each `message`. Leave the keys as they are, and keep `extDescription` within 132 characters.
2. Add the language to `LANGS` in `extension/popup.js`, with its name written in that language.
3. Run `npm test`. `test/locales.test.js` fails when a language misses a key or is not in the popup's list.

## Pull requests

Keep one fix or feature per PR, include the test, and paste the `summary.js` table in the description.
