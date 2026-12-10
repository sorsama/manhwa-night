// Manhwa Night — pixel processor.
// Turns white gutters and speech-bubble backgrounds dark, inverts the text on them,
// and leaves every other pixel exactly as it was.
// Runs in the content script, in a Web Worker (built from MN.workerSource) and in Node (tests).
function manhwaNightFactory(g) {
  const BIG = -1;          // content pixel known to belong to a large (non-text) component
  const T_GUTTER = 1, T_BUBBLE = 2;

  const DEFAULTS = {
    threshold: 232,        // min luminance counted as "white"
    satTol: 24,            // max channel spread (max-min) counted as "white"
    bubbles: true,
    grayPages: true,       // black & white manga pages: invert the whole page (there is no color to protect)
    darkColor: '#121212',
    bubbleColor: '#26262c',
    textColor: '#e8e8e8'
  };

  function hexToRgb(h) {
    h = String(h || '').replace('#', '');
    if (h.length === 3) h = h.split('').map(c => c + c).join('');
    const n = parseInt(h, 16) || 0;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  /**
   * Process RGBA pixels in place.
   * @returns {{changed:boolean, gutters:number, bubbles:number, glyphs:number}}
   */
  function processPixels(data, w, h, opts) {
    const o = Object.assign({}, DEFAULTS, opts || {});
    if (o.grayPages && isLineArtPage(data, w, h)) { invertPage(data, w, h, o); return { changed: true, inverted: true, gutters: 0, bubbles: 0, glyphs: 0 }; }
    // core() writes nothing when it asks for another pass
    let mask = null, open = 0, shadows = true, res;
    for (;;) {
      res = core(data, w, h, o, mask, shadows);
      if (res.noShadow) shadows = false;                                         // soft-edged page not explained by bubble shadows: analyse again without it
      else if (res.retryMask) { mask = res.retryMask; open = res.openBubbles; }  // open bubbles found: analyse again with them carved out, then paint them
      else break;
    }
    if (!mask) return res;
    renderBubbleMask(data, w, h, o, mask);
    return Object.assign(res, { changed: true, openBubbles: open });
  }

  // A black & white manga page: no color at all, mostly paper white, and its mid-grays are screentone
  // (dots and hatching: large pixel-to-pixel jumps), not the smooth shading of a grayscale webtoon panel.
  // Mostly dark grayscale pages (already night-friendly) are left to the normal path.
  function isLineArtPage(data, w, h) {
    if (w < 200 || h < 200) return false;
    let n = 0, col = 0, white = 0, mid = 0, rough = 0, nr = 0;
    for (let y = 0; y < h; y += 2) {
      let prevL = -1;
      for (let x = 0, p = y * w * 4; x < w; x += 2, p += 8) {
        if (data[p + 3] < 200) { prevL = -1; continue; }
        const r = data[p], gg = data[p + 1], b = data[p + 2];
        const mx = r > gg ? (r > b ? r : b) : (gg > b ? gg : b), mn = r < gg ? (r < b ? r : b) : (gg < b ? gg : b);
        const L = (r * 77 + gg * 150 + b * 29) >> 8;
        n++;
        if (mx - mn > 40) col++;
        if (L >= 232) white++;
        else if (L >= 60 && L < 200) {
          mid++;
          const q = p + 4;   // the very next pixel (not the next sample): screentone shows up at 1 px
          if (x + 1 < w) { rough += Math.abs(L - ((data[q] * 77 + data[q + 1] * 150 + data[q + 2] * 29) >> 8)); nr++; }
        }
        prevL = L;
        if ((n & 4095) === 0 && col > 0.005 * n + 50) return false;   // clearly colored: stop early
      }
    }
    if (!n) return false;
    return col <= 0.005 * n && white >= 0.3 * n && mid >= 0.03 * n && nr > 0 && rough / nr >= 40;
  }

  // invert lightness, keep what little tint there is: paper -> darkColor, ink -> textColor
  function invertPage(data, w, h, o) {
    const dk = hexToRgb(o.darkColor), tx = hexToRgb(o.textColor);
    const lut = [new Uint8Array(256), new Uint8Array(256), new Uint8Array(256)];
    for (let L = 0; L < 256; L++) for (let c = 0; c < 3; c++) lut[c][L] = Math.round(dk[c] + (tx[c] - dk[c]) * (1 - L / 255));
    for (let p = 0, n = w * h * 4; p < n; p += 4) {
      const r = data[p], gg = data[p + 1], b = data[p + 2];
      const L = (r * 77 + gg * 150 + b * 29) >> 8;
      data[p] = Math.max(0, Math.min(255, lut[0][L] + (r - L)));
      data[p + 1] = Math.max(0, Math.min(255, lut[1][L] + (gg - L)));
      data[p + 2] = Math.max(0, Math.min(255, lut[2][L] + (b - L)));
    }
  }

  // Paint carved-out open bubbles: interior -> bubble color with inverted text, ring band -> ink on bubble color
  function renderBubbleMask(data, w, h, o, mask) {
    const bub = hexToRgb(o.bubbleColor), txt = hexToRgb(o.textColor);
    for (let i = 0, p = 0; i < w * h; i++, p += 4) {
      const m = mask[i];
      if (!m || data[p + 3] < 200) continue;
      const r = data[p], gg = data[p + 1], b = data[p + 2];
      const mx = r > gg ? (r > b ? r : b) : (gg > b ? gg : b), mn = r < gg ? (r < b ? r : b) : (gg < b ? gg : b);
      if (mx - mn > 60) continue;                       // colored: keep
      const k = ((r * 77 + gg * 150 + b * 29) >> 8) / 255;
      if (m === 3) {   // past the fitted oval: only the bubble's own paper white (not a cream / tinted panel behind it)
        if (mx - mn > 4 || k < 0.94) continue;
        for (let c = 0; c < 3; c++) data[p + c] = bub[c];
      } else if (m === 1) { for (let c = 0; c < 3; c++) data[p + c] = bub[c] + (txt[c] - bub[c]) * (1 - k); }
      else { for (let c = 0; c < 3; c++) data[p + c] = bub[c] * k; }
    }
  }


  // Fit an ellipse to ray hit points (second moments of the boundary points) and return, for every ray,
  // the distance from the ray origin to that ellipse. null when there are too few points.
  function fitEllipse(rin, NR) {
    const pts = [];
    let mx = 0, my = 0;
    for (let a = 0; a < NR; a++) {
      if (!(rin[a] > 0)) continue;
      const th = 2 * Math.PI * a / NR, px2 = rin[a] * Math.cos(th), py2 = rin[a] * Math.sin(th);
      pts.push([px2, py2]); mx += px2; my += py2;
    }
    const n = pts.length;
    if (n < Math.max(12, NR / 6)) return null;
    mx /= n; my /= n;
    let sxx = 0, syy = 0, sxy = 0;
    for (const [px2, py2] of pts) { sxx += (px2 - mx) ** 2; syy += (py2 - my) ** 2; sxy += (px2 - mx) * (py2 - my); }
    sxx /= n; syy /= n; sxy /= n;
    const tr = sxx + syy, det = sxx * syy - sxy * sxy, disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
    const l1 = tr / 2 + disc, l2 = Math.max(1e-6, tr / 2 - disc);
    const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    const A1 = Math.sqrt(2 * l1), A2 = Math.sqrt(2 * l2);
    const c = Math.cos(-ang), sn = Math.sin(-ang), rox = -mx * c + my * sn, roy = -mx * sn - my * c;
    const out = new Float64Array(NR);
    for (let a = 0; a < NR; a++) {
      const th = 2 * Math.PI * a / NR, ux = Math.cos(th), uy = Math.sin(th);
      const rux = ux * c - uy * sn, ruy = ux * sn + uy * c;
      const qa = (rux / A1) ** 2 + (ruy / A2) ** 2, qb = 2 * (rox * rux / A1 ** 2 + roy * ruy / A2 ** 2), qc = (rox / A1) ** 2 + (roy / A2) ** 2 - 1;
      const dsc = qb * qb - 4 * qa * qc;
      out[a] = dsc > 0 ? Math.max(0, (-qb + Math.sqrt(dsc)) / (2 * qa)) : 0;
    }
    return out;
  }

  // ---- section 1 of core: 0 content, 1 white, 2 transparent / masked out; returns the white pixel count
  function classify(data, N, T, S, mask, cls) {
    let whiteCount = 0;
    for (let i = 0, p = 0; i < N; i++, p += 4) {
      if (data[p + 3] < 200 || (mask !== null && mask[i] !== 0)) { cls[i] = 2; continue; }
      const r = data[p], gg = data[p + 1], b = data[p + 2];
      if (r < T - 30 || gg < T - 30 || b < T - 30) continue; // fast reject
      const mx = r > gg ? (r > b ? r : b) : (gg > b ? gg : b);
      const mn = r < gg ? (r < b ? r : b) : (gg < b ? gg : b);
      if (mx - mn <= S && ((r * 77 + gg * 150 + b * 29) >> 8) >= T) { cls[i] = 1; whiteCount++; }
    }
    return whiteCount;
  }

  // ---- section 2 of core: 4-connected white components; returns their count
  function labelWhite(cls, w, h, lab, q, wArea, wEdge, wBox) {
    const N = w * h;
    let nW = 0;
    for (let s = 0; s < N; s++) {
      if (cls[s] !== 1 || lab[s] !== 0) continue;
      const id = ++nW;
      let head = 0, tail = 0, edge = 0, bx0 = w, bx1 = 0, by0 = h, by1 = 0;
      q[tail++] = s; lab[s] = id;
      while (head < tail) {
        const i = q[head++];
        const y = (i / w) | 0, x = i - y * w;
        if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y;
        if (x === 0) edge |= 1; else if (cls[i - 1] === 1 && lab[i - 1] === 0) { lab[i - 1] = id; q[tail++] = i - 1; }
        if (x === w - 1) edge |= 2; else if (cls[i + 1] === 1 && lab[i + 1] === 0) { lab[i + 1] = id; q[tail++] = i + 1; }
        if (y === 0) edge |= 4; else if (cls[i - w] === 1 && lab[i - w] === 0) { lab[i - w] = id; q[tail++] = i - w; }
        if (y === h - 1) edge |= 8; else if (cls[i + w] === 1 && lab[i + w] === 0) { lab[i + w] = id; q[tail++] = i + w; }
      }
      wArea.push(tail); wEdge.push(edge); wBox.push([bx0, by0, bx1, by1]);
    }
    return nW;
  }

  // ---- per white area: flatness, edge hardness, what lies just outside, row solidity
  function compStats(data, cls, lab, w, h, T, nW, softB) {
    const N = w * h;
    const wSumL = new Float64Array(nW + 1), wSumL2 = new Float64Array(nW + 1), wBound = new Int32Array(nW + 1), wHard = new Int32Array(nW + 1);
    const wColEdge = new Int32Array(nW + 1);   // boundary pixels whose outside is colored (art), not ink
    const wEdgeL = new Float64Array(nW + 1), wEdgeL2 = new Float64Array(nW + 1), wEdgeS = new Float64Array(nW + 1); // what lies just outside
    // row-wise solidity: area / sum of per-row spans (bubbles are solid ovals or boxes; highlights are ragged)
    const rowOf = new Int32Array(nW + 1).fill(-1), rMin = new Int32Array(nW + 1), rMax = new Int32Array(nW + 1), wSpan = new Float64Array(nW + 1);
    for (let yy = 0, i = 0; yy < h; yy++) for (let x = 0; x < w; x++, i++) {
      const l = lab[i];
      if (l <= 0) continue;
      const p = i << 2;
      const Lw = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
      wSumL[l] += Lw; wSumL2[l] += Lw * Lw;
      if (rowOf[l] !== yy) { if (rowOf[l] >= 0) wSpan[l] += rMax[l] - rMin[l] + 1; rowOf[l] = yy; rMin[l] = rMax[l] = x; }
      else if (x > rMax[l]) rMax[l] = x;
      let nb = -1;
      if (x > 0 && cls[i - 1] === 0) nb = i - 1;
      else if (x < w - 1 && cls[i + 1] === 0) nb = i + 1;
      else if (i >= w && cls[i - w] === 0) nb = i - w;
      else if (i + w < N && cls[i + w] === 0) nb = i + w;
      if (nb < 0) continue;
      wBound[l]++;
      // look 2px further out so anti-aliasing does not count as soft
      let hard = false;
      const dir = nb - i;
      for (let d = 1, j = nb; d <= 3; d++, j += dir) {
        if (j < 0 || j >= N || (dir === 1 && x + d >= w) || (dir === -1 && x - d < 0)) break;
        if (cls[j] !== 0) continue;
        const q4 = j * 4, r = data[q4], gg = data[q4 + 1], b = data[q4 + 2];
        const mx = r > gg ? (r > b ? r : b) : (gg > b ? gg : b), mn = r < gg ? (r < b ? r : b) : (gg < b ? gg : b);
        const Lo = (r * 77 + gg * 150 + b * 29) >> 8;
        if (mx - mn > 50 || Lo < T - 60) {
          hard = true; if (mx - mn > 50) wColEdge[l]++;
          wEdgeL[l] += Lo; wEdgeL2[l] += Lo * Lo; wEdgeS[l] += mx - mn;
          break;
        }
      }
      if (hard) wHard[l]++; else if (softB !== null) softB[i] = 1;
    }
    for (let k = 1; k <= nW; k++) if (rowOf[k] >= 0) wSpan[k] += rMax[k] - rMin[k] + 1;
    return { wSumL, wSumL2, wBound, wHard, wColEdge, wEdgeL, wEdgeL2, wEdgeS, wSpan };
  }

  // ---- section 3 of core: text glyphs = small dark blobs touching candidate white areas. The flood
  // fill aborts as soon as a blob grows too big, so large artwork is never walked.
  function findGlyphs(data, cls, lab, q, w, h, cand, nW) {
    const N = w * h;
    const maxGlyphW = Math.max(64, Math.round(w * 0.8));   // a whole line of touching letters
    const maxGlyphH = Math.max(64, Math.round(w * 0.2));   // a few lines of hand lettering
    const wNb = new Int32Array(nW + 1);        // the one content comp touching a white comp (-1 = several)
    const wAnyG = new Int32Array(nW + 1);      // any glyph touching a white comp
    const gTouch = [];                          // per glyph: touching white labels
    const gArea = [], gBox = [];
    let nG = 0;
    const MAXT = 32;
    const touch = new Int32Array(MAXT);
    for (let s = 0; s < N; s++) {
      if (cls[s] !== 0 || lab[s] !== 0) continue;
      // seed only next to a candidate white area
      const y0 = (s / w) | 0, x0 = s - y0 * w;
      let seed = false;
      if (x0 > 0 && lab[s - 1] > 0 && cand[lab[s - 1]]) seed = true;
      else if (x0 < w - 1 && lab[s + 1] > 0 && cand[lab[s + 1]]) seed = true;
      else if (y0 > 0 && lab[s - w] > 0 && cand[lab[s - w]]) seed = true;
      else if (y0 < h - 1 && lab[s + w] > 0 && cand[lab[s + w]]) seed = true;
      if (!seed) continue;

      const id = -(nG + 2);
      let head = 0, tail = 0, nt = 0, big = false, sumL = 0, minL = 255, colored = 0;
      let minx = x0, maxx = x0, miny = y0, maxy = y0;
      q[tail++] = s; lab[s] = id;
      outer:
      while (head < tail) {
        const i = q[head++];
        const y = (i / w) | 0, x = i - y * w;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) { big = true; break; }
        if (x < minx) minx = x; else if (x > maxx) maxx = x;
        if (y < miny) miny = y; else if (y > maxy) maxy = y;
        if (maxx - minx >= maxGlyphW || maxy - miny >= maxGlyphH) { big = true; break; }
        const p = i * 4;
        const Lp = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
        sumL += Lp; if (Lp < minL) minL = Lp;
        {
          const r0 = data[p], g0 = data[p + 1], b0 = data[p + 2];
          const mx0 = r0 > g0 ? (r0 > b0 ? r0 : b0) : (g0 > b0 ? g0 : b0);
          const mn0 = r0 < g0 ? (r0 < b0 ? r0 : b0) : (g0 < b0 ? g0 : b0);
          if (mx0 - mn0 > 60) colored++;
        }
        for (let dy = -w; dy <= w; dy += w) {
          for (let dx = -1; dx <= 1; dx++) {
            const j = i + dy + dx;
            if (j === i) continue;
            const c = cls[j], l = lab[j];
            if (c === 1) {
              if (dx === 0 || dy === 0) {
                let f = false;
                for (let t = 0; t < nt; t++) if (touch[t] === l) { f = true; break; }
                if (!f) { if (nt === MAXT) { big = true; break outer; } touch[nt++] = l; }
              }
            } else if (c === 0) {
              if (l === BIG) { big = true; break outer; }
              if (l === 0) { lab[j] = id; q[tail++] = j; }
            }
          }
        }
      }
      if (big || minL > 150 || sumL / tail >= 200 || colored > tail * 0.25) { // text: dark core, mostly gray
        // not text: mark everything we touched as BIG so it is never walked again
        for (let t = 0; t < tail; t++) lab[q[t]] = BIG;
        continue;
      }
      nG++;
      for (let t = 0; t < nt; t++) {
        const l = touch[t];
        const cur = wNb[l];
        wNb[l] = cur === 0 ? nG : (cur === nG ? nG : -1);
        wAnyG[l] = nG;
      }
      gTouch.push(Array.from(touch.subarray(0, nt)));
      gArea.push(tail);
      gBox.push([minx, miny, maxx, maxy]);
    }
    return { maxGlyphW, maxGlyphH, wNb, wAnyG, gTouch, gArea, gBox, nG };
  }

  // ---- panel borders (section 1b of core), kept in a small function of its own so the engine optimises it
  function panelWalls(data, cls, w, h) {
    const N = w * h;
    const ink = new Uint8Array(N);
    for (let i = 0, p = 0; i < N; i++, p += 4) if (cls[i] === 0 && ((data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8) < 120) ink[i] = 1;
    const minRun = Math.max(40, Math.round(w * 0.06)), maxGap = Math.max(40, Math.round(w * 0.12));
    const segs = new Int32Array(2 * (Math.max(w, h) + 2));
    let walls = null;
    // one row (stride 1, sides +-3 rows) or column (stride w, sides +-3 px)
    const line = (start, stride, len, side) => {
      let ns = 0, run0 = -1, sideW = 0;
      for (let t = 0, i = start; t <= len; t++, i += stride) {
        if (t < len && ink[i]) {
          if (run0 < 0) { run0 = t; sideW = 0; }
          const a = i - 3 * side, b = i + 3 * side;
          if ((a >= 0 && cls[a] === 1) || (b < N && cls[b] === 1)) sideW++;
        } else if (run0 >= 0) {
          if (t - run0 >= minRun && sideW >= 0.6 * (t - run0)) { segs[ns++] = run0; segs[ns++] = t - 1; }
          run0 = -1;
        }
      }
      for (let s2 = 0; s2 + 3 < ns; s2 += 2) {
        const g0 = segs[s2 + 1] + 1, g1 = segs[s2 + 2] - 1;
        if (g1 < g0 || g1 - g0 + 1 > maxGap) continue;
        // both ends turn a corner: the gap is the gutter between two panels, not art breaking a border
        if (corner(start, stride, side, g0 - 1, -1, len) && corner(start, stride, side, g1 + 1, 1, len)) continue;
        if (!walls) walls = new Uint8Array(N);
        for (let t = g0; t <= g1; t++) for (let o2 = -1; o2 <= 1; o2++) {
          const i = start + t * stride + o2 * side;
          if (i >= 0 && i < N && cls[i] === 1) { cls[i] = 3; walls[i] = 1; }
        }
      }
    };
    // a border line ending at t turns a corner: a long ink run leaves it sideways within the last few px
    const corner = (start, stride, side, t, dir, len) => {
      for (let b = 0; b <= 4; b++) {
        const tt = t - dir * b;
        if (tt < 0 || tt >= len) continue;
        const i0 = start + tt * stride;
        for (const sd of [side, -side]) {
          let n = 0;
          for (let j = i0 + sd; n < minRun && j >= 0 && j < N && ink[j]; j += sd) n++;
          if (n >= minRun) return true;
        }
      }
      return false;
    };
    for (let y = 3; y < h - 3; y++) line(y * w, 1, w, w);
    for (let x = 3; x < w - 3; x++) line(x, w, h, 1);
    return walls;
  }

  // ---- split white areas at narrow necks (section 2b of core); returns the new number of white areas
  function neckSplit(lab, q, w, h, wArea, wEdge, wBox, nW, minBubble) {
    const N = w * h;
    const R = 3, mg = Math.max(2, Math.round(w * 0.01)); // necks < 2R px are cut
    const edgesOf = b => (b[0] <= mg) + (b[2] >= w - 1 - mg) + (b[1] <= mg) + (b[3] >= h - 1 - mg);
    let dist = null, own = null;
    const nW0 = nW;
    for (let k = 1; k <= nW0; k++) {
      const bx = wBox[k];
      if (wArea[k] < minBubble * 2 || edgesOf(bx) < 2) continue;
      if (!dist) { dist = new Uint8Array(N); own = new Int32Array(N); }
      const [x0, y0, x1, y1] = bx;
      // core = pixels whose whole (2R-1)x(2R-1) neighbourhood is in this area (chessboard distance >= R
      // from anything else), found as a separable erosion: runs along rows, then along columns
      const r1 = R - 1;
      for (let y = y0; y <= y1; y++) {
        let run0 = -1;
        for (let x = x0, i = y * w + x0; x <= x1 + 1; x++, i++) {
          if (x <= x1 && lab[i] === k) { if (run0 < 0) run0 = x; continue; }
          if (run0 >= 0) { for (let xx = run0 + r1, j = y * w + xx; xx <= x - 1 - r1; xx++, j++) if (xx - r1 >= 0 && xx + r1 < w) dist[j] = 1; run0 = -1; }
        }
      }
      for (let x = x0; x <= x1; x++) {
        let run0 = -1;
        for (let y = y0, i = y0 * w + x; y <= y1 + 1; y++, i += w) {
          if (y <= y1 && dist[i] === 1) { if (run0 < 0) run0 = y; continue; }
          if (run0 >= 0) { for (let yy = run0 + r1, j = yy * w + x; yy <= y - 1 - r1; yy++, j += w) if (yy - r1 >= 0 && yy + r1 < h) dist[j] = 2; run0 = -1; }
        }
      }
      for (let y = y0; y <= y1; y++) for (let x = x0, i = y * w + x0; x <= x1; x++, i++) dist[i] = dist[i] === 2 ? R : 0;
      // label core blobs (pixels at least R from the edge of the white area)
      let nCore = 0, tail = 0;
      for (let y = y0; y <= y1; y++) for (let x = x0, i = y * w + x0; x <= x1; x++, i++) {
        if (lab[i] !== k || dist[i] < R || own[i]) continue;
        const id = ++nCore;
        let head = tail; own[i] = id; q[tail++] = i;
        while (head < tail) {
          const j = q[head++], xj = j - ((j / w) | 0) * w;
          if (xj > 0 && lab[j - 1] === k && dist[j - 1] >= R && !own[j - 1]) { own[j - 1] = id; q[tail++] = j - 1; }
          if (xj < w - 1 && lab[j + 1] === k && dist[j + 1] >= R && !own[j + 1]) { own[j + 1] = id; q[tail++] = j + 1; }
          if (j >= w && lab[j - w] === k && dist[j - w] >= R && !own[j - w]) { own[j - w] = id; q[tail++] = j - w; }
          if (j + w < N && lab[j + w] === k && dist[j + w] >= R && !own[j + w]) { own[j + w] = id; q[tail++] = j + w; }
        }
      }
      if (nCore > 1) {
        // grow the cores back over the whole white area (nearest core wins)
        for (let head = 0; head < tail; head++) {
          const j = q[head], id = own[j], xj = j - ((j / w) | 0) * w;
          if (xj > 0 && lab[j - 1] === k && !own[j - 1]) { own[j - 1] = id; q[tail++] = j - 1; }
          if (xj < w - 1 && lab[j + 1] === k && !own[j + 1]) { own[j + 1] = id; q[tail++] = j + 1; }
          if (j >= w && lab[j - w] === k && !own[j - w]) { own[j - w] = id; q[tail++] = j - w; }
          if (j + w < N && lab[j + w] === k && !own[j + w]) { own[j + w] = id; q[tail++] = j + w; }
        }
        const area = new Int32Array(nCore + 1), box = [], edge = new Int32Array(nCore + 1);
        for (let c = 1; c <= nCore; c++) box[c] = [w, h, 0, 0];
        for (let y = y0; y <= y1; y++) for (let x = x0, i = y * w + x0; x <= x1; x++, i++) {
          const c = lab[i] === k ? own[i] : 0;
          if (!c) continue;
          area[c]++;
          const b = box[c];
          if (x < b[0]) b[0] = x; if (x > b[2]) b[2] = x; if (y < b[1]) b[1] = y; if (y > b[3]) b[3] = y;
          if (x === 0) edge[c] |= 1; if (x === w - 1) edge[c] |= 2; if (y === 0) edge[c] |= 4; if (y === h - 1) edge[c] |= 8;
        }
        let biggest = 1;
        for (let c = 2; c <= nCore; c++) if (area[c] > area[biggest]) biggest = c;
        const newId = new Int32Array(nCore + 1);
        for (let c = 1; c <= nCore; c++) {
          const bw = box[c][2] - box[c][0] + 1, bh = box[c][3] - box[c][1] + 1;
          const strip = Math.min(bw, bh) <= 6 * R && Math.max(bw, bh) >= 8 * Math.min(bw, bh);   // gutter strip between panels
          if (c === biggest || edgesOf(box[c]) >= 2 || strip) continue;   // still part of the gutter
          newId[c] = ++nW;
          wArea.push(area[c]); wEdge.push(edge[c]); wBox.push(box[c]);
        }
        let keepArea = 0; const kb = [w, h, 0, 0]; let ke = 0;
        for (let y = y0; y <= y1; y++) for (let x = x0, i = y * w + x0; x <= x1; x++, i++) {
          if (lab[i] !== k) continue;
          const c = own[i];
          if (c && newId[c]) { lab[i] = newId[c]; continue; }
          keepArea++;
          if (x < kb[0]) kb[0] = x; if (x > kb[2]) kb[2] = x; if (y < kb[1]) kb[1] = y; if (y > kb[3]) kb[3] = y;
          if (x === 0) ke |= 1; if (x === w - 1) ke |= 2; if (y === 0) ke |= 4; if (y === h - 1) ke |= 8;
        }
        wArea[k] = keepArea; wBox[k] = kb; wEdge[k] = ke;
      }
      // clear scratch for the next area
      for (let y = y0; y <= y1; y++) for (let x = x0, i = y * w + x0; x <= x1; x++, i++) { own[i] = 0; dist[i] = 0; }
    }
  
    return nW;
  }

  // ---- drop shadows (section 4s of core): a bubble floating on the page casts a soft shadow, so the page's
  // edge there is a gradient, like haze. Counts, per page area in `pend`, its soft boundary pixels that lie
  // within a short distance of a bubble (chessboard distance, so a shadow falling diagonally is reached too).
  function shadowEdges(lab, type, pend, softB, mask, q, w, h, nW) {
    const N = w * h, D = Math.min(250, Math.max(24, Math.round(w * 0.06)));
    const near = new Int32Array(nW + 1), dist = new Uint8Array(N);   // dist: 0 = not reached, else distance + 1
    let tail = 0;
    for (let i = 0; i < N; i++) {
      const l = lab[i];
      if ((l > 0 && type[l] === T_BUBBLE) || (mask !== null && mask[i] !== 0)) { dist[i] = 1; q[tail++] = i; }
    }
    for (let head = 0; head < tail; head++) {
      const i = q[head], d = dist[i] + 1;
      if (d > D + 1) break;                                           // breadth first: every later pixel is further away
      const y = (i / w) | 0, x = i - y * w;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, j = yy * w + xx;
          if (xx < 0 || xx >= w || dist[j]) continue;
          dist[j] = d; q[tail++] = j;
        }
      }
    }
    if (tail) for (let i = 0; i < N; i++) if (softB[i] && dist[i] && pend[lab[i]]) near[lab[i]]++;
    return near;
  }

  function core(data, w, h, o, mask, shadows) {
    const N = w * h;
    if (o.prof) o.prof.mark('start');
    const T = o.threshold, S = o.satTol;
    const none = { changed: false, gutters: 0, bubbles: 0, glyphs: 0 };
    if (!N) return none;

    if (o.prof) o.prof.mark('1');
    // ---- 1. classify: 0 content, 1 white, 2 transparent
    const cls = new Uint8Array(N);
    const whiteCount = classify(data, N, T, S, mask, cls);
    const minBubble = Math.max(300, Math.round(w * w * 0.002));
    if (whiteCount < Math.min(minBubble, w)) return none;

    if (o.prof) o.prof.mark('1b');
    // ---- 1b. panel borders: long straight dark lines with white gutter on one side. Where art breaks
    // through a border, white inside the panel would connect to the gutter; short gaps in a border are
    // closed with a wall (cls 3) so the panel stays art. Long gaps (a bubble over the border) stay open.
    const walls = panelWalls(data, cls, w, h);

    if (o.prof) o.prof.mark('2');
    // ---- 2. white components (4-connected)
    const lab = new Int32Array(N);
    const q = new Int32Array(N);
    const wArea = [0], wEdge = [0], wBox = [null];
    let nW = labelWhite(cls, w, h, lab, q, wArea, wEdge, wBox);

    if (o.prof) o.prof.mark('2b');
    // ---- 2b. split white areas at narrow necks: white leaking out of a shirt or bubble through a
    // small gap in the line art must not be swallowed by the gutter
    nW = neckSplit(lab, q, w, h, wArea, wEdge, wBox, nW, minBubble);

    if (o.prof) o.prof.mark('stats');
    // shape stats per white area: flatness (mean luminance) and edge hardness
    // (share of boundary pixels whose outside neighbour is clearly darker or colored).
    // Real gutters/bubbles are flat pure white with hard edges; skin, clouds and haze fade softly.
    const m = Math.max(2, Math.round(w * 0.01));
    // a white page that reaches all four image edges may get its soft edges excused as bubble shadows (4s):
    // remember which of its boundary pixels are soft
    let softB = null;
    if (shadows && o.bubbles) for (let k = 1; k <= nW && !softB; k++) {
      const b = wBox[k];
      if (wArea[k] >= minBubble && b[0] <= m && b[2] >= w - 1 - m && b[1] <= m && b[3] >= h - 1 - m) softB = new Uint8Array(N);
    }
    const st = compStats(data, cls, lab, w, h, T, nW, softB);
    const wSumL = st.wSumL, wSumL2 = st.wSumL2, wBound = st.wBound, wHard = st.wHard, wColEdge = st.wColEdge,
      wEdgeL = st.wEdgeL, wEdgeL2 = st.wEdgeL2, wEdgeS = st.wEdgeS, wSpan = st.wSpan;
    if (o.debug) o.debug.comps = [];

    // candidates: gutters (span the image side to side or top to bottom) and possible bubbles
    const type = new Uint8Array(nW + 1);
    const cand = new Uint8Array(nW + 1);
    let anyCand = false;
    const pend = softB ? new Uint8Array(nW + 1) : null;   // gutters on probation until 4s
    let anyPend = false;
    const flatMin = Math.max(T, 249);
    for (let k = 1; k <= nW; k++) {
      // printed white (flat, hard-edged) only: protects pale skin, clouds, haze, glare, speed lines
      const mean = wSumL[k] / wArea[k], varL = wSumL2[k] / wArea[k] - mean * mean;
      const flat = wHard[k] >= 0.6 * wBound[k] && (mean >= flatMin || varL <= 2.25); // printed white, or a perfectly uniform tone
      const b = wBox[k];
      const edges = (b[0] <= m) + (b[2] >= w - 1 - m) + (b[1] <= m) + (b[3] >= h - 1 - m);
      if (o.debug && wArea[k] >= minBubble) o.debug.comps.push({ k, area: wArea[k], edges, flat, meanL: +(wSumL[k] / wArea[k]).toFixed(1), std: +Math.sqrt(Math.max(0, wSumL2[k] / wArea[k] - (wSumL[k] / wArea[k]) ** 2)).toFixed(2), hard: +(wHard[k] / Math.max(1, wBound[k])).toFixed(2), sol: +(wArea[k] / Math.max(1, wSpan[k])).toFixed(3), col: +(wColEdge[k] / Math.max(1, wBound[k])).toFixed(3), eL: +(wEdgeL[k] / Math.max(1, wHard[k])).toFixed(1), eLs: +Math.sqrt(Math.max(0, wEdgeL2[k] / Math.max(1, wHard[k]) - (wEdgeL[k] / Math.max(1, wHard[k])) ** 2)).toFixed(1), eS: +(wEdgeS[k] / Math.max(1, wHard[k])).toFixed(1), box: wBox[k] });
      if (wArea[k] < minBubble) continue;
      const sol = wArea[k] / Math.max(1, wSpan[k]);
      if (!flat) {
        // the page itself (all four image edges, printed white and perfectly uniform) with too many soft edges:
        // a gutter for now, and only if those soft edges turn out to be the drop shadows of bubbles (4s)
        if (pend && edges === 4 && mean >= flatMin && varL <= 2.25) { type[k] = T_GUTTER; cand[k] = 1; pend[k] = 1; anyPend = anyCand = true; continue; }
        // tinted / glowing / soft-edged bubbles: only with a line of text near the middle (checked later)
        if (o.bubbles && edges < 2 && mean >= T + 5 && varL <= 49 && sol >= 0.8 && wArea[k] <= 0.25 * N) { cand[k] = 2; anyCand = true; }
        continue;
      }
      if (edges >= 2) { type[k] = T_GUTTER; cand[k] = 1; anyCand = true; }
      // bubble paper is whiter than skin or hair highlights
      else if (o.bubbles && (mean >= Math.max(T, 251) || varL <= 2.25)) { cand[k] = 1; anyCand = true; }
    }
    if (!anyCand) return none;

    if (o.prof) o.prof.mark('3');
    // ---- 3. text glyphs: small dark blobs touching candidate white areas.
    // Flood fill aborts as soon as a blob grows too big, so large artwork is never walked.
    const fg = findGlyphs(data, cls, lab, q, w, h, cand, nW);
    const maxGlyphW = fg.maxGlyphW, maxGlyphH = fg.maxGlyphH, wNb = fg.wNb, wAnyG = fg.wAnyG, gTouch = fg.gTouch,
      gArea = fg.gArea, gBox = fg.gBox, nG = fg.nG;
    const gOuter = [], gStroke = [];

    // a simple stroke: long and thin, with no enclosed hole (radial burst lines, speed lines, hatching)
    for (let g2 = 1; g2 <= nG; g2++) {
      const B = gBox[g2 - 1], len = Math.hypot(B[2] - B[0] + 1, B[3] - B[1] + 1);
      let holes = 0;
      for (const l of gTouch[g2 - 1]) if (!cand[l] && wNb[l] === g2 && !wEdge[l]) holes++;
      const thick = gArea[g2 - 1] / len;   // mean line thickness
      gStroke.push(holes === 0 && len >= 6 * thick && thick <= Math.max(3.5, w * 0.006) ? 1 : 0);
    }

    // resolve each glyph's single surrounding white area (ignoring its own holes)
    const wGlyphs = new Int32Array(nW + 1), wGlyphArea = new Float64Array(nW + 1);
    for (let g2 = 1; g2 <= nG; g2++) {
      let out = 0, ok = true;
      for (const l of gTouch[g2 - 1]) {
        if (!cand[l] || (wNb[l] === g2 && !wEdge[l])) continue; // hole in a letter (any size) or pocket between letters
        if (out === 0) out = l; else { ok = false; break; }
      }
      gOuter[g2] = ok && out > 0 && cand[out] ? out : 0;
      if (gOuter[g2]) { wGlyphs[gOuter[g2]]++; wGlyphArea[gOuter[g2]] += gArea[g2 - 1]; }
    }

    let gWord = new Uint8Array(nG + 1);
    const tBox = [];   // per white area: box of its real text lines
    const gOuterRaw = Int32Array.from(gOuter.length ? gOuter : [0]), gGroupSize = new Int32Array(nG + 1);
    const gLone = new Uint8Array(nG + 1);   // burst / speed line: a stroke with no letter beside it
    const gNoCount = new Uint8Array(nG + 1);
    const gLetterNb = new Uint8Array(nG + 1);  // has a non-stroke letter on its line
    // In a gutter, dark shapes are only text when they form a line of letters (or one word-shaped blob).
    // Protects art spilling out of a panel: black hair strands, debris, sparks stay as drawn.
    // Works for Latin and for Hangul/CJK, whose characters are built from separate pieces.
    // (Inside closed bubbles everything dark is text: their whiteness test already rules out skin/hair.)
    {
      const ids = [];
      for (let g2 = 1; g2 <= nG; g2++) if (gOuter[g2]) ids.push(g2);
      const parent = new Int32Array(nG + 1), stacked = new Uint8Array(nG + 1), letterNb = new Uint8Array(nG + 1);
      gWord = new Uint8Array(nG + 1);
      for (const g2 of ids) parent[g2] = g2;
      const find = a => { while (parent[a] !== a) a = parent[a] = parent[parent[a]]; return a; };
      ids.sort((a, b) => gBox[a - 1][0] - gBox[b - 1][0]);
      for (let a = 0; a < ids.length; a++) {
        const A = gBox[ids[a] - 1], ha = A[3] - A[1] + 1;
        for (let b = a + 1; b < ids.length; b++) {
          const B = gBox[ids[b] - 1], hb = B[3] - B[1] + 1, hmax = Math.max(ha, hb);
          if (B[0] - A[2] > 1.5 * hmax) break;                       // sorted by x: nothing closer further on
          // stacked pieces of one mark: the dot of "!" / "?" / "i"
          const wa = A[2] - A[0] + 1, wb = B[2] - B[0] + 1;
          const hov = Math.min(A[2], B[2]) - Math.max(A[0], B[0]) + 1;
          const vgap = Math.max(A[1], B[1]) - Math.min(A[3], B[3]);
          const small = ha < hb ? A : B, hs = Math.min(ha, hb), ws = small[2] - small[0] + 1;
          const big = ha < hb ? B : A, wbig = big[2] - big[0] + 1;
          const dotLike = hs <= 0.6 * hmax && ws <= 2 * hs && hs <= 2 * ws && wbig <= 3 * ws;   // the dot of "!" / "?" / "i"
          if (dotLike && hov >= 0.5 * Math.min(wa, wb) && vgap >= 0 && vgap <= 0.8 * hmax) {
            parent[find(ids[a])] = find(ids[b]); stacked[ids[a]] = stacked[ids[b]] = 1; continue;
          }
          // pieces of one Hangul/CJK character stacked vertically (ㅇ over ㅡ, 고, 를...)
          if (hov >= 0.5 * Math.min(wa, wb) && vgap >= -2 && vgap <= 0.35 * hmax && hmax <= 4 * Math.min(wa, wb) + 4) {
            parent[find(ids[a])] = find(ids[b]);
            if (!gStroke[ids[b] - 1]) letterNb[ids[a]] = 1;
            if (!gStroke[ids[a] - 1]) letterNb[ids[b]] = 1;
            continue;
          }
          if (hmax > 2.5 * Math.min(ha, hb)) {
            // punctuation next to letters: . , ' - inside the letter's line band, right beside it
            const tall = ha >= hb ? A : B, tiny = ha >= hb ? B : A, ht = tall[3] - tall[1] + 1;
            const gapX = Math.max(tiny[0] - tall[2], tall[0] - tiny[2]);
            const inBand = tiny[1] >= tall[1] - 0.25 * ht && tiny[3] <= tall[3] + 0.25 * ht;
            if (inBand && gapX <= 0.8 * ht) {
              parent[find(ids[a])] = find(ids[b]);
              if (!gStroke[ids[b] - 1]) letterNb[ids[a]] = 1;
              if (!gStroke[ids[a] - 1]) letterNb[ids[b]] = 1;
            }
            continue;
          }
          const ov = Math.min(A[3], B[3]) - Math.max(A[1], B[1]);
          if (ov < 0.5 * Math.min(ha, hb)) continue;                   // not on the same line
          parent[find(ids[a])] = find(ids[b]);
          if (!gStroke[ids[b] - 1]) letterNb[ids[a]] = 1;
          if (!gStroke[ids[a] - 1]) letterNb[ids[b]] = 1;
        }
      }
      const size = new Int32Array(nG + 1), hasStack = new Uint8Array(nG + 1), strokes = new Int32Array(nG + 1);
      for (const g2 of ids) { const r = find(g2); size[r]++; if (stacked[g2]) hasStack[r] = 1; if (gStroke[g2 - 1]) strokes[r]++; }
      for (const g2 of ids) {
        const r0 = find(g2);
        const B = gBox[g2 - 1], bh = B[3] - B[1] + 1;
        const wordLike = (B[2] - B[0] + 1) >= 2.5 * bh && bh >= 6 && bh <= Math.max(40, w * 0.1);
        const r = find(g2);
        const lines = size[r] >= 3 && strokes[r] >= 0.9 * size[r] && !hasStack[r];   // a row of plain strokes, not letters
        if (wordLike) gWord[g2] = 1;
        gGroupSize[g2] = size[r0];
        const loneStroke = gStroke[g2 - 1] && !letterNb[g2] && !stacked[g2];   // burst / speed line next to nothing but lines
        if (loneStroke) gLone[g2] = 1;
        if (letterNb[g2]) gLetterNb[g2] = 1;
        if (!gLone[g2] && !lines && (size[r] >= 3 || wordLike || hasStack[r])) {
          // remember where real text lines sit in each white area
          const k0 = gOuter[g2], tb = tBox[k0] || (tBox[k0] = [w, h, 0, 0, 0, 0, 0]);
          tb[4]++; tb[5] += B[3] - B[1] + 1; tb[6] += (B[3] - B[1] + 1) ** 2;
          if (B[0] < tb[0]) tb[0] = B[0]; if (B[1] < tb[1]) tb[1] = B[1]; if (B[2] > tb[2]) tb[2] = B[2]; if (B[3] > tb[3]) tb[3] = B[3];
        }
        if (type[gOuter[g2]] === T_GUTTER) {
          if ((size[r] < 3 && !wordLike && !hasStack[r]) || lines || loneStroke) gOuter[g2] = 0;
        } else if (lines || loneStroke) gNoCount[g2] = 1;   // in a would-be bubble: drawn lines are not evidence of text
        if (o.debug) (o.debug.gut = o.debug.gut || []).push({ g: g2, box: B, size: size[find(g2)], wordLike, stack: !!hasStack[find(g2)], stroke: gStroke[g2 - 1], area: gArea[g2 - 1], kept: !!gOuter[g2] });
      }
    }

    // inside a would-be bubble almost every dark shape is text or punctuation: once a real line of
    // text is found there, keep everything else in it too (gutters stay strict: art spills into them)
    {
      const hasLine = new Uint8Array(nW + 1);
      for (let g2 = 1; g2 <= nG; g2++) if (gOuter[g2] && !gLone[g2] && (gWord[g2] || gGroupSize[g2] >= 3)) hasLine[gOuter[g2]] = 1;
      for (let g2 = 1; g2 <= nG; g2++) {
        const k = gOuterRaw[g2];
        if (gOuter[g2] || !k || !hasLine[k] || type[k] === T_GUTTER) continue;
        // only marks near the text (punctuation, a stray letter); art overlapping the bubble stays art
        const tb = tBox[k], B = gBox[g2 - 1];
        if (tb) {
          const lh2 = Math.max(8, tb[5] / Math.max(1, tb[4]));
          if (B[0] < tb[0] - 2 * lh2 || B[2] > tb[2] + 2 * lh2 || B[1] < tb[1] - 1.5 * lh2 || B[3] > tb[3] + 1.5 * lh2) continue;
          if (B[3] - B[1] + 1 > 2.5 * lh2 && B[2] - B[0] + 1 > 2.5 * lh2) continue;   // a drawing, not a mark
        }
        gOuter[g2] = k;
      }
    }
    // recount text per white area after filtering (a word-shaped blob counts as several letters)
    wGlyphs.fill(0); wGlyphArea.fill(0);
    const gU = [];   // gU: per white area, box of all its counted marks
    for (let g2 = 1; g2 <= nG; g2++) if (gOuter[g2] && !gNoCount[g2]) {
      wGlyphs[gOuter[g2]] += gWord[g2] ? 3 : 1; wGlyphArea[gOuter[g2]] += gArea[g2 - 1];
      { const B = gBox[g2 - 1], u = gU[gOuter[g2]] || (gU[gOuter[g2]] = [w, h, 0, 0]);
        if (B[0] < u[0]) u[0] = B[0]; if (B[1] < u[1]) u[1] = B[1]; if (B[2] > u[2]) u[2] = B[2]; if (B[3] > u[3]) u[3] = B[3]; }
    }

    if (o.prof) o.prof.mark('4');
    // ---- 4. bubbles = enclosed white areas that contain text
    let nGut = 0, nBub = 0;
    for (let k = 1; k <= nW; k++) {
      if (type[k] === T_GUTTER) { nGut++; continue; }
      if (!cand[k]) continue;
      const r = wGlyphArea[k] / wArea[k];
      const bx = wBox[k], tb = tBox[k];
      // text sits in the middle of a bubble
      // (a bubble cut by the image edge has its middle off-image: only the uncut axis can be checked)
      const cutX = bx[0] <= 1 || bx[2] >= w - 2, cutY = bx[1] <= 1 || bx[3] >= h - 2;
      const centred = tb && (cutX || Math.abs((tb[0] + tb[2]) / 2 - (bx[0] + bx[2]) / 2) <= 0.3 * (bx[2] - bx[0] + 1)) &&
        (cutY || Math.abs((tb[1] + tb[3]) / 2 - (bx[1] + bx[3]) / 2) <= 0.3 * (bx[3] - bx[1] + 1));
      const sol = wArea[k] / Math.max(1, wSpan[k]);
      // shape: rays from the text out to the end of this white area should trace an oval or a box
      let shapeOK = true;
      if (centred) {
        const NR = 90, cx = (tb[0] + tb[2]) / 2, cy = (tb[1] + tb[3]) / 2, rr = new Float64Array(NR);
        const lim = Math.max(bx[2] - bx[0], bx[3] - bx[1]) + 4;
        for (let a = 0; a < NR; a++) {
          const dx = Math.cos(2 * Math.PI * a / NR), dy = Math.sin(2 * Math.PI * a / NR);
          rr[a] = 0;
          for (let t = 1; t <= lim; t++) {
            const x = Math.round(cx + dx * t), y = Math.round(cy + dy * t);
            if (x < 0 || y < 0 || x >= w || y >= h) { rr[a] = -1; break; }      // cut by the image edge: neutral
            if (x >= tb[0] - 2 && x <= tb[2] + 2 && y >= tb[1] - 2 && y <= tb[3] + 2) continue;
            const j = y * w + x, l = lab[j];
            if (l === k) continue;
            if (l < BIG && gOuterRaw[-l - 1] === k) continue;                    // its own letters and marks
            if (l > 0 && !cand[l] && wArea[l] < 0.05 * wArea[k]) continue;      // holes / pockets
            rr[a] = t; break;
          }
        }
        const fit = fitEllipse(rr, NR);
        if (fit) {
          let good = 0, n = 0;
          const tolAbs = 6 + 0.04 * Math.max(bx[2] - bx[0], bx[3] - bx[1]);   // jagged / spiky outlines
          for (let a = 0; a < NR; a++) { if (rr[a] <= 0 || !fit[a]) continue; n++; if (Math.abs(rr[a] - fit[a]) <= 0.25 * fit[a] + tolAbs) good++; }
          shapeOK = n >= 12 && good >= 0.6 * n;
          if (o.debug) { (o.debug.shape = o.debug.shape || []).push({ k, good, n, box: bx }); for (const c of o.debug.comps) if (c.k === k) c.fitq = +(good / Math.max(1, n)).toFixed(2); }
        }
      }
      // mean saturation of the ink just outside (a bubble outline is black or gray; art is tinted)
      const edgeS = wEdgeS[k] / Math.max(1, wHard[k]);
      // art posing as a bubble (a pale face, the white between speed lines, an eye) collects several of these
      // small doubts; a real bubble rarely has more than two
      let doubt = 0;
      {
        const mean = wSumL[k] / wArea[k], std = Math.sqrt(Math.max(0, wSumL2[k] / wArea[k] - mean * mean));
        const tn = tb ? tb[4] : 0, th = tb ? tb[5] / tb[4] : 0, thcv = tb ? Math.sqrt(Math.max(0, tb[6] / tb[4] - th * th)) / th : 0;
        if (std > 3.8) doubt++;
        if (wHard[k] < 0.9 * wBound[k]) doubt++;
        if (edgeS > 8) doubt++;                                  // tinted outline
        if (tn <= 3) doubt++;                                    // hardly any text
        if (tn && th < 7 && thcv > 0.3) doubt++;                 // specks, not letters
      }
      const artLike = doubt >= 3;
      if (o.debug) for (const c of o.debug.comps) if (c.k === k) { c.edgeS = +edgeS.toFixed(1); c.cand = cand[k]; c.gl = wGlyphs[k]; c.doubt = doubt; c.r = +r.toFixed(3); c.centred = !!centred; c.shapeOK = shapeOK;
        if (tb) { c.tn = tb[4]; c.tfrac = +(((tb[2] - tb[0] + 1) * (tb[3] - tb[1] + 1)) / ((bx[2] - bx[0] + 1) * (bx[3] - bx[1] + 1))).toFixed(3);
          const mh = tb[5] / tb[4]; c.th = +mh.toFixed(1); c.thcv = +(Math.sqrt(Math.max(0, tb[6] / tb[4] - mh * mh)) / mh).toFixed(2); } }
      let ok;
      if (artLike) ok = false;
      else if (cand[k] === 2) ok = centred && shapeOK && r >= 0.005 && r <= 0.6;                             // tinted/soft bubble: needs real text lines
      else ok = (centred && shapeOK && wGlyphs[k] >= 2 && r >= 0.01 && r <= 0.8) ||                     // real text lines in the middle
        (wGlyphs[k] >= 1 && sol >= 0.85 && r > 0 && r <= 0.05 && wArea[k] <= 40 * minBubble && (edgeS <= 8 || (tb && tb[4] >= 3)) &&
          gU[k] && (cutX || cutY || Math.abs((gU[k][0] + gU[k][2]) / 2 - (bx[0] + bx[2]) / 2) <= 0.2 * (bx[2] - bx[0] + 1)) &&
          (cutX || cutY || Math.abs((gU[k][1] + gU[k][3]) / 2 - (bx[1] + bx[3]) / 2) <= 0.2 * (bx[3] - bx[1] + 1)));   // its mark sits in the middle  // tiny "..." / "!" bubble (a pupil is far bigger)
      if (ok) { type[k] = T_BUBBLE; nBub++; }
    }
    if (o.prof) o.prof.mark('4s');
    // ---- 4s. drop shadows: a page area on probation stays a gutter when its hard edges plus the soft edges
    // next to a bubble make up the share any gutter needs. Soft edges next to nothing but art are haze or
    // glare: the page is then left alone, by analysing once more without the probation.
    if (anyPend) {
      const near = shadowEdges(lab, type, pend, softB, mask, q, w, h, nW);
      let ok = true;
      for (let k = 1; k <= nW; k++) {
        if (!pend[k]) continue;
        if (wHard[k] + near[k] < 0.6 * wBound[k]) ok = false;
        if (o.debug) (o.debug.shadows = o.debug.shadows || []).push({ box: wBox[k], hard: +(wHard[k] / Math.max(1, wBound[k])).toFixed(2), near: +(near[k] / Math.max(1, wBound[k])).toFixed(2), ok: wHard[k] + near[k] >= 0.6 * wBound[k] });
      }
      if (!ok) return { changed: false, gutters: 0, bubbles: 0, glyphs: 0, noShadow: true };
    }
    if (o.debug) { for (const c of o.debug.comps) c.type = type[c.k]; o.debug.lab = lab; o.debug.typeArr = type; o.debug.gOuter = gOuter; o.debug.gOuterRaw = gOuterRaw; o.debug.wNb = wNb; o.debug.wAnyG = wAnyG; o.debug.gBox = gBox; o.debug.cand = cand; o.debug.tBox = tBox; }
    if (!nGut && !nBub) return none;
    // holes inside letters (O, e, a...) and pockets between letters follow the text's background
    for (let k = 1; k <= nW; k++) {
      if (type[k] || wEdge[k]) continue;
      const g2 = cand[k] ? Math.max(0, wNb[k]) : wAnyG[k];
      if (!(g2 > 0 && gOuter[g2] && type[gOuter[g2]])) continue;
      // a hole or pocket is small and sits within the letter's height
      const G = gBox[g2 - 1], B = wBox[k];
      const gh = G[3] - G[1] + 1;
      if (wArea[k] > 2 * gArea[g2 - 1] + 4 * gh * gh || B[1] < G[1] - gh || B[3] > G[3] + gh) continue;
      type[k] = type[gOuter[g2]];
    }

    if (o.prof) o.prof.mark('4a');
    // ---- 4a. open bubbles (burst lines, broken outlines): the bubble's white leaks into the gutter or
    // the panel through gaps, so its region is far larger than the bubble. Find the real outline by
    // casting rays from the text outward; the median over neighbouring rays ignores rays slipping
    // through gaps. Then run again with the bubble carved out.
    if (!mask && o.bubbles) {
      const tg = [];
      for (let g2 = 1; g2 <= nG; g2++) if (gOuter[g2] && type[gOuter[g2]]) tg.push(g2);
      let msk = null, nOpen = 0;
      if (tg.length >= 4) {
        const hs = tg.map(g2 => gBox[g2 - 1][3] - gBox[g2 - 1][1] + 1).sort((a, b) => a - b);
        const lh = hs[hs.length >> 1];
        const par = new Int32Array(nG + 1);
        for (const g2 of tg) par[g2] = g2;
        const fnd = a => { while (par[a] !== a) a = par[a] = par[par[a]]; return a; };
        for (let a = 0; a < tg.length; a++) {
          const A = gBox[tg[a] - 1];
          for (let b = a + 1; b < tg.length; b++) {
            const B = gBox[tg[b] - 1];
            if (B[0] > A[2] + 1.5 * lh || A[0] > B[2] + 1.5 * lh) continue;
            if (B[1] > A[3] + 1.6 * lh || A[1] > B[3] + 1.6 * lh) continue;
            par[fnd(tg[a])] = fnd(tg[b]);
          }
        }
        const groups = new Map();
        for (const g2 of tg) { const r = fnd(g2); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(g2); }
        const NR = 180, Dmax = Math.round(Math.max(w, 200) * 0.45);
        // letters let rays through (kept text, or any blob that is not a thin line); burst lines and art stop them
        // letters let rays through; thin lines (burst lines, outline bits) stop them unless they are
        // letters themselves (I, T, l, ') standing next to other letters
        const isText = i => {
          const l = lab[i];
          if (l >= BIG) return false;
          const g2 = -l - 1;
          return !gStroke[g2 - 1] || (gOuter[g2] > 0 && gLetterNb[g2] === 1);
        };
        const inkAt = (x, y, lim) => {
          const i = y * w + x;
          if (isText(i)) return false;                    // letters are not the outline
          const p = i * 4, r = data[p], gg = data[p + 1], b = data[p + 2];
          const mx = r > gg ? (r > b ? r : b) : (gg > b ? gg : b), mn = r < gg ? (r < b ? r : b) : (gg < b ? gg : b);
          return mx - mn <= 60 && ((r * 77 + gg * 150 + b * 29) >> 8) < lim;
        };
        // biggest paragraphs first; a later group sitting on a bubble already found is not a new bubble
        for (const gs of Array.from(groups.values()).sort((p1, p2) => p2.length - p1.length)) {
          if (gs.length < 4) continue;
          if (msk) {
            let on = 0;
            for (const g2 of gs) { const B = gBox[g2 - 1]; if (msk[((B[1] + B[3]) >> 1) * w + ((B[0] + B[2]) >> 1)]) on++; }
            const B0 = gs.map(g2 => gBox[g2 - 1]);
            const mx0 = (Math.min(...B0.map(b => b[0])) + Math.max(...B0.map(b => b[2]))) >> 1, my0 = (Math.min(...B0.map(b => b[1])) + Math.max(...B0.map(b => b[3]))) >> 1;
            if (on >= 0.3 * gs.length || msk[my0 * w + mx0]) continue;
          }
          let x0 = w, y0 = h, x1 = 0, y1 = 0;
          const oc = new Map();
          for (const g2 of gs) {
            const B = gBox[g2 - 1];
            if (B[0] < x0) x0 = B[0]; if (B[1] < y0) y0 = B[1]; if (B[2] > x1) x1 = B[2]; if (B[3] > y1) y1 = B[3];
            oc.set(gOuter[g2], (oc.get(gOuter[g2]) || 0) + 1);
          }
          let outer = 0, best = 0;
          for (const [k, c] of oc) if (c > best) { best = c; outer = k; }
          if (type[outer] !== T_GUTTER) continue;              // closed bubbles are already exact
          const pad = Math.max(4, Math.round(lh * 0.4));
          const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
          const rin = new Float64Array(NR).fill(-1), run = [];
          let hits = 0, edgeHits = 0;
          for (let a = 0; a < NR; a++) {
            const th = 2 * Math.PI * a / NR, dx = Math.cos(th), dy = Math.sin(th);
            let out = false;
            for (let t = 1; t <= Dmax && !out; t++) {
              const x = Math.round(cx + dx * t), y = Math.round(cy + dy * t);
              if (x < 0 || y < 0 || x >= w || y >= h) { rin[a] = t; edgeHits++; run.push(0); break; }   // bubble cut by the image edge
              if (x >= x0 - pad && x <= x1 + pad && y >= y0 - pad && y <= y1 + pad) continue;
              // 7 px wide probe: thin burst lines with gaps between them still stop the ray
              let hit = false;
              for (let o2 = -3; o2 <= 3 && !hit; o2++) {
                const xx = Math.round(x - dy * o2), yy = Math.round(y + dx * o2);
                if (xx < 0 || yy < 0 || xx >= w || yy >= h) { out = true; break; }
                if (inkAt(xx, yy, 110)) hit = true;
              }
              if (!hit) continue;
              rin[a] = t; hits++;
              // length of the ink run along the ray (radial burst line, or outline thickness)
              let u = t, gap = 0;
              for (; u <= t + Dmax / 3; u++) {
                const xx = Math.round(cx + dx * u), yy = Math.round(cy + dy * u);
                if (xx < 0 || yy < 0 || xx >= w || yy >= h) break;
                if (inkAt(xx, yy, 150)) gap = 0; else if (++gap > 1) break;
              }
              run.push(u - gap - t);
              break;
            }
          }
          if (o.debug) (o.debug.open = o.debug.open || []).push({ box: [x0, y0, x1, y1], n: gs.length, hits, edgeHits, outer, outerArea: wArea[outer], outerType: type[outer] });
          if (hits + edgeHits < 0.85 * NR || edgeHits > 0.35 * NR) continue;   // not enclosed: text on a gutter
          {
            // rays escaping on two opposite sides: the text sits in a band of gutter between panels, not in a
            // bubble (a bubble's tail gap opens on one side only)
            const wide = new Uint8Array(NR);   // ray in a run of >= 4 consecutive escapes (not one slipping through a gap)
            for (let a = 0; a < NR; a++) {
              let n = 0;
              for (let d = -3; d <= 3; d++) if (rin[(a + d + NR) % NR] < 0) n++;
              if (rin[a] < 0 && n >= 4) wide[a] = 1;
            }
            let band = false;
            for (let a = 0; a < NR && !band; a++) {
              if (!wide[a]) continue;
              for (let d = -10; d <= 10; d++) if (wide[(a + NR / 2 + d + NR) % NR]) { band = true; break; }
            }
            if (band) continue;
          }
          const rs = new Float64Array(NR), reA = new Float64Array(NR).fill(1e9);
          for (let a = 0; a < NR; a++) {
            const win = [];
            for (let d = -6; d <= 6; d++) { const v = rin[(a + d + NR) % NR]; if (v > 0) win.push(v); }
            win.sort((p1, p2) => p1 - p2);
            const med = win.length ? win[win.length >> 1] : 0;
            // keep the ray's own value when it agrees with its neighbours; an outlier (ray through a gap) gets a low percentile
            rs[a] = rin[a] > 0 && Math.abs(rin[a] - med) <= 0.15 * med ? rin[a] : (win.length ? win[Math.floor(win.length * 0.3)] : 0);
          }
          // fit an ellipse to the hit points (second moments) and clamp rays that ran out through gaps
          {
            const med0 = Array.from(rs).sort((p1, p2) => p1 - p2)[NR >> 1];
            let n = 0, mx = 0, my = 0;
            const pts = [];
            for (let a = 0; a < NR; a++) {
              if (rin[a] <= 0 || rin[a] > 1.5 * med0) continue;
              const th = 2 * Math.PI * a / NR, px2 = rin[a] * Math.cos(th), py2 = rin[a] * Math.sin(th);
              pts.push([px2, py2]); mx += px2; my += py2; n++;
            }
            if (n >= 20) {
              mx /= n; my /= n;
              let sxx = 0, syy = 0, sxy = 0;
              for (const [px2, py2] of pts) { sxx += (px2 - mx) ** 2; syy += (py2 - my) ** 2; sxy += (px2 - mx) * (py2 - my); }
              sxx /= n; syy /= n; sxy /= n;
              // points on an ellipse boundary: variance along each axis = semi-axis^2 / 2
              const tr = sxx + syy, det = sxx * syy - sxy * sxy, disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
              const l1 = tr / 2 + disc, l2 = Math.max(1e-6, tr / 2 - disc);
              const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
              const A1 = Math.sqrt(2 * l1), A2 = Math.sqrt(2 * l2);
              if (o.debug) (o.debug.ell = o.debug.ell || []).push({ c: [Math.round(cx + mx), Math.round(cy + my)], A1: Math.round(A1), A2: Math.round(A2), ang: +ang.toFixed(2), n });
              for (let a = 0; a < NR; a++) {
                const th = 2 * Math.PI * a / NR;
                // distance from the text centre to the fitted ellipse along this ray
                const ux = Math.cos(th), uy = Math.sin(th);
                const ox = -mx, oy = -my;   // ray origin relative to ellipse centre
                const c = Math.cos(-ang), sn = Math.sin(-ang);
                const rux = ux * c - uy * sn, ruy = ux * sn + uy * c, rox = ox * c - oy * sn, roy = ox * sn + oy * c;
                const qa = (rux / A1) ** 2 + (ruy / A2) ** 2, qb = 2 * (rox * rux / A1 ** 2 + roy * ruy / A2 ** 2), qc = (rox / A1) ** 2 + (roy / A2) ** 2 - 1;
                const dsc = qb * qb - 4 * qa * qc;
                if (dsc > 0) { const re = (-qb + Math.sqrt(dsc)) / (2 * qa); if (re > 0) { rs[a] = Math.min(rs[a] || re, 1.15 * re); reA[a] = re + 2; } }
              }
            }
          }
          const sortedR = Array.from(rs).sort((p1, p2) => p1 - p2), medR = sortedR[NR >> 1];
          run.sort((p1, p2) => p1 - p2);
          const band = Math.min(run[Math.floor(run.length * 0.8)] || 0, 0.3 * medR) + 1;
          let A = 0;
          for (let a = 0; a < NR; a++) A += 0.5 * (rs[a] + band) ** 2 * (2 * Math.PI / NR);
          if (o.debug) Object.assign(o.debug.open[o.debug.open.length - 1], { medR, band, A: Math.round(A) });
          // rasterize, then check how much of the white region lies outside the outline
          const Rmax = sortedR[NR - 1] + band + 1;
          const bx0 = Math.max(0, Math.floor(cx - Rmax)), bx1 = Math.min(w - 1, Math.ceil(cx + Rmax));
          const by0 = Math.max(0, Math.floor(cy - Rmax)), by1 = Math.min(h - 1, Math.ceil(cy + Rmax));
          const inner = [], ring = [], beyond = [];   // beyond: past the fitted oval (corners, or rays that slipped through gaps)
          let inside = 0;
          for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) {
            const ddx = x - cx, ddy = y - cy, r = Math.hypot(ddx, ddy);
            let a = Math.round(Math.atan2(ddy, ddx) / (2 * Math.PI) * NR);
            a = ((a % NR) + NR) % NR;
            const i = y * w + x;
            if (r < rs[a]) (r > reA[a] ? beyond : inner).push(i);
            else if (r < rs[a] + band) (rs[a] > reA[a] ? beyond : ring).push(i);
            else continue;
            if (lab[i] === outer) inside++;
          }
          const outside = wArea[outer] - inside;
          if (o.debug) Object.assign(o.debug.open[o.debug.open.length - 1], { inside, outside });
          if (outside <= Math.max(0.5 * inside, 4 * minBubble)) continue;   // closed bubble: nothing leaks, nothing to do
          if (!msk) msk = new Uint8Array(N);
          nOpen++;
          for (const i of ring) if (msk[i] !== 1) msk[i] = 2;
          for (const i of inner) msk[i] = 1;
          for (const i of beyond) if (!msk[i]) msk[i] = 3;
          // confirmed letters inside the outline are always text, even where the ring band reaches them
          for (const i of ring) { const l = lab[i]; if (l < BIG && gOuter[-l - 1] > 0 && !gLone[-l - 1]) msk[i] = 1; }
        }
      }
      if (msk) return { changed: false, gutters: 0, bubbles: 0, glyphs: 0, retryMask: msk, openBubbles: nOpen };
    }

    if (o.prof) o.prof.mark('4b');
    // ---- 4b. text merged with a bubble outline: a dark pixel with this bubble's white
    // on at least 3 of its 4 sides is text inside the bubble
    const inBub = new Int32Array(0 + (nBub ? N : 0));
    if (nBub) {
      const D = maxGlyphH;
      const thick = Math.max(4, Math.round(w * 0.01)); // max outline thickness
      // walk one direction: +1 = reached bubble k, else distance at which we left the bubble (D+1 = never)
      const walk = (i, step, steps, k, self) => {
        let light = 0, runs = 0, inDark = true;
        for (let d = 1, j = i + step; d <= steps; d++, j += step) {
          const c = cls[j];
          if (c === 2) return d;
          if (c === 1) { const l = lab[j]; inDark = false; if (l === self || !cand[l]) continue; return l === k ? -1 : d; }
          if (!inDark) { inDark = true; if (++runs > 2) return d; }        // a letter has few strokes; hatching has many
          const p = j * 4, r = data[p], gg = data[p + 1], b = data[p + 2];
          const mx = r > gg ? (r > b ? r : b) : (gg > b ? gg : b), mn = r < gg ? (r < b ? r : b) : (gg < b ? gg : b);
          if (mx - mn > 60) return d;                                          // colored art
          if (((r * 77 + gg * 150 + b * 29) >> 8) > 170) { if (++light > 2) return d; } // >2px light = art, not anti-aliasing
          else light = 0;
        }
        return D + 1;
      };
      const isText = (i, x, y, k, self = 0) => {
        let hits = 0, fail = D + 1, r;
        const dirs = [[-1, Math.min(D, x)], [1, Math.min(D, w - 1 - x)], [-w, Math.min(D, y)], [w, Math.min(D, h - 1 - y)]];
        for (let t = 0; t < 4; t++) {
          r = walk(i, dirs[t][0], dirs[t][1], k, self);
          if (r < 0) hits++; else { if (r < fail) fail = r; if (t - hits >= 1) return false; }
        }
        return hits === 4 || (hits === 3 && fail > thick);
      };
      for (let k = 1; k <= nW; k++) {
        if (type[k] !== T_BUBBLE) continue;
        let [x0, y0, x1, y1] = wBox[k];
        const tb = tBox[k];
        if (tb) {   // merged letters belong to the text's rows; art overlapping the bubble lies outside them
          const lh2 = Math.max(8, tb[5] / Math.max(1, tb[4]));
          y0 = Math.max(y0, Math.floor(tb[1] - lh2)); y1 = Math.min(y1, Math.ceil(tb[3] + lh2));
        }
        for (let y = y0; y <= y1; y++) for (let x = x0, i = y * w + x0; x <= x1; x++, i++) {
          const l = lab[i], c = cls[i];
          if (c === 0 && l >= BIG) {                       // dark pixel not already text
            if (isText(i, x, y, k)) inBub[i] = k;
          } else if (c === 1 && l > 0 && l !== k && !type[l] && !wEdge[l]) {  // hole in such text (any size)
            if (isText(i, x, y, k, l)) type[l] = T_BUBBLE;
          }
        }
      }
    }

    if (o.prof) o.prof.mark('4c');
    // ---- 4c. soft edge: light gray pixels fading into a gutter (white-to-color gradients)
    // are blended toward the dark color instead of leaving a hard cut at the threshold
    const BAND = 70, lo = T - BAND;
    const soft = new Uint8Array(nGut ? N : 0);
    if (nGut) {
      let tail = 0;
      const okSoft = j => {
        if (cls[j] !== 0 || lab[j] < BIG || soft[j]) return false;
        const p = j * 4, r = data[p], gg = data[p + 1], b = data[p + 2];
        const mx = r > gg ? (r > b ? r : b) : (gg > b ? gg : b), mn = r < gg ? (r < b ? r : b) : (gg < b ? gg : b);
        return mx - mn <= S * 2 && ((r * 77 + gg * 150 + b * 29) >> 8) >= lo;
      };
      for (let i = 0; i < N; i++) {
        if (cls[i] !== 1 || type[lab[i]] !== T_GUTTER) continue;
        const x = i % w;
        if (x > 0 && okSoft(i - 1)) { soft[i - 1] = 1; q[tail++] = i - 1; }
        if (x < w - 1 && okSoft(i + 1)) { soft[i + 1] = 1; q[tail++] = i + 1; }
        if (i >= w && okSoft(i - w)) { soft[i - w] = 1; q[tail++] = i - w; }
        if (i + w < N && okSoft(i + w)) { soft[i + w] = 1; q[tail++] = i + w; }
      }
      for (let head = 0; head < tail; head++) {
        const i = q[head], x = i % w;
        if (x > 0 && okSoft(i - 1)) { soft[i - 1] = 1; q[tail++] = i - 1; }
        if (x < w - 1 && okSoft(i + 1)) { soft[i + 1] = 1; q[tail++] = i + 1; }
        if (i >= w && okSoft(i - w)) { soft[i - w] = 1; q[tail++] = i - w; }
        if (i + w < N && okSoft(i + w)) { soft[i + w] = 1; q[tail++] = i + w; }
      }
    }

    if (o.prof) o.prof.mark('5');
    // ---- 5. write output; untouched pixels keep their exact original value
    const dark = hexToRgb(o.darkColor), bub = hexToRgb(o.bubbleColor), txt = hexToRgb(o.textColor);
    const colors = [null, dark, bub];
    const nearType = i => {          // type of a darkened white area within 2px (4 directions)
      const x = i % w, y = (i - x) / w;
      let j;
      for (let d = 1; d <= 2; d++) {
        if (x - d >= 0 && (j = lab[i - d]) > 0 && type[j]) return type[j];
        if (x + d < w && (j = lab[i + d]) > 0 && type[j]) return type[j];
        if (y - d >= 0 && (j = lab[i - d * w]) > 0 && type[j]) return type[j];
        if (y + d < h && (j = lab[i + d * w]) > 0 && type[j]) return type[j];
      }
      return 0;
    };
    let glyphsOut = 0;
    for (let i = 0, p = 0; i < N; i++, p += 4) {
      const l = lab[i];
      if (l > 0) {
        const t = type[l];
        if (t) { const c = colors[t]; data[p] = c[0]; data[p + 1] = c[1]; data[p + 2] = c[2]; }
        continue;
      }
      if (cls[i] !== 0) continue;
      const r = data[p], gg = data[p + 1], b = data[p + 2];
      const ib = nBub ? inBub[i] : 0;
      const mx = r > gg ? (r > b ? r : b) : (gg > b ? gg : b);
      const mn = r < gg ? (r < b ? r : b) : (gg < b ? gg : b);
      if (nGut && soft[i] && !nearType(i)) {
        const L0 = (r * 77 + gg * 150 + b * 29) >> 8;
        let k = Math.min(1, (L0 - lo) / BAND);
        // the blend also fades out as the tint grows (a cream shadow, white turning into sky), reaching
        // nothing where the soft band ends: no cut between a darkened pixel and an untouched one
        if (S > 0 && mx - mn > 1.4 * S) k *= (2 * S - (mx - mn)) / (0.6 * S);
        data[p] = r + (dark[0] - r) * k; data[p + 1] = gg + (dark[1] - gg) * k; data[p + 2] = b + (dark[2] - b) * k;
        continue;
      }
      const L = (r * 77 + gg * 150 + b * 29) >> 8;
      if (l < BIG || ib) {
        const g2 = l < BIG ? -l - 1 : 0;
        const bt = ib ? T_BUBBLE : (gOuter[g2] ? type[gOuter[g2]] : 0);
        if (bt && mx - mn <= 60) {
          // text: invert lightness, keep colored pixels
          const bg = colors[bt], k = 1 - L / 255;
          data[p] = bg[0] + (txt[0] - bg[0]) * k;
          data[p + 1] = bg[1] + (txt[1] - bg[1]) * k;
          data[p + 2] = bg[2] + (txt[2] - bg[2]) * k;
          glyphsOut++;
        }
        if (bt) continue;
      }
      // anti-aliased fringe of line art next to a darkened area (within 2px)
      // anti-aliased ink edge next to a darkened area: unmix as ink-over-paper, swap paper for the new background
      if (mx - mn <= S * 2) {
        const bt = nearType(i);
        if (bt) {
          const bg = colors[bt], k = L / 255;
          data[p] = bg[0] * k; data[p + 1] = bg[1] * k; data[p + 2] = bg[2] * k;
        }
      }
    }
    // walls closing border gaps: paint them like the gutter they face, so no white seam is left
    if (walls) {
      for (let i = 0, p = 0; i < N; i++, p += 4) {
        if (!walls[i]) continue;
        const x = i % w;
        let t = 0, j;
        for (let d = 1; d <= 4 && !t; d++) {
          if (x - d >= 0 && (j = lab[i - d]) > 0 && type[j] === T_GUTTER) t = 1;
          else if (x + d < w && (j = lab[i + d]) > 0 && type[j] === T_GUTTER) t = 1;
          else if (i - d * w >= 0 && (j = lab[i - d * w]) > 0 && type[j] === T_GUTTER) t = 1;
          else if (i + d * w < N && (j = lab[i + d * w]) > 0 && type[j] === T_GUTTER) t = 1;
        }
        if (t) { data[p] = dark[0]; data[p + 1] = dark[1]; data[p + 2] = dark[2]; }
      }
    }
    return { changed: true, gutters: nGut, bubbles: nBub, glyphs: glyphsOut, walls: walls ? 1 : 0 };
  }

  /**
   * Full pipeline for an ImageBitmap (browser / worker).
   * Returns { changed:false } without encoding when nothing needs to change.
   * Output is lossless PNG: unchanged pixels are bit-identical to the decoded original.
   */
  async function runPipeline(bitmap, opts) {
    const w = bitmap.width, h = bitmap.height;
    const cv = new OffscreenCanvas(w, h);
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    if (bitmap.close) bitmap.close();
    const img = ctx.getImageData(0, 0, w, h);
    const stats = processPixels(img.data, w, h, opts);
    if (!stats.changed) return stats;
    ctx.putImageData(img, 0, 0);
    const blob = await cv.convertToBlob({ type: 'image/png' });
    return Object.assign(stats, { blob });
  }

  const api = { processPixels, runPipeline, hexToRgb, DEFAULTS };
  g.MN = api;

  // When loaded as a worker, serve pipeline requests
  if (typeof WorkerGlobalScope !== 'undefined' && g instanceof WorkerGlobalScope) {
    g.onmessage = async e => {
      if (e.data && e.data.ping) { g.postMessage({ pong: true }); return; }
      const { id, bitmap, opts } = e.data;
      try { g.postMessage(Object.assign({ id }, await runPipeline(bitmap, opts))); }
      catch (err) { g.postMessage({ id, error: String(err && err.message || err) }); }
    };
  }
  return api;
}

(function () {
  const g = typeof globalThis !== 'undefined' ? globalThis : this;
  const api = manhwaNightFactory(g);
  api.workerSource = '(' + manhwaNightFactory.toString() + ')(self);';
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
