/* Atlas / DORFIC entropy layer.
   Decorative only: every output is an SVG string used as a CSS image or a text block marked aria-hidden.
   Deterministic: the same page key always produces the same art, so nothing flickers between renders.
   No network, no storage, no DOM reads. app.js still works if this file fails to load. */
(function () {
  'use strict';

  /* ---------- seeded randomness and value noise ---------- */
  const hash = s => { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
  const rng = seed => {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  const lat = (x, y, s) => {
    let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 1274126177);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const sm = t => t * t * (3 - 2 * t);
  const vn = (x, y, s) => {
    const ix = Math.floor(x), iy = Math.floor(y), fx = sm(x - ix), fy = sm(y - iy);
    const a = lat(ix, iy, s), b = lat(ix + 1, iy, s), c = lat(ix, iy + 1, s), d = lat(ix + 1, iy + 1, s);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
  const fbm = (x, y, s) => { let v = 0, a = .5, f = 1; for (let i = 0; i < 4; i++) { v += a * vn(x * f, y * f, s + i * 17); f *= 2.03; a *= .5; } return v; };
  const n1 = v => Math.round(v * 10) / 10;
  const pick = (R, a) => a[Math.floor(R() * a.length) % a.length];

  /* CSS url() for an SVG string: minimal escaping keeps the value small */
  const uri = svg => 'url("data:image/svg+xml,' + svg.replace(/%/g, '%25').replace(/#/g, '%23').replace(/</g, '%3C').replace(/>/g, '%3E').replace(/"/g, "'").replace(/\s*\n\s*/g, ' ') + '")';

  /* ---------- contours: marching squares with edge-keyed chaining ---------- */
  function contours(F, GW, GH, W, H, levels, R, jit) {
    const g = new Float32Array((GW + 1) * (GH + 1));
    let lo = 1e9, hi = -1e9;
    for (let j = 0; j <= GH; j++) for (let i = 0; i <= GW; i++) {
      const v = F(i / GW, j / GH); g[j * (GW + 1) + i] = v; if (v < lo) lo = v; if (v > hi) hi = v;
    }
    const at = (i, j) => g[j * (GW + 1) + i];
    const sx = W / GW, sy = H / GH;
    const out = [];
    for (let k = 0; k < levels; k++) {
      const L = lo + (hi - lo) * (k + .5) / levels;
      const segs = [], byKey = new Map();
      const ptH = (i, j) => { const a = at(i, j), b = at(i + 1, j); return [(i + (L - a) / (b - a)) * sx, j * sy]; };
      const ptV = (i, j) => { const a = at(i, j), b = at(i, j + 1); return [i * sx, (j + (L - a) / (b - a)) * sy]; };
      for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
        const a = at(i, j) >= L, b = at(i + 1, j) >= L, c = at(i + 1, j + 1) >= L, d = at(i, j + 1) >= L;
        const idx = (a ? 8 : 0) | (b ? 4 : 0) | (c ? 2 : 0) | (d ? 1 : 0);
        if (idx === 0 || idx === 15) continue;
        const E = {
          T: ['h' + i + ',' + j, () => ptH(i, j)], B: ['h' + i + ',' + (j + 1), () => ptH(i, j + 1)],
          Lf: ['v' + i + ',' + j, () => ptV(i, j)], Rt: ['v' + (i + 1) + ',' + j, () => ptV(i + 1, j)]
        };
        const center = (at(i, j) + at(i + 1, j) + at(i + 1, j + 1) + at(i, j + 1)) / 4 >= L;
        const table = {
          1: [['Lf', 'B']], 2: [['B', 'Rt']], 3: [['Lf', 'Rt']], 4: [['T', 'Rt']],
          5: center ? [['T', 'Lf'], ['Rt', 'B']] : [['T', 'Rt'], ['Lf', 'B']],
          6: [['T', 'B']], 7: [['T', 'Lf']], 8: [['T', 'Lf']], 9: [['T', 'B']],
          10: center ? [['T', 'Rt'], ['Lf', 'B']] : [['T', 'Lf'], ['Rt', 'B']],
          11: [['T', 'Rt']], 12: [['Lf', 'Rt']], 13: [['Rt', 'B']], 14: [['Lf', 'B']]
        };
        for (const [e1, e2] of table[idx]) {
          const s = { k1: E[e1][0], k2: E[e2][0], p1: E[e1][1](), p2: E[e2][1](), used: false };
          segs.push(s);
          for (const k of [s.k1, s.k2]) { if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(s); }
        }
      }
      const next = (key, from) => (byKey.get(key) || []).find(s => !s.used && s !== from);
      for (const s0 of segs) {
        if (s0.used) continue;
        s0.used = true;
        const pts = [s0.p1, s0.p2];
        let key = s0.k2, cur = s0, nx;
        while ((nx = next(key, cur))) { nx.used = true; if (nx.k1 === key) { pts.push(nx.p2); key = nx.k2; } else { pts.push(nx.p1); key = nx.k1; } cur = nx; }
        key = s0.k1; cur = s0;
        while ((nx = next(key, cur))) { nx.used = true; if (nx.k1 === key) { pts.unshift(nx.p2); key = nx.k2; } else { pts.unshift(nx.p1); key = nx.k1; } cur = nx; }
        if (pts.length < 4) continue;
        out.push({ k, pts: pts.map(p => [p[0] + (R() - .5) * jit, p[1] + (R() - .5) * jit]) });
      }
    }
    return out;
  }
  /* quadratic midpoint smoothing keeps the path string short */
  const smooth = pts => {
    let d = 'M' + n1(pts[0][0]) + ' ' + n1(pts[0][1]);
    for (let i = 1; i < pts.length - 1; i++) {
      const m = [(pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2];
      d += 'Q' + n1(pts[i][0]) + ' ' + n1(pts[i][1]) + ' ' + n1(m[0]) + ' ' + n1(m[1]);
    }
    const l = pts[pts.length - 1];
    return d + 'L' + n1(l[0]) + ' ' + n1(l[1]);
  };

  function terrainField(seed) {
    const R = rng(seed ^ 0x9e3779b9);
    const peaks = [[.62 + R() * .1, .5 + R() * .08, .3, 1], [.2 + R() * .1, .7 + R() * .08, .2, .65], [.9, .86, .22, .8], [.42 + R() * .1, .98, .18, .5]];
    const ox = R() * 90, oy = R() * 90;
    return (u, v) => {
      const wx = fbm(u * 2.2 + ox, v * 2.2 + oy, seed) * .9, wy = fbm(u * 2.2 + oy, v * 2.2 + ox, seed + 9) * .9;
      let h = .62 * fbm(u * 3.1 + wx, v * 3.1 + wy, seed + 3);
      for (const [px, py, r, a] of peaks) { const d = ((u - px) ** 2 + ((v - py) * .85) ** 2) / (r * r); h += a * Math.exp(-d) * .9; }
      return h;
    };
  }

  /* hand-drawn closed wobble with an overshoot, like a pen circling something */
  function scribbleCircle(R, cx, cy, rx, ry) {
    const pts = [], turns = 1.12, n = 26, a0 = R() * 6.28;
    for (let i = 0; i <= n; i++) {
      const t = a0 + (i / n) * turns * 6.283, w = 1 + (R() - .5) * .1 + (i / n) * .06;
      pts.push([cx + Math.cos(t) * rx * w, cy + Math.sin(t) * ry * w]);
    }
    return smooth(pts);
  }

  /* ---------- hero: ink layer (takes the theme ink colour via mask) ---------- */
  const W = 1200, H = 860;
  function heroInk(key) {
    const seed = hash(key), R = rng(seed);
    const F = terrainField(seed);
    const cs = contours(F, 100, 72, W, H, 16, R, .9);
    let thin = '', idx = '';
    for (const c of cs) { const d = smooth(c.pts); if (c.k % 4 === 0) idx += d; else thin += d; }
    /* index-contour elevation labels: texture, not data */
    let labels = '';
    for (const c of cs.filter(c => c.k % 4 === 0 && c.pts.length > 30).slice(0, 14)) {
      const p = c.pts[Math.floor(c.pts.length * (.25 + R() * .5))];
      labels += `<text x='${n1(p[0])}' y='${n1(p[1])}' transform='rotate(${Math.round((R() - .5) * 50)} ${n1(p[0])} ${n1(p[1])})'>${1000 + c.k * 40 + Math.floor(R() * 30)}</text>`;
    }
    /* polar grid behind the planet */
    let polar = '';
    for (const r of [96, 132, 168, 204]) polar += `<circle cx='930' cy='235' r='${r}'/>`;
    let rad = '';
    for (let a = 0; a < 360; a += 15) { const t = a * Math.PI / 180; rad += `M${n1(930 + Math.cos(t) * 100)} ${n1(235 + Math.sin(t) * 100)}L${n1(930 + Math.cos(t) * 210)} ${n1(235 + Math.sin(t) * 210)}`; }
    /* margin ruler along the bottom and right edges of the artwork */
    let ruler = '';
    for (let x = 0; x <= W; x += 10) ruler += `M${x} 0v${x % 100 === 0 ? 14 : x % 50 === 0 ? 9 : 5}`;
    const mark = `${scribbleCircle(R, 745, 395, 62, 46)}`;
    const arrow = `M560 300q-60 10-95 60m0 0l22-3m-22 3l6-21`;
    const cross = `M215 330l26 26m0-26l-26 26`;
    return `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${W} ${H}' fill='none' stroke='#17120f' stroke-linecap='round' stroke-linejoin='round'>`
      + `<path d='${thin}' stroke-width='1.1' opacity='.55'/>`
      + `<path d='${idx}' stroke-width='2.1' opacity='.92'/>`
      + `<g stroke-width='.8' opacity='.5'>${polar}<path d='${rad}'/></g>`
      + `<g fill='#17120f' stroke='none' font-family='ui-monospace,Menlo,Consolas,monospace' font-size='9' opacity='.8'>${labels}</g>`
      + `<path d='${mark}' stroke-width='2.4' opacity='.9'/><path d='${arrow}' stroke-width='2.2' opacity='.9'/><path d='${cross}' stroke-width='2.6' opacity='.9'/>`
      + `<g transform='translate(0 ${H - 14})' stroke-width='1' opacity='.55'><path d='${ruler}'/></g>`
      + `</svg>`;
  }

  /* ---------- hero: object layer (baked colours, theme independent) ---------- */
  const PAPER = '#ece6db', INK = '#17120f', CY = '#18d4e8', PINK = '#ff4fa3', YOLK = '#ffd21f', ACID = '#b7ff1a', RUST = '#7a2a0c';

  function ridge(R, base, amp, s, step, x0, x1) {
    const pts = [], ss = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
    for (let x = x0 - 120; x <= x1 + 120; x += step) {
      const c = 1 - Math.abs(2 * vn(x / 170, base / 90, s) - 1);      /* creased: gives rock-like peaks */
      const y = base - amp * (c * 1.1 + fbm(x / 60, base / 50, s + 5) * .5) + (R() - .5) * 3;
      const k = ss(x0 - 120, x0 + 90, x) * (1 - ss(x1 - 90, x1 + 120, x));
      pts.push([x, H + 30 - (H + 30 - y) * k]);
    }
    return pts;
  }
  /* hand-drawn conifer and faceted boulder */
  function conifer(R, x, y, h) {
    const w = h * .34, j = () => (R() - .5) * 2.2;
    const p = [[x, y - h], [x - w, y - h * .56], [x - w * .5, y - h * .56], [x - w * 1.25, y - h * .16], [x - w * .15, y - h * .16], [x - w * .15, y], [x + w * .15, y], [x + w * .15, y - h * .16], [x + w * 1.25, y - h * .16], [x + w * .5, y - h * .56], [x + w, y - h * .56]];
    return `<path d='M${p.map(q => n1(q[0] + j()) + ' ' + n1(q[1] + j())).join('L')}Z' fill='#ff8a3d' stroke='${INK}' stroke-width='2' stroke-linejoin='round'/>`;
  }
  function boulder(R, x, y, w) {
    const h = w * (.55 + R() * .2), p = [[x, y], [x + w * .05, y - h * .6], [x + w * .3, y - h], [x + w * .7, y - h * .9], [x + w, y - h * .35], [x + w * .95, y]];
    const d = 'M' + p.map(q => n1(q[0] + (R() - .5) * 3) + ' ' + n1(q[1] + (R() - .5) * 3)).join('L') + 'Z';
    return `<path d='${d}' fill='#ece6db' stroke='${INK}' stroke-width='2.2' stroke-linejoin='round'/><path d='M${n1(x + w * .3)} ${n1(y - h)}L${n1(x + w * .42)} ${n1(y - h * .45)}L${n1(x + w * .8)} ${n1(y - h * .4)}M${n1(x + w * .42)} ${n1(y - h * .45)}L${n1(x + w * .35)} ${n1(y)}' fill='none' stroke='${INK}' stroke-width='1.4'/><path d='M${n1(x + w * .08)} ${n1(y - 5)}l${n1(w * .25)} ${n1(-3)}m${n1(w * .1)} ${n1(-9)}l${n1(w * .2)} ${n1(-2)}' stroke='${INK}' stroke-width='1' opacity='.7' fill='none'/>`;
  }
  const poly = pts => 'M' + pts.map(p => n1(p[0]) + ' ' + n1(p[1])).join('L');

  function sheetGrid(R, x, y, w, h, cols, rows, hdr) {
    const cw = w / cols, rh = h / rows;
    const cells = ['0x3F', '12.4', 'A-07', '88', 'K4', '+.02', '7/12', 'B2', '0.91', 'R-3', '44', 'C9'];
    let s = `<rect x='${x}' y='${y}' width='${w}' height='${h}' fill='${PAPER}' stroke='${INK}' stroke-width='2'/>`;
    if (hdr) s += `<rect x='${x}' y='${y}' width='${w}' height='${n1(rh)}' fill='${INK}'/>`;
    let g = '';
    for (let c = 1; c < cols; c++) g += `M${n1(x + c * cw)} ${y}v${h}`;
    for (let r = 1; r < rows; r++) g += `M${x} ${n1(y + r * rh)}h${w}`;
    s += `<path d='${g}' stroke='${INK}' stroke-width='.8' opacity='.7'/>`;
    let t = '';
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (R() > .18) t += `<text x='${n1(x + c * cw + 4)}' y='${n1(y + r * rh + rh * .68)}' ${r === 0 && hdr ? "fill='#fff'" : ''}>${pick(R, cells)}</text>`;
    return s + `<g font-family='ui-monospace,Menlo,Consolas,monospace' font-size='8' fill='${INK}'>${t}</g>`;
  }

  function tornEdge(R, x1, y1, x2, y2, depth) {
    const n = 34; let d = '';
    for (let i = 0; i <= n; i++) {
      const t = i / n, nx = -(y2 - y1), ny = x2 - x1, l = Math.hypot(nx, ny) || 1;
      const o = (R() - .35) * depth;
      d += (i ? 'L' : 'M') + n1(x1 + (x2 - x1) * t + nx / l * o) + ' ' + n1(y1 + (y2 - y1) * t + ny / l * o);
    }
    return d;
  }

  function machine(R, cx, cy, r) {
    let s = `<circle cx='${cx}' cy='${cy}' r='${r}' fill='${PAPER}' stroke='${INK}' stroke-width='3.4'/>`
      + `<circle cx='${cx}' cy='${cy}' r='${n1(r * .86)}' fill='none' stroke='${INK}' stroke-width='1.6'/>`
      + `<circle cx='${cx}' cy='${cy}' r='${n1(r * .6)}' fill='none' stroke='${INK}' stroke-width='1' stroke-dasharray='3 5'/>`;
    let tk = '';
    for (let a = 0; a < 360; a += 3) { if (R() < .22) continue; const t = a * Math.PI / 180, r0 = r * .64, r1 = r0 + pick(R, [6, 6, 10, 16]); tk += `M${n1(cx + Math.cos(t) * r0)} ${n1(cy + Math.sin(t) * r0)}L${n1(cx + Math.cos(t) * r1)} ${n1(cy + Math.sin(t) * r1)}`; }
    s += `<path d='${tk}' stroke='${INK}' stroke-width='1' fill='none' opacity='.8'/>`;
    let sp = '';
    for (let i = 0; i < 5; i++) { const a = i * 1.2566 + (R() - .5) * .5, w = .05 + R() * .05; sp += `M${n1(cx + Math.cos(a - w) * r * .16)} ${n1(cy + Math.sin(a - w) * r * .16)}L${n1(cx + Math.cos(a) * r * .58)} ${n1(cy + Math.sin(a) * r * .58)}L${n1(cx + Math.cos(a + w) * r * .16)} ${n1(cy + Math.sin(a + w) * r * .16)}Z`; }
    s += `<path d='${sp}' fill='#d8d1c4' stroke='${INK}' stroke-width='1.6'/>`
      + `<circle cx='${cx}' cy='${cy}' r='${n1(r * .17)}' fill='${INK}'/><path d='M${cx - 14} ${cy - 3}l28 8' stroke='#fff' stroke-width='3'/>`;
    /* bolts at irregular angles, some missing, some rusting */
    let a = R() * 6.28, bolts = '', rust = '';
    const nb = 11;
    for (let i = 0; i < nb; i++) {
      a += 6.283 / nb + (R() - .5) * .38;
      const br = 7 + R() * 5, bx = cx + Math.cos(a) * r * .93, by = cy + Math.sin(a) * r * .93, rot = Math.round(R() * 180);
      if (R() < .16) bolts += `<circle cx='${n1(bx)}' cy='${n1(by)}' r='${n1(br * .7)}' fill='${INK}' opacity='.85'/>`;
      else {
        bolts += `<g transform='rotate(${rot} ${n1(bx)} ${n1(by)})'><circle cx='${n1(bx)}' cy='${n1(by)}' r='${n1(br)}' fill='#cfc8bc' stroke='${INK}' stroke-width='2'/><path d='M${n1(bx - br * .7)} ${n1(by)}h${n1(br * 1.4)}' stroke='${INK}' stroke-width='2'/></g>`;
        if (R() < .4) rust += `<path d='M${n1(bx - 3)} ${n1(by + br * .6)}q${n1((R() - .5) * 8)} ${n1(14 + R() * 26)} ${n1((R() - .5) * 6 + 3)} ${n1(30 + R() * 50)}l3 -1q-2 -${n1(20 + R() * 20)} 1 -${n1(30 + R() * 40)}z' fill='url(#rust)'/>`;
      }
    }
    s += bolts + rust;
    /* scratches and a rust bloom on the plate */
    let sc = '';
    for (let i = 0; i < 9; i++) { const t = R() * 6.28, d0 = R() * r * .8, x0 = cx + Math.cos(t) * d0, y0 = cy + Math.sin(t) * d0, l = 20 + R() * 70, q = R() * 6.28; sc += `M${n1(x0)} ${n1(y0)}l${n1(Math.cos(q) * l)} ${n1(Math.sin(q) * l)}`; }
    s += `<path d='${sc}' stroke='#fff' stroke-width='1.2' opacity='.9' fill='none'/><path d='${sc}' transform='translate(1.2 1.4)' stroke='${INK}' stroke-width='.7' opacity='.35' fill='none'/>`;
    s += `<circle cx='${n1(cx + r * .45)}' cy='${n1(cy + r * .5)}' r='${n1(r * .34)}' fill='url(#bloom)'/>`;
    /* stamped lettering on the rim */
    s += `<path id='rim' d='M${n1(cx - r * .77)} ${cy}a${n1(r * .77)} ${n1(r * .77)} 0 1 1 ${n1(r * 1.54)} 0a${n1(r * .77)} ${n1(r * .77)} 0 1 1 ${n1(-r * 1.54)} 0' fill='none'/>`
      + `<text font-family='ui-monospace,Menlo,Consolas,monospace' font-size='10' letter-spacing='3' fill='${INK}'><textPath href='#rim'>DRF-06 / KEEP CLEAR / 4X M6 / REV C / 0x3F7A / TORQUE 4.5 / DO NOT SCALE / PLATE 07 / SEE SHT 3/7 /</textPath></text>`;
    return s;
  }

  function splash(R, cx, cy, size, col) {
    const pts = [];
    for (let i = 0; i < 28; i++) { const t = i / 28 * 6.283, rr = size * (.62 + R() * .5 + (i % 7 === 0 ? .55 : 0)); pts.push([cx + Math.cos(t) * rr, cy + Math.sin(t) * rr * .8]); }
    pts.push(pts[0]); pts.push(pts[1]);
    let d = `<path d='${smooth(pts)}Z' fill='${col}'/>`;
    for (let i = 0; i < 16; i++) { const t = -.6 + R() * 1.2, dist = size * (1.5 + R() * 3.2); d += `<circle cx='${n1(cx + Math.cos(t) * dist)}' cy='${n1(cy + Math.sin(t) * dist * .8 - R() * 16)}' r='${n1(Math.max(1.4, size * (.2 - dist / size * .035) * R() + 1.5))}' fill='${col}'/>`; }
    return d;
  }

  function heroObjects(key) {
    const seed = hash(key), R = rng(seed + 101);
    const back = ridge(R, 705, 64, seed, 14, 280, W - 30), front = ridge(R, 772, 74, seed + 3, 12, 500, W - 10);
    const backP = poly(back) + `L${W + 20} ${H}L-20 ${H}Z`, frontP = poly(front) + `L${W + 20} ${H}L-20 ${H}Z`;
    const defs = `<defs>`
      + `<linearGradient id='rust' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='${RUST}' stop-opacity='.85'/><stop offset='1' stop-color='${RUST}' stop-opacity='0'/></linearGradient>`
      + `<radialGradient id='bloom'><stop offset='0' stop-color='#a8460f' stop-opacity='.5'/><stop offset='1' stop-color='#a8460f' stop-opacity='0'/></radialGradient>`
      + `<radialGradient id='lit' cx='.68' cy='.3' r='.85'><stop offset='0' stop-color='#000'/><stop offset='.55' stop-color='#444'/><stop offset='1' stop-color='#fff'/></radialGradient>`
      + `<mask id='shade'><circle cx='930' cy='235' r='80' fill='url(#lit)'/></mask>`
      + `<pattern id='dots' width='7' height='7' patternUnits='userSpaceOnUse' patternTransform='rotate(28)'><circle cx='3.5' cy='3.5' r='1.6' fill='${INK}'/></pattern>`
      + `<pattern id='hatch' width='9' height='9' patternUnits='userSpaceOnUse' patternTransform='rotate(52)'><path d='M0 0v9' stroke='${INK}' stroke-width='1.6'/></pattern>`
      + `<pattern id='iso' width='22' height='22' patternUnits='userSpaceOnUse'><path d='M0 0h22M0 0v22' stroke='${INK}' stroke-width='.6' opacity='.7'/></pattern>`
      + `<clipPath id='fclip'><path d='${frontP}'/></clipPath>`
      + `</defs>`;

    /* back ridge */
    let s = `<path d='${backP}' fill='#ff6a1f' stroke='${INK}' stroke-width='2.2'/>`;
    /* spruce on the back ridge */
    for (let i = 0; i < 11; i++) { const px = 360 + R() * 700, c = back.reduce((m, q) => Math.abs(q[0] - px) < Math.abs(m[0] - px) ? q : m); if (c[1] < H - 40) s += conifer(R, c[0], c[1] + 4, 30 + R() * 34); }

    /* torn blueprint sheet, tilted, behind the spreadsheet */
    const tear = tornEdge(R, 700, 650, 700, 480, 14);
    s += `<g transform='rotate(-9 840 560)'>`
      + `<path d='M700 480H1000V650H700${tear.replace(/^M[^L]*/, '')}Z' fill='${PAPER}' stroke='${INK}' stroke-width='2'/>`
      + `<rect x='712' y='488' width='280' height='154' fill='url(#iso)'/>`
      + `<path d='M730 612a38 38 0 1 1 76 0z' fill='none' stroke='${INK}' stroke-width='1.6'/><path d='M730 612h76M768 612v-38' stroke='${INK}' stroke-width='1.2'/>`
      + `<path d='M840 520h110M840 536h80M840 552h96' stroke='${INK}' stroke-width='3' opacity='.8'/>`
      + `<path d='${tear}' transform='translate(4 0)' fill='none' stroke='#fff' stroke-width='2' opacity='.95'/>`
      + `<path d='M930 474l46 -2l8 26l-44 4z' fill='#f2d9a0' opacity='.78'/>`
      + `</g>`;

    /* machine plate, half buried by the front ridge */
    s += machine(R, 455, 585, 188);

    /* isometric spreadsheet overlapping the plate and the blueprint */
    s += `<g transform='matrix(.866 .5 -.866 .5 740 395)'>`
      + sheetGrid(R, 0, 0, 230, 150, 8, 6, true)
      + `</g>`;

    /* contact sheet: icon grid, cropped by the artwork edge */
    let ic = '';
    for (let r = 0; r < 4; r++) for (let c = 0; c < 6; c++) {
      const x = 958 + c * 38, y = 566 + r * 38, k = Math.floor(R() * 6);
      const glyph = [`<rect x='${x + 9}' y='${y + 9}' width='18' height='18' fill='none' stroke='${INK}' stroke-width='2'/>`,
        `<rect x='${x + 9}' y='${y + 9}' width='18' height='18' fill='${INK}'/>`,
        `<circle cx='${x + 18}' cy='${y + 18}' r='9' fill='none' stroke='${INK}' stroke-width='2'/>`,
        `<path d='M${x + 9} ${y + 27}l9-18l9 18z' fill='${R() < .3 ? CY : 'none'}' stroke='${INK}' stroke-width='2'/>`,
        `<path d='M${x + 9} ${y + 9}l18 18m0-18l-18 18' stroke='${INK}' stroke-width='2'/>`,
        `<path d='M${x + 18} ${y + 9}a9 9 0 0 1 0 18z' fill='${INK}'/><circle cx='${x + 18}' cy='${y + 18}' r='9' fill='none' stroke='${INK}' stroke-width='2'/>`][k];
      ic += `<rect x='${x}' y='${y}' width='36' height='36' fill='none' stroke='${INK}' stroke-width='.6' opacity='.5'/>` + glyph;
    }
    s += `<g transform='rotate(4 1070 650)'><rect x='950' y='558' width='244' height='160' fill='${PAPER}' stroke='${INK}' stroke-width='2'/>${ic}</g>`;

    /* planet: cyan fill misregistered against its ink outline */
    s += `<g fill='none' stroke='${INK}'><path d='M760 255a170 34 -20 0 1 340 -60' stroke-width='2.4'/><path d='M772 262a158 28 -20 0 1 316 -56' stroke-width='1' stroke-dasharray='2 5'/></g>`
      + `<circle cx='935' cy='231' r='80' fill='${CY}'/>`
      + `<circle cx='930' cy='235' r='80' fill='url(#dots)' mask='url(#shade)'/>`
      + `<circle cx='930' cy='235' r='80' fill='none' stroke='${INK}' stroke-width='2.6'/>`
      + `<g fill='none' stroke='${INK}'><path d='M760 255a170 34 -20 0 0 340 -60' stroke-width='2.6' fill='none'/><path d='M772 262a158 28 -20 0 0 316 -56' stroke-width='1' stroke-dasharray='2 5'/></g>`;

    /* yellow disc, flat and slightly off its outline */
    s += `<circle cx='1070' cy='148' r='32' fill='${YOLK}'/><circle cx='1065' cy='152' r='32' fill='none' stroke='${INK}' stroke-width='2' stroke-dasharray='5 4'/>`;

    /* pink sphere with halftone terminator */
    s += `<circle cx='215' cy='640' r='54' fill='${PINK}'/><circle cx='211' cy='644' r='54' fill='none' stroke='${INK}' stroke-width='2.4'/>`
      + `<ellipse cx='198' cy='622' rx='15' ry='9' fill='#fff' opacity='.85' transform='rotate(-32 198 622)'/>`
      + `<path d='M170 672a54 54 0 0 0 84-20' fill='none' stroke='${INK}' stroke-width='5' stroke-dasharray='1 6'/>`;

    /* front ridge with strata hatching, then the acid splash on top */
    s += `<path d='${frontP}' fill='#ff4d00' stroke='${INK}' stroke-width='2.8'/>`
      + `<g clip-path='url(#fclip)'><rect x='0' y='700' width='${W}' height='200' fill='url(#hatch)' opacity='.38'/></g>`
      + [[560, 14, 70], [660, 22, 46], [1010, 8, 58], [1100, 12, 40]].map(([bx, , bw]) => { const c = front.reduce((m, q) => Math.abs(q[0] - bx) < Math.abs(m[0] - bx) ? q : m); return c[1] < H - 40 ? boulder(R, c[0], c[1] + 8, bw) : ''; }).join('')
      + splash(R, 880, 742, 22, ACID)
      + `<g transform='translate(0 -2)'><path d='M0 ${H - 40}h${W}' stroke='${INK}' stroke-width='0'/></g>`;

    return `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${W} ${H}'>${defs}${s}</svg>`;
  }

  /* ---------- tiles: grain, scratches, icon grid, rail sketch ---------- */
  function grainTile() {
    return uri(`<svg xmlns='http://www.w3.org/2000/svg' width='220' height='220'>`
      + `<filter id='n' x='0' y='0' width='100%' height='100%'><feTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' seed='11' stitchTiles='stitch'/>`
      + `<feColorMatrix values='0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  1.3 0 0 0 -.5'/></filter>`
      + `<filter id='w' x='0' y='0' width='100%' height='100%'><feTurbulence type='fractalNoise' baseFrequency='.7' numOctaves='1' seed='4' stitchTiles='stitch'/>`
      + `<feColorMatrix values='0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 3.2 0 0 -2.35'/></filter>`
      + `<rect width='220' height='220' filter='url(#n)' opacity='.22'/><rect width='220' height='220' filter='url(#w)' opacity='.2'/></svg>`);
  }
  function scratchTile(seed, w, h, n) {
    const R = rng(seed);
    let lt = '', dk = '', chips = '';
    for (let i = 0; i < n; i++) {
      const x = R() * w, y = R() * h, a = (R() < .6 ? -.5 + R() * .35 : R() * 6.283), l = 24 + R() * R() * 240;
      const d = `M${n1(x)} ${n1(y)}l${n1(Math.cos(a) * l)} ${n1(Math.sin(a) * l)}`;
      if (i % 3) lt += d; else dk += d;
    }
    for (let i = 0; i < Math.round(n / 3); i++) { const x = R() * w, y = R() * h, s = 1.2 + R() * 3; chips += `M${n1(x)} ${n1(y)}l${n1(s * 1.6)} ${n1(-s * .4)}l${n1(s * .3)} ${n1(s)}l${n1(-s * 1.2)} ${n1(s * .4)}z`; }
    return uri(`<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}' fill='none' stroke-linecap='round'>`
      + `<path d='${lt}' stroke='#fff' stroke-width='.7' opacity='.55'/><path d='${dk}' stroke='${INK}' stroke-width='.6' opacity='.28'/>`
      + `<path d='${chips}' fill='${INK}' stroke='none' opacity='.35'/></svg>`);
  }
  function splatTile(seed, w, h) {
    const R = rng(seed);
    return uri(`<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}'>`
      + `<g opacity='.8'>${splash(R, w * .3, h * .55, Math.min(w, h) * .11, '#fff4e6')}</g>`
      + `<g opacity='.75'>${splash(R, w * .74, h * .3, Math.min(w, h) * .05, '#ffb27a')}</g></svg>`);
  }
  function iconGridTile(seed) {
    const R = rng(seed);
    let s = '';
    for (let r = 0; r < 3; r++) for (let c = 0; c < 28; c++) {
      const x = c * 10 + 5, y = r * 10 + 5, k = Math.floor(R() * 7);
      s += [`<rect x='${x - 2.5}' y='${y - 2.5}' width='5' height='5'/>`, `<rect x='${x - 2.5}' y='${y - 2.5}' width='5' height='5' fill='#17120f'/>`, `<circle cx='${x}' cy='${y}' r='2.6'/>`,
        `<circle cx='${x}' cy='${y}' r='2.6' fill='#17120f'/>`, `<path d='M${x - 2.6} ${y + 2.4}l2.6-5l2.6 5z'/>`, `<path d='M${x - 2.4} ${y - 2.4}l4.8 4.8m0-4.8l-4.8 4.8'/>`, `<path d='M${x - 2.6} ${y}h5.2'/>`][k];
    }
    return uri(`<svg xmlns='http://www.w3.org/2000/svg' width='280' height='30' fill='none' stroke='#17120f' stroke-width='.8'>${s}</svg>`);
  }
  function railArt(seed) {
    const R = rng(seed), w = 192, h = 250;
    const F = terrainField(seed + 5);
    const cs = contours(F, 48, 60, w, h, 11, R, 1.4);
    let d = '';
    for (const c of cs) d += smooth(c.pts);
    const cx = 128, cy = 172, r = 46;
    let bolts = '', a = R() * 6.28;
    for (let i = 0; i < 8; i++) { a += .785 + (R() - .5) * .35; bolts += `<circle cx='${n1(cx + Math.cos(a) * r * .86)}' cy='${n1(cy + Math.sin(a) * r * .86)}' r='${n1(2 + R() * 1.8)}'/>`; }
    let tx = '';
    for (let i = 0; i < 6; i++) tx += `<text x='6' y='${14 + i * 7}'>${hex(R, 4)} ${hex(R, 4)} ${pick(R, ['DRF-06', 'REV C', 'SHT 07', 'GRID 160', 'LOT 4417'])} ${hex(R, 3)}</text>`;
    return uri(`<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}' fill='none' stroke='#17120f' stroke-linecap='round'>`
      + `<path d='${d}' stroke-width='.9' opacity='.5'/>`
      + `<g stroke-width='1.4' opacity='.7'><circle cx='${cx}' cy='${cy}' r='${r}'/><circle cx='${cx}' cy='${cy}' r='${r * .62}' stroke-dasharray='2 4'/>${bolts}</g>`
      + `<g fill='#17120f' stroke='none' font-family='ui-monospace,Menlo,Consolas,monospace' font-size='5.5' opacity='.6'>${tx}</g></svg>`);
  }

  /* ---------- margin micro-text: illegible on purpose, never real data ---------- */
  const hex = (R, n) => { let s = ''; for (let i = 0; i < n; i++) s += '0123456789ABCDEF'[Math.floor(R() * 16)]; return s; };
  const WORDS = ['DRF-06', 'BAY A', 'REV C', 'TOL +/-0.02', 'KEEP CLEAR', 'SEE SHT 3/7', 'FIG 12', 'M6 X 4', 'TORQUE 4.5', 'LOT 4417-C', 'ISSUE 2', 'DO NOT SCALE', 'DATUM B', 'SCALE 1:2', 'ASSY 22', 'CAL 0.9981', 'BLEED 3MM', 'PASS 2/3', 'PLATE 07'];
  function microLine(R, len) {
    let s = '';
    while (s.length < len) s += (R() < .42 ? '0x' + hex(R, 4) : R() < .5 ? pick(R, WORDS) : (R() * 99).toFixed(R() < .5 ? 1 : 2)) + '  ';
    return s.slice(0, len);
  }
  function margins(key) {
    const R = rng(hash(key) + 7);
    const col = (n, len) => Array.from({ length: n }, () => microLine(R, len)).join('\n');
    const blocks = Array.from({ length: 4 }, () => `<pre>${col(3, 30)}</pre>`).join('');
    return `<div class="margin-notes" aria-hidden="true"><pre class="mn-l">${col(3, 120)}</pre><pre class="mn-r">${col(3, 120)}</pre><div class="mn-b">${blocks}<i></i></div></div>`;
  }

  /* ---------- public API ---------- */
  const cache = new Map();
  function heroFor(key) {
    if (!cache.has(key)) {
      const ink = heroInk(key);
      cache.set(key, { ink: uri(ink), inkD: uri(ink.replace(/#17120f/g, '#ffffff')), obj: uri(heroObjects(key)) });
      if (cache.size > 24) cache.delete(cache.keys().next().value);
    }
    return cache.get(key);
  }
  function boot() {
    const s = document.documentElement.style;
    s.setProperty('--grain', grainTile());
    s.setProperty('--scratch-a', scratchTile(31, 640, 420, 46));
    s.setProperty('--scratch-b', scratchTile(77, 470, 530, 38));
    s.setProperty('--icongrid', iconGridTile(5));
    s.setProperty('--splat', splatTile(23, 420, 220));
    document.documentElement.classList.add('fx');
    s.setProperty('--rail-art', railArt(19));
  }
  let pending = 0;
  function apply(key) {
    const el = document.getElementById('content');
    if (!el) return;
    const h = heroFor(key);
    el.style.setProperty('--hero-ink', h.ink);
    el.style.setProperty('--hero-ink-d', h.inkD);
    el.style.setProperty('--hero-obj', h.obj);
    el.classList.add('hero-on');
  }
  /* First paint never waits for the artwork: cached art lands at once, new art is built when the thread is idle. */
  function paint(key) {
    key = String(key || 'home');
    if (cache.has(key)) return apply(key);
    clearTimeout(pending);
    const run = () => apply(key);
    if (globalThis.requestIdleCallback) globalThis.requestIdleCallback(run, { timeout: 600 });
    else pending = setTimeout(run, 30);
  }
  const api = { uri, boot, paint, margins, heroInk, heroObjects, railArt, grainTile, scratchTile, iconGridTile };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else globalThis.Entropy = api;
})();
