# Changelog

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
