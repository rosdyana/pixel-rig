import { describe, expect, it } from "vitest";
import {
  ANIMS,
  DEFAULT_LOOK,
  DMG_PALETTE,
  NES_PALETTE,
  PICO8_PALETTE,
  STYLE_NAMES,
  STYLES,
  getStyle,
  flatStyleParams,
  paletteSnapper,
  racket,
  ramp,
  renderPose,
  renderRider,
  renderRotations,
  renderWalker,
  framePoses,
  type ArtStyle,
  type Frame,
} from "../src/index.js";

const pose = framePoses(ANIMS.run)[2];
const key = (f: Frame) => f.pixels.join(",");

/** Every opaque colour in a frame, as "r,g,b". */
function colours(f: { pixels: Uint8ClampedArray }): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i < f.pixels.length; i += 4)
    if (f.pixels[i + 3]) out.add(`${f.pixels[i]},${f.pixels[i + 1]},${f.pixels[i + 2]}`);
  return out;
}

describe("art styles", () => {
  it("classic is the default, by name or by object", () => {
    const plain = renderPose(DEFAULT_LOOK, pose, { item: racket() });
    expect(key(renderPose(DEFAULT_LOOK, pose, { item: racket(), style: "classic" }))).toBe(key(plain));
    expect(key(renderPose(DEFAULT_LOOK, pose, { item: racket(), style: STYLES.classic }))).toBe(key(plain));
    expect(getStyle(undefined)).toBe(STYLES.classic);
    expect(getStyle("nope" as never)).toBe(STYLES.classic);
  });

  it("every preset looks different from classic and is deterministic", () => {
    const classic = key(renderPose(DEFAULT_LOOK, pose));
    for (const name of STYLE_NAMES.filter((n) => n !== "classic")) {
      const a = renderPose(DEFAULT_LOOK, pose, { style: name });
      expect(key(a), name).not.toBe(classic);
      expect(key(renderPose(DEFAULT_LOOK, pose, { style: name })), name).toBe(key(a));
    }
  });

  it("styles never move the anchors", () => {
    const base = renderPose(DEFAULT_LOOK, pose, { item: racket() });
    for (const name of STYLE_NAMES) {
      const f = renderPose(DEFAULT_LOOK, pose, { item: racket(), style: name });
      expect([f.origin, f.hand, f.item], name).toEqual([base.origin, base.hand, base.item]);
    }
  });

  it("palette styles only use their palette", () => {
    const cases: [string, readonly number[][]][] = [
      ["retro", NES_PALETTE],
      ["handheld", DMG_PALETTE],
      ["pico", PICO8_PALETTE],
    ];
    for (const [name, pal] of cases) {
      const allowed = new Set(pal.map((c) => c.join(",")));
      const frames = [
        renderPose(DEFAULT_LOOK, pose, { item: racket(), style: name as never, scale: 2 }),
        renderWalker({ look: DEFAULT_LOOK }, undefined, { style: name as never }),
        renderRider({ look: DEFAULT_LOOK }, { kind: "sport", body: "#e53b3b", accent: "#1d1d26" }, undefined, {
          style: name as never,
        }),
      ];
      for (const f of frames) for (const c of colours(f)) expect(allowed.has(c), `${name} ${c}`).toBe(true);
    }
  });

  it("harvest outlines keep the material's hue", () => {
    const red = { ramp: ramp("#d8262f"), outline: true };
    const draw = (style: "classic" | "harvest") =>
      renderRotations(15, 1, [red], (buf, c) => buf.disc(c, 5, 1, 1, () => ({ mat: 0, tone: 2 })), style)[0];
    // The outline ring is the set of colours not in the material's own ramp.
    const ring = (f: { pixels: Uint8ClampedArray }) =>
      [...colours(f)].filter((c) => c !== ramp("#d8262f")[2].join(",")).map((c) => c.split(",").map(Number));
    for (const [r, g, b] of ring(draw("harvest"))) {
      expect(r).toBeGreaterThan(g);
      expect(r).toBeGreaterThan(b);
    }
  });

  it("a custom style object works, including on props", () => {
    const flatInk: ArtStyle = { id: "ink", bands: [2, 2, 2, 2, 2], outline: "solid", outlineColor: [0, 0, 0] };
    const f = renderPose(DEFAULT_LOOK, pose, { style: flatInk });
    expect(colours(f).has("0,0,0")).toBe(true);
    const [ball] = renderRotations(
      9,
      1,
      [{ ramp: [[10, 10, 10], [20, 20, 20], [200, 200, 200], [230, 230, 230], [250, 250, 250]], outline: true }],
      (buf, c) => buf.disc(c, 3.5, 1, 1, ({ shade }) => ({ mat: 0, tone: shade > 0 ? 4 : 0 })),
      flatInk,
    );
    expect([...colours(ball)].sort()).toEqual(["0,0,0", "200,200,200"]);
  });

  it("a bigger head grows upward from the same neck", () => {
    const top = (f: Frame) => {
      for (let y = 0; y < f.height; y++)
        for (let x = 0; x < f.width; x++) if (f.pixels[(y * f.width + x) * 4 + 3]) return y;
      return -1;
    };
    const idle = framePoses(ANIMS.idle)[0];
    const classic = renderPose(DEFAULT_LOOK, idle);
    const harvest = renderPose(DEFAULT_LOOK, idle, { style: "harvest" });
    expect(top(harvest)).toBeLessThan(top(classic));
  });

  it("flat-art params: classic leaves flat art alone, presets map to filter numbers", () => {
    expect(flatStyleParams("classic")).toBeNull();
    expect(flatStyleParams(undefined)).toBeNull();
    expect(flatStyleParams("harvest")).toMatchObject({ outline: 1, rimLight: 1, palette: [], match: 0 });
    expect(flatStyleParams("retro")).toMatchObject({ outline: 2, ink: [0, 0, 0], match: 1, neutrals: true });
    expect(flatStyleParams("handheld")).toMatchObject({ match: 2, neutrals: false });
    expect(flatStyleParams("pico")?.palette).toHaveLength(32);
  });

  it("palettes keep greys grey and colours coloured", () => {
    const nes = paletteSnapper(STYLES.retro);
    const grey = (c: number[]) => Math.max(...c) - Math.min(...c) < 12;
    // A near-black (ball panel, hair) stays neutral; village grass stays green.
    expect(grey(nes([35, 35, 46]))).toBe(true);
    const grass = nes([94, 154, 60]);
    expect(grass[1]).toBeGreaterThan(grass[0]);
    expect(grey(grass)).toBe(false);
    // A pale sky stays blue in PICO-8.
    const sky = paletteSnapper(STYLES.pico)([189, 226, 245]);
    expect(sky[2]).toBeGreaterThan(sky[0]);
  });
});
