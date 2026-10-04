// Art styles for flat, already-drawn art (scenery, UI shapes) as a PixiJS v8 filter.
import { BufferImageSource, Filter, GlProgram, Texture } from "pixi.js";
import { flatStyleParams, type ArtStyle, type StyleName } from "../style.js";

const MAX_COLOURS = 64;

const vertex = /* glsl */ `
in vec2 aPosition;
out vec2 vTextureCoord;

uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uOutputTexture;

void main(void) {
  vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;
  position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
  position.y = position.y * (2.0 * uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;
  gl_Position = vec4(position, 0.0, 1.0);
  vTextureCoord = aPosition * (uOutputFrame.zw * uInputSize.zw);
}
`;

// Mirrors the CPU side: color.ts ramp() tones, style.ts paletteSnapper().
const fragment = /* glsl */ `
precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform sampler2D uPalette;
uniform vec4 uInputPixel;
uniform vec4 uInputClamp;

uniform int uOutline;
uniform vec3 uInk;
uniform float uInkMix;
uniform float uRim;
uniform float uEdge;
uniform int uCount;
uniform int uMatch;
uniform int uNeutrals;

vec3 rgb2hsl(vec3 c) {
  float mx = max(max(c.r, c.g), c.b);
  float mn = min(min(c.r, c.g), c.b);
  float l = (mx + mn) * 0.5;
  if (mx == mn) return vec3(0.0, 0.0, l);
  float d = mx - mn;
  float s = l > 0.5 ? d / (2.0 - mx - mn) : d / (mx + mn);
  float h;
  if (mx == c.r) h = (c.g - c.b) / d + (c.g < c.b ? 6.0 : 0.0);
  else if (mx == c.g) h = (c.b - c.r) / d + 2.0;
  else h = (c.r - c.g) / d + 4.0;
  return vec3(h * 60.0, s, l);
}

vec3 hsl2rgb(vec3 hsl) {
  float h = mod(hsl.x, 360.0);
  vec3 k = mod(vec3(0.0, 8.0, 4.0) + h / 30.0, 12.0);
  float a = hsl.y * min(hsl.z, 1.0 - hsl.z);
  return hsl.z - a * max(min(min(k - 3.0, 9.0 - k), 1.0), -1.0);
}

float shiftHue(float h, float target, float amount) {
  float diff = mod(target - h + 540.0, 360.0) - 180.0;
  return h + sign(diff) * min(abs(diff), amount);
}

// ramp()[0]: deep shadow, drifting cool. ramp()[3]: light, drifting warm.
vec3 deepTone(vec3 c) {
  vec3 h = rgb2hsl(c);
  return hsl2rgb(vec3(shiftHue(h.x, 255.0, 26.0), clamp(max(h.y + 0.12, 0.14), 0.0, 1.0), h.z * 0.52));
}
vec3 lightTone(vec3 c) {
  vec3 h = rgb2hsl(c);
  return hsl2rgb(vec3(shiftHue(h.x, 50.0, 8.0), clamp(h.y - 0.06, 0.0, 1.0), h.z + (1.0 - h.z) * 0.28));
}

vec3 oklab(vec3 c) {
  vec3 lin = mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
  float l = pow(0.4122214708 * lin.r + 0.5363325849 * lin.g + 0.0514459929 * lin.b, 1.0 / 3.0);
  float m = pow(0.2119034982 * lin.r + 0.6806995764 * lin.g + 0.1073969266 * lin.b, 1.0 / 3.0);
  float s = pow(0.0883024619 * lin.r + 0.2817188376 * lin.g + 0.6299787005 * lin.b, 1.0 / 3.0);
  return vec3(
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  );
}

// Works on WebGL1 too: no texelFetch, no integer clamp, no array constructors.
vec3 pal(int i) { return texture(uPalette, vec2((float(i) + 0.5) / ${MAX_COLOURS}.0, 0.5)).rgb; }

vec3 snap(vec3 c) {
  if (uCount == 0) return c;
  if (uMatch == 2) {
    float y = dot(c, vec3(0.299, 0.587, 0.114));
    float i = floor(pow(y, 0.8) * float(uCount));
    return pal(int(clamp(i, 0.0, float(uCount - 1))));
  }
  vec3 lab = oklab(c);
  float chroma = length(lab.yz);
  bool neutral = uNeutrals == 1 && chroma < 0.025;
  bool coloured = uNeutrals == 1 && chroma > 0.04;
  // Hue never flips: a coloured pixel prefers colours within 90° of its hue (pass 0), and
  // only falls back to any colour (pass 1) when the palette has none.
  vec3 best = c;
  float bestD = 1e9;
  for (int pass = 0; pass < 2; pass++) {
  if (pass == 1 && (bestD < 1e9 || !coloured)) break;
  for (int i = 0; i < ${MAX_COLOURS}; i++) {
    if (i >= uCount) break;
    vec3 p = pal(i);
    vec3 q = oklab(p);
    float d;
    if (coloured && length(q.yz) < 0.02) continue;
    if (coloured && pass == 0 && dot(q.yz, lab.yz) <= 0.0) continue;
    if (neutral) {
      if (length(q.yz) >= 0.02) continue;
      d = abs(q.x - lab.x);
    } else if (uMatch == 1) {
      vec3 a = c * 255.0;
      vec3 b = p * 255.0;
      float rm = (a.r + b.r) * 0.5;
      vec3 e = a - b;
      d = (2.0 + rm / 256.0) * e.r * e.r + 4.0 * e.g * e.g + (2.0 + (255.0 - rm) / 256.0) * e.b * e.b;
    } else {
      vec3 e = lab - q;
      d = e.x * e.x + 2.0 * dot(e.yz, e.yz);
    }
    if (d < bestD) { bestD = d; best = p; }
  }
  }
  return best;
}

// Straight-alpha sample one texel away; outside the input frame counts as empty.
vec4 at(vec2 o) {
  vec2 uv = vTextureCoord + o * uInputPixel.zw;
  if (uv.x < uInputClamp.x || uv.y < uInputClamp.y || uv.x > uInputClamp.z || uv.y > uInputClamp.w) return vec4(0.0);
  vec4 t = texture(uTexture, uv);
  return t.a > 0.0 ? vec4(t.rgb / t.a, t.a) : vec4(0.0);
}

vec2 dir4(int k) {
  return k == 0 ? vec2(0.0, -1.0) : k == 1 ? vec2(-1.0, 0.0) : k == 2 ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
}

vec3 ink(vec3 c) { return uOutline == 2 ? uInk : mix(deepTone(c), uInk, uInkMix); }

void main(void) {
  vec4 raw = texture(uTexture, vTextureCoord);
  vec4 t = at(vec2(0.0));

  // Empty (or see-through: nets, glows): an outline around an opaque neighbour, else untouched.
  if (t.a < 0.5) {
    if (uOutline != 0) {
      for (int k = 0; k < 4; k++) {
        vec4 n = at(dir4(k));
        if (n.a >= 0.5) { finalColor = vec4(snap(ink(n.rgb)), 1.0); return; }
      }
    }
    finalColor = raw;
    return;
  }

  vec3 c = t.rgb;
  vec3 lab = oklab(c);
  vec3 outc = c;
  bool lined = false;
  // Where two clearly different colours touch, the darker side becomes the outline.
  if (uOutline != 0) {
    for (int k = 0; k < 4; k++) {
      vec4 n = at(dir4(k));
      if (n.a < 0.5) continue;
      vec3 nl = oklab(n.rgb);
      if (distance(nl, lab) > uEdge && nl.x > lab.x + 0.02) { lined = true; break; }
    }
    if (lined) outc = ink(c);
  }
  // The top edge of a shape catches the light.
  if (!lined && uRim > 0.0) {
    vec4 up = at(vec2(0.0, -1.0));
    if (up.a < 0.5 || distance(oklab(up.rgb), lab) > uEdge) outc = mix(c, lightTone(c), uRim);
  }
  finalColor = vec4(snap(outc) * t.a, t.a);
}
`;

