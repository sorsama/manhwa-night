# Contributing

Thanks for helping. The extension is small; almost every change of substance is to `extension/processor.js`, and almost every bug report is "this page came out wrong". Here is how to turn one into a fix that does not break other pages.

## Reporting a bad result

Open an issue with:

- the reader site, and the series and chapter if it is public;
- a screenshot of the result next to the original;
- what you expected (for example, "the white shirt should stay white" or "this bubble should be dark").

Please do not attach whole chapters. A cropped panel is enough.

## Workflow for processor changes

1. **Reproduce in Node.** `processPixels(rgbaData, width, height, options)` runs the same in Node as in the browser. `options.debug = {}` fills in what the processor decided per white area (`comps`: type, flatness, text lines, shape and doubt scores), per open bubble (`open`) and per soft-edged page checked for bubble shadows (`shadows`).
2. **Write a failing synthetic test** in `test/processor.test.js`. Draw the case with the small raster helpers there (`canvas`, `rect`, `ellipse`, `text`). Do not commit real artwork.
3. **Fix it**, then run `npm test`.
4. **Check that nothing else moved.** Run the eval set before and after your change:

   ```bash
   npm run eval:fetch                                           # once
   MN_PROCESSOR=path/to/old/processor.js node tools/eval/run.js eval-data/list.txt eval-runs/before
   node tools/eval/run.js eval-data/list.txt eval-runs/after
   node tools/eval/compare.js eval-runs/before eval-runs/after
   ```

   `compare.js` lists the slices whose bubble recall changed. Open their `*.jpg` sheets (original | result) and look at them. Recall alone cannot see art damaged outside the bubbles, so also look at a sample of the sheets, and at any slice whose `fpBub` (bubble paint outside the masks) went up.
5. If you can, also run `npm run test:e2e` (needs Playwright's Chromium: `npx playwright-core install chromium`) and `npm run lint:firefox`.

## Rules the processor follows

- **Never change an artwork pixel.** Only white areas typed as gutter or bubble, the text on them, and anti-aliasing at their edges may change. When unsure, leave the pixel alone: a white bubble left white is a smaller problem than a face turned dark.
- **No dependencies.** The same file runs in a page, a worker, a Gecko background page and Node.
- **Keep hot loops in small functions.** V8 does not optimise very large functions well, so the per-pixel passes live in their own helpers (`classify`, `labelWhite`, `panelWalls`, `neckSplit`, `compStats`, `findGlyphs`, `shadowEdges`).

## Adding or fixing a translation

The texts are in `extension/_locales/<code>/messages.json`, one folder per language (`en` is the default and carries a note for each message).

1. Copy `extension/_locales/en/` to a folder named after the [locale code](https://developer.chrome.com/docs/extensions/reference/api/i18n#locales) (for example `de` or `pt_BR`) and translate each `message`. Leave the keys as they are, and keep `extDescription` within 132 characters.
2. Add the language to `LANGS` in `extension/popup.js`, with its name written in that language.
3. Run `npm test`. `test/locales.test.js` fails when a language misses a key or is not in the popup's list.

## Pull requests

Keep one fix or feature per PR, include the test, and paste the `compare.js` summary in the description.
