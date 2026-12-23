export type Vec3 = [number, number, number];
/** Row-major 3x3 matrix. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

export interface FilmInfo {
  id: string;
  name: string;
  type: "negative" | "positive";
  use: "still" | "cine";
  antihalation: "strong" | "weak" | "no";
  /** Paper the film was made to be printed on. Slide films are scanned directly and have none. */
  paper: string | null;
  /** Diffuse RMS granularity x1000. */
  granularity: number;
  /** Grain particle area in square micrometres that produces that granularity. */
  grainArea: number;
  /** Chromaticity of the light the film is balanced for. */
  referenceXy: [number, number];
  /** Enlarger filters (cyan, magenta, yellow) that print gray as gray, per paper. */
  filters: Record<string, Vec3>;
}

export interface PaperInfo {
  id: string;
  name: string;
  light: "D50" | "K75P";
}

export interface FilmData {
  info: FilmInfo;
  /** Layer exposure per chromaticity, half floats, TC_SIZE x TC_SIZE x 3. */
  exposure: Uint16Array<ArrayBuffer>;
  /** Density of each layer over log exposure, 256 x 3. */
  density: Float32Array;
  /** Grain variance over density, GRAIN_SAMPLES x 3. */
  grain: Float32Array;
  /** Spectral density of each dye, 81 x 3. */
  dyes: Float32Array;
  /** Spectral density of the film base, 81. */
  base: Float32Array;
  /** Log spectral sensitivity of each layer, 81 x 3. */
  sensitivity: Float32Array;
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
