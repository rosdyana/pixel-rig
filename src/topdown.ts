/**
 * Top-down vehicles for high-angle 2D games (car parks, towns, traffic): motorbikes with
 * their riders and cars, built from solids (see solid.ts) so they can be drawn at any
 * heading. Bikes and riders reuse the rear rig's `Bike` and `Rider`, so a character looks
 * the same on foot, from behind and from above.
 */
import type { Frame } from "./character.js";
import { ramp } from "./color.js";
import { bodyMaterials, flat, M } from "./palette.js";
import { quantize, type Material } from "./raster.js";
import { rearMaterials, REAR_SLOTS, RM, type Bike, type Rider } from "./rear.js";
import { renderSolids, type Solid, type SolidOptions, type SolidPainter, type SolidView } from "./solid.js";
import { DEFAULT_LOOK } from "./look.js";

type V3 = [number, number, number];

const shaded =
  (mat: number, off = 0): SolidPainter =>
  ({ shade }) => ({ mat, tone: quantize(shade) + off });

const box = (at: V3, size: V3, mat: number | SolidPainter, part?: number, turn?: V3): Solid => ({ shape: "box", at, size, mat, part, turn });
const ball = (at: V3, size: V3, mat: number | SolidPainter, part?: number, turn?: V3): Solid => ({ shape: "ball", at, size, mat, part, turn });
/** A cylinder whose axis runs from `a` to `b`, radius `r`. */
function rod(a: V3, b: V3, r: number, mat: number | SolidPainter, part?: number): Solid {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  const len = Math.hypot(dx, dy, dz) || 1e-6;
  const yaw = (Math.atan2(dy, dx) * 180) / Math.PI;
  const pitch = (-Math.asin(dz / len) * 180) / Math.PI;
  return {
    shape: "cylinder",
    at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2],
    size: [len / 2, r, r],
    turn: [yaw, pitch, 0],
    mat,
    part,
  };
}

// ---------------------------------------------------------------------------------------
// Motorbikes

/** Extra slots after the rear rig's: one set per pillion passenger. */
const PASSENGER_SLOTS = 5;
const PS = { skin: 0, top: 1, bottom: 2, hair: 3, helmet: 4 };

export interface TopBikeOptions {
  /** Who rides it; null or omitted: parked, nobody on it. */
  rider?: Rider | null;
  /** Pillion passengers behind the rider (boncengan), up to two. */
  passengers?: Rider[];
  /** A tower of parcels this many metres tall on the tail (needs `bike.cargo`). */
  cargoHeight?: number;
  /** A turn signal blinking on that side (the lamp lit). */
  signal?: "left" | "right" | null;
  /** On its side (a fallen bike): pass a big `roll` in the view instead for a partial lean. */
  fallen?: boolean;
}

/** Bike body length (metres) per kind, nose to tail. */
const BIKE_LENGTH: Record<Bike["kind"], number> = { underbone: 1.9, scooter: 1.85, standard: 2.0, sport: 2.05, cruiser: 2.2 };

