import { CURVE_SIZE, LOG_EXPOSURE_MAX, LOG_EXPOSURE_MIN, MIDDLE_GRAY } from "../film-model";
import { TC_SIZE } from "../stocks";

export const MAX_BLUR_RADIUS = 48;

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
uniform vec4 uPhotoMap; // pixel to texture coordinate: offset, scale
uniform bool uLinear; // RAW: values are scene light, without a camera look
uniform mat3 uToSrgb;

const float CONTRAST = 1.35;
const float PEAK = 1.03;
const float GRAY = ${MIDDLE_GRAY};
const float GRAY_ODDS = (GRAY / PEAK) / (1.0 - GRAY / PEAK);

vec3 photoAt(vec2 pixel) {
  return max(texture(uPhoto, pixel * uPhotoMap.zw + uPhotoMap.xy, -0.5).rgb, 0.0);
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
out vec4 color;

void main() {
  vec3 value = photoAt(gl_FragCoord.xy + uOrigin);
  float clipped = smoothstep(0.85, 1.0, max(value.r, max(value.g, value.b)) / uClip);
  vec3 light = uLinear ? value : mix(value, undoCameraCurve(value), uFlatten);
  vec3 xyz = max(uToXyz * (light * exp2(uLights * clipped)), 0.0);
  float sum = xyz.x + xyz.y + xyz.z;
  vec2 xy = xyz.xy / max(sum, 1e-10);
  vec2 tc = clamp(vec2(xy.y / max(1.0 - xy.x, 1e-10), (1.0 - xy.x) * (1.0 - xy.x)), 0.0, 1.0);
  vec3 layers = texture(uExposure, (tc * ${(TC_SIZE - 1).toFixed(1)} + 0.5) / ${TC_SIZE.toFixed(1)}).rgb;
  color = vec4(min(layers * sum * uGain, 60000.0), 1.0);
}`;

const BLUR_INPUT = `
uniform ivec2 uSize;
uniform int uRadius;
uniform vec3 uNarrow[${MAX_BLUR_RADIUS + 1}];

ivec2 inside(ivec2 p) {
  return clamp(p, ivec2(0), uSize - 1);
}
`;

/** Light spreads as a narrow and a wide bell curve. Both are blurred sideways first, then up and down. */
export const SPREAD_ACROSS = `${HEADER}${BLUR_INPUT}
uniform sampler2D uInput;
uniform vec3 uWide[${MAX_BLUR_RADIUS + 1}];
layout(location = 0) out vec4 narrow;
layout(location = 1) out vec4 wide;

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 center = texelFetch(uInput, p, 0).rgb;
  vec3 a = center * uNarrow[0];
  vec3 b = center * uWide[0];

  for (int i = 1; i <= uRadius; i++) {
    vec3 pair = texelFetch(uInput, inside(p - ivec2(i, 0)), 0).rgb + texelFetch(uInput, inside(p + ivec2(i, 0)), 0).rgb;
    a += pair * uNarrow[i];
    b += pair * uWide[i];
  }

  narrow = vec4(a, 1.0);
  wide = vec4(b, 1.0);
}`;

export const SPREAD_DOWN = `${HEADER}${BLUR_INPUT}
uniform sampler2D uInput;
uniform sampler2D uInputWide;
uniform sampler2D uSharp;
uniform vec3 uWide[${MAX_BLUR_RADIUS + 1}];
uniform vec3 uWideShare;
uniform float uSharpen;
out vec4 color;

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 a = texelFetch(uInput, p, 0).rgb * uNarrow[0];
  vec3 b = texelFetch(uInputWide, p, 0).rgb * uWide[0];

  for (int i = 1; i <= uRadius; i++) {
    ivec2 up = inside(p - ivec2(0, i));
    ivec2 down = inside(p + ivec2(0, i));
    a += (texelFetch(uInput, up, 0).rgb + texelFetch(uInput, down, 0).rgb) * uNarrow[i];
    b += (texelFetch(uInputWide, up, 0).rgb + texelFetch(uInputWide, down, 0).rgb) * uWide[i];
  }

  vec3 light = mix(a, b, uWideShare);

  if (uSharpen > 0.0) {
    vec3 sharp = texelFetch(uSharp, p, 0).rgb;
    light = sharp * pow((sharp + 1e-3) / (light + 1e-3), vec3(uSharpen));
  }

  color = vec4(light, 1.0);
}`;

export const BLUR = `${HEADER}${BLUR_INPUT}
uniform sampler2D uInput;
uniform ivec2 uDirection;
out vec4 color;

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 sum = texelFetch(uInput, p, 0).rgb * uNarrow[0];

  for (int i = 1; i <= uRadius; i++) {
    sum += (texelFetch(uInput, inside(p - uDirection * i), 0).rgb + texelFetch(uInput, inside(p + uDirection * i), 0).rgb) * uNarrow[i];
  }

  color = vec4(sum, 1.0);
}`;

/** Averages 2x2 pixels by sampling between them. */
export const HALVE = `${HEADER}
uniform sampler2D uInput;
uniform vec2 uTexel;
out vec4 color;

