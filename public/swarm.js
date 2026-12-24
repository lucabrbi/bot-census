// Draws the map: every action is a dot, dots pack into one disc per actor, discs gather by platform.
const GOLDEN = Math.PI * (3 - Math.sqrt(5));
const MAX = 150_000;
const UNIT = new Float32Array(MAX * 2); // Sunflower layout: slot k sits at radius sqrt(k).
for (let k = 0; k < MAX; k++) {
  const r = Math.sqrt(k + 0.5);
  UNIT[k * 2] = r * Math.cos(k * GOLDEN);
  UNIT[k * 2 + 1] = r * Math.sin(k * GOLDEN);
}
const FLIGHT = 1100;
const ANON = { suspect: 'Suspected', human: 'Probably people', unknown: 'Unknown' };
const still = matchMedia('(prefers-reduced-motion: reduce)');

const VERT = `attribute vec3 p; attribute vec4 c; uniform vec2 s; varying vec4 v;
void main(){ gl_Position=vec4(p.x/s.x*2.-1., 1.-p.y/s.y*2., 0., 1.); gl_PointSize=p.z; v=c; }`;
const FRAG = `precision mediump float; varying vec4 v;
void main(){ float d=length(gl_PointCoord-.5); float a=v.a*(1.-smoothstep(.36,.5,d)); gl_FragColor=vec4(v.rgb*a,a); }`;

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