function riderSolids(r: Rider, x: number, z: number, mats: { skin: number; top: number; bottom: number; hair: number; helmet: number; visor: number; trim: number }, base: number, hands: boolean): Solid[] {
  const out: Solid[] = [];
  const fem = r.look.gender === "female";
  const broad = r.look.build === "stocky" ? 1.12 : r.look.build === "slim" ? 0.92 : 1;
  const sh = (fem ? 0.17 : 0.2) * broad;
  const helmet = r.helmet ?? "full";
  // Legs: thighs forward along the seat, shins down to the floor or pegs.
  for (const side of [-1, 1]) {
    const hip: V3 = [x, side * 0.1, z + 0.08];
    const knee: V3 = [x + 0.38, side * 0.18, z + 0.1];
    const foot: V3 = [x + 0.42, side * 0.16, 0.22];
    out.push(rod(hip, knee, 0.075, r.shorts ? mats.skin : mats.bottom, base + 1));
    out.push(rod(knee, foot, 0.06, r.shorts ? mats.skin : mats.bottom, base + 1));
    out.push(box([foot[0] + 0.05, foot[1], 0.06], [0.08, 0.045, 0.05], shaded(r.look.outfit.barefoot ? mats.skin : M.shoe), base + 1));
  }
  // Torso: a rounded body leaning a little toward the bars.
  out.push(ball([x - 0.02, 0, z + 0.36], [0.13, sh, 0.3], shaded(mats.top), base + 2, [0, -12, 0]));
  out.push(ball([x - 0.02, 0, z + 0.14], [0.14, sh * 0.85, 0.12], shaded(mats.bottom), base + 2));
  // Arms: to the grips (rider) or resting on the rider in front (passenger).
  for (const side of [-1, 1]) {
    const s: V3 = [x, side * (sh - 0.02), z + 0.58];
    const e: V3 = hands ? [x + 0.26, side * (sh + 0.06), z + 0.38] : [x + 0.18, side * (sh + 0.02), z + 0.36];
    const w: V3 = hands ? [x + 0.56, side * 0.3, z + 0.48] : [x + 0.34, side * (sh - 0.04), z + 0.3];
    const sleeve = r.look.outfit.sleeves;
    out.push(rod(s, e, 0.055, sleeve === "none" ? mats.skin : mats.top, base + 3));
    out.push(rod(e, w, 0.045, sleeve === "long" ? mats.top : mats.skin, base + 3));
    out.push(ball(w, [0.045, 0.045, 0.045], mats.skin, base + 3));
  }
  // Head: helmet, or hair on top and a face forward.
  const hc: V3 = [x + 0.02, 0, z + 0.82];
  out.push(rod([x, 0, z + 0.6], [x + 0.01, 0, z + 0.72], 0.05, mats.skin, base + 4));
  if (helmet === "full" || helmet === "half") {
    const R = helmet === "full" ? 0.15 : 0.14;
    out.push(
      ball(hc, [R, R * 0.92, R], ({ u, w, shade, nx }) => {
        if (helmet === "full" && nx > 0.45 && w < 0.35 && w > -0.5) return { mat: mats.visor, tone: w > 0.1 ? 3 : 2 };
        if (Math.abs(u) < 0.2 && w > 0.3) return { mat: mats.trim, tone: quantize(shade) };
        return { mat: mats.helmet, tone: quantize(shade) };
      }, base + 5),
    );
    if (helmet === "half") out.push(ball([hc[0] + 0.02, 0, hc[2] - 0.05], [0.12, 0.11, 0.1], shaded(mats.skin), base + 4));
  } else {
    out.push(
      ball(hc, [0.12, 0.11, 0.13], ({ w, nx, shade }) => {
        if (w > 0.15 || nx < -0.2) return { mat: mats.hair, tone: quantize(shade) };
        return { mat: mats.skin, tone: quantize(shade) };
      }, base + 5),
    );
  }
  // Long hair falls down the back.
  const long = r.look.hair === "ponytail" || r.look.hair === "bob" || r.look.hair === "curly";
  if (long && helmet !== "full") out.push(ball([hc[0] - 0.11, 0, hc[2] - 0.14], [0.06, 0.09, 0.12], shaded(mats.hair), base + 5));
  return out;
}

