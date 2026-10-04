/**
 * Solids: little 3D models (boxes, balls, cylinders) drawn as pixel art from a fixed
 * high-angle camera, at any heading. The low-poly look of a 3D game, in pixels: each pixel
 * is ray-cast against the model, shaded from its true surface normal and then outlined and
 * coloured by the same `PixelBuffer.resolve()` (and art style) as the character rigs.
 *
 * Model space is metres with x forward (the model's nose), y to its left and z up. The
 * camera is oblique, as in top-down 2D games: a point on the ground at screen-space
 * (X right, Y down the screen) lands at `(X, Y * ground)` and height lifts it by
 * `Z * height`, all times `ppm`.
 */
import type { Frame } from "./character.js";
import { PixelBuffer, quantize, type Material } from "./raster.js";
import { getStyle, type ArtStyle, type StyleName } from "./style.js";

export type SolidShape = "box" | "ball" | "cylinder";

/** What a painter learns about the point a pixel hit. */
export interface SolidHit {
  /** Hit point in the solid's own axes, scaled so its faces sit at -1 and 1. */
  u: number;
  v: number;
  w: number;
  /** Surface normal in the solid's own axes (unit length). */
  nx: number;
  ny: number;
  nz: number;
  /** Surface normal on screen: x right, y down the screen, z up. */
  normal: [number, number, number];
  /** Lambert-style light term (same scale as the rigs' `shade`): feed it to `quantize`. */
  shade: number;
}

/** Decide a hit pixel's material and tone; null lets the ray pass through (holes, cut-outs). */
export type SolidPainter = (hit: SolidHit) => { mat: number; tone: number } | null;

export interface Solid {
  shape: SolidShape;
  /** Centre in model space, metres. */
  at: [number, number, number];
  /**
   * Half extents along the solid's own axes, metres. A cylinder runs along its own x
   * (half length) with radii y and z; a ball is an ellipsoid.
   */
  size: [number, number, number];
  /** Degrees: yaw about z, then pitch about y (nose down is positive), then roll about x. */
  turn?: [number, number, number];
  /** A material index (shaded by the light) or a painter. */
  mat: number | SolidPainter;
  /** Crease group: a nearer part casts a 1px crease on another part. Default: its index + 1. */
  part?: number;
}

export interface SolidView {
  /** Degrees on screen: 0 = nose to the right, 90 = nose down the screen (toward the viewer). */
  heading: number;
  /** Pixels per metre. */
  ppm: number;
  /** How much ground depth is squashed (default 0.7). */
  ground?: number;
  /** How much height shows (default 0.85). */
  height?: number;
  /** Degrees the whole model leans about its own x axis, pivoting on the ground (positive: to its right). */
  roll?: number;
}

export interface SolidOptions {
  style?: ArtStyle | StyleName;
  /** Empty pixels kept around the drawing, for outlines (default 2). */
  margin?: number;
}

/** Light from the upper left and a little in front, in screen axes (x right, y down, z up). */
const LIGHT = (() => {
  const v = [-0.3, 0.42, 0.86];
  const n = Math.hypot(v[0], v[1], v[2]);
  return v.map((c) => c / n) as [number, number, number];
})();

type M3 = [number, number, number, number, number, number, number, number, number];

/** Rotation matrix (row-major) for yaw about z, then pitch about y, then roll about x. */
function rotation(turn?: [number, number, number]): M3 {
  const [yaw, pitch, roll] = (turn ?? [0, 0, 0]).map((d) => (d * Math.PI) / 180);
  const cz = Math.cos(yaw);
  const sz = Math.sin(yaw);
  const cy = Math.cos(pitch);
  const sy = Math.sin(pitch);
  const cx = Math.cos(roll);
  const sx = Math.sin(roll);
  // Rz * Ry * Rx
  return [
    cz * cy,
    cz * sy * sx - sz * cx,
    cz * sy * cx + sz * sx,
    sz * cy,
    sz * sy * sx + cz * cx,
    sz * sy * cx - cz * sx,
    -sy,
    cy * sx,
    cy * cx,
  ];
}

const mul = (m: M3, x: number, y: number, z: number): [number, number, number] => [
  m[0] * x + m[1] * y + m[2] * z,
  m[3] * x + m[4] * y + m[5] * z,
  m[6] * x + m[7] * y + m[8] * z,
];
const mulT = (m: M3, x: number, y: number, z: number): [number, number, number] => [
  m[0] * x + m[3] * y + m[6] * z,
  m[1] * x + m[4] * y + m[7] * z,
  m[2] * x + m[5] * y + m[8] * z,
];