export class Swarm {
  constructor(stage, dots, marks, titles, hives) {
    Object.assign(this, { stage, dots, marks, titles });
    this.hives = hives.map((h) => {
      const el = document.createElement('div');
      el.className = 'hive';
      el.append(document.createElement('b'), document.createElement('span'));
      el.firstChild.textContent = h.title;
      titles.append(el);
      return { ...h, el, discs: [], x: 0, y: 0, R: 0, top: 0, cx: 0, cy: 0, tw: 180 };
    });
    this.byId = new Map(this.hives.map((h) => [h.id, h]));
    this.discs = new Map();
    this.scale = 0;
    this.showRest = true;
    this.hover = this.selected = null;
    this.ctx = marks.getContext('2d');
    this.setup();
    dots.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.gl = null; });
    dots.addEventListener('webglcontextrestored', () => this.setup());
    new ResizeObserver(() => this.resize()).observe(stage);
    this.resize();
    this.readTheme();
    requestAnimationFrame((t) => this.frame(t));
  }

  setup() {
    const gl = this.gl = this.dots.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false });
    if (!gl) return;
    const prog = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(prog, s);
    }
    gl.linkProgram(prog); gl.useProgram(prog);
    this.uSize = gl.getUniformLocation(prog, 's');
    this.data = new Float32Array(MAX * 7);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
    for (const [name, n, off] of [['p', 3, 0], ['c', 4, 12]]) {
      const loc = gl.getAttribLocation(prog, name);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, n, gl.FLOAT, false, 28, off);
    }
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  readTheme() {
    const css = getComputedStyle(document.documentElement);
    const v = (n) => css.getPropertyValue(n).trim();
    this.colors = Object.fromEntries(['agent', 'bot', 'suspect', 'human', 'unknown'].map((k) => [k, rgb(v(`--${k}`))]));
    this.ink = v('--ink'); this.ground = v('--ground');
    this.flash = rgb(this.ink);
    this.font = getComputedStyle(document.body).fontFamily;
  }

  resize() {
    this.w = this.stage.clientWidth; this.h = this.stage.clientHeight;
    this.dpr = Math.min(devicePixelRatio || 1, 2);
    for (const c of [this.dots, this.marks]) { c.width = this.w * this.dpr; c.height = this.h * this.dpr; }
    this.measure();
    for (const h of this.hives) if (!h.placed) [h.x, h.y] = this.anchor(h);
  }

  // Text sizes the layout has to steer around. They change as the counts do.
  measure() {
    const head = this.stage.querySelector('header');
    this.headW = head.offsetLeft + head.offsetWidth; this.headH = head.offsetTop + head.offsetHeight;
    this.foot = this.stage.querySelector('#legend').offsetHeight + 34;
    for (const h of this.hives) h.tw = h.el.offsetWidth || h.tw;
  }

  anchor(h) {
    const a = this.w < 640 ? h.narrow : this.w < 950 ? h.mid : h.at;
    return [a[0] * this.w, a[1] * this.h];
  }

  // Sets how many dots an actor has. New dots fly in; surplus ones leave from the rim.
  set(key, info, count, adds) {
    let d = this.discs.get(key);
    if (!d) {
      if (!count) return;
      const hive = this.byId.get(info.p);
      const a = Math.random() * 6.283;
      const far = info.k === 'unknown' ? 0 : hive.R + 20;
      d = { key, ...info, hive, n: 0, r: 0, births: [], x: hive.x + Math.cos(a) * far, y: hive.y + Math.sin(a) * far };
      this.discs.set(key, d); hive.discs.push(d);
    }
    const add = Math.min(adds ?? count - d.n, count), lost = d.n + add - count;
    d.n = count;
    if (add > 0 && !still.matches && !document.hidden) {
      const now = performance.now();
      const spread = add > 20 ? 1500 : 0; // Large first fills bloom instead of popping in.
      for (let i = 0; i < Math.min(add, 6000); i++) d.births.push(now + (spread * i) / add);
    }
    if (lost > 0 && add <= 0) d.births.splice(0, lost);
    if (d.births.length > count) d.births.splice(0, d.births.length - count);
    if (!count) {
      this.discs.delete(key);
      d.hive.discs.splice(d.hive.discs.indexOf(d), 1);
      if (this.hover === d) this.hover = null;
    }
  }

  seen(d) { return this.showRest || (d.k !== 'human' && d.k !== 'unknown'); }

  layout() {
    let total = 0;
    for (const d of this.discs.values()) if (this.seen(d)) total += d.n + 3;
    const want = Math.min(Math.sqrt(((this.w < 640 ? 0.13 : this.w < 950 ? 0.12 : 0.2) * this.w * this.h) / (Math.PI * Math.max(total, 1500))), 5);
    this.scale += (want - this.scale) * (this.scale ? 0.05 : 1);

    // Measure where each group really is: its centre of mass and the circle that holds all its discs.
    for (const h of this.hives) {
      let mass = 0, cx = 0, cy = 0, top = Infinity;
      for (const d of h.discs) {
        const goal = this.seen(d) ? this.scale * Math.sqrt(d.n) + 1 : 0;
        d.r += (goal - d.r) * 0.12;
        if (!this.seen(d)) continue;
        const m = d.r * d.r;
        mass += m; cx += d.x * m; cy += d.y * m; top = Math.min(top, d.y - d.r);
      }
      cx = mass ? cx / mass : h.x; cy = mass ? cy / mass : h.y;
      let R = 14;
      for (const d of h.discs) if (this.seen(d)) R = Math.max(R, Math.hypot(d.x - cx, d.y - cy) + d.r);
      h.R += (R - h.R) * 0.1;
      h.cx = cx; h.cy = cy;
      h.top += ((mass ? top : h.y) - h.top) * 0.15;
      const [ax, ay] = this.anchor(h);
      h.x += (ax - h.x) * 0.01; h.y += (ay - h.y) * 0.01;
      h.placed = true;
    }
    const TITLE = 64; // Room above each group for its title.
    for (let i = 0; i < this.hives.length; i++) {
      const a = this.hives[i], ra = Math.max(a.R + TITLE / 2, a.tw / 2);
      for (let j = i + 1; j < this.hives.length; j++) {
        const b = this.hives[j], rb = Math.max(b.R + TITLE / 2, b.tw / 2);
        const dx = b.cx - a.cx, dy = b.cy - a.cy, dist = Math.hypot(dx, dy) || 1;
        const over = ra + rb + 8 - dist;
        if (over <= 0) continue;
        const f = Math.min(over, 60) * 0.12 / dist / (ra + rb);
        a.x -= dx * f * rb; a.y -= dy * f * rb; b.x += dx * f * ra; b.y += dy * f * ra;
      }
      // Keep the group and its title on screen, clear of the headline and the legend.
      const half = Math.max(a.R, a.tw / 2) + 10;
      const head = a.cx - half < this.headW ? this.headH : 8;
      const into = (lo, hi, v) => (lo > hi ? (lo + hi) / 2 - v : v < lo ? lo - v : v > hi ? hi - v : 0);
      a.x += into(half, this.w - half, a.cx) * 0.15;
      a.y += into(a.R + TITLE + head, this.h - a.R - this.foot, a.cy) * 0.15;
      a.x = Math.max(0, Math.min(this.w, a.x)); a.y = Math.max(0, Math.min(this.h, a.y));
    }
    for (const h of this.hives) {
      const ds = h.discs.filter((d) => this.seen(d));
      for (const d of ds) { const pull = d.k === 'unknown' ? 0.12 : d.k === 'human' ? 0.05 : 0.02; d.x += (h.x - d.x) * pull; d.y += (h.y - d.y) * pull; }
      // Slide discs along the edges of the stage instead of letting them leave it.
      for (const d of ds) {
        if (d.r > this.w / 3) continue;
        d.x += (Math.max(d.r + 6, Math.min(this.w - d.r - 6, d.x)) - d.x) * 0.5;
        d.y += (Math.max(d.r + 50, Math.min(this.h - d.r - this.foot, d.y)) - d.y) * 0.5;
      }
      for (let pass = 0; pass < 2; pass++) for (let i = 0; i < ds.length; i++) for (let j = i + 1; j < ds.length; j++) {
        const a = ds[i], b = ds[j], need = a.r + b.r + 2.5;
        let dx = b.x - a.x, dy = b.y - a.y;
        if (Math.abs(dx) >= need || Math.abs(dy) >= need) continue;
        let dist = Math.hypot(dx, dy);
        if (dist >= need) continue;
        if (dist < 0.01) { dx = Math.random() - 0.5; dy = Math.random() - 0.5; dist = Math.hypot(dx, dy) || 1; }
        const push = (need - dist) / dist * 0.6, ma = a.r * a.r + 1, mb = b.r * b.r + 1, t = mb / (ma + mb);
        a.x -= dx * push * t; a.y -= dy * push * t; b.x += dx * push * (1 - t); b.y += dy * push * (1 - t);
      }
    }
  }

  frame(now) {
    requestAnimationFrame((t) => this.frame(t));
    this.layout();
    this.drawDots(now);
    this.drawMarks();
  }

  drawDots(now) {
    const { gl, data, dpr } = this;
    if (!gl) return;
    let o = 0;
    const cap = data.length;
    const size = Math.max(this.scale * 1.42, 1.15) * dpr;
    for (const d of this.discs.values()) {
      if (d.r < 1.05 && !this.seen(d)) continue;
      const [r, g, b] = this.colors[d.k];
      const c = d.n > 1 ? Math.max(d.r - 1, 0) / Math.sqrt(d.n) : this.scale;
      const dim = this.selected && this.selected !== d.key ? 0.3 : 1;
      while (d.births.length && now - d.births[0] > FLIGHT) d.births.shift();
      const settled = d.n - d.births.length;
      for (let k = 0; k < d.n && o < cap; k++) {
        let x = d.x + UNIT[k * 2] * c, y = d.y + UNIT[k * 2 + 1] * c, s = size, fr = r, fg = g, fb = b, al = dim;
        if (k >= settled) {
          const t = (now - d.births[k - settled]) / FLIGHT;
          if (t < 0) continue;
          const away = (1 - Math.min(t * 1.6, 1)) ** 3; // Arrives in the first part, then the flash fades.
          const a = k * GOLDEN, far = away * (70 + d.r * 0.4);
          x += Math.cos(a) * far; y += Math.sin(a) * far;
          const f = 1 - t;
          s *= 1 + f * 1.3;
          fr += (this.flash[0] - r) * f * 0.7; fg += (this.flash[1] - g) * f * 0.7; fb += (this.flash[2] - b) * f * 0.7;
          al *= Math.min(1, t * 5);
        }
        data[o] = x * dpr; data[o + 1] = y * dpr; data[o + 2] = s;
        data[o + 3] = fr; data[o + 4] = fg; data[o + 5] = fb; data[o + 6] = al;
        o += 7;
      }
    }
    gl.viewport(0, 0, this.dots.width, this.dots.height);
    gl.uniform2f(this.uSize, this.dots.width, this.dots.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data.subarray(0, o));
    gl.drawArrays(gl.POINTS, 0, o / 7);
  }

  drawMarks() {
    const { ctx, dpr } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    ctx.strokeStyle = this.ink; ctx.lineWidth = 1.5;
    for (const d of [this.hover, this.discs.get(this.selected)]) {
      if (!d || !this.seen(d)) continue;
      ctx.beginPath(); ctx.arc(d.x, d.y, d.r + 3, 0, 6.284); ctx.stroke();
    }
    for (const h of this.hives) {
      h.el.style.transform = `translate(${Math.max(h.tw / 2 + 6, Math.min(this.w - h.tw / 2 - 6, h.cx))}px, ${Math.max(h.top - 6, 44)}px) translate(-50%, -100%)`;
    }
    // Name the largest discs, skipping any label that would touch one already placed.
    const placed = [];
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    const big = [...this.discs.values()].filter((d) => this.seen(d) && d.r > 13).sort((a, b) => b.r - a.r).slice(0, 40);
    for (const d of big) {
      const size = Math.min(12 + d.r / 14, 17);
      ctx.font = `600 ${size}px ${this.font}`;
      const text = !d.name ? ANON[d.k] : d.name.length > 24 ? d.name.slice(0, 23) + '…' : d.name;
      const w = ctx.measureText(text).width / 2 + 4;
      const x = Math.max(w, Math.min(this.w - w, d.x));
      if (placed.some((q) => Math.abs(q.x - x) < q.w + w && Math.abs(q.y - d.y) < (q.h + size) / 2 + 3)) continue;
      placed.push({ x, y: d.y, w, h: size });
      ctx.strokeStyle = this.ground; ctx.lineWidth = 4.5; ctx.strokeText(text, x, d.y);
      ctx.fillStyle = this.ink; ctx.fillText(text, x, d.y);
    }
  }

  pick(x, y) {
    let best = null, gap = 7; // Small discs get a few pixels of slack.
    for (const d of this.discs.values()) {
      if (!this.seen(d)) continue;
      const g = Math.hypot(d.x - x, d.y - y) - d.r;
      if (g < gap) { gap = g; best = d; }
    }
    return best;
  }
}