/** The solids and materials of a motorbike seen from above, its origin on the ground mid-bike. */
export function bikeSolids(bike: Bike, o: TopBikeOptions = {}): { solids: Solid[]; materials: Material[] } {
  const rider = o.rider ?? null;
  const look = rider?.look ?? DEFAULT_LOOK;
  const passengers = (o.passengers ?? []).slice(0, 2);
  const materials: Material[] = [...bodyMaterials(look), ...rearMaterials(bike, rider)];
  for (const p of passengers) {
    const m = (hex: string): Material => ({ ramp: ramp(hex), outline: true });
    materials.push(m(p.look.skin), m(p.look.outfit.top), m(p.look.outfit.bottom), m(p.look.hairColor), m(p.helmetColor ?? "#e9e6dd"));
  }
  const L = BIKE_LENGTH[bike.kind];
  const half = L / 2;
  const wr = bike.kind === "scooter" ? 0.24 : 0.3;
  const S: Solid[] = [];
  const P = { wheel: 1, body: 2, seat: 3, front: 4, cargo: 5 };
  const tyre: SolidPainter = ({ v, w, shade, nx }) =>
    Math.abs(nx) > 0.6 && Math.hypot(v, w) < 0.45 ? { mat: RM.metal, tone: quantize(shade) } : { mat: RM.tyre, tone: Math.min(2, quantize(shade)) };
  const rearX = -half + wr + 0.02;
  const frontX = half - wr - 0.04;
  S.push(rod([rearX, -0.06, wr], [rearX, 0.06, wr], wr, tyre, P.wheel));
  S.push(rod([frontX, -0.05, wr], [frontX, 0.05, wr], wr, tyre, P.wheel));
  const body = shaded(RM.body);
  const seatTop = bike.kind === "scooter" ? 0.78 : bike.kind === "sport" ? 0.84 : 0.8;
  if (bike.kind === "scooter") {
    // Matic: a low floor between the wheels, a fat tail under the seat, an apron up front.
    S.push(box([0.05, 0, 0.32], [0.36, 0.16, 0.06], body, P.body));
    S.push(ball([-0.42, 0, 0.5], [0.46, 0.19, 0.22], ({ shade, u, w }) => ({ mat: Math.abs(w + 0.1) < 0.12 && u > -0.6 ? RM.accent : RM.body, tone: quantize(shade) }), P.body));
    S.push(box([0.5, 0, 0.62], [0.09, 0.2, 0.3], body, P.front, [0, 14, 0]));
    S.push(ball([0.6, 0, 0.42], [0.2, 0.13, 0.12], body, P.front));
  } else {
    // Bebek, standard and sport: a frame and tank over an engine.
    S.push(box([-0.05, 0, 0.36], [0.24, 0.13, 0.12], shaded(RM.dark), P.body));
    S.push(ball([0.22, 0, 0.66], [0.3, bike.kind === "underbone" ? 0.1 : 0.18, 0.13], ({ shade, w }) => ({ mat: w > 0.4 && bike.kind !== "underbone" ? RM.accent : RM.body, tone: quantize(shade) }), P.body));
    S.push(ball([-0.48, 0, 0.6], [0.4, 0.13, 0.13], body, P.body, [0, 8, 0]));
    if (bike.kind === "sport") S.push(box([0.56, 0, 0.78], [0.16, 0.2, 0.18], ({ shade, nx, w }) => ({ mat: nx > 0.5 && w > 0 ? RM.glass : RM.body, tone: quantize(shade) }), P.front, [0, 30, 0]));
    // Exhaust down the right side.
    S.push(rod([-0.15, -0.16, 0.28], [-0.75, -0.16, 0.36], 0.05, shaded(RM.metal), P.body));
  }
  // Seat.
  S.push(box([-0.28, 0, seatTop - 0.03], [0.36, 0.13, 0.04], shaded(RM.seat), P.seat));
  // Fork, bars, headlamp, mirrors.
  S.push(rod([frontX, 0, wr], [half - 0.48, 0, 0.98], 0.04, shaded(RM.metal), P.front));
  S.push(rod([half - 0.46, 0.34, 1.0], [half - 0.46, -0.34, 1.0], 0.025, shaded(RM.dark), P.front));
  S.push(box([half - 0.38, 0, 0.92], [0.07, 0.11, 0.07], ({ nx, shade }) => (nx > 0.5 ? { mat: RM.glass, tone: 4 } : { mat: RM.body, tone: quantize(shade) }), P.front));
  for (const side of [-1, 1]) {
    S.push(rod([half - 0.48, side * 0.25, 1.0], [half - 0.52, side * 0.3, 1.18], 0.012, shaded(RM.metal), P.front));
    S.push(ball([half - 0.52, side * 0.31, 1.2], [0.02, 0.045, 0.03], shaded(RM.dark), P.front));
  }
  // Tail lamp and the signals.
  S.push(box([-half + 0.12, 0, 0.66], [0.04, 0.08, 0.04], () => ({ mat: RM.lamp, tone: 3 }), P.body));
  for (const side of [-1, 1]) {
    const lit = (o.signal === "left" && side === 1) || (o.signal === "right" && side === -1);
    const sig: SolidPainter = () => ({ mat: RM.signal, tone: lit ? 4 : 1 });
    S.push(ball([half - 0.36, side * 0.17, 0.9], [0.03, 0.03, 0.025], sig, P.front));
    S.push(ball([-half + 0.14, side * 0.13, 0.66], [0.03, 0.03, 0.025], sig, P.body));
  }
  // Cargo: a delivery box, or a tower of parcels.
  if (bike.cargo) {
    const tall = Math.max(0.3, o.cargoHeight ?? 0.34);
    let zb = seatTop + 0.02;
    let i = 0;
    while (zb < seatTop + tall) {
      const hgt = Math.min(0.16 + ((i * 7) % 3) * 0.04, seatTop + tall - zb);
      const sway = ((i * 5) % 3) - 1;
      S.push(box([-half + 0.33 + sway * 0.02, sway * 0.03, zb + hgt / 2], [0.24, 0.24 - (i % 2) * 0.03, hgt / 2], ({ shade, u, nz }) => ({ mat: nz > 0.5 && Math.abs(u) < 0.12 ? RM.sticker : RM.cargo, tone: quantize(shade) - (i % 3 === 1 ? 1 : 0) }), P.cargo + i));
      zb += hgt;
      i++;
      if (i > 20) break;
    }
  }
  // Riders.
  let part = 20;
  if (rider) {
    S.push(...riderSolids(rider, -0.24, seatTop - 0.02, { skin: M.skin, top: M.top, bottom: M.bottom, hair: M.hair, helmet: RM.helmet, visor: RM.visor, trim: RM.helmetTrim }, part, true));
    part += 10;
  }
  passengers.forEach((p, i) => {
    const b = REAR_SLOTS + i * PASSENGER_SLOTS;
    S.push(
      ...riderSolids(p, -0.24 - 0.3 * (i + 1), seatTop + 0.02 * (i + 1), { skin: b + PS.skin, top: b + PS.top, bottom: b + PS.bottom, hair: b + PS.hair, helmet: b + PS.helmet, visor: RM.visor, trim: b + PS.helmet }, part, false),
    );
    part += 10;
  });
  return { solids: S, materials };
}

