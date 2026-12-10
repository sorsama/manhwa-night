# Changelog

## Unreleased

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
