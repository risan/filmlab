export type Vec3 = [number, number, number];
/** Row-major 3x3 matrix. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

export interface FilmInfo {
  id: string;
  name: string;
  /** A digital camera has no density. The signal that it sends to a screen takes its place. */
  type: "negative" | "positive" | "digital";
  /** Black and white: the three layers are equal and add up to the silver in the film. */
  mono: boolean;
  use: "still" | "cine" | "instant";
  antihalation: "strong" | "weak" | "no";
  /** How strongly developed layers hold back each other: rows give, columns receive. */
  couplers: Mat3;
  /** Enlarger filters (cyan, magenta, yellow) that print gray as gray, per paper. */
  filters: Record<string, Vec3>;
  /** Only of a digital camera: from the light of its signal to linear Rec. 709. */
  screen?: Mat3;
  /** A digital camera whose colours are a measured table, after `screen`. */
  table?: true;
}

export interface PaperInfo {
  id: string;
  name: string;
  mono: boolean;
  light: "D50" | "K75P";
}

export interface FilmData {
  info: FilmInfo;
  /** Layer exposure per chromaticity, half floats, TC_SIZE x TC_SIZE x 3. */
  exposure: Uint16Array<ArrayBuffer>;
  /** Density of each layer over log exposure, 256 x 3. */
  density: Float32Array;
  /** Strength of the grain over density, for an area of one square micrometre, GRAIN_SAMPLES x 3. */
  grain: Float32Array;
  /** Spectral density of each dye, 81 x 3. */
  dyes: Float32Array;
  /** Spectral density of the film base, 81. */
  base: Float32Array;
  /** Log spectral sensitivity of each layer, 81 x 3. */
  sensitivity: Float32Array;
  /** Colours that a digital camera shows, over the lightness, a* and b* of the scene. See camera-table.ts. */
  table?: Uint16Array;
}

export interface PaperData {
  info: PaperInfo;
  sensitivity: Float32Array;
  dyes: Float32Array;
  base: Float32Array;
  centers: Float32Array;
  amplitudes: Float32Array;
  sigmas: Float32Array;
}

export interface CoreData {
  cmfs: Float32Array;
  lights: Record<"D50" | "K75P" | "TH-KG3", Float32Array>;
  enlargerFilters: Float32Array;
  papers: Record<string, PaperData>;
}

/** Everything the GPU needs to know about one film, paper and set of colour settings. */
export interface Tables {
  key: string;
  filmId: string;
  exposure: Uint16Array<ArrayBuffer>;
  /** Rows of CURVE_SIZE RGBA samples: final curves, curves before couplers, grain. */
  curves: Float32Array<ArrayBuffer>;
  /** How strongly developed layers hold back each other: rows give, columns receive. */
  couplers: Mat3;
  /** Film density to display colour, lutSize^3 RGBA, sRGB-encoded. */
  lut: Float32Array<ArrayBuffer>;
  lutSize: number;
  densityMax: Vec3;
  /** Extra exposure that keeps middle gray in place when the scan levels are stretched. */
  grayOffsetEv: number;
}
