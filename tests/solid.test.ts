import { describe, expect, it } from "vitest";
import {
  bikeSolids,
  CAR_KINDS,
  DEFAULT_LOOK,
  headingIndex,
  projectSolid,
  ramp,
  renderCar,
  renderSolids,
  renderTopBike,
  type Frame,
  type Solid,
} from "../src/index.js";

const count = (f: Frame) => f.pixels.reduce((n, v, i) => n + (i % 4 === 3 && v ? 1 : 0), 0);
const hash = (f: Frame) => {
  let h = 2166136261;
  for (const v of f.pixels) h = Math.imul(h ^ v, 16777619) >>> 0;
  return h;
};
const view = (heading: number) => ({ heading, ppm: 36 });
const mats = [{ ramp: ramp("#d33a3a"), outline: true }];

describe("solids", () => {
  it("draw a box with its origin where the model's origin projects", () => {
    const box: Solid = { shape: "box", at: [0, 0, 0.5], size: [1, 0.5, 0.5], mat: 0 };
    const f = renderSolids([box], mats, view(0));
    expect(count(f)).toBeGreaterThan(500);
    // The ground point under the box is inside the frame and on the box's footprint.
    expect(f.origin.x).toBeGreaterThan(0);
    expect(f.origin.x).toBeLessThan(f.width);
    expect(f.origin.y).toBeLessThan(f.height);
  });

  it("are deterministic", () => {
    const a = renderTopBike({ kind: "scooter", body: "#e8e3d8", accent: "#cc3333" }, view(45), { rider: { look: DEFAULT_LOOK } });
    const b = renderTopBike({ kind: "scooter", body: "#e8e3d8", accent: "#cc3333" }, view(45), { rider: { look: DEFAULT_LOOK } });
    expect(hash(a)).toBe(hash(b));
  });

  it("a long car seen end-on is narrower than side-on", () => {
    const side = renderCar({ kind: "sedan", body: "#2c4f8f" }, view(0));
    const end = renderCar({ kind: "sedan", body: "#2c4f8f" }, view(90));
    expect(side.width).toBeGreaterThan(end.width * 1.8);
  });

  it("every car kind renders at every heading", () => {
    for (const kind of CAR_KINDS)
      for (let h = 0; h < 360; h += 45) expect(count(renderCar({ kind, body: "#7b7f88" }, view(h)))).toBeGreaterThan(800);
  });

  it("a rider adds pixels to a bike, a box tower more still", () => {
    const bike = { kind: "underbone" as const, body: "#2350a8", accent: "#eeeeee", cargo: "#c8963c" };
    const empty = count(renderTopBike({ ...bike, cargo: undefined }, view(0)));
    const ridden = count(renderTopBike({ ...bike, cargo: undefined }, view(0), { rider: { look: DEFAULT_LOOK } }));
    const tower = count(renderTopBike(bike, view(0), { rider: { look: DEFAULT_LOOK }, cargoHeight: 1.6 }));
    expect(ridden).toBeGreaterThan(empty);
    expect(tower).toBeGreaterThan(ridden);
  });

  it("a fallen bike lies low and wide", () => {
    const up = renderTopBike({ kind: "sport", body: "#111111", accent: "#ee3333" }, view(90));
    const down = renderTopBike({ kind: "sport", body: "#111111", accent: "#ee3333" }, view(90), { fallen: true });
    expect(down.width).toBeGreaterThan(up.width);
  });

  it("follow the art style", () => {
    const a = renderCar({ kind: "hatch", body: "#3d6b4a" }, view(30), { style: "classic" });
    const b = renderCar({ kind: "hatch", body: "#3d6b4a" }, view(30), { style: "retro" });
    expect(hash(a)).not.toBe(hash(b));
  });

  it("pillion passengers ride behind", () => {
    const { solids } = bikeSolids({ kind: "standard", body: "#d33a3a", accent: "#222222" }, { rider: { look: DEFAULT_LOOK }, passengers: [{ look: DEFAULT_LOOK }, { look: DEFAULT_LOOK }, { look: DEFAULT_LOOK }] });
    // Three riders' worth of parts: the third passenger is ignored.
    expect(new Set(solids.map((s) => Math.floor((s.part ?? 0) / 10))).size).toBeGreaterThanOrEqual(4);
  });

  it("projects ground points the way the renderer does", () => {
    expect(projectSolid({ heading: 0, ppm: 10 }, 1, 0, 0)).toEqual({ x: 10, y: 0 });
    const p = projectSolid({ heading: 90, ppm: 10, ground: 0.5 }, 2, 0, 0);
    expect(p.x).toBeCloseTo(0);
    expect(p.y).toBeCloseTo(10);
    expect(headingIndex(350, 16)).toBe(0);
    expect(headingIndex(95, 16)).toBe(4);
  });
});