/** A motorbike from above at `view.heading` (see SolidView). Origin: the ground mid-bike. */
export function renderTopBike(bike: Bike, view: SolidView, o: TopBikeOptions & SolidOptions = {}): Frame {
  const { solids, materials } = bikeSolids(bike, o);
  return renderSolids(solids, materials, o.fallen ? { ...view, roll: 82 } : view, o);
}

// ---------------------------------------------------------------------------------------
// Cars

export type CarKind = "sedan" | "mpv" | "hatch" | "angkot" | "pickup" | "van";

export const CAR_KINDS: CarKind[] = ["sedan", "mpv", "hatch", "angkot", "pickup", "van"];

/** Everything that decides how a car looks. Plain JSON: safe to save. */
export interface Car {
  kind: CarKind;
  body: string;
  /** Stripe, bumpers and trim (default: a darker body). */
  accent?: string;
  /** Roof colour if different (angkot roofs, two-tone). */
  roof?: string;
  /** A small flag on the front wing (an official's car) in this colour. */
  flag?: string;
  /** Things on the roof rack (a mattress, a goat: a colour). */
  rack?: string;
}

/** Car material slots. */
export const CM = {
  body: 0,
  accent: 1,
  roof: 2,
  glass: 3,
  tyre: 4,
  dark: 5,
  lamp: 6,
  tail: 7,
  signal: 8,
  metal: 9,
  plate: 10,
  flag: 11,
  rack: 12,
} as const;

/** Length, width and roof height in metres per kind. */
export const CAR_SIZE: Record<CarKind, { length: number; width: number; height: number }> = {
  sedan: { length: 4.3, width: 1.72, height: 1.45 },
  hatch: { length: 3.7, width: 1.66, height: 1.5 },
  mpv: { length: 4.4, width: 1.74, height: 1.7 },
  angkot: { length: 4.0, width: 1.6, height: 1.85 },
  pickup: { length: 4.4, width: 1.68, height: 1.6 },
  van: { length: 4.6, width: 1.78, height: 2.0 },
};

export interface CarOptions {
  signal?: "left" | "right" | "both" | null;
  /** Brake lamps on. */
  brake?: boolean;
}

