import { oklabMatrices, RGB_TO_XYZ, multiply } from "../color";
import { EDIT_CURVE_SIZE, MIX_HUES } from "../edit";
import { CURVE_SIZE, LOG_EXPOSURE_MAX, LOG_EXPOSURE_MIN, MIDDLE_GRAY } from "../film-model";
import { MIX_COLORS } from "../settings";
import { TC_SIZE } from "../stocks";
import type { Mat3 } from "../types";

/** Wider blurs are done on a smaller picture. */
export const BLUR_RADIUS = 12;

const HEADER = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler3D;
`;

export const VERTEX = `#version 300 es
void main() {
  vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

/** Reads the photo and knows both of its looks: linear scene light, and the original as a normal picture. */
const PHOTO = `
uniform sampler2D uPhoto;
uniform mat3 uPhotoMap; // pixel to texture coordinate: crop, turn and the part of the photo in the texture
uniform bool uLinear; // RAW: values are scene light, without a camera look
uniform mat3 uToSrgb;
uniform mat3 uToWide; // from sRGB to P3

const float CONTRAST = 1.35;
const float PEAK = 1.03;
const float GRAY = ${MIDDLE_GRAY};
const float GRAY_ODDS = (GRAY / PEAK) / (1.0 - GRAY / PEAK);

vec3 photoAt(vec2 pixel) {
  return max(texture(uPhoto, (uPhotoMap * vec3(pixel, 1.0)).xy, -0.5).rgb, 0.0);
}

// For steps that work on each channel, which need the same space in every browser. Pure sRGB red is at the limit in
// sRGB, and would become far too bright there, but it is not in P3. Rounding can go below zero.
vec3 widen(vec3 value) {
  return max(uToWide * value, 0.0);
}

// A typical camera curve: contrast in the middle, soft shoulders at both ends.
vec3 cameraCurve(vec3 light) {
  vec3 odds = GRAY_ODDS * pow(light / GRAY, vec3(CONTRAST));

  return PEAK * odds / (1.0 + odds);
}

vec3 undoCameraCurve(vec3 value) {
  vec3 y = value / PEAK;

  return GRAY * pow(y / (1.0 - y) / GRAY_ODDS, vec3(1.0 / CONTRAST));
}

vec3 encode(vec3 value) {
  vec3 v = clamp(value, 0.0, 1.0);

  return mix(v * 12.92, 1.055 * pow(v, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, v));
}

vec3 originalAt(vec2 pixel) {
  vec3 value = photoAt(pixel);

  return encode(uToSrgb * (uLinear ? cameraCurve(value) : value));
}
`;

/** Photo to exposure of the three film layers. */
export const EXPOSE = `${HEADER}${PHOTO}
uniform sampler2D uExposure;
uniform vec2 uOrigin;
uniform mat3 uToXyz;
uniform vec3 uGain;
uniform float uFlatten;
uniform float uLights;
uniform float uClip; // value at which the camera lost all detail
uniform float uLamps; // how many times brighter than white lamps are. Above zero, uPhoto has to be the whole photo
uniform sampler2D uLampLight;
out vec4 color;

void main() {
  vec3 value = widen(photoAt(gl_FragCoord.xy + uOrigin));
  float brightest = max(value.r, max(value.g, value.b)) / uClip;
  vec3 light = uLinear ? value : mix(value, undoCameraCurve(value), uFlatten);

  // Everything but lamps is no brighter than a white thing in the sun.
  if (uLamps > 0.0) {
    light *= min(1.0, 1.0 / max(light.r, max(light.g, light.b)));
    light += texture(uLampLight, (uPhotoMap * vec3(gl_FragCoord.xy + uOrigin, 1.0)).xy).rgb * uLamps;
  }

  vec3 xyz = max(uToXyz * (light * exp2(uLights * smoothstep(0.85, 1.0, brightest))), 0.0);
  float sum = xyz.x + xyz.y + xyz.z;
  vec2 xy = xyz.xy / max(sum, 1e-10);
  vec2 tc = clamp(vec2(xy.y / max(1.0 - xy.x, 1e-10), (1.0 - xy.x) * (1.0 - xy.x)), 0.0, 1.0);
  vec3 layers = texture(uExposure, (tc * ${(TC_SIZE - 1).toFixed(1)} + 0.5) / ${TC_SIZE.toFixed(1)}).rgb;
  color = vec4(min(layers * sum * uGain, 60000.0), 1.0);
}`;

/**
 * What the search for lamps needs to know of the whole photo: how bright each place looks, and how much of it is white
 * without any detail. Each pixel of the photo is limited to what a screen can show before anything is averaged, so a
 * lamp in a RAW file cannot make the darkness around itself look bright.
 */
export const SCENE = `${HEADER}${PHOTO}
uniform float uClip;
uniform vec3 uLuminance;
out vec4 color;

void main() {
  vec2 seen = vec2(0.0);

  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 place = (uPhotoMap * vec3(gl_FragCoord.xy + vec2(x, y) / 3.0, 1.0)).xy;
      vec3 value = widen(max(textureLod(uPhoto, place, 0.0).rgb, 0.0));
      float look = dot(min(uLinear ? cameraCurve(value) : value, 1.0), uLuminance);
      seen += vec2(look, smoothstep(0.94, 1.0, max(value.r, max(value.g, value.b)) / uClip));
    }
  }

  color = vec4(seen / 9.0, 0.0, 1.0);
}`;

/**
 * The light of lamps. A phone writes a lamp and a white flower as the same white, but the lamp can be a hundred times
 * brighter. White without any detail, in a dark place of a dark photo, is a lamp.
 */
export const LAMPS = `${HEADER}${PHOTO}
uniform sampler2D uScene;
out vec4 color;

// The average of a square, whose sides are twice this share of the long side of the photo.
float lightAround(vec2 place, float reach) {
  vec2 size = vec2(textureSize(uPhoto, 0));
  vec2 stride = max(size.x, size.y) / size * reach / 3.5;
  float level = log2(max(1.0, reach / 3.5 * float(textureSize(uScene, 0).x)));
  float sum = 0.0;

  for (int y = -3; y <= 3; y++) {
    for (int x = -3; x <= 3; x++) {
      sum += textureLod(uScene, place + vec2(x, y) * stride, level).r;
    }
  }

  return sum / 49.0;
}

void main() {
  vec2 place = (uPhotoMap * vec3(gl_FragCoord.xy, 1.0)).xy;
  // Single white pixels are wet leaves and other small sparks.
  float lamp = smoothstep(0.5, 1.0, textureLod(uScene, place, 0.0).g);

  if (lamp > 0.0) {
    // The light of a large lamp is spread over its glass or paper.
    lamp *= mix(1.0, 0.02, smoothstep(0.25, 0.5, lightAround(place, 0.02)));
    lamp *= 1.0 - smoothstep(0.1, 0.2, lightAround(place, 0.1));
    // The smallest picture of the scene is the average of all of it.
    lamp *= 1.0 - smoothstep(0.08, 0.13, textureLod(uScene, vec2(0.5), 99.0).r);
  }

  vec3 light = widen(max(textureLod(uPhoto, place, 0.0).rgb, 0.0));
  color = vec4(light / max(1e-4, max(light.r, max(light.g, light.b))) * lamp, 1.0);
}`;

/** One direction of a bell curve, with its own width for each layer. */
export const BLUR = `${HEADER}
uniform sampler2D uInput;
uniform ivec2 uSize; // used part of the input
uniform ivec2 uDirection;
uniform int uRadius;
uniform vec3 uKernel[${BLUR_RADIUS + 1}];
out vec4 color;

vec3 at(ivec2 p) {
  return texelFetch(uInput, clamp(p, ivec2(0), uSize - 1), 0).rgb;
}

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 sum = at(p) * uKernel[0];

  for (int i = 1; i <= uRadius; i++) {
    sum += (at(p - uDirection * i) + at(p + uDirection * i)) * uKernel[i];
  }

  color = vec4(sum, 1.0);
}`;

/**
 * Reads a picture that may be smaller than the one being drawn. Its size is the part of the texture in use. The
 * map holds the scale from this drawing to the picture, and where the drawing starts in it.
 */
const SCALED = `
vec3 scaledAt(sampler2D image, vec2 size, vec3 map) {
  return texture(image, min(gl_FragCoord.xy * map.x + map.yz, size - 0.5) / vec2(textureSize(image, 0))).rgb;
}
`;

export const COPY = `${HEADER}
uniform sampler2D uInput;
out vec4 color;

void main() {
  color = vec4(texelFetch(uInput, ivec2(gl_FragCoord.xy), 0).rgb, 1.0);
}`;

/** Averages 2x2 pixels by sampling between them. */
export const HALVE = `${HEADER}${SCALED}
uniform sampler2D uInput;
uniform vec2 uInputSize;
uniform vec3 uInputMap;
out vec4 color;

void main() {
  color = vec4(scaledAt(uInput, uInputSize, uInputMap), 1.0);
}`;

/** Puts the two bell curves of spread light together. */
export const SPREAD = `${HEADER}${SCALED}
uniform sampler2D uInput;
uniform sampler2D uNarrow;
uniform vec2 uNarrowSize;
uniform vec3 uNarrowMap;
uniform sampler2D uWide;
uniform vec2 uWideSize;
uniform vec3 uWideMap;
uniform vec3 uWideShare;
uniform float uSharpen;
out vec4 color;

void main() {
  vec3 light = mix(
    scaledAt(uNarrow, uNarrowSize, uNarrowMap),
    scaledAt(uWide, uWideSize, uWideMap),
    uWideShare
  );

  if (uSharpen > 0.0) {
    vec3 sharp = texelFetch(uInput, ivec2(gl_FragCoord.xy), 0).rgb;
    light = sharp * pow((sharp + 1e-3) / (light + 1e-3), vec3(uSharpen));
  }

  color = vec4(light, 1.0);
}`;

const CURVES = `
uniform sampler2D uCurves;

vec3 curveAt(vec3 position, float row) {
  vec3 x = (clamp(position, 0.0, 1.0) * ${(CURVE_SIZE - 1).toFixed(1)} + 0.5) / ${CURVE_SIZE.toFixed(1)};
  float y = (row + 0.5) / 3.0;

  return vec3(texture(uCurves, vec2(x.r, y)).r, texture(uCurves, vec2(x.g, y)).g, texture(uCurves, vec2(x.b, y)).b);
}

vec3 densityAt(vec3 logExposure, float row) {
  return curveAt((logExposure - (${LOG_EXPOSURE_MIN.toFixed(1)})) / ${(LOG_EXPOSURE_MAX - LOG_EXPOSURE_MIN).toFixed(1)}, row);
}
`;

/** Adds the light that leaked in and that bounced off the film base, then finds how much each layer holds back the others. */
export const INHIBIT = `${HEADER}${CURVES}
uniform sampler2D uInput;
uniform sampler2D uHalation;
uniform vec4 uHalationMap;
uniform vec3 uHalationAmount;
uniform vec3 uLeak;
uniform float uLeakPlace;
uniform vec2 uShape; // sides of the picture, where the long one is 1
uniform mat3 uCouplers;
uniform vec3 uDensityMax;
uniform bool uPositive;
layout(location = 0) out vec4 exposure;
layout(location = 1) out vec4 inhibition;

vec3 log10(vec3 value) {
  return log2(value + 1e-6) * 0.30102999566;
}

// A wide glow at the edge, and a narrow beam that reaches further into the picture.
float leakAt(vec2 place) {
  float angle = uLeakPlace * 6.28318530718;
  vec2 outward = vec2(cos(angle), sin(angle));
  vec2 middle = uShape / 2.0;
  vec2 room = middle / max(abs(outward), 1e-4);
  vec2 away = outward * min(room.x, room.y) - (place * uShape - middle);
  float depth = max(0.0, dot(away, outward));
  float side = dot(away, vec2(-outward.y, outward.x));
  float uneven = 1.0 + 0.25 * sin(side * 11.0 + angle * 3.0) + 0.15 * sin(side * 23.0 + 1.0);
  float glow = exp(-depth / (0.09 * uneven) - side * side / 0.18);
  float beam = side - 0.12 - depth * 0.25;

  return glow + 0.12 * exp(-depth / 0.3 - beam * beam / 0.004);
}

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec2 place = gl_FragCoord.xy * uHalationMap.zw + uHalationMap.xy;
  vec3 light = texelFetch(uInput, p, 0).rgb;
  vec3 bounced = texture(uHalation, place).rgb;
  light = (light + uHalationAmount * bounced) / (1.0 + uHalationAmount);

  if (uLeak.r > 0.0) {
    light += uLeak * leakAt(place);
  }

  vec3 logged = log10(light);
  vec3 density = densityAt(logged, 0.0);
  exposure = vec4(logged, 1.0);
  inhibition = vec4(uCouplers * (uPositive ? uDensityMax - density : density), 1.0);
}`;

const { toLms, toLab, fromLab, toRgb } = oklabMatrices();
/** Columns come first in GLSL. */
const glsl = (m: Mat3) =>
  `mat3(${[0, 3, 6, 1, 4, 7, 2, 5, 8].map((i) => m[i]!.toFixed(10)).join(", ")})`;
const FIRST_HUE = MIX_HUES[MIX_COLORS[0]];
/** The hues of the mixer counted from the first one, which comes again at the end of the circle. */
const HUE_STOPS = [...MIX_COLORS.map((color) => MIX_HUES[color] - FIRST_HUE), 360];

/**
 * Edits of the finished picture: clarity, curves, single colours, tints and dark corners. All of it works on the
 * colours of the screen, like in other photo editors.
 */
const EDIT = `
uniform sampler2D uOverview; // the whole photo, small
uniform mat3 uOverviewMap;
uniform float uClarity;
uniform bool uUseCurves;
uniform sampler2D uEditCurves;
uniform bool uUseMixer;
uniform vec3 uMixer[${MIX_COLORS.length}]; // hue, saturation, lightness
uniform float uVibrance;
uniform bool uUseTones;
uniform vec3 uTones[3]; // shadows, middle tones, highlights: a, b, lightness
uniform float uToneBalance;
uniform vec2 uVignette; // strength, start
uniform vec2 uFrame; // size of the whole picture in pixels

const float HUES[${HUE_STOPS.length}] = float[](${HUE_STOPS.map((hue) => ((hue * Math.PI) / 180).toFixed(6)).join(", ")});
const float TURN = 6.28318530718;

vec3 decode(vec3 v) {
  return mix(v / 12.92, pow((v + 0.055) / 1.055, vec3(2.4)), step(0.04045, v));
}

vec3 toOklab(vec3 rgb) {
  vec3 lms = ${glsl(multiply(toLms, RGB_TO_XYZ.srgb))} * decode(rgb);

  return ${glsl(toLab)} * (sign(lms) * pow(abs(lms), vec3(1.0 / 3.0)));
}

// A colour that the screen cannot show gets paler until it fits. Its lightness stays.
vec3 fromOklab(vec3 lab) {
  vec3 cone = ${glsl(fromLab)} * lab;
  vec3 rgb = ${glsl(toRgb)} * (cone * cone * cone);
  float gray = clamp(lab.x * lab.x * lab.x, 0.0, 1.0);
  vec3 away = rgb - gray;
  vec3 room = mix(vec3(gray), vec3(1.0 - gray), step(0.0, away)) / max(abs(away), 1e-6);

  return encode(gray + away * min(1.0, min(room.r, min(room.g, room.b))));
}

// Smooth reading of a strongly reduced picture. Plain reading would show its pixels as diamonds.
vec3 softAt(vec2 place, float level) {
  vec2 size = vec2(textureSize(uOverview, int(level)));
  vec2 p = place * size - 0.5;
  vec2 f = fract(p);
  vec2 base = floor(p) + 0.5;
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
  vec2 w1 = 2.0 / 3.0 - 0.5 * f * f * (2.0 - f);
  vec2 w3 = f * f * f / 6.0;
  vec2 w2 = 1.0 - w0 - w1 - w3;
  vec2 low = base - 1.0 + w1 / (w0 + w1);
  vec2 high = base + 1.0 + w3 / (w2 + w3);
  vec2 share = w2 + w3;

  return mix(
    mix(textureLod(uOverview, low / size, level).rgb, textureLod(uOverview, vec2(high.x, low.y) / size, level).rgb, share.x),
    mix(textureLod(uOverview, vec2(low.x, high.y) / size, level).rgb, textureLod(uOverview, high / size, level).rgb, share.x),
    share.y
  );
}

// Compares each place with its surroundings, about one twentieth of the photo wide.
vec3 clarify(vec3 result, vec2 pixel) {
  vec2 place = (uOverviewMap * vec3(pixel, 1.0)).xy;
  ivec2 size = textureSize(uOverview, 0);
  float level = max(0.0, log2(float(max(size.x, size.y)) / 24.0));
  vec3 around = mix(softAt(place, floor(level)), softAt(place, floor(level) + 1.0), fract(level));
  float detail = log2((dot(widen(photoAt(pixel)), LIGHTNESS) + 0.002) / (dot(widen(around), LIGHTNESS) + 0.002));
  float light = dot(result, LIGHTNESS);

  // Black and white stay where they are.
  return clamp(result * exp2(uClarity * 2.0 * light * (1.0 - light) * detail / (1.0 + abs(detail))), 0.0, 1.0);
}

vec3 mixColors(vec3 lab) {
  float chroma = length(lab.yz);

  if (chroma < 1e-4) {
    return lab;
  }

  float hue = atan(lab.z, lab.y);
  float position = mod(hue - ${((FIRST_HUE * Math.PI) / 180).toFixed(6)}, TURN);
  int i = 0;

  while (i < ${MIX_COLORS.length - 1} && position >= HUES[i + 1]) {
    i++;
  }

  vec3 change = mix(uMixer[i], uMixer[(i + 1) % ${MIX_COLORS.length}], smoothstep(HUES[i], HUES[i + 1], position));
  // Grays have no colour to change, and grain would flicker between two of them.
  change.xz *= smoothstep(0.0, 0.05, chroma);
  hue += change.x;
  chroma *= (1.0 + change.y) * (1.0 + uVibrance * (1.0 - smoothstep(0.0, 0.2, chroma)));

  return vec3(lab.x * exp2(0.6 * change.z), chroma * cos(hue), chroma * sin(hue));
}

vec3 tintTones(vec3 lab) {
  float light = pow(clamp(lab.x, 0.0, 1.0), exp2(-uToneBalance));
  float shadows = 1.0 - smoothstep(0.1, 0.6, light);
  float highlights = smoothstep(0.5, 0.95, light);
  vec3 tint = uTones[0] * shadows + uTones[1] * (1.0 - shadows - highlights) + uTones[2] * highlights;

  // Pure black and white cannot get lighter or darker, or they would turn into a flat gray.
  return lab + vec3(tint.z * 4.0 * lab.x * (1.0 - lab.x), tint.xy);
}

vec3 edit(vec3 result, vec2 pixel) {
  if (uClarity != 0.0) {
    result = clarify(result, pixel);
  }

  if (uUseCurves) {
    vec3 x = (clamp(result, 0.0, 1.0) * ${(EDIT_CURVE_SIZE - 1).toFixed(1)} + 0.5) / ${EDIT_CURVE_SIZE.toFixed(1)};
    result = vec3(texture(uEditCurves, vec2(x.r, 0.5)).r, texture(uEditCurves, vec2(x.g, 0.5)).g, texture(uEditCurves, vec2(x.b, 0.5)).b);
  }

  if (uUseMixer || uUseTones) {
    vec3 lab = toOklab(clamp(result, 0.0, 1.0));
    lab = uUseMixer ? mixColors(lab) : lab;
    result = fromOklab(uUseTones ? tintTones(lab) : lab);
  }

  if (uVignette.x != 0.0) {
    float corner = smoothstep(uVignette.y, 1.0, length(pixel / uFrame * 2.0 - 1.0) / 1.41421356);
    result = uVignette.x < 0.0
      ? result * (1.0 + uVignette.x * corner)
      : mix(result, vec3(1.0), uVignette.x * corner);
  }

  return result;
}
`;

/** Develops the film, adds grain, looks up the printed and scanned colour, and edits the result. */
export const FINISH = `${HEADER}${PHOTO}${CURVES}${SCALED}
const vec3 LIGHTNESS = vec3(0.2126, 0.7152, 0.0722);
${EDIT}
uniform sampler2D uLogExposure;
uniform sampler2D uInhibition;
uniform vec2 uInhibitionSize;
uniform vec3 uInhibitionMap;
uniform sampler3D uLut;
uniform vec2 uOrigin;
uniform vec3 uDensityMax;
uniform float uDensityScale; // LUT range relative to the densest film value
uniform float uLutSize;
uniform float uGrain; // strength of the fine grain that all layers share
uniform float uGrainCell; // distance between grain samples, in pixels
uniform float uGrainSpread; // width of one grain, in cells
uniform int uGrainReach; // how many cells away a grain can still be seen
uniform float uBlotch; // strength of the coarse grain that each layer has of its own
uniform float uBlotchCell; // width of one blotch, in pixels
uniform uint uSeed;
uniform float uStrength;
uniform bool uMono; // black and white film
uniform float uDust; // share of the places for dust that have some
uniform float uDustTone;
uniform float uMillimetres; // size of a pixel on the film
uniform mat3 uFilmMap; // pixel to millimetres on the film, x along its length
uniform float uDither;
out vec4 color;

// PCG3D, Jarzynski and Olano 2020.
uvec3 scramble(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;

  return v;
}

// A uniform random number has a variance of 1/12.
const float NOISE_SCALE = 3.46410162;

vec3 random(ivec2 cell, uint seed) {
  return vec3(scramble(uvec3(ivec3(cell, 0)) + uvec3(0u, 0u, seed)) >> 8u) / 16777216.0;
}

float grainAt(vec2 pixel) {
  vec2 position = pixel / uGrainCell;
  ivec2 cell = ivec2(floor(position));
  float sum = 0.0;
  float total = 0.0;

  for (int y = -uGrainReach; y <= uGrainReach; y++) {
    for (int x = -uGrainReach; x <= uGrainReach; x++) {
      vec2 away = vec2(cell + ivec2(x, y)) + 0.5 - position;
      float weight = exp(-dot(away, away) / (2.0 * uGrainSpread * uGrainSpread));
      sum += weight * (random(cell + ivec2(x, y), uSeed).x - 0.5);
      total += weight;
    }
  }

  return sum / total * NOISE_SCALE;
}

vec3 blotchAt(vec2 pixel) {
  vec2 position = pixel / uBlotchCell - 0.5;
  ivec2 cell = ivec2(floor(position));
  vec2 f = smoothstep(0.0, 1.0, position - vec2(cell));
  vec4 weight = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y);
  vec3 sum = weight.x * random(cell, uSeed + 1u) +
    weight.y * random(cell + ivec2(1, 0), uSeed + 1u) +
    weight.z * random(cell + ivec2(0, 1), uSeed + 1u) +
    weight.w * random(cell + ivec2(1, 1), uSeed + 1u);

  // Between two samples the noise is an average. Dividing by the length of the weights keeps its strength.
  return (sum - 0.5) / length(weight) * NOISE_SCALE;
}

// How much of a pixel is under something this far away. What is smaller than a pixel covers only this share of it.
float covers(float away, float halfWidth, float share) {
  return clamp((halfWidth - away) / uMillimetres + 0.5, 0.0, min(1.0, share));
}

float lineAt(float away, float halfWidth) {
  return covers(away, halfWidth, 2.0 * halfWidth / uMillimetres);
}

// One speck at most in each square, and far enough from its sides that no other square has to know.
float speckAt(vec2 place, float square, float largest, uint seed) {
  ivec2 cell = ivec2(floor(place / square));
  vec3 a = random(cell, seed);
  vec3 b = random(cell, seed + 1u);

  if (a.z > uDust * 0.5) {
    return 0.0;
  }

  vec2 away = place - (vec2(cell) + 0.15 + 0.7 * a.xy) * square;
  float angle = atan(away.y, away.x) + b.y * TURN;
  float radius = largest * mix(0.25, 1.0, b.x * b.x * b.x) * (1.0 + 0.3 * sin(2.0 * angle) + 0.15 * sin(5.0 * angle));

  float share = 3.14159 * radius * radius / (uMillimetres * uMillimetres);

  return covers(length(away), radius, share) * mix(0.5, 1.0, b.z);
}

float hairAt(vec2 place, uint seed) {
  const float SQUARE = 9.0;
  ivec2 cell = ivec2(floor(place / SQUARE));
  vec3 a = random(cell, seed);
  vec3 b = random(cell, seed + 1u);

  if (a.z > uDust * 0.4) {
    return 0.0;
  }

  vec2 away = place - (vec2(cell) + 0.3 + 0.4 * a.xy) * SQUARE;
  float angle = b.x * TURN;
  vec2 along = vec2(cos(angle), sin(angle));
  float x = dot(away, along);
  float reach = mix(0.5, 1.8, b.y);
  float bend = (b.z - 0.5) * 1.2;
  float y = dot(away, vec2(-along.y, along.x)) - bend * x * x - 0.12 * sin(x * 3.0 + b.z * TURN);
  float slope = 2.0 * bend * x + 0.36 * cos(x * 3.0 + b.z * TURN);

  return lineAt(abs(y) / sqrt(1.0 + slope * slope), 0.025) * (1.0 - smoothstep(reach - 0.15, reach, abs(x))) * 0.85;
}

// Fine lines from sand in the camera, while the film was wound on. The longest reach into the squares next to theirs.
float scratchAt(vec2 place, uint seed) {
  const vec2 SQUARE = vec2(36.0, 2.0);
  ivec2 cell = ivec2(floor(place / SQUARE));
  float sum = 0.0;

  for (int i = -1; i <= 1; i++) {
    vec3 a = random(cell + ivec2(i, 0), seed);
    vec3 b = random(cell + ivec2(i, 0), seed + 1u);

    if (a.z > uDust * 0.25) {
      continue;
    }

    vec2 away = place - (vec2(cell + ivec2(i, 0)) + vec2(a.y, 0.2 + 0.6 * a.x)) * SQUARE;
    float y = away.y - 0.05 * sin(away.x * 0.35 + b.z * TURN);
    float reach = mix(2.0, 20.0, b.x);
    float broken = 0.6 + 0.4 * sin(away.x * 2.3 + b.y * TURN) * sin(away.x * 0.9);
    sum = max(sum, lineAt(abs(y), 0.013) * (1.0 - smoothstep(reach * 0.6, reach, abs(away.x))) * broken * 0.7);
  }

  return sum;
}

float dustAt(vec2 pixel) {
  vec2 place = (uFilmMap * vec3(pixel, 1.0)).xy;

  return max(
    max(speckAt(place, 2.5, 0.13, uSeed + 20u), speckAt(place + 50.0, 1.0, 0.045, uSeed + 30u)),
    max(hairAt(place, uSeed + 40u), scratchAt(place, uSeed + 50u))
  );
}

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec2 pixel = gl_FragCoord.xy + uOrigin;
  vec3 inhibition = scaledAt(uInhibition, uInhibitionSize, uInhibitionMap);
  vec3 density = densityAt(texelFetch(uLogExposure, p, 0).rgb - inhibition, 1.0);

  if (uGrain + uBlotch > 0.0) {
    vec3 strength = curveAt(density / uDensityMax, 2.0);
    // Equal in all layers, so that it only makes the picture lighter and darker.
    vec3 noise = vec3(uGrain * dot(strength, LIGHTNESS) * grainAt(pixel));

    if (uBlotch > 0.0) {
      noise += uBlotch * strength * blotchAt(pixel);
    }

    density += noise;
  }

  vec3 position = clamp(density / (uDensityMax * uDensityScale), 0.0, 1.0);
  vec3 film = texture(uLut, (position * (uLutSize - 1.0) + 0.5) / uLutSize).rgb;
  vec3 result = uStrength < 1.0 ? mix(originalAt(pixel), film, uStrength) : film;

  if (uMono) {
    result = vec3(dot(result, LIGHTNESS));
  }

  if (uDust > 0.0) {
    result = mix(result, vec3(uDustTone), dustAt(pixel));
  }

  result = edit(result, pixel);
  color = vec4(result + uDither * (random(ivec2(pixel), uSeed + 7u).x - 0.5) / 255.0, 1.0);
}`;

/** Draws the finished picture on screen, next to or behind the original. */
export const PRESENT = `${HEADER}${PHOTO}
uniform sampler2D uFilm;
uniform vec2 uOffset; // top left corner of the picture on the canvas
uniform vec2 uOrigin;
uniform float uCanvasHeight;
uniform float uSplit; // the original is shown left of this canvas position
out vec4 color;

void main() {
  vec2 point = vec2(gl_FragCoord.x, uCanvasHeight - gl_FragCoord.y);
  vec2 local = point - uOffset;
  vec3 result = point.x < uSplit ? originalAt(local + uOrigin) : texelFetch(uFilm, ivec2(local), 0).rgb;
  color = vec4(result, 1.0);
}`;
