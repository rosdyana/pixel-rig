import { hexToRgb, hslToRgb, mix, rgbToHsl, type RGB } from "./color.js";

/**
 * How resolved pixels are coloured. A style never changes what is drawn (pose, shapes,
 * anchors): it changes the ramps, how many shading bands show, the outlines and the palette.
 * `head` is the one exception and only grows the skull. Plain data plus one pure function,
 * so a custom style is just another object.
 */
export interface ArtStyle {
  id: string;
  /** Rebuild a material's 5-tone ramp; index 2 is always the material's base colour. */
  ramp?: (ramp: RGB[]) => RGB[];
  /**
   * Shading band (0 deep shadow … 4 highlight) → ramp index. `[0, 1, 2, 3, 4]` keeps every
   * band; `[0, 1, 2, 2, 3]` is flatter cel shading where the base colour dominates.
   */
  bands?: readonly [number, number, number, number, number];
  /**
   * `selective`: darker on shadowed edges, lighter on lit ones (the default).
   * `colored`: a dark shade of each material's own hue all round (sel-out, Stardew-like).
   * `solid`: one colour all round (`outlineColor`). `none`: no outline.
   */
  outline?: "selective" | "colored" | "solid" | "none";
  /** Colour a `colored` outline darkens toward, or the `solid` outline colour. */
  outlineColor?: RGB;
  /** How far a `colored` outline moves from the material's deepest tone toward `outlineColor`. */
  outlineMix?: number;
  /** Where a nearer part overlaps another (arm over torso), draw an outline instead of a 1-tone crease. */
  innerLines?: boolean;
  /** Lock every pixel to this palette. */
  palette?: readonly RGB[];
  /**
   * `nearest`: closest colour in OKLab (default). `rgb`: closest by weighted RGB, which keeps
   * browns brown in palettes that have almost none (NES). `luma`: by brightness only, for a
   * palette ordered dark → light.
   */
  paletteMatch?: "nearest" | "rgb" | "luma";
  /** Skull size scale (default 1). Above 1 gives chunkier, friendlier characters. */
  head?: number;
  /**
   * Flat art only (scenery through the pixi `styleFilter`): how strongly the top edge of each
   * shape catches the light, 0 (default) to 1. Rig-drawn art is lit by its own shading.
   */
  rimLight?: number;
  /**
   * Flat art only: how different (OKLab distance) two touching colours must be before the
   * darker one is outlined (default 0.1). Higher keeps subtle detail (grass stripes) unlined.
   */
  edge?: number;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

function shiftHue(h: number, target: number, amount: number): number {
  const diff = ((target - h + 540) % 360) - 180;
  return h + Math.sign(diff) * Math.min(Math.abs(diff), amount);
}

/**
 * Cozy farm-sim ramp, built on top of the material's own ramp (so skin keeps its warm,
 * non-grey shadows): lower contrast, shadows nudged toward a warm violet, lights toward a
 * soft sunlit yellow.
 */
export function cozyRamp(r: RGB[]): RGB[] {
  const base = r[2];
  const [, s] = rgbToHsl(base);
  // Near-greys (white kit, grey hair) only pick up a hint of the shift.
  const k = Math.min(1, s * 3 + 0.25);
  const nudge = (c: RGB, soften: number, hueTo: number, amount: number, ds: number): RGB => {
    const [h, cs, l] = rgbToHsl(mix(c, base, soften));
    return hslToRgb(shiftHue(h, hueTo, amount * k), clamp01(cs + ds * k), l);
  };
  return [
    nudge(r[0], 0.12, 290, 10, 0),
    nudge(r[1], 0.15, 290, 6, -0.02),
    base,
    nudge(r[3], 0.1, 48, 5, -0.02),
    nudge(r[4], 0.18, 52, 8, -0.04),
  ];
}

const hex = (list: string) => list.split(" ").map(hexToRgb);

/** The NES (2C02) palette as most emulators show it. */
export const NES_PALETTE: readonly RGB[] = hex(
  "#000000 #7c7c7c #0000fc #0000bc #4428bc #940084 #a80020 #a81000 #881400 #503000 #007800 #006800 " +
    "#005800 #004058 #bcbcbc #0078f8 #0058f8 #6844fc #d800cc #e40058 #f83800 #e45c10 #ac7c00 #00b800 " +
    "#00a800 #00a844 #008888 #f8f8f8 #3cbcfc #6888fc #9878f8 #f878f8 #f85898 #f87858 #fca044 #f8b800 " +
    "#b8f818 #58d854 #58f898 #00e8d8 #787878 #fcfcfc #a4e4fc #b8b8f8 #d8b8f8 #f8b8f8 #f8a4c0 #f0d0b0 " +
    "#fce0a8 #f8d878 #d8f878 #b8f8b8 #b8f8d8 #00fcfc #d8d8d8",
);

/**
 * Four handheld greens, dark → light: the high-contrast set popularised by the BGB emulator
 * (the literal DMG screen's two lightest greens are too close to tell skin from a white kit).
 */
export const DMG_PALETTE: readonly RGB[] = hex("#081820 #346856 #88c070 #e0f8d0");

/** PICO-8's sixteen colours plus its sixteen "secret" ones (richer skin tones and darks). */
export const PICO8_PALETTE: readonly RGB[] = hex(
  "#000000 #1d2b53 #7e2553 #008751 #ab5236 #5f574f #c2c3c7 #fff1e8 " +
    "#ff004d #ffa300 #ffec27 #00e436 #29adff #83769c #ff77a8 #ffccaa " +
    "#291814 #111d35 #422136 #125359 #742f29 #49333b #a28879 #f3ef7d " +
    "#be1250 #ff6c24 #a8e72e #00b543 #065ab5 #754665 #ff6e59 #ff9d81",
);

export const STYLES = {
  /** The original look: 5-tone lambert shading, selective outline. */
  classic: { id: "classic" },
  /**
   * Cozy farm-sim (Stardew Valley-like): bigger head, flat 3-band cel shading in warm
   * hue-shifted ramps, coloured outlines and dark lines between overlapping parts.
   */
  harvest: {
    id: "harvest",
    ramp: cozyRamp,
    bands: [0, 1, 2, 2, 3],
    outline: "colored",
    outlineColor: [46, 26, 40],
    outlineMix: 0.62,
    innerLines: true,
    head: 1.2,
    rimLight: 1,
  },
  /** 8-bit console: NES palette, 3 bands, black outline and inner lines. */
  retro: {
    id: "retro",
    bands: [1, 1, 2, 2, 3],
    outline: "solid",
    outlineColor: [0, 0, 0],
    innerLines: true,
    palette: NES_PALETTE,
    paletteMatch: "rgb",
    head: 1.1,
  },
  /** Original handheld: four greens by brightness. */
  handheld: {
    id: "handheld",
    bands: [0, 1, 2, 3, 3],
    outline: "solid",
    outlineColor: DMG_PALETTE[0] as RGB,
    innerLines: true,
    palette: DMG_PALETTE,
    paletteMatch: "luma",
    head: 1.1,
  },
  /** Fantasy console: PICO-8's 32-colour palette, coloured outlines. */
  pico: {
    id: "pico",
    bands: [0, 1, 2, 2, 3],
    outline: "colored",
    outlineColor: [0, 0, 0],
    outlineMix: 0.5,
    palette: PICO8_PALETTE,
    head: 1.1,
  },
} satisfies Record<string, ArtStyle>;

export type StyleName = keyof typeof STYLES;

export const STYLE_NAMES = Object.keys(STYLES) as StyleName[];

/** A style object from a preset name, an object, or nothing (classic). */
export function getStyle(s?: ArtStyle | StyleName | null): ArtStyle {
  if (!s) return STYLES.classic;
  return typeof s === "string" ? (STYLES[s] ?? STYLES.classic) : s;
}

/** sRGB → OKLab (Björn Ottosson). */
function oklab(c: RGB): [number, number, number] {
  const lin = (v: number) => {
    v /= 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = c.map(lin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325849 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995764 * g + 0.1073969266 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

const luma = (c: RGB) => (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255;

/** Colour → palette snapper for a style (identity without a palette). Memoised per colour. */
export function paletteSnapper(style: ArtStyle): (c: RGB) => RGB {
  const pal = style.palette;
  if (!pal?.length) return (c) => c;
  const memo = new Map<number, RGB>();
  const pick =
    style.paletteMatch === "luma"
      ? (c: RGB) => {
          // Spread the brightness range evenly over the palette, slightly lifted.
          const i = Math.floor(Math.pow(luma(c), 0.8) * pal.length);
          return pal[Math.max(0, Math.min(pal.length - 1, i))];
        }
      : (c: RGB, cands: readonly RGB[]) => {
          // OKLab is perceptual (skin stays skin, not the nearest pink); "redmean" weighted RGB
          // keeps browns brown in palettes that have almost none (NES).
          const rgb = style.paletteMatch === "rgb";
          const [L, A, B] = oklab(c);
          let best = cands[0];
          let bestD = Infinity;
          for (const p of cands) {
            let d: number;
            if (rgb) {
              const rm = (c[0] + p[0]) / 2;
              const dr = c[0] - p[0];
              const dg = c[1] - p[1];
              const db = c[2] - p[2];
              d = (2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db;
            } else {
              const q = oklab(p);
              // Hue errors count double.
              d = (L - q[0]) ** 2 + 2 * ((A - q[1]) ** 2 + (B - q[2]) ** 2);
            }
            if (d < bestD) {
              bestD = d;
              best = p;
            }
          }
          return best;
        };
  // Neutrals stay neutral: near-greys (white kit, black boots, a ball's panels) snap to the
  // palette's greys by lightness, never to the nearest dark brown or pale tint. And the other
  // way round: a clearly coloured pixel (grass, sky) never turns grey.
  const chroma = (c: RGB) => {
    const [, a, b] = oklab(c);
    return Math.hypot(a, b);
  };
  const greys = style.paletteMatch === "luma" ? [] : pal.filter((p) => chroma(p) < 0.02);
  const greyL = greys.map((p) => oklab(p)[0]);
  const colours = greys.length > 1 ? pal.filter((p) => chroma(p) >= 0.02) : [];
  const neutral = (c: RGB) => {
    const L = oklab(c)[0];
    let best = 0;
    for (let i = 1; i < greys.length; i++) if (Math.abs(greyL[i] - L) < Math.abs(greyL[best] - L)) best = i;
    return greys[best];
  };
  return (c) => {
    const key = (c[0] << 16) | (c[1] << 8) | c[2];
    let hit = memo.get(key);
    if (!hit) {
      const ch = chroma(c);
      if (greys.length > 1 && ch < 0.025) hit = neutral(c);
      else if (ch > 0.04 && colours.length) {
        // Hue never flips: prefer colours within 90° of this one (a pale sky stays blue).
        const [, a, b] = oklab(c);
        const near = colours.filter((p) => {
          const [, pa, pb] = oklab(p);
          return a * pa + b * pb > 0;
        });
        hit = pick(c, near.length ? near : colours);
      } else hit = pick(c, pal);
      memo.set(key, hit);
    }
    return hit;
  };
}

/** Everything a GPU post-process needs to apply a style to flat, already-drawn art. */
export interface FlatStyleParams {
  /** 0 none, 1 coloured (dark shade of the colour toward `ink`), 2 solid `ink`. */
  outline: 0 | 1 | 2;
  ink: RGB;
  inkMix: number;
  rimLight: number;
  edge: number;
  palette: RGB[];
  /** 0 OKLab nearest, 1 weighted RGB, 2 by brightness. */
  match: 0 | 1 | 2;
  /** Whether near-greys snap to the palette's greys (see paletteSnapper). */
  neutrals: boolean;
}

/**
 * The style as plain numbers for a post-process (the pixi `styleFilter`), or null when it
 * would change nothing (classic: flat art keeps its look). `selective` outlines need depth,
 * which flat art lacks, so they count as none.
 */
export function flatStyleParams(s?: ArtStyle | StyleName | null): FlatStyleParams | null {
  const style = getStyle(s);
  const outline = style.outline === "colored" ? 1 : style.outline === "solid" ? 2 : 0;
  const palette = [...(style.palette ?? [])];
  const rimLight = style.rimLight ?? 0;
  if (!outline && !palette.length && !rimLight) return null;
  const match = style.paletteMatch === "luma" ? 2 : style.paletteMatch === "rgb" ? 1 : 0;
  const greys = palette.filter((p) => Math.hypot(...oklab(p).slice(1)) < 0.02);
  return {
    outline,
    ink: style.outlineColor ?? [22, 14, 30],
    inkMix: style.outlineMix ?? 0.55,
    rimLight,
    edge: style.edge ?? 0.1,
    palette,
    match,
    neutrals: match !== 2 && greys.length > 1,
  };
}