function matMul(a: M3, b: M3): M3 {
  const out = new Array(9).fill(0) as M3;
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let i = 0; i < 3; i++) out[r * 3 + c] += a[r * 3 + i] * b[i * 3 + c];
  return out;
}

interface Prepared {
  s: Solid;
  rot: M3;
  part: number;
}

interface Hit {
  t: number;
  u: number;
  v: number;
  w: number;
  n: [number, number, number];
}

/** Ray (origin o, direction d, both local) against a solid; the hit nearest the camera (largest t). */
function intersect(shape: SolidShape, a: number, b: number, c: number, o: number[], d: number[]): Hit | null {
  if (shape === "box") {
    let tmin = -Infinity;
    let tmax = Infinity;
    let axis = 0;
    const h = [a, b, c];
    for (let i = 0; i < 3; i++) {
      if (Math.abs(d[i]) < 1e-9) {
        if (o[i] < -h[i] || o[i] > h[i]) return null;
        continue;
      }
      let t1 = (-h[i] - o[i]) / d[i];
      let t2 = (h[i] - o[i]) / d[i];
      if (t1 > t2) [t1, t2] = [t2, t1];
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) {
        tmax = t2;
        axis = i;
      }
    }
    if (tmin > tmax) return null;
    const p = [o[0] + d[0] * tmax, o[1] + d[1] * tmax, o[2] + d[2] * tmax];
    const n: [number, number, number] = [0, 0, 0];
    n[axis] = p[axis] > 0 ? 1 : -1;
    return { t: tmax, u: p[0] / a, v: p[1] / b, w: p[2] / c, n };
  }
  if (shape === "ball") {
    const ox = o[0] / a;
    const oy = o[1] / b;
    const oz = o[2] / c;
    const dx = d[0] / a;
    const dy = d[1] / b;
    const dz = d[2] / c;
    const A = dx * dx + dy * dy + dz * dz;
    const B = 2 * (ox * dx + oy * dy + oz * dz);
    const C = ox * ox + oy * oy + oz * oz - 1;
    const disc = B * B - 4 * A * C;
    if (disc < 0) return null;
    const t = (-B + Math.sqrt(disc)) / (2 * A);
    const u = ox + dx * t;
    const v = oy + dy * t;
    const w = oz + dz * t;
    const nx = u / a;
    const ny = v / b;
    const nz = w / c;
    const len = Math.hypot(nx, ny, nz) || 1;
    return { t, u, v, w, n: [nx / len, ny / len, nz / len] };
  }
  // Cylinder along x.
  let best: Hit | null = null;
  const oy = o[1] / b;
  const oz = o[2] / c;
  const dy = d[1] / b;
  const dz = d[2] / c;
  const A = dy * dy + dz * dz;
  if (A > 1e-12) {
    const B = 2 * (oy * dy + oz * dz);
    const C = oy * oy + oz * oz - 1;
    const disc = B * B - 4 * A * C;
    if (disc >= 0) {
      for (const sign of [1, -1]) {
        const t = (-B + sign * Math.sqrt(disc)) / (2 * A);
        const x = o[0] + d[0] * t;
        if (Math.abs(x) > a) continue;
        if (best && t <= best.t) continue;
        const v = oy + dy * t;
        const w = oz + dz * t;
        const ny = v / b;
        const nz = w / c;
        const len = Math.hypot(ny, nz) || 1;
        best = { t, u: x / a, v, w, n: [0, ny / len, nz / len] };
      }
    }
  }
  if (Math.abs(d[0]) > 1e-9) {
    for (const side of [1, -1]) {
      const t = (side * a - o[0]) / d[0];
      const v = oy + dy * t;
      const w = oz + dz * t;
      if (v * v + w * w > 1) continue;
      if (best && t <= best.t) continue;
      best = { t, u: side, v, w, n: [side, 0, 0] };
    }
  }
  return best;
}

/** The camera's projection, shared by the renderer and by games placing things on the ground. */
export function projectSolid(view: SolidView, x: number, y: number, z: number): { x: number; y: number } {
  const A = view.ground ?? 0.7;
  const B = view.height ?? 0.85;
  const h = (view.heading * Math.PI) / 180;
  const c = Math.cos(h);
  const s = Math.sin(h);
  const X = x * c + y * s;
  const Y = x * s - y * c;
  return { x: X * view.ppm, y: (Y * A - z * B) * view.ppm };
}

/**
 * Draw solids as one sprite. `origin` in the returned frame is the model's origin (0, 0, 0),
 * usually the point on the ground under its centre. Deterministic.
 */