/**
 * A filter that draws flat art (scenery, shapes, text) in an art style, so a world drawn with
 * plain Graphics matches pixel-rig characters: outlines on the darker side of colour edges,
 * a lit top edge, and the style's palette. Returns null when the style leaves flat art as it
 * is (classic). Apply it to the layers behind and around the characters, not to the
 * characters themselves (they are already styled). WebGL only; render at the art's native
 * pixel size (resolution 1) so one texel is one art pixel.
 *
 * ```ts
 * const f = styleFilter("harvest");
 * backdrop.filters = f ? [f] : [];
 * ```
 */
export function styleFilter(style?: ArtStyle | StyleName | null): Filter | null {
  const p = flatStyleParams(style);
  if (!p) return null;
  const n = Math.min(MAX_COLOURS, p.palette.length);
  const data = new Uint8Array(MAX_COLOURS * 4);
  p.palette.slice(0, n).forEach((c, i) => data.set([c[0], c[1], c[2], 255], i * 4));
  const palette = new Texture({
    source: new BufferImageSource({ resource: data, width: MAX_COLOURS, height: 1, scaleMode: "nearest" }),
  });
  return new Filter({
    glProgram: GlProgram.from({ vertex, fragment, name: "pixel-rig-style" }),
    resources: {
      uPalette: palette.source,
      styleUniforms: {
        uOutline: { value: p.outline, type: "i32" },
        uInk: { value: new Float32Array(p.ink.map((v) => v / 255)), type: "vec3<f32>" },
        uInkMix: { value: p.inkMix, type: "f32" },
        uRim: { value: p.rimLight, type: "f32" },
        uEdge: { value: p.edge, type: "f32" },
        uCount: { value: n, type: "i32" },
        uMatch: { value: p.match, type: "i32" },
        uNeutrals: { value: p.neutrals ? 1 : 0, type: "i32" },
      },
    },
    // Outlines may land one pixel outside a layer's own bounds.
    padding: 1,
    resolution: 1,
    antialias: "off",
  });
}
