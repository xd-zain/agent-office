// Walking routes: a small grid with A*, so workers go around furniture.
export class Nav {
  constructor(width, depth, cell = 0.5) {
    this.w = Math.round(width / cell); this.h = Math.round(depth / cell);
    this.cell = cell; this.ox = -width / 2; this.oz = -depth / 2;
    this.solid = new Uint8Array(this.w * this.h);
  }
  block(x, z, w, d, pad = 0.12) {
    for (let j = 0; j < this.h; j++) for (let i = 0; i < this.w; i++) {
      const [cx, cz] = this.center(i, j);
      if (Math.abs(cx - x) < w / 2 + pad && Math.abs(cz - z) < d / 2 + pad) this.solid[j * this.w + i] = 1;
    }
  }
  center(i, j) { return [this.ox + (i + 0.5) * this.cell, this.oz + (j + 0.5) * this.cell]; }
  free(i, j) { return i >= 0 && j >= 0 && i < this.w && j < this.h && !this.solid[j * this.w + i]; }
  isFree(x, z) { return this.free(Math.floor((x - this.ox) / this.cell), Math.floor((z - this.oz) / this.cell)); }
  nearest(x, z) {
    const ci = Math.floor((x - this.ox) / this.cell), cj = Math.floor((z - this.oz) / this.cell);
    let best = null, bestD = Infinity;
    for (let r = 0; r < 10; r++) {
      for (let j = cj - r; j <= cj + r; j++) for (let i = ci - r; i <= ci + r; i++) {
        if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== r || !this.free(i, j)) continue;
        const [cx, cz] = this.center(i, j), d = Math.hypot(cx - x, cz - z);
        if (d < bestD) { bestD = d; best = [i, j]; }
      }
      if (best) return best;
    }
    return null;
  }
  clear(a, b) {
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 4);
    for (let k = 0; k <= n; k++)
      if (!this.free(Math.round(a[0] + (b[0] - a[0]) * k / n), Math.round(a[1] + (b[1] - a[1]) * k / n))) return false;
    return true;
  }
  path(from, to) {
    const s = this.nearest(from.x, from.z), g = this.nearest(to.x, to.z);
    const end = { x: to.x, z: to.z };
    if (!s || !g) return [end];
    const W = this.w, key = (i, j) => j * W + i, goal = key(...g);
    const cost = new Map([[key(...s), 0]]), prev = new Map(), open = [[0, ...s]], done = new Set();
    while (open.length) {
      let m = 0;
      for (let k = 1; k < open.length; k++) if (open[k][0] < open[m][0]) m = k;
      const [, i, j] = open.splice(m, 1)[0], here = key(i, j);
      if (here === goal) break;
      if (done.has(here)) continue;
      done.add(here);
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        if ((!di && !dj) || !this.free(i + di, j + dj)) continue;
        if (di && dj && (!this.free(i + di, j) || !this.free(i, j + dj))) continue;
        const k = key(i + di, j + dj), c = cost.get(here) + Math.hypot(di, dj);
        if (c < (cost.get(k) ?? Infinity)) {
          cost.set(k, c); prev.set(k, here);
          open.push([c + Math.hypot(g[0] - i - di, g[1] - j - dj), i + di, j + dj]);
        }
      }
    }
    if (!prev.has(goal)) return [end];
    const cells = [];
    for (let k = goal; k !== undefined; k = prev.get(k)) cells.unshift([k % W, Math.floor(k / W)]);
    const out = [];
    for (let a = 0; a < cells.length - 1;) {
      let b = cells.length - 1;
      while (b > a + 1 && !this.clear(cells[a], cells[b])) b--;
      const [x, z] = this.center(...cells[b]);
      out.push({ x, z }); a = b;
    }
    out.push(end);
    return out;
  }
}