/** The solids and materials of a car seen from above, its origin on the ground mid-car. */
export function carSolids(car: Car, o: CarOptions = {}): { solids: Solid[]; materials: Material[] } {
  const m = (hex: string, outline = true): Material => ({ ramp: ramp(hex), outline });
  const accent = car.accent ?? "#2a2a33";
  const materials: Material[] = [
    m(car.body),
    m(accent),
    m(car.roof ?? car.body),
    m("#5d7f99"),
    m("#2b2a31"),
    m("#3a3842"),
    { ramp: flat("#fff6d8"), outline: true },
    m(o.brake ? "#ff3a2a" : "#b8232a"),
    { ramp: flat("#f2a23a"), outline: true },
    m("#c3c6cf"),
    m("#20202a"),
    m(car.flag ?? "#e33"),
    m(car.rack ?? "#8a6a4a"),
  ];
  const { length: Ln, width: Wd, height: Ht } = CAR_SIZE[car.kind];
  const hl = Ln / 2;
  const hw = Wd / 2;
  const S: Solid[] = [];
  const P = { wheel: 1, body: 2, cabin: 3, bits: 5, bed: 6 };
  const wr = 0.32;
  // Wheels, peeking out under the body.
  for (const fx of [hl - 0.8, -hl + 0.75])
    for (const side of [-1, 1])
      S.push(rod([fx, side * (hw - 0.17), wr], [fx, side * (hw - 0.02), wr], wr, ({ v, w, nx, shade }) => (Math.abs(nx) > 0.6 && Math.hypot(v, w) < 0.5 ? { mat: CM.metal, tone: quantize(shade) } : { mat: CM.tyre, tone: Math.min(2, quantize(shade)) }), P.wheel));
  const sigOn = (side: number) => o.signal === "both" || (o.signal === "left" && side === 1) || (o.signal === "right" && side === -1);
  const beltZ = car.kind === "angkot" || car.kind === "van" ? 0.95 : 0.85;
  // Lower body: lamps and grille at the nose, tail lamps and plate at the back.
  const lower: SolidPainter = ({ u, v, w, nx, nz, shade }) => {
    const t = quantize(shade);
    if (nx > 0.6) {
      if (Math.abs(v) > 0.62 && w > 0.1) return sigOn(v > 0 ? 1 : -1) && Math.abs(v) > 0.86 ? { mat: CM.signal, tone: 4 } : { mat: CM.lamp, tone: 3 };
      if (Math.abs(v) < 0.45 && w > -0.2 && w < 0.5) return { mat: CM.dark, tone: (Math.round(w * 6) & 1) + 1 };
      if (w < -0.45) return { mat: CM.accent, tone: t };
    }
    if (nx < -0.6) {
      if (Math.abs(v) > 0.6 && w > 0.1) return sigOn(v > 0 ? 1 : -1) && Math.abs(v) > 0.86 ? { mat: CM.signal, tone: 4 } : { mat: CM.tail, tone: 3 };
      if (Math.abs(v) < 0.25 && w > -0.4 && w < 0.15) return { mat: CM.plate, tone: 2 };
      if (w < -0.45) return { mat: CM.accent, tone: t };
    }
    if (nz < 0.5 && Math.abs(nx) < 0.5) {
      // Sides: a rubbing strip, door lines.
      if (Math.abs(w + 0.15) < 0.07) return { mat: CM.accent, tone: t };
      if (car.kind !== "pickup" && (Math.abs(u - 0.05) < 0.012 || Math.abs(u + 0.42) < 0.012) && w > -0.6) return { mat: CM.body, tone: t - 1 };
    }
    return { mat: CM.body, tone: t };
  };
  S.push(box([0, 0, (beltZ + 0.28) / 2], [hl, hw, (beltZ - 0.28) / 2], lower, P.body));
  // Cabin: glass sides and ends, the roof on top.
  const glassy =
    (front: number, back: number): SolidPainter =>
    ({ u, w, nx, nz, shade }) => {
      if (nz > 0.6) return { mat: CM.roof, tone: quantize(shade) };
      // Pillars at the ends and a sill along the bottom.
      if (w < -0.78) return { mat: CM.body, tone: quantize(shade) };
      if (Math.abs(nx) < 0.5 && (u > front || u < back || Math.abs(u - (front + back) / 2) < 0.05)) return { mat: CM.body, tone: quantize(shade) };
      return { mat: CM.glass, tone: nx > 0.3 || w > 0.5 ? 3 : 2 };
    };
  const cabinH = Ht - beltZ;
  if (car.kind === "sedan" || car.kind === "hatch") {
    const len = car.kind === "sedan" ? 1.15 : 1.25;
    const cx = car.kind === "sedan" ? -0.2 : -0.35;
    S.push(box([cx, 0, beltZ + cabinH / 2], [len, hw - 0.1, cabinH / 2], glassy(0.92, -0.92), P.cabin));
  } else if (car.kind === "mpv" || car.kind === "van") {
    const len = car.kind === "van" ? hl - 0.55 : hl - 0.8;
    S.push(box([-0.25, 0, beltZ + cabinH / 2], [len, hw - 0.07, cabinH / 2], glassy(0.94, -0.96), P.cabin));
  } else if (car.kind === "angkot") {
    // A box on wheels: windows all along, a stripe, an open door on the kerb side.
    const len = hl - 0.45;
    S.push(
      box([-0.2, 0, beltZ + cabinH / 2], [len, hw - 0.03, cabinH / 2], ({ u, v, w, nx, nz, shade }) => {
        if (nz > 0.6) return { mat: CM.roof, tone: quantize(shade) };
        if (Math.abs(w + 0.55) < 0.12) return { mat: CM.accent, tone: quantize(shade) };
        if (nx > 0.6) return Math.abs(v) < 0.88 && w > -0.3 ? { mat: CM.glass, tone: 3 } : { mat: CM.body, tone: quantize(shade) };
        if (w > -0.25 && w < 0.7 && Math.abs(u) < 0.94 && Math.abs(nx) < 0.5) {
          if (v > 0 && u > 0.35 && u < 0.7) return { mat: CM.dark, tone: 1 };
          return Math.abs(((u + 1) * 5) % 1 - 0.5) < 0.06 ? { mat: CM.body, tone: quantize(shade) } : { mat: CM.glass, tone: 2 };
        }
        return { mat: CM.body, tone: quantize(shade) };
      }, P.cabin),
    );
  } else {
    // Pickup: a cab, then an open bed.
    S.push(box([0.45, 0, beltZ + cabinH / 2], [0.62, hw - 0.08, cabinH / 2], glassy(0.9, -0.9), P.cabin));
    const bedX = -hl + 0.95;
    S.push(box([bedX, 0, beltZ - 0.05], [0.95, hw - 0.12, 0.04], shaded(CM.dark), P.bed));
    for (const side of [-1, 1]) S.push(box([bedX, side * (hw - 0.06), beltZ + 0.12], [0.95, 0.05, 0.13], shaded(CM.body), P.bed));
    S.push(box([-hl + 0.04, 0, beltZ + 0.12], [0.04, hw - 0.06, 0.13], shaded(CM.accent), P.bed));
  }
  if (car.rack) S.push(box([-0.3, 0, Ht + 0.14], [0.85, hw - 0.2, 0.13], shaded(CM.rack), P.bits));
  if (car.flag) {
    S.push(rod([hl - 0.3, hw - 0.12, beltZ], [hl - 0.3, hw - 0.12, beltZ + 0.55], 0.012, shaded(CM.metal), P.bits));
    S.push(box([hl - 0.4, hw - 0.12, beltZ + 0.47], [0.1, 0.01, 0.07], ({ w }) => ({ mat: CM.flag, tone: w > 0 ? 3 : 2 }), P.bits));
  }
  // Mirrors.
  const mx = car.kind === "pickup" ? 0.95 : car.kind === "sedan" ? 0.85 : car.kind === "hatch" ? 0.7 : hl - 1.1;
  for (const side of [-1, 1]) S.push(box([mx, side * (hw + 0.06), beltZ + 0.12], [0.05, 0.07, 0.05], shaded(CM.dark), P.bits));
  return { solids: S, materials };
}

/** A car from above at `view.heading` (see SolidView). Origin: the ground mid-car. */
export function renderCar(car: Car, view: SolidView, o: CarOptions & SolidOptions = {}): Frame {
  const { solids, materials } = carSolids(car, o);
  return renderSolids(solids, materials, view, o);
}
