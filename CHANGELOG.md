# Changelog

## Unreleased

- **Soft-edged pages.** A white page whose panels fade into it (no border, a blur, haze) used to stay white as a whole, because most of its edge was a gradient. A white area that holds blank bands of printed white from side to side is now the page whatever its edges look like, and turns dark.
- **Protection boxes for panels that fade into the page.** The drawing is cut into boxes at the blank bands and margins between panels. Where the page ends softly in a box, the box keeps all of its white and the page is painted up to its straight sides, instead of creeping into the fade as a ragged dark blot. The popup has a three-way choice for it: **Auto** (panels that fade into the page, the default), **All panels** (every panel keeps its white, which leaves more white) and **Off**.
- **Panels without a border.** Their edge is found as the depth most columns agree on, seen from the blank band above or below (and from the margins beside). White art touching that edge (a shirt, a cloud, a blown-out sky) is walled off there and stays white. Large lettering on the page gets no wall.
- **Blown-out backgrounds.** A soft-edged page no longer pours through a narrow opening into a wide white room of a panel: the page is opened morphologically from its blank bands first.
- **Light gray bubbles.** Bubbles printed on light gray paper are found in a second pass around the gray tone, which shows as a narrow peak in the page's histogram (two tones per page at most). Gray art, and gray boxes with white-stroked lettering, are left alone.
- The soft blend at a gutter's edge only runs downhill in brightness and to a limited depth, so it cannot climb back into light art.
- Speed: the neck-splitting and soft-blend passes were reworked, which pays for most of the new stages: the whole analysis takes about 58 ms per megapixel in Chromium, against 54 ms before.
- Eval tools: `tools/eval/bench.js` (per-bubble detection, glare removed, art safety and speed over real strips, with a pixel diff against another version), `summary.js`, `montage.js`, `make-list.js` for held-out chapters and `browser-bench.js` for timing in a real browser. 56 unit tests.
- **10 languages.** The popup, the extension's description and the shortcut's name are now in English, Thai, Korean, Japanese, Simplified and Traditional Chinese, Spanish, Brazilian Portuguese, Indonesian and French. The popup follows the browser's language, and has a list to pick another one. It was in Thai only before.
- **New popup.** Frosted-glass cards in flat colors whose rim lights up next to the pointer, controls that sink while held, and switches that can be dragged as well as tapped. The colors have their own picker (color area, hue, hex field, six presets and Reset per color) next to a small sample of a page that shows the three colors together. The language list and the picker open as a sheet that can be dragged down to close.
- The main switch is now off and marked "Not available on this page" on browser pages such as `chrome://extensions`, where the extension cannot run. It used to offer to enable a "site" there.

## 1.6.1

- **Bubbles with a soft drop shadow on a white page.** The shadows made most of the page's edge a gradient, so the page was taken for haze and stayed white while its bubbles turned dark. A white page that reaches all four image edges now counts the soft edges next to a recognised bubble as its shadow, and becomes a gutter. Soft edges with no bubble beside them (haze, glow, glare) still protect the area.
- The soft blend at a gutter's edge now also fades out as the tint grows, so a cream shadow or a white-to-color fade no longer ends in a hard cut where the tint passes the limit.

## 1.6.0

- **B&W manga pages**: pages with no color and screentone are detected and inverted as a whole. They can be switched off in the popup ("มังงะขาวดำ: กลับสีทั้งหน้า").
- **Fewer false bubbles.** Bubbles now need centred lines of real text and an oval or box outline, and areas with several doubts (uneven shading, soft or tinted edges, little text, specks) are left alone. This protects pale faces, eyes, the white between speed lines, and logos.
- **Art drawn over a bubble** (a head overlapping its edge) keeps its colors; only marks near the text rows count as text.
- **Open bubbles** stop at the fitted outline. A cream or tinted panel behind a burst bubble is no longer painted, and narration in a gutter band between two panels is no longer taken for an open bubble.
- **Bubbles cut by the image edge** (sites slice chapters into images) are recognised again.
- **Panel borders**: gaps between two panel corners are left open (they are gutter), so gutter strips between panels are no longer closed off.
- **Korean text**: stacked Hangul pieces are grouped into lines.
- About 1.5× faster: the per-pixel passes were moved into small functions that the JS engine optimises.
- Eval tools (`tools/eval`), more regression tests (35), MIT license.

## 1.5.0

- Zen / Firefox build, open (burst) bubble detection, panel-border walls, lossless PNG output, worker with CSP fallback.
