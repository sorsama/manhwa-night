// Manhwa Night — pixel processor.
// Turns white gutters and speech-bubble backgrounds dark, inverts the text on them,
// and leaves every other pixel exactly as it was.
// Runs in the content script, in a Web Worker (built from MN.workerSource) and in Node (tests).
function manhwaNightFactory(g) {
  const TONE_BAND = 12;   // a tone pass takes the pixels within this many levels above its tone (8 below) as paper
  const BIG = -1;          // content pixel known to belong to a large (non-text) component
  const T_GUTTER = 1, T_BUBBLE = 2;

  const DEFAULTS = {
    threshold: 232,        // min luminance counted as "white"
    satTol: 24,            // max channel spread (max-min) counted as "white"
    bubbles: true,
    grayPages: true,       // black & white manga pages: invert the whole page (there is no color to protect)
    panelBox: 'auto',      // protection boxes around panels: 'auto' where a panel fades into the page, 'all' every panel, 'off'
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
    const hist = o.bubbles ? new Int32Array(256) : null;   // light gray tones of the page, filled by the first pass
    let mask = null, open = 0, shadows = true, res, first = true;
    for (;;) {
      res = core(data, w, h, o, mask, shadows, first ? hist : null);
      first = false;
      if (res.noShadow) shadows = false;                                         // soft-edged page not explained by bubble shadows: analyse again without it
      else if (res.retryMask) { mask = res.retryMask; open = res.openBubbles; }  // open bubbles found: analyse again with them carved out, then paint them
      else break;
    }
    if (mask) { renderBubbleMask(data, w, h, o, mask); res = Object.assign(res, { changed: true, openBubbles: open }); }
    // bubbles on light gray paper: a flat printed tone shows as a narrow peak among the page's light grays. The page
    // is analysed once more with the white level just under that tone, for bubbles made of it only.
    const tones = hist ? tonePeaks(hist, w, h, o.threshold) : [];
    for (const tone of tones) {
      let dbg = null;
      if (o.debug) { dbg = { level: tone }; (o.debug.tones || (o.debug.tones = [])).push(dbg); }
      const o2 = Object.assign({}, o, { threshold: tone - 8, tone, prof: null, debug: dbg });
      const r2 = core(data, w, h, o2, null, false, null);
      if (r2.changed) res = Object.assign({}, res, { changed: true, bubbles: res.bubbles + r2.bubbles, glyphs: res.glyphs + r2.glyphs, toneBubbles: (res.toneBubbles | 0) + r2.bubbles });
    }
    return res;
  }

  // The luminances of the flat light gray tones on the page (at most two, the heaviest first): levels below white
  // around which the page's untinted light pixels pile up within +-2, while shaded art spreads over many levels.
  function tonePeaks(hist, w, h, T) {
    const need = Math.max(1.5 * Math.max(300, Math.round(w * w * 0.002)), 0.0015 * w * h);
    const out = [];
    for (let n = 0; n < 2; n++) {
      let best = 0, bestM = 0;
      for (let P = 192; P < T + 8 && P <= 245; P++) {
        if (n && Math.abs(P - out[0]) < 10) continue;   // the same peak
        let m5 = 0, m17 = 0;
        for (let d = -8; d <= 8; d++) { const c = hist[P + d]; m17 += c; if (d >= -2 && d <= 2) m5 += c; }
        if (m5 >= need && m5 >= 0.6 * m17 && m5 > bestM) { bestM = m5; best = P; }
      }
      if (!best) break;
      out.push(best);
    }
    return out;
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
  // `hist` (optional) receives the luminance histogram of the untinted pixels from 184 up: see tonePeak
  // `hi`: the lightest level that still counts as white (255, or the top of the tone's band in a tone pass)
  function classify(data, N, T, S, mask, cls, hist, hi) {
    let whiteCount = 0;
    const low = hist !== null ? Math.min(T - 30, 176) : T - 30;
    for (let i = 0, p = 0; i < N; i++, p += 4) {
      if (data[p + 3] < 200 || (mask !== null && mask[i] !== 0)) { cls[i] = 2; continue; }
      const r = data[p], gg = data[p + 1], b = data[p + 2];
      if (r < low || gg < low || b < low) continue; // fast reject
      const mx = r > gg ? (r > b ? r : b) : (gg > b ? gg : b);
      const mn = r < gg ? (r < b ? r : b) : (gg < b ? gg : b);
      if (mx - mn > S) continue;
      const L = (r * 77 + gg * 150 + b * 29) >> 8;
      if (L >= T && L <= hi) { cls[i] = 1; whiteCount++; }
      if (hist !== null && L >= 184) hist[L]++;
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
  // `edgeB` (optional) receives, per boundary pixel of a white area, 1 = hard edge, 2 = soft edge
  function compStats(data, cls, lab, w, h, T, nW, softB, edgeB) {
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
      if (edgeB !== null) edgeB[i] = hard ? 1 : 2;
    }
    for (let k = 1; k <= nW; k++) if (rowOf[k] >= 0) wSpan[k] += rMax[k] - rMin[k] + 1;
    return { wSumL, wSumL2, wBound, wHard, wColEdge, wEdgeL, wEdgeL2, wEdgeS, wSpan };
  }

  // ---- section 3 of core: text glyphs = small dark blobs touching candidate white areas. The flood
  // fill aborts as soon as a blob grows too big, so large artwork is never walked.
  // `hiL`: the lightest level of the paper (255, or the top of the band in a tone pass, where a blob that is
  // largely lighter than the paper is lettering with a white stroke around it, or art: neither is inverted)
  function findGlyphs(data, cls, lab, q, w, h, cand, nW, hiL) {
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
      let head = 0, tail = 0, nt = 0, big = false, sumL = 0, minL = 255, colored = 0, light = 0;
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
        sumL += Lp; if (Lp < minL) minL = Lp; else if (Lp > hiL) light++;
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
      if (big || minL > 150 || sumL / tail >= 200 || colored > tail * 0.25 || light > tail * 0.2) { // text: dark core, mostly gray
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

  // true when the core pixels (value 2) inside the box form at most one 4-connected blob.
  // Union-find over row runs: par holds one entry per run, rowA / rowB the [start, end] pairs of the previous and current row.
  function oneCore(dist, w, x0, y0, x1, y1, par, rowA, rowB) {
    let n = 0, roots = 0, nPrev = 0, prevId = 0;
    for (let y = y0; y <= y1; y++) {
      let nCur = 0;
      const curId = n;
      for (let x = x0, i = y * w + x0; x <= x1; x++, i++) {
        if (dist[i] !== 2) continue;
        const s = x;
        while (x < x1 && dist[i + 1] === 2) { x++; i++; }
        if (n >= par.length) return false;                       // too many runs to track: take the slow path
        const id = n++;
        par[id] = id; roots++;
        for (let t = 0; t < nPrev; t++) {                        // join with the overlapping runs of the row above
          if (rowA[2 * t] > x || rowA[2 * t + 1] < s) continue;
          let a = prevId + t, b = id;
          while (par[a] !== a) a = par[a] = par[par[a]];
          while (par[b] !== b) b = par[b] = par[par[b]];
          if (a !== b) { par[b] = a; roots--; }
        }
        rowB[2 * nCur] = s; rowB[2 * nCur + 1] = x; nCur++;
      }
      for (let t = 0; t < 2 * nCur; t++) rowA[t] = rowB[t];
      nPrev = nCur; prevId = curId;
    }
    return roots <= 1;
  }

  // ---- split white areas at narrow necks (section 2b of core); returns the new number of white areas
  function neckSplit(lab, q, w, h, wArea, wEdge, wBox, nW, minBubble) {
    const N = w * h;
    const R = 3, mg = Math.max(2, Math.round(w * 0.01)); // necks < 2R px are cut
    const edgesOf = b => (b[0] <= mg) + (b[2] >= w - 1 - mg) + (b[1] <= mg) + (b[3] >= h - 1 - mg);
    let dist = null, own = null, colRun = null, runPar = null, rowA = null, rowB = null;
    const span = 2 * R - 1;
    const nW0 = nW;
    for (let k = 1; k <= nW0; k++) {
      const bx = wBox[k];
      if (wArea[k] < minBubble * 2 || edgesOf(bx) < 2) continue;
      if (!dist) { dist = new Uint8Array(N); own = new Int32Array(N); colRun = new Int32Array(w); runPar = new Int32Array(N >> 1); rowA = new Int32Array(w + 2); rowB = new Int32Array(w + 2); }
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
      // columns, row by row: a pixel is core (2) when the 2R-1 pixels of its column around it all passed the row test
      colRun.fill(0, x0, x1 + 1);
      for (let y = y0; y <= y1; y++) for (let x = x0, i = y * w + x0; x <= x1; x++, i++) {
        if (dist[i] !== 1) { colRun[x] = 0; continue; }
        if (++colRun[x] >= span) dist[i - r1 * w] = 2;
      }
      // most areas have a single core (nothing to split): count the cores from their row runs before walking them
      if (oneCore(dist, w, x0, y0, x1, y1, runPar, rowA, rowB)) { for (let y = y0; y <= y1; y++) dist.fill(0, y * w + x0, y * w + x1 + 1); continue; }
      // label core blobs (pixels at least R from the edge of the white area)
      let nCore = 0, tail = 0;
      for (let y = y0; y <= y1; y++) for (let x = x0, i = y * w + x0; x <= x1; x++, i++) {
        if (dist[i] !== 2 || own[i]) continue;
        const id = ++nCore;
        let head = tail; own[i] = id; q[tail++] = i;
        while (head < tail) {
          const j = q[head++], xj = j - ((j / w) | 0) * w;
          if (xj > 0 && dist[j - 1] === 2 && !own[j - 1]) { own[j - 1] = id; q[tail++] = j - 1; }
          if (xj < w - 1 && dist[j + 1] === 2 && !own[j + 1]) { own[j + 1] = id; q[tail++] = j + 1; }
          if (j >= w && dist[j - w] === 2 && !own[j - w]) { own[j - w] = id; q[tail++] = j - w; }
          if (j + w < N && dist[j + w] === 2 && !own[j + w]) { own[j + w] = id; q[tail++] = j + w; }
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

  // ---- paper rows: per white area, the number of image rows of printed white (mean luminance from minL up) it
  // fills from the left edge to the right one. The blank bands between the panels of a strip are such rows; a
  // highlight, a cloud or glare inside a panel is not.
  function blankRows(data, lab, w, h, nW, minL, enough) {
    const rows = new Int32Array(nW + 1), need = minL * w;
    for (let y = 0, i0 = 0; y < h; y++, i0 += w) {
      const l = lab[i0];
      if (l <= 0 || lab[i0 + w - 1] !== l || rows[l] >= enough) continue;   // (the count is only compared with `enough`)
      let x = 1;
      while (x < w && lab[i0 + x] === l) x++;
      if (x < w) continue;
      let sum = 0;
      for (let p = i0 * 4, e = p + w * 4; p < e; p += 4) sum += (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
      if (sum >= need) rows[l]++;
    }
    return rows;
  }

  // ---- the page (section 2c of core): keep only the part of white area k that is really the page.
  // A panel drawn without a border still ends on straight lines. From every band of blank rows, the depth at which
  // each column first meets content is measured; where most columns meet it at the same depth, that depth is the
  // panel's edge, and columns that run deeper between them (a cloud, a white shirt, a blown-out sky touching the
  // edge) are closed with a wall. The same is done sideways from the margins beside a panel. The page is then what
  // can still be reached from the blank rows; what is cut off becomes white areas of its own (appended to wArea /
  // wEdge / wBox), which the caller never takes for a gutter. The walls are collected in `allWalls`.
  // Returns the new number of white areas.
  function carvePaper(cls, lab, q, w, h, k, wArea, wEdge, wBox, nW, allWalls) {
    const N = w * h, big = w > h ? w : h;
    const blank = new Uint8Array(h), depth = new Int32Array(big), hist = new Int32Array(big + 3), thru = new Uint8Array(w), skip = new Uint8Array(big);
    for (let y = 0, i0 = 0; y < h; y++, i0 += w) {
      if (lab[i0] !== k || lab[i0 + w - 1] !== k) continue;
      let x = 1;
      while (x < w && lab[i0 + x] === k) x++;
      if (x === w) blank[y] = 1;
    }
    const tol = 2, walls = [], deep = Math.max(40, Math.round(w * 0.08));
    // n parallel lines: line j starts at s0 + j * cs and walks by st, at most maxLen steps (reaching that: it runs
    // through to the next band or margin). Walls go across the lines that pass the common edge depth.
    const scan = (s0, cs, n, st, maxLen) => {
      const minSup = Math.max(40, Math.round(n * 0.25)), maxGap = Math.round(n * 0.4);
      if (n < minSup || maxLen < 4) return;
      let maxD = 0;
      for (let j = 0, i0 = s0; j < n; j++, i0 += cs) {
        let d = 0;
        for (let i = i0; d < maxLen && lab[i] === k; i += st) d++;
        if (d === maxLen) { depth[j] = -1; continue; }
        depth[j] = d; hist[d]++; if (d > maxD) maxD = d;
      }
      let d0 = -1, sup = 0;
      for (let d = 0; d <= maxD; d++) { const c = hist[d] + hist[d + 1] + hist[d + 2]; if (c > sup) { sup = c; d0 = d; } }
      for (let d = 0; d <= maxD + 2; d++) hist[d] = 0;
      if (sup < minSup || d0 + 1 >= maxLen) return;                     // no straight edge here (a figure on the bare page)
      // a panel goes on behind its edge; a line of lettering on the page also starts on a straight line, but the
      // page is back a stroke or a letter further in
      const need = Math.min(maxLen - d0 - 3, deep);
      if (need < 6) return;
      let solid = 0;
      for (let j = 0; j < n; j++) {
        const d = depth[j];
        if (d < d0 || d > d0 + 2) continue;
        let i = s0 + j * cs + st * d, t = 0;
        while (t < need && lab[i] !== k) { t++; i += st; }
        if (t === need) solid++;
      }
      if (solid < 0.7 * sup) return;
      // the white run across the lines, around line jm, t steps in: [first, last] packed in one number
      const cross = (jm, t) => {
        const c = s0 + jm * cs + st * t;
        if (lab[c] !== k) return -1;
        let a = jm, b = jm;
        while (a > 0 && lab[c - (jm - a + 1) * cs] === k) a--;
        while (b < n - 1 && lab[c + (b + 1 - jm) * cs] === k) b++;
        return a * 65536 + b;
      };
      // the wall follows the edge, one step inside the panel
      const wallAt = j => { const i = s0 + j * cs + st * (d0 + 1); if (lab[i] === k) { lab[i] = 0; cls[i] = 3; walls.push(i); } };
      // lettering standing on the edge (narrow marks that start before it) does not split a gap: a gap that is
      // too wide with them is too wide, and gets no walls between the letters either. A narrow piece of the edge
      // itself (art that starts on the line) does split it.
      const bridge = Math.max(12, Math.round(n * 0.06));
      skip.fill(0, 0, n);
      for (let j = 0; j < n; j++) {
        if (depth[j] <= d0 + tol) continue;                             // (also the lines that run through)
        let e = j, deepN = 0;
        for (let t = j; t < n; t++) {
          const d = depth[t];
          if (d > d0 + tol) { deepN++; e = t; continue; }
          if (d < 0) break;                                             // a margin
          let u = t, early = d < d0;
          while (u + 1 < n && depth[u + 1] >= 0 && depth[u + 1] <= d0 + tol) { u++; if (depth[u] < d0) early = true; }
          if (!early || u - t + 1 > bridge || u + 1 >= n || depth[u + 1] < 0) break;   // the edge, something wide on it (a bubble), or no gap behind it
          t = u;
        }
        if (e - j + 1 > maxGap && deepN < e - j + 1) for (let t = j; t <= e; t++) skip[t] = 1;
        j = e;
      }
      for (let j = 0; j < n; j++) {
        if (depth[j] < 0 || skip[j]) continue;                          // runs through: a margin
        if (depth[j] <= d0 + tol) { wallAt(j); continue; }              // white behind something standing on the edge (a burst bubble)
        const j0 = j;
        while (j + 1 < n && depth[j + 1] > d0 + tol) j++;
        if (j - j0 + 1 > maxGap) continue;                              // too wide to be a gap in an edge
        // next to a margin the edge ends; at the image side a gap is the corner of a panel as wide as the strip
        if ((j0 > 0 && depth[j0 - 1] < 0) || (j < n - 1 && depth[j + 1] < 0)) continue;
        // a slot of constant width (the gutter between two panels standing side by side) is page, not a gap
        if (d0 + 22 < maxLen) {
          const ra = cross((j0 + j) >> 1, d0 + 10), rb = cross((j0 + j) >> 1, d0 + 22);
          const fits = r => r >= 0 && Math.abs((r >> 16) - j0) <= 2 && Math.abs((r & 65535) - j) <= 2;
          if (fits(ra) && fits(rb)) continue;
        }
        for (let jj = j0; jj <= j; jj++) wallAt(jj);
      }
    };
    // top and bottom edges of panels, seen from the blank bands
    for (let y = 0; y < h; y++) {
      if (!blank[y]) continue;
      let b = y;
      while (b + 1 < h && blank[b + 1]) b++;
      if (y > 0) { let e = y - 1; while (e > 0 && !blank[e - 1]) e--; scan((y - 1) * w, 1, w, -w, y - e); }
      if (b + 1 < h) { let e = b + 1; while (e + 1 < h && !blank[e + 1]) e++; scan((b + 1) * w, 1, w, w, e - b); }
      y = b;
    }
    // side edges, seen from the margins: columns that are white all the way through a block between two bands
    for (let ya = 0; ya < h; ya++) {
      if (blank[ya]) continue;
      let yb = ya;
      while (yb + 1 < h && !blank[yb + 1]) yb++;
      const n = yb - ya + 1;
      if (n >= 40) {
        let any = false;
        for (let x = 0; x < w; x++) {
          let y = ya, i = ya * w + x;
          while (y <= yb && lab[i] === k) { y++; i += w; }
          thru[x] = y > yb ? 1 : 0;
          if (thru[x]) any = true;
        }
        if (any) for (let x = 0; x < w; x++) {
          if (!thru[x]) continue;
          let c1 = x;
          while (c1 + 1 < w && thru[c1 + 1]) c1++;
          if (x > 0) { let e = x - 1; while (e > 0 && !thru[e - 1]) e--; scan(ya * w + x - 1, w, n, -1, x - e); }
          if (c1 + 1 < w) { let e = c1 + 1; while (e + 1 < w && !thru[e + 1]) e++; scan(ya * w + c1 + 1, w, n, 1, e - c1); }
          x = c1;
        }
      }
      ya = yb;
    }
    if (!walls.length) return nW;   // nothing closed: the area is as it was
    // the page: everything still connected to a blank row. Marked by flipping the label to -k while walking.
    // (blank rows are flipped whole; only those next to a row that is not blank have anything to pass on)
    let tail = 0;
    for (let y = 0, i0 = 0; y < h; y++, i0 += w) {
      if (!blank[y]) continue;
      lab.fill(-k, i0, i0 + w);
      if ((y > 0 && !blank[y - 1]) || (y + 1 < h && !blank[y + 1])) for (let x = 0; x < w; x++) q[tail++] = i0 + x;
    }
    for (let head = 0; head < tail; head++) {
      const i = q[head], x = i % w;
      if (x > 0 && lab[i - 1] === k) { lab[i - 1] = -k; q[tail++] = i - 1; }
      if (x < w - 1 && lab[i + 1] === k) { lab[i + 1] = -k; q[tail++] = i + 1; }
      if (i >= w && lab[i - w] === k) { lab[i - w] = -k; q[tail++] = i - w; }
      if (i + w < N && lab[i + w] === k) { lab[i + w] = -k; q[tail++] = i + w; }
    }
    // what the walls cut off: white areas of their own from here on
    const page = tail;
    let removed = walls.length;
    for (let s = 0; s < N; s++) {
      if (lab[s] !== k) continue;
      const id = ++nW;
      let head = page, end = page, edge = 0, bx0 = w, bx1 = 0, by0 = h, by1 = 0;
      q[end++] = s; lab[s] = id;
      while (head < end) {
        const i = q[head++];
        const y = (i / w) | 0, x = i - y * w;
        if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y;
        if (x === 0) edge |= 1; else if (lab[i - 1] === k) { lab[i - 1] = id; q[end++] = i - 1; }
        if (x === w - 1) edge |= 2; else if (lab[i + 1] === k) { lab[i + 1] = id; q[end++] = i + 1; }
        if (y === 0) edge |= 4; else if (lab[i - w] === k) { lab[i - w] = id; q[end++] = i - w; }
        if (y === h - 1) edge |= 8; else if (lab[i + w] === k) { lab[i + w] = id; q[end++] = i + w; }
      }
      wArea.push(end - page); wEdge.push(edge); wBox.push([bx0, by0, bx1, by1]);
      removed += end - page;
    }
    for (let t = 0; t < page; t++) lab[q[t]] = k;
    for (let y = 0, i0 = 0; y < h; y++, i0 += w) if (blank[y]) lab.fill(k, i0, i0 + w);
    // a wall with page on both sides closed nothing: it is page again (no white seam left in the dark)
    for (const i of walls) {
      const x = i % w;
      if ((i >= w && i + w < N && lab[i - w] === k && lab[i + w] === k) || (x > 0 && x < w - 1 && lab[i - 1] === k && lab[i + 1] === k)) { lab[i] = k; cls[i] = 1; removed--; }
      else allWalls.push(i);
    }
    wArea[k] -= removed;
    return nW;
  }

  // ---- soft-edged paper (section 2d of core): where art fades into the page there is no line to stop at, and the
  // page would pour through any opening into the white of a panel (a blown-out background behind a soft edge).
  // The page is therefore opened morphologically from its blank rows, on a grid of 4 px cells: it is eroded by R
  // cells (R * 8 px is about 6% of the width), what is still connected to a blank row is kept, and that is grown back
  // by as much inside the area. What this does not reach lies behind an opening narrower than that. Where such a
  // part is itself wider than the opening (it has a core that survived the erosion) it is a room behind a door, not
  // a passage of the page: it stops being white for the analysis and is never painted. Narrow parts (the wedge
  // between two bubbles, a slim gutter) go back to the page, and so do blank rows and the margins that run from
  // one blank band to the next, however narrow. Returns the number of pixels removed.
  function openPaper(cls, lab, q, w, h, k) {
    const R = Math.max(3, Math.round(w * 0.007)), gw = (w + 3) >> 2, gh = (h + 3) >> 2, GN = gw * gh, N = w * h;
    const A = new Uint8Array(GN).fill(1);   // cells wholly inside the area
    for (let y = 0, i = 0; y < h; y++) { const g0 = (y >> 2) * gw; for (let x = 0; x < w; x++, i++) if (lab[i] !== k) A[g0 + (x >> 2)] = 0; }
    const brow = new Uint8Array(gh);
    let seeds = 0;
    for (let gy = 0, g = 0; gy < gh; gy++, g += gw) { let x = 0; while (x < gw && A[g + x]) x++; if (x === gw) { brow[gy] = 1; seeds++; } }
    if (!seeds) return 0;
    // erosion by a square of 2R+1 cells (outside the image counts as page), rows then columns
    const H = new Uint8Array(GN), E = new Uint8Array(GN), Er = new Uint8Array(GN), acc = new Int32Array((gw > gh ? gw : gh) + 1);
    for (let gy = 0, g = 0; gy < gh; gy++, g += gw) {
      for (let x = 0; x < gw; x++) acc[x + 1] = acc[x] + (A[g + x] ? 0 : 1);
      for (let x = 0; x < gw; x++) { const a = x > R ? x - R : 0, b = x + R < gw ? x + R + 1 : gw; if (acc[b] === acc[a]) H[g + x] = 1; }
    }
    for (let x = 0; x < gw; x++) {
      for (let gy = 0; gy < gh; gy++) acc[gy + 1] = acc[gy] + (H[gy * gw + x] ? 0 : 1);
      for (let gy = 0; gy < gh; gy++) { const a = gy > R ? gy - R : 0, b = gy + R < gh ? gy + R + 1 : gh; if (acc[b] === acc[a]) Er[gy * gw + x] = E[gy * gw + x] = 1; else if (brow[gy]) E[gy * gw + x] = 1; }
      // a margin: a column of cells that is white from one blank band (or image end) to the next
      for (let gy = 0; gy < gh; gy++) {
        if (!A[gy * gw + x]) continue;
        let open = gy === 0, s0 = gy;
        for (; gy < gh && A[gy * gw + x]; gy++) {
          if (!brow[gy]) continue;
          if (open) for (let t = s0; t < gy; t++) E[t * gw + x] = 1;
          open = true; s0 = gy + 1;
        }
        if (open && gy === gh) for (let t = s0; t < gh; t++) E[t * gw + x] = 1;
      }
    }
    // what is left of the page: connected to a blank row; G marks it, then it grows back inside the area
    const G = new Uint8Array(GN), gq = new Int32Array(GN);
    let tail = 0;
    for (let gy = 0, g = 0; gy < gh; gy++, g += gw) if (brow[gy]) for (let x = 0; x < gw; x++) { G[g + x] = 1; gq[tail++] = g + x; }
    for (let head = 0; head < tail; head++) {
      const g = gq[head], x = g % gw;
      if (x > 0 && E[g - 1] && !G[g - 1]) { G[g - 1] = 1; gq[tail++] = g - 1; }
      if (x < gw - 1 && E[g + 1] && !G[g + 1]) { G[g + 1] = 1; gq[tail++] = g + 1; }
      if (g >= gw && E[g - gw] && !G[g - gw]) { G[g - gw] = 1; gq[tail++] = g - gw; }
      if (g + gw < GN && E[g + gw] && !G[g + gw]) { G[g + gw] = 1; gq[tail++] = g + gw; }
    }
    for (let d = 0, head = 0; d <= R; d++) {
      const end = tail;
      for (; head < end; head++) {
        const g = gq[head], x = g % gw;
        for (let dy = -gw; dy <= gw; dy += gw) {
          const r0 = g + dy;
          if (r0 < 0 || r0 >= GN) continue;
          for (let dx = -1; dx <= 1; dx++) {
            if ((dx < 0 && x === 0) || (dx > 0 && x === gw - 1)) continue;
            const j = r0 + dx;
            if (A[j] && !G[j]) { G[j] = 1; gq[tail++] = j; }
          }
        }
      }
    }
    // the parts not reached: with a core of their own they stay cut off (marked 2), without one they are page
    let cut = false;
    for (let s0 = 0; s0 < GN; s0++) {
      if (!A[s0] || G[s0]) continue;
      let head = 0, end = 0, core = false;
      gq[end++] = s0; G[s0] = 2;
      while (head < end) {
        const g = gq[head++], x = g % gw;
        if (Er[g]) core = true;
        if (x > 0 && A[g - 1] && !G[g - 1]) { G[g - 1] = 2; gq[end++] = g - 1; }
        if (x < gw - 1 && A[g + 1] && !G[g + 1]) { G[g + 1] = 2; gq[end++] = g + 1; }
        if (g >= gw && A[g - gw] && !G[g - gw]) { G[g - gw] = 2; gq[end++] = g - gw; }
        if (g + gw < GN && A[g + gw] && !G[g + gw]) { G[g + gw] = 2; gq[end++] = g + gw; }
      }
      if (core) cut = true; else for (let t = 0; t < end; t++) G[gq[t]] = 1;
    }
    if (!cut) return 0;                     // no room behind an opening
    // pixels: the reached cells, and the page's ragged rim in the cells that are only partly white next to them
    let n = 0;
    for (let y = 0, i = 0; y < h; y++) { const g0 = (y >> 2) * gw; for (let x = 0; x < w; x++, i++) if (lab[i] === k && G[g0 + (x >> 2)] === 1) lab[i] = -k; }
    for (let y = 0, i = 0; y < h; y++) {
      const g0 = (y >> 2) * gw;
      for (let x = 0; x < w; x++, i++) {
        if (lab[i] !== k || A[g0 + (x >> 2)]) continue;
        if ((x > 0 && lab[i - 1] === -k) || (x < w - 1 && lab[i + 1] === -k) || (i >= w && lab[i - w] === -k) || (i + w < N && lab[i + w] === -k)) q[n++] = i;
      }
    }
    for (let t = 0; t < n; t++) lab[q[t]] = -k;
    for (let d = 0, head = 0; d < 8; d++) {
      const end = n;
      for (; head < end; head++) {
        const i = q[head], x = i % w;
        if (x > 0 && lab[i - 1] === k && !A[((i - 1) / w >> 2) * gw + ((x - 1) >> 2)]) { lab[i - 1] = -k; q[n++] = i - 1; }
        if (x < w - 1 && lab[i + 1] === k && !A[((i + 1) / w >> 2) * gw + ((x + 1) >> 2)]) { lab[i + 1] = -k; q[n++] = i + 1; }
        if (i >= w && lab[i - w] === k && !A[((i - w) / w >> 2) * gw + (x >> 2)]) { lab[i - w] = -k; q[n++] = i - w; }
        if (i + w < N && lab[i + w] === k && !A[((i + w) / w >> 2) * gw + (x >> 2)]) { lab[i + w] = -k; q[n++] = i + w; }
      }
    }
    let removed = 0;
    for (let i = 0; i < N; i++) {
      const l = lab[i];
      if (l === -k) lab[i] = k;
      else if (l === k) { lab[i] = 0; cls[i] = 3; removed++; }
    }
    return removed;
  }

  // ---- content boxes (section 4d of core): the drawing of a strip sits in rectangles. The page is cut into them
  // like a document (recursive X-Y cut: split at the blank rows of the art, then at the blank columns of each part,
  // and so on), and inside the bounding box of each part the page keeps its white: the box is the panel, whatever
  // its edge looks like (a fade, a blur, white art touching it, a figure drawn on the bare page). Only the paper
  // between the boxes is painted, along straight lines. Bubbles, the text on the page and what lies right around a
  // bubble (its outline, its tail) are not art: they make no box. `pages`: Uint8Array per white area, 1 = cut it.
  // Returns the boxes as [x0, y0, x1, y1].
  function boxCut(data, cls, lab, type, pages, w, h, wArea, wBox, nW, gOuter, minBubble, minGap, edgeB, gBox, all, dbg) {
    const N = w * h, W1 = w + 1;
    const ign = new Uint8Array(N);
    // around a bubble: its outline and tail are not art
    for (let k = 1; k <= nW; k++) {
      if (type[k] !== T_BUBBLE) continue;
      const b = wBox[k], mx = Math.max(10, Math.round(0.2 * (b[2] - b[0] + 1))), my = Math.max(10, Math.round(0.2 * (b[3] - b[1] + 1)));
      const x0 = Math.max(0, b[0] - mx), x1 = Math.min(w - 1, b[2] + mx), y0 = Math.max(0, b[1] - my), y1 = Math.min(h - 1, b[3] + my);
      for (let y = y0; y <= y1; y++) ign.fill(1, y * w + x0, y * w + x1 + 1);
    }
    // integral image of the art
    const I = new Int32Array(W1 * (h + 1));
    for (let y = 0, i = 0; y < h; y++) {
      let row = 0;
      const o1 = (y + 1) * W1, o0 = y * W1;
      for (let x = 0; x < w; x++, i++) {
        if (!ign[i]) {
          const c = cls[i];
          if (c === 3) row++;
          else if (c === 0) { const l = lab[i]; if (l > BIG || !gOuter[-l - 1]) row++; }                 // ink that is not text
          else if (c === 1) { const l = lab[i]; if (l > 0 && !type[l] && wArea[l] >= minBubble) row++; } // white that is neither page nor bubble
        }
        I[o1 + x + 1] = I[o0 + x + 1] + row;
      }
    }
    const sum = (x0, y0, x1, y1) => I[(y1 + 1) * W1 + x1 + 1] - I[y0 * W1 + x1 + 1] - I[(y1 + 1) * W1 + x0] + I[y0 * W1 + x0];
    const boxes = [];
    const cut = (x0, y0, x1, y1, rows, tried) => {
      // shrink to the art
      while (y0 <= y1 && !sum(x0, y0, x1, y0)) y0++;
      while (y1 >= y0 && !sum(x0, y1, x1, y1)) y1--;
      if (y0 > y1) return;
      while (x0 < x1 && !sum(x0, y0, x0, y1)) x0++;
      while (x1 > x0 && !sum(x1, y0, x1, y1)) x1--;
      // split at the gaps across this direction
      let from = rows ? y0 : x0, any = false;
      const end = rows ? y1 : x1;
      for (let t = from; t <= end; t++) {
        if (rows ? sum(x0, t, x1, t) : sum(t, y0, t, y1)) continue;
        let u = t;
        while (u + 1 <= end && !(rows ? sum(x0, u + 1, x1, u + 1) : sum(u + 1, y0, u + 1, y1))) u++;
        if (u - t + 1 >= minGap) {
          if (rows) cut(x0, from, x1, t - 1, false, false); else cut(from, y0, t - 1, y1, true, false);
          from = u + 1; any = true;
        }
        t = u;
      }
      if (any) { if (rows) cut(x0, from, x1, y1, false, false); else cut(from, y0, x1, y1, true, false); }
      else if (!tried) cut(x0, y0, x1, y1, !rows, true);
      else boxes.push([x0, y0, x1, y1]);
    };
    cut(0, 0, w - 1, h - 1, true, false);
    // a box is protected when the page ends softly in it (a fade, a blur, haze: there is no line to stop at) and
    // it holds no lines of page text (a bubble with a fuzzy outline is not art)
    const out = [], minSide = Math.max(64, Math.round(w * 0.15)), inkReach = Math.max(16, Math.round(w * 0.05));
    for (const b of boxes) {
      let hard = 0, soft = 0, text = 0;
      if (b[2] - b[0] + 1 < minSide || b[3] - b[1] + 1 < minSide) continue;   // a scrap, not a panel
      // (the page's edge pixels around the art of a straight-edged box lie just outside it)
      const ex0 = Math.max(0, b[0] - 2), ex1 = Math.min(w - 1, b[2] + 2), ey0 = Math.max(0, b[1] - 2), ey1 = Math.min(h - 1, b[3] + 2);
      for (let y = ey0; y <= ey1; y++) for (let i = y * w + ex0, e = y * w + ex1; i <= e; i++) {
        const l = lab[i];
        if (l <= 0 || !pages[l]) continue;
        const eb = edgeB[i];
        if (!eb || ign[i]) continue;
        const x = i - y * w;
        if ((x > 0 && ign[i - 1]) || (x < w - 1 && ign[i + 1]) || (i >= w && ign[i - w]) || (i + w < N && ign[i + w])) continue;   // the edge of a bubble
        if (eb === 1) { hard++; continue; }
        // a soft edge that ends in ink a few pixels on (a fuzzy outline, a brush stroke, a shadow) is as good as
        // a hard one: dark paper next to it leaves no seam. What counts is paper fading into light art
        const dir = x > 0 && cls[i - 1] === 0 ? -1 : x < w - 1 && cls[i + 1] === 0 ? 1 : i >= w && cls[i - w] === 0 ? -w : w;
        let ink = false;
        for (let d = 1, j = i + dir, xx = x; d <= inkReach; d++, j += dir) {
          if (j < 0 || j >= N) break;
          if (dir === 1 || dir === -1) { xx += dir; if (xx < 0 || xx >= w) break; }
          const p = j * 4;
          if (((data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8) < 96) { ink = true; break; }
        }
        if (ink) hard++; else soft++;
      }
      for (let g2 = 1; g2 < gOuter.length; g2++) {
        const k = gOuter[g2];
        if (!k || !pages[k]) continue;
        const B = gBox[g2 - 1];
        if (B[0] <= b[2] && B[2] >= b[0] && B[1] <= b[3] && B[3] >= b[1]) text++;   // in the box, or across its side
      }
      // soft for a length that matters at the size of the box (most of a side), and not a detail of its edge
      // ... and the box is mostly drawing (not a cloud or a scrap of sky on a page that is all but white)
      let ink = 0;
      for (let y = b[1]; y <= b[3]; y++) for (let i = y * w + b[0], e = y * w + b[2]; i <= e; i++) if (cls[i] === 0) ink++;
      const area = (b[2] - b[0] + 1) * (b[3] - b[1] + 1), dens = ink / area;
      const keep = (all || (soft >= 0.8 * Math.sqrt(area) && soft >= 0.2 * (hard + soft))) && text < 3 && dens >= 0.45;
      if (dbg) dbg.push({ box: b, hard, soft, text, dens, keep });
      if (!keep) continue;
      out.push(b);
      for (let y = b[1]; y <= b[3]; y++) for (let i = y * w + b[0], e = y * w + b[2]; i <= e; i++) {
        const l = lab[i];
        if (l > 0 && type[l] === T_GUTTER) { lab[i] = 0; cls[i] = 3; }   // the page, and scraps of it between the art
      }
    }
    return out;
  }

  // ---- drop shadows (section 4s of core): a bubble floating on the page casts a soft shadow, so the page's
  // edge there is a gradient, like haze. Counts, per page area in `pend`, its soft boundary pixels that lie
  // within a short distance of a bubble (chessboard distance, so a shadow falling diagonally is reached too).
  function shadowEdges(lab, type, pend, softB, mask, q, w, h, nW) {
    const N = w * h, D = Math.min(250, Math.max(24, Math.round(w * 0.06)));
    const near = new Int32Array(nW + 1), dist = new Uint8Array(N);   // dist: 0 = not reached, else distance + 1
    let tail = 0;
    let seeds = 0;
    for (let i = 0; i < N; i++) {
      const l = lab[i];
      if ((l > 0 && type[l] === T_BUBBLE) || (mask !== null && mask[i] !== 0)) { dist[i] = 1; seeds++; }
    }
    // the flood starts from the rim of the bubbles (their inside has nowhere to go)
    if (seeds) for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
      if (dist[i] !== 1) continue;
      if ((x > 0 && !dist[i - 1]) || (x < w - 1 && !dist[i + 1]) || (y > 0 && !dist[i - w]) || (y < h - 1 && !dist[i + w])) q[tail++] = i;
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

  // ---- soft edges (section 4c of core): light gray pixels fading into a gutter, found by flooding out from the
  // gutter through content that is still light (>= lo) and hardly tinted. A fade only gets darker on its way into
  // the art, so the flood never climbs back up (texture, a pale blurred background), and it stops SOFT_D pixels in.
  // soft[i] = 1 + steps from the gutter (0: not soft).
  function softEdges(data, cls, lab, type, q, w, h, lo, S, D) {
    const N = w * h, soft = new Uint8Array(N), S2 = S * 2;
    let tail = 0;
    // light enough, hardly tinted, and not lighter than `from` (the luminance of the pixel the flood comes from)
    const okSoft = (j, from) => {
      if (cls[j] !== 0 || lab[j] < BIG || soft[j]) return false;
      const p = j * 4, r = data[p], gg = data[p + 1], b = data[p + 2];
      const mx = r > gg ? (r > b ? r : b) : (gg > b ? gg : b), mn = r < gg ? (r < b ? r : b) : (gg < b ? gg : b);
      const L = (r * 77 + gg * 150 + b * 29) >> 8;
      return mx - mn <= S2 && L >= lo && L <= from;
    };
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
      if (cls[i] !== 1 || type[lab[i]] !== T_GUTTER) continue;
      if (x > 0 && cls[i - 1] === 0 && okSoft(i - 1, 255)) { soft[i - 1] = 1; q[tail++] = i - 1; }
      if (x < w - 1 && cls[i + 1] === 0 && okSoft(i + 1, 255)) { soft[i + 1] = 1; q[tail++] = i + 1; }
      if (y > 0 && cls[i - w] === 0 && okSoft(i - w, 255)) { soft[i - w] = 1; q[tail++] = i - w; }
      if (y < h - 1 && cls[i + w] === 0 && okSoft(i + w, 255)) { soft[i + w] = 1; q[tail++] = i + w; }
    }
    for (let head = 0; head < tail; head++) {
      const i = q[head], x = i % w, d = soft[i] + 1;
      if (d > D) continue;
      const p = i * 4, from = ((data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8) + 3;   // 3: noise
      if (x > 0 && okSoft(i - 1, from)) { soft[i - 1] = d; q[tail++] = i - 1; }
      if (x < w - 1 && okSoft(i + 1, from)) { soft[i + 1] = d; q[tail++] = i + 1; }
      if (i >= w && okSoft(i - w, from)) { soft[i - w] = d; q[tail++] = i - w; }
      if (i + w < N && okSoft(i + w, from)) { soft[i + w] = d; q[tail++] = i + w; }
    }
    return soft;
  }

  // ---- section 5 of core: write the output; untouched pixels keep their exact original value.
  // Returns the number of text pixels inverted.
  function paint(data, cls, lab, type, w, h, o, S, lo, BAND, soft, softD, inBub, gOuter, walls) {
    const N = w * h, S2 = S * 2;
    const dark = hexToRgb(o.darkColor), bub = hexToRgb(o.bubbleColor), txt = hexToRgb(o.textColor);
    const colors = [null, dark, bub];
    const d0 = dark[0], d1 = dark[1], d2 = dark[2], b0 = bub[0], b1 = bub[1], b2 = bub[2];
    // tmap: the type of every darkened white pixel (0 elsewhere), so the neighbourhood tests below are one lookup each
    const tmap = new Uint8Array(N);
    for (let i = 0; i < N; i++) { const l = lab[i]; if (l > 0) tmap[i] = type[l]; }
    const nearType = (i, x, y) => {          // type of a darkened white area within 2px (4 directions)
      let t;
      if (x >= 1 && (t = tmap[i - 1])) return t;
      if (x + 1 < w && (t = tmap[i + 1])) return t;
      if (y >= 1 && (t = tmap[i - w])) return t;
      if (y + 1 < h && (t = tmap[i + w])) return t;
      if (x >= 2 && (t = tmap[i - 2])) return t;
      if (x + 2 < w && (t = tmap[i + 2])) return t;
      if (y >= 2 && (t = tmap[i - 2 * w])) return t;
      if (y + 2 < h && (t = tmap[i + 2 * w])) return t;
      return 0;
    };
    let glyphsOut = 0;
    for (let y = 0, i = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, i++, p += 4) {
      const l = lab[i];
      if (l > 0) {
        const t = tmap[i];
        if (t === T_GUTTER) { data[p] = d0; data[p + 1] = d1; data[p + 2] = d2; }
        else if (t === T_BUBBLE) { data[p] = b0; data[p + 1] = b1; data[p + 2] = b2; }
        continue;
      }
      if (cls[i] !== 0) continue;
      const r = data[p], gg = data[p + 1], b = data[p + 2];
      const ib = inBub !== null ? inBub[i] : 0;
      const mx = r > gg ? (r > b ? r : b) : (gg > b ? gg : b);
      const mn = r < gg ? (r < b ? r : b) : (gg < b ? gg : b);
      if (soft !== null && soft[i] && !nearType(i, x, y)) {
        const L0 = (r * 77 + gg * 150 + b * 29) >> 8;
        let k = Math.min(1, (L0 - lo) / BAND);
        // the blend also fades out as the tint grows (a cream shadow, white turning into sky), reaching
        // nothing where the soft band ends: no cut between a darkened pixel and an untouched one
        if (S > 0 && mx - mn > 1.4 * S) k *= (2 * S - (mx - mn)) / (0.6 * S);
        // ...and with the distance from the paper, so a wide pale area ends in a soft rim, not in a cut
        const far = (soft[i] - 1) / softD;
        k *= 1 - far * far;
        data[p] = r + (d0 - r) * k; data[p + 1] = gg + (d1 - gg) * k; data[p + 2] = b + (d2 - b) * k;
        continue;
      }
      if (l < BIG || ib) {
        const g2 = l < BIG ? -l - 1 : 0;
        const bt = ib ? T_BUBBLE : (gOuter[g2] ? type[gOuter[g2]] : 0);
        if (bt && mx - mn <= 60) {
          // text: invert lightness, keep colored pixels
          const bg = colors[bt], k = 1 - ((r * 77 + gg * 150 + b * 29) >> 8) / 255;
          data[p] = bg[0] + (txt[0] - bg[0]) * k;
          data[p + 1] = bg[1] + (txt[1] - bg[1]) * k;
          data[p + 2] = bg[2] + (txt[2] - bg[2]) * k;
          glyphsOut++;
        }
        if (bt) continue;
      }
      // anti-aliased ink edge next to a darkened area (within 2px): unmix as ink-over-paper, swap paper for the new background
      if (mx - mn <= S2) {
        const bt = nearType(i, x, y);
        if (bt) {
          const bg = colors[bt], k = ((r * 77 + gg * 150 + b * 29) >> 8) / 255;
          data[p] = bg[0] * k; data[p + 1] = bg[1] * k; data[p + 2] = bg[2] * k;
        }
      }
    }
    // walls closing border gaps: paint them like the gutter they face, so no white seam is left
    if (walls) {
      for (let i = 0, p = 0; i < N; i++, p += 4) {
        if (!walls[i]) continue;
        const x = i % w;
        let t = 0;
        for (let d = 1; d <= 4 && !t; d++) {
          if (x - d >= 0 && tmap[i - d] === T_GUTTER) t = 1;
          else if (x + d < w && tmap[i + d] === T_GUTTER) t = 1;
          else if (i - d * w >= 0 && tmap[i - d * w] === T_GUTTER) t = 1;
          else if (i + d * w < N && tmap[i + d * w] === T_GUTTER) t = 1;
        }
        if (t) { data[p] = d0; data[p + 1] = d1; data[p + 2] = d2; }
      }
    }
    return glyphsOut;
  }

  function core(data, w, h, o, mask, shadows, hist) {
    const N = w * h;
    if (o.prof) o.prof.mark('start');
    const T = o.threshold, S = o.satTol;
    const none = { changed: false, gutters: 0, bubbles: 0, glyphs: 0 };
    if (!N) return none;

    if (o.prof) o.prof.mark('1');
    // ---- 1. classify: 0 content, 1 white, 2 transparent
    const cls = new Uint8Array(N);
    const tone = o.tone | 0;   // > 0: the pass for bubbles on light gray paper of this luminance (see processPixels)
    const whiteCount = classify(data, N, T, S, mask, cls, hist || null, tone ? tone + TONE_BAND : 255);
    const minBubble = Math.max(300, Math.round(w * w * 0.002));
    if (whiteCount < Math.min(minBubble, w)) return none;

    if (o.prof) o.prof.mark('1b');
    // ---- 1b. panel borders: long straight dark lines with white gutter on one side. Where art breaks
    // through a border, white inside the panel would connect to the gutter; short gaps in a border are
    // closed with a wall (cls 3) so the panel stays art. Long gaps (a bubble over the border) stay open.
    const walls = tone ? null : panelWalls(data, cls, w, h);

    if (o.prof) o.prof.mark('2');
    // ---- 2. white components (4-connected)
    const lab = new Int32Array(N);
    const q = new Int32Array(N);
    const wArea = [0], wEdge = [0], wBox = [null];
    let nW = labelWhite(cls, w, h, lab, q, wArea, wEdge, wBox);

    if (o.prof) o.prof.mark('2b');
    // ---- 2b. split white areas at narrow necks: white leaking out of a shirt or bubble through a
    // small gap in the line art must not be swallowed by the gutter
    if (!tone) nW = neckSplit(lab, q, w, h, wArea, wEdge, wBox, nW, minBubble);

    if (o.prof) o.prof.mark('2c');
    // ---- 2c. the page: a white area holding blank bands of printed white from side to side. A panel drawn without
    // a border still ends on a straight line there: white art touching that line (a shirt, a sky, a bubble standing
    // on the edge) is walled off from the page, and is from then on an area of its own that is never a gutter
    const flatMin = Math.max(T, 249), minBlank = Math.max(8, Math.round(w * 0.02));
    const nPage = nW, cWalls = [];
    const wBlank = tone ? null : blankRows(data, lab, w, h, nW, flatMin, minBlank);
    if (wBlank) for (let k = 1; k <= nPage; k++) if (wBlank[k] >= minBlank) nW = carvePaper(cls, lab, q, w, h, k, wArea, wEdge, wBox, nW, cWalls);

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
    const edgeB = tone ? null : new Uint8Array(N);
    const st = compStats(data, cls, lab, w, h, T, nW, softB, edgeB);
    const wSumL = st.wSumL, wSumL2 = st.wSumL2, wBound = st.wBound, wHard = st.wHard, wColEdge = st.wColEdge,
      wEdgeL = st.wEdgeL, wEdgeL2 = st.wEdgeL2, wEdgeS = st.wEdgeS, wSpan = st.wSpan;
    if (o.debug) o.debug.comps = [];

    // candidates: gutters (span the image side to side or top to bottom) and possible bubbles
    const type = new Uint8Array(nW + 1);
    const cand = new Uint8Array(nW + 1);
    let anyCand = false;
    const pend = softB ? new Uint8Array(nW + 1) : null;   // gutters on probation until 4s
    let softPaper = null;
    let anyPend = false;
    for (let k = 1; k <= nW; k++) {
      // printed white (flat, hard-edged) only: protects pale skin, clouds, haze, glare, speed lines
      const mean = wSumL[k] / wArea[k], varL = wSumL2[k] / wArea[k] - mean * mean;
      const flat = wHard[k] >= 0.6 * wBound[k] && (mean >= flatMin || varL <= 2.25); // printed white, or a perfectly uniform tone
      const b = wBox[k];
      const edges = (b[0] <= m) + (b[2] >= w - 1 - m) + (b[1] <= m) + (b[3] >= h - 1 - m);
      if (o.debug && wArea[k] >= minBubble) o.debug.comps.push({ k, area: wArea[k], edges, flat, meanL: +(wSumL[k] / wArea[k]).toFixed(1), std: +Math.sqrt(Math.max(0, wSumL2[k] / wArea[k] - (wSumL[k] / wArea[k]) ** 2)).toFixed(2), hard: +(wHard[k] / Math.max(1, wBound[k])).toFixed(2), sol: +(wArea[k] / Math.max(1, wSpan[k])).toFixed(3), col: +(wColEdge[k] / Math.max(1, wBound[k])).toFixed(3), eL: +(wEdgeL[k] / Math.max(1, wHard[k])).toFixed(1), eLs: +Math.sqrt(Math.max(0, wEdgeL2[k] / Math.max(1, wHard[k]) - (wEdgeL[k] / Math.max(1, wHard[k])) ** 2)).toFixed(1), eS: +(wEdgeS[k] / Math.max(1, wHard[k])).toFixed(1), box: wBox[k] });
      if (wArea[k] < minBubble) continue;
      const sol = wArea[k] / Math.max(1, wSpan[k]);
      if (tone) {
        // made of the flat tone, hard-edged, inside the image: a bubble if it holds real lines of text in its middle
        if (edges < 2 && Math.abs(mean - tone) <= 4 && varL <= 36 && wHard[k] >= 0.6 * wBound[k] && sol >= 0.7 && wArea[k] <= 0.25 * N) { cand[k] = 2; anyCand = true; }
        continue;
      }
      if (!flat) {
        // paper with soft edges: printed white that holds whole blank rows of the strip is the page, whatever fades
        // into it (a panel with a blurred or vignetted border, a figure drawn on the bare page, drop shadows)
        if (k <= nPage && mean >= flatMin && wBlank[k] >= minBlank) { type[k] = T_GUTTER; cand[k] = 1; anyCand = true; (softPaper || (softPaper = [])).push(k); continue; }
        // the page itself (all four image edges, printed white and perfectly uniform) with too many soft edges:
        // a gutter for now, and only if those soft edges turn out to be the drop shadows of bubbles (4s)
        if (pend && edges === 4 && mean >= flatMin && varL <= 2.25) { type[k] = T_GUTTER; cand[k] = 1; pend[k] = 1; anyPend = anyCand = true; continue; }
        // tinted / glowing / soft-edged bubbles: only with a line of text near the middle (checked later)
        if (o.bubbles && edges < 2 && mean >= T + 5 && varL <= 49 && sol >= 0.8 && wArea[k] <= 0.25 * N) { cand[k] = 2; anyCand = true; }
        continue;
      }
      if (edges >= 2) { if (k <= nPage) { type[k] = T_GUTTER; cand[k] = 1; anyCand = true; } }   // (cut off the page by 2c: art)
      // bubble paper is whiter than skin or hair highlights
      // (what 2c cut off the page is a bubble standing on a panel's edge only with real lines of text in its middle)
      else if (o.bubbles && (mean >= Math.max(T, 251) || varL <= 2.25)) { cand[k] = k <= nPage ? 1 : 2; anyCand = true; }
      // paper a shade off white (a scan, a noisy JPEG): a bubble only with real lines of text in its middle, like the tinted ones
      else if (o.bubbles && edges < 2 && mean >= T + 5 && varL <= 49 && sol >= 0.8 && wArea[k] <= 0.25 * N) { cand[k] = 2; anyCand = true; }
    }
    if (!anyCand) return none;
    if (softPaper && !o.noOpen) for (const k of softPaper) wArea[k] -= openPaper(cls, lab, q, w, h, k);   // ---- 2d

    if (o.prof) o.prof.mark('3');
    // ---- 3. text glyphs: small dark blobs touching candidate white areas.
    // Flood fill aborts as soon as a blob grows too big, so large artwork is never walked.
    const fg = findGlyphs(data, cls, lab, q, w, h, cand, nW, tone ? tone + TONE_BAND : 255);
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
      else if (cand[k] === 2) ok = centred && shapeOK && r >= 0.005 && r <= 0.6 && ((!tone && k <= nPage) || tb[4] >= 3);                             // tinted/soft bubble: needs real text lines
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

    if (o.prof) o.prof.mark('4d');
    // ---- 4d. content boxes: where the page ends softly inside the box of a panel, the box keeps its white
    const boxAll = o.panelBox === 'all';
    if (!tone && nGut && o.panelBox !== 'off') {
      const pages = new Uint8Array(nW + 1);
      let any = false, softLen = 0;
      for (let k = 1; k <= nPage; k++) if (type[k] === T_GUTTER && wBlank[k] >= minBlank) { pages[k] = 1; any = true; softLen += st.wBound[k] - st.wHard[k]; }
      // (a box needs soft edge for most of a side: without that much on the whole page there is nothing to look for)
      if (any && (boxAll || softLen >= 0.8 * Math.max(64, Math.round(w * 0.15)))) {
        const boxes = boxCut(data, cls, lab, type, pages, w, h, wArea, wBox, nW, gOuter, minBubble, minBlank, edgeB, gBox, boxAll, o.debug ? (o.debug.boxStats = []) : null);
        // text of the page that ended up inside a box stands on white again: it is not inverted
        if (boxes.length) for (let g2 = 1; g2 <= nG; g2++) {
          const k = gOuter[g2];
          if (!k || type[k] !== T_GUTTER) continue;
          const B = gBox[g2 - 1];
          for (const b of boxes) if (B[0] <= b[2] && B[2] >= b[0] && B[1] <= b[3] && B[3] >= b[1]) { gOuter[g2] = 0; break; }
        }
        if (o.debug) o.debug.boxes = boxes;
      }
    }
    if (o.prof) o.prof.mark('4c');
    // ---- 4c. soft edge: light gray pixels fading into a gutter (white-to-color gradients)
    // are blended toward the dark color instead of leaving a hard cut at the threshold
    const BAND = 70, lo = T - BAND;
    const SOFT_D = Math.min(200, Math.max(32, Math.round(w * 0.08)));
    const soft = nGut ? softEdges(data, cls, lab, type, q, w, h, lo, S, SOFT_D) : null;

    if (o.prof) o.prof.mark('5');
    // ---- 5. write output; untouched pixels keep their exact original value
    // a wall of 2c between the page and a bubble standing on a panel's edge belongs to the bubble: no white seam
    for (const i of cWalls) {
      const x = i % w;
      let l = 0;
      if (x > 0 && lab[i - 1] > 0 && type[lab[i - 1]] === T_BUBBLE) l = lab[i - 1];
      else if (x < w - 1 && lab[i + 1] > 0 && type[lab[i + 1]] === T_BUBBLE) l = lab[i + 1];
      else if (i >= w && lab[i - w] > 0 && type[lab[i - w]] === T_BUBBLE) l = lab[i - w];
      else if (i + w < N && lab[i + w] > 0 && type[lab[i + w]] === T_BUBBLE) l = lab[i + w];
      if (l) { lab[i] = l; cls[i] = 1; }
    }
    if (o.debug) { o.debug.cls = cls; o.debug.nPage = nPage; }
    const glyphsOut = paint(data, cls, lab, type, w, h, o, S, lo, BAND, soft, SOFT_D, nBub ? inBub : null, gOuter, walls);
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