void main() {
  color = texture(uInput, gl_FragCoord.xy * uTexel);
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

/** Adds the light that bounced off the film base, then finds how much each layer holds back the others. */
export const INHIBIT = `${HEADER}${CURVES}
uniform sampler2D uInput;
uniform sampler2D uHalation;
uniform vec4 uHalationMap;
uniform vec3 uHalationAmount;
uniform mat3 uCouplers;
uniform vec3 uDensityMax;
uniform bool uPositive;
layout(location = 0) out vec4 exposure;
layout(location = 1) out vec4 inhibition;

vec3 log10(vec3 value) {
  return log2(value + 1e-6) * 0.30102999566;
}

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 light = texelFetch(uInput, p, 0).rgb;

  vec3 bounced = texture(uHalation, gl_FragCoord.xy * uHalationMap.zw + uHalationMap.xy).rgb;
  vec3 logged = log10((light + uHalationAmount * bounced) / (1.0 + uHalationAmount));
  vec3 density = densityAt(logged, 0.0);
  exposure = vec4(logged, 1.0);
  inhibition = vec4(uCouplers * (uPositive ? uDensityMax - density : density), 1.0);
}`;

/** Develops the film, adds grain, and looks up the printed and scanned colour. */
export const FINISH = `${HEADER}${PHOTO}${CURVES}
uniform sampler2D uLogExposure;
uniform sampler2D uInhibition;
uniform sampler3D uLut;
uniform vec2 uOrigin;
uniform vec3 uDensityMax;
uniform float uDensityScale; // LUT range relative to the densest film value
uniform float uLutSize;
uniform float uGrain;
uniform float uGrainColor;
uniform float uGrainCell; // distance between grain samples, in pixels
uniform float uGrainSpread; // width of one grain, in cells
uniform uint uSeed;
uniform float uStrength;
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

vec3 random(ivec2 cell, uint seed) {
  return vec3(scramble(uvec3(ivec3(cell, 0)) + uvec3(0u, 0u, seed)) >> 8u) / 16777216.0;
}

vec3 grainAt(vec2 pixel) {
  vec2 position = pixel / uGrainCell;
  ivec2 cell = ivec2(floor(position));
  vec3 sum = vec3(0.0);
  float total = 0.0;

  for (int y = -2; y <= 2; y++) {
    for (int x = -2; x <= 2; x++) {
      vec2 away = vec2(cell + ivec2(x, y)) + 0.5 - position;
      float weight = exp(-dot(away, away) / (2.0 * uGrainSpread * uGrainSpread));
      sum += weight * (random(cell + ivec2(x, y), uSeed) - 0.5);
      total += weight;
    }
  }

  // A uniform random number has a variance of 1/12.
  vec3 noise = sum / total * 3.46410162;

  return mix(noise.ggg, noise, uGrainColor);
}

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec2 pixel = gl_FragCoord.xy + uOrigin;
  vec3 density = densityAt(texelFetch(uLogExposure, p, 0).rgb - texelFetch(uInhibition, p, 0).rgb, 1.0);

  if (uGrain > 0.0) {
    density += uGrain * curveAt(density / uDensityMax, 2.0) * grainAt(pixel);
  }

  vec3 position = clamp(density / (uDensityMax * uDensityScale), 0.0, 1.0);
  vec3 film = texture(uLut, (position * (uLutSize - 1.0) + 0.5) / uLutSize).rgb;
  vec3 result = uStrength < 1.0 ? mix(originalAt(pixel), film, uStrength) : film;
  color = vec4(result + uDither * (random(ivec2(pixel), uSeed + 7u) - 0.5) / 255.0, 1.0);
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