export function renderSolids(solids: Solid[], materials: Material[], view: SolidView, opts: SolidOptions = {}): Frame {
  const A = view.ground ?? 0.7;
  const B = view.height ?? 0.85;
  const ppm = view.ppm;
  const margin = opts.margin ?? 2;
  const h = (view.heading * Math.PI) / 180;
  const hc = Math.cos(h);
  const hs = Math.sin(h);
  // A lean turns every solid about the model's x axis: x stays, (y, z) rotate.
  const lean = ((view.roll ?? 0) * Math.PI) / 180;
  const lc = Math.cos(lean);
  const ls = Math.sin(lean);
  // Positive roll leans to the right (-y), so z tips toward -y.
  const leanM: M3 = [1, 0, 0, 0, lc, -ls, 0, ls, lc];
  const prepared: Prepared[] = solids.map((s, i) => {
    const r = rotation(s.turn);
    const rot = view.roll ? matMul(leanM, r) : r;
    const at: [number, number, number] = view.roll ? mul(leanM, s.at[0], s.at[1], s.at[2]) : s.at;
    return { s: at === s.at ? s : { ...s, at }, rot, part: s.part ?? i + 1 };
  });

  // Bounds: every corner of every solid's box, projected.
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const { s, rot } of prepared) {
    for (const cx of [-1, 1])
      for (const cy of [-1, 1])
        for (const cz of [-1, 1]) {
          const [mx, my, mz] = mul(rot, cx * s.size[0], cy * s.size[1], cz * s.size[2]);
          const p = projectSolid(view, s.at[0] + mx, s.at[1] + my, s.at[2] + mz);
          x0 = Math.min(x0, p.x);
          y0 = Math.min(y0, p.y);
          x1 = Math.max(x1, p.x);
          y1 = Math.max(y1, p.y);
        }
  }
  if (!prepared.length) [x0, y0, x1, y1] = [0, 0, 0, 0];
  const left = Math.floor(x0) - margin;
  const top = Math.floor(y0) - margin;
  const width = Math.ceil(x1) + margin - left + 1;
  const height = Math.ceil(y1) + margin - top + 1;
  const buf = new PixelBuffer(width, height, materials, 1, getStyle(opts.style));

  // A screen pixel's ray, in screen-world axes (X right, Y toward the viewer, Z up).
  const n = Math.hypot(A, B);
  const dir = [0, B / n, A / n];
  const k = 1 / (A * A + B * B);
  // Model axes from screen-world axes: the heading turn (a reflection, since screen y is down).
  const toModel = (X: number, Y: number, Z: number): [number, number, number] => [X * hc + Y * hs, X * hs - Y * hc, Z];
  const dm = toModel(dir[0], dir[1], dir[2]);
  const hits: { t: number; hit: Hit; p: Prepared }[] = [];

  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const sx = (px + 0.5 + left) / ppm;
      const sy = (py + 0.5 + top) / ppm;
      // The point on this pixel's ray at depth 0.
      const om = toModel(sx, sy * A * k, -sy * B * k);
      hits.length = 0;
      for (const p of prepared) {
        const { s, rot } = p;
        const lo = mulT(rot, om[0] - s.at[0], om[1] - s.at[1], om[2] - s.at[2]);
        const ld = mulT(rot, dm[0], dm[1], dm[2]);
        const hit = intersect(s.shape, s.size[0], s.size[1], s.size[2], lo, ld);
        if (hit) hits.push({ t: hit.t, hit, p });
      }
      if (!hits.length) continue;
      if (hits.length > 1) hits.sort((a, b) => b.t - a.t);
      for (const { t, hit, p } of hits) {
        const [mx, my, mz] = mul(p.rot, hit.n[0], hit.n[1], hit.n[2]);
        // Model normal to screen axes (the same reflection undoes itself).
        const normal: [number, number, number] = [mx * hc + my * hs, mx * hs - my * hc, mz];
        const shade = normal[0] * LIGHT[0] + normal[1] * LIGHT[1] + normal[2] * LIGHT[2] - 0.3;
        const mat = p.s.mat;
        const res =
          typeof mat === "number"
            ? { mat, tone: quantize(shade) }
            : mat({ u: hit.u, v: hit.v, w: hit.w, nx: hit.n[0], ny: hit.n[1], nz: hit.n[2], normal, shade });
        if (!res) continue;
        buf.put(px, py, res.mat, res.tone, t * ppm, p.part);
        break;
      }
    }
  }
  const origin = { x: -left, y: -top };
  return { pixels: buf.resolve(), width, height, origin, item: null, hand: origin };
}

/** Index of the pre-rendered heading closest to `degrees`, out of `count` evenly spaced. */
export function headingIndex(degrees: number, count: number): number {
  return ((Math.round(degrees / (360 / count)) % count) + count) % count;
}
