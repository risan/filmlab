import { XYZ_TO_SRGB, multiply, RGB_TO_XYZ } from "../color";
import {
  CURVE_SIZE,
  DENSITY_HEADROOM,
  filmTraits,
  layerExposure,
  normalCdf,
  sceneMatrix,
} from "../film-model";
import { FORMATS, type Settings } from "../settings";
import { filmInfo, TC_SIZE } from "../stocks";
import type { FilmInfo, Tables, Vec3 } from "../types";
import { Context, kernelRadius, Program, type Target, type TargetFormat } from "./context";
import type { PhotoLook, PhotoTexture } from "./photo";
import {
  BLUR,
  EXPOSE,
  FINISH,
  HALVE,
  INHIBIT,
  MAX_BLUR_RADIUS,
  PRESENT,
  SPREAD_ACROSS,
  SPREAD_DOWN,
} from "./shaders";

/** The photo at the size it is drawn, and the part of it that is needed. */
export interface View {
  frameWidth: number;
  frameHeight: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Shot {
  photo: PhotoTexture;
  /** Whole photo at a moderate size: light from far away reaches every part of the picture. */
  overview: PhotoTexture;
  look: PhotoLook;
  /** Changes when the photo changes. */
  id: string;
  seed: number;
}

export interface TableTextures {
  tables: Tables;
  exposure: WebGLTexture;
  curves: WebGLTexture;
  lut: WebGLTexture;
}

export type SplitMode = { kind: "single"; split: number } | { kind: "beside" };

const HALATION_MAP_LIMIT = 1024;

/**
 * Light spread inside the emulsion, in micrometres: a sharp core plus a long tail, written as two bell curves
 * with the same total width.
 */
const SPREAD = {
  narrow: [7.3, 7.3, 6.8] as Vec3,
  wide: [23.4, 24.4, 22.9] as Vec3,
  wideShare: [0.294, 0.245, 0.252] as Vec3,
};
/** Three bounces between film base and emulsion, each half as strong as the last, as two bell curves. */
const BOUNCE = { narrow: 1, wide: 1.55, wideShare: 0.43 };
/** Width of a dye cloud, in micrometres. */
const GRAIN_WIDTH = 4;
/** Lab scanners sharpen the picture, which makes grain stand out more than on the film itself. Estimate. */
const SCAN_SHARPENING = 1.4;

interface Physical {
  film: FilmInfo;
  /** Size of one pixel on the film, in micrometres. */
  pixel: number;
}

interface ExposeInput {
  photo: PhotoTexture;
  look: PhotoLook;
  frameWidth: number;
  frameHeight: number;
  x: number;
  y: number;
}

/** Owns the GPU programs. Every picture is drawn through a Pipeline. */
export class Renderer {
  readonly context: Context;
  readonly programs;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.context = new Context(canvas);
    const { gl } = this.context;
    this.programs = {
      expose: new Program(gl, EXPOSE),
      spreadAcross: new Program(gl, SPREAD_ACROSS),
      spreadDown: new Program(gl, SPREAD_DOWN),
      blur: new Program(gl, BLUR),
      halve: new Program(gl, HALVE),
      inhibit: new Program(gl, INHIBIT),
      finish: new Program(gl, FINISH),
      present: new Program(gl, PRESENT),
    };

    for (const program of Object.values(this.programs)) {
      program.check();
    }
  }

  upload(tables: Tables): TableTextures {
    return this.context.create(
      () => ({
        tables,
        exposure: this.context.halfTable(TC_SIZE, tables.exposure),
        curves: this.context.table(CURVE_SIZE, 3, tables.curves),
        lut: this.context.cube(tables.lutSize, tables.lut),
      }),
      (textures) => this.release(textures),
    );
  }

  uploadPhoto(make: (context: Context) => PhotoTexture): PhotoTexture {
    return this.context.create(
      () => make(this.context),
      (photo) => this.releasePhoto(photo),
    );
  }

  release(textures: TableTextures | undefined): void {
    if (textures) {
      this.context.delete(textures.exposure, textures.curves, textures.lut);
    }
  }

  releasePhoto(photo: PhotoTexture | undefined): void {
    this.context.delete(photo?.texture);
  }

  setPhoto(
    program: Program,
    photo: PhotoTexture,
    look: PhotoLook,
    frameWidth: number,
    frameHeight: number,
  ): void {
    program
      .texture("uPhoto", photo.texture)
      .float(
        "uPhotoMap",
        -photo.left / photo.width,
        -photo.top / photo.height,
        1 / (frameWidth * photo.width),
        1 / (frameHeight * photo.height),
      )
      .int("uLinear", look.linear ? 1 : 0)
      .matrix("uToSrgb", multiply(XYZ_TO_SRGB, RGB_TO_XYZ[look.space]));
  }

  expose(
    target: Target,
    width: number,
    height: number,
    input: ExposeInput,
    textures: TableTextures,
    settings: Settings,
  ): void {
    const { gl } = this.context;
    const film = filmInfo(settings.film);
    const gain = layerExposure(settings, textures.tables.grayOffsetEv).map((ev) => 2 ** ev);
    this.context.attach([target]);
    gl.viewport(0, 0, width, height);
    const program = this.programs.expose.use();
    this.setPhoto(program, input.photo, input.look, input.frameWidth, input.frameHeight);
    program
      .texture("uExposure", textures.exposure)
      .float("uOrigin", input.x, input.y)
      .matrix("uToXyz", sceneMatrix(input.look.space, film, settings))
      .float("uGain", ...gain)
      .float("uFlatten", settings.flatten / 100)
      .float("uLights", settings.lights + filmTraits(film).lights)
      .float("uClip", input.look.clip)
      .draw();
  }

  clear(background: Vec3): void {
    const { gl } = this.context;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(...background, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  /** Draws a finished picture on the visible canvas. */
  present(shot: Shot, film: Target, view: View, mode: SplitMode, background: Vec3): void {
    const { gl } = this.context;
    const { width, height } = this.canvas;
    this.clear(background);
    gl.enable(gl.SCISSOR_TEST);
    const program = this.programs.present.use();
    this.setPhoto(program, shot.photo, shot.look, view.frameWidth, view.frameHeight);
    program
      .texture("uFilm", film.texture)
      .float("uOrigin", view.x, view.y)
      .float("uCanvasHeight", height);
    const areas =
      mode.kind === "beside"
        ? [
            { left: 0, width: width / 2, split: width },
            { left: width / 2, width: width / 2, split: 0 },
          ]
        : [{ left: 0, width, split: mode.split }];

    for (const area of areas) {
      const x = Math.round(area.left + (area.width - view.width) / 2);
      const y = Math.round((height - view.height) / 2);
      gl.scissor(x, height - y - view.height, view.width, view.height);
      program.float("uOffset", x, y).float("uSplit", area.split).draw();
    }

    gl.disable(gl.SCISSOR_TEST);
  }
}

type Working = Record<"light" | "spread" | "first" | "second", Target>;

/** Runs the steps of the film simulation and keeps the results, so a change only repeats what it affects. */
export class Pipeline {
  /**
   * Working memory. Each picture is used twice: `first` and `second` hold the sideways blur and later the
   * exposure and the inhibition; `light` is free again once its light has spread.
   */
  private targets?: Working;
  private halation?: { key: string; map: Target };
  private output?: Target;
  private lightKey = "";
  private inhibitKey = "";
  /** Everything above and all temporary pictures, so nothing is left behind when a step fails. */
  private readonly owned = new Set<Target>();

  constructor(
    private readonly renderer: Renderer,
    private readonly outputFormat: "byte" | "half" = "byte",
  ) {}

  dispose(): void {
    this.dropTargets();
    this.free(...this.owned);
    this.halation = undefined;
    this.output = undefined;
  }

  private target(width: number, height: number, format: TargetFormat): Target {
    const target = this.renderer.context.target(width, height, format);
    this.owned.add(target);

    return target;
  }

  private free(...targets: (Target | undefined)[]): void {
    for (const target of targets) {
      if (target) {
        this.owned.delete(target);
        this.renderer.context.delete(target.texture);
      }
    }
  }

  private dropTargets(): void {
    this.free(...Object.values(this.targets ?? {}));
    this.targets = undefined;
    this.lightKey = "";
    this.inhibitKey = "";
  }

  /**
   * `capacity` is the largest size this pipeline will draw, so tiles of different sizes can share memory.
   * After an error nothing is kept, so the next try starts from the beginning.
   */
  render(
    shot: Shot,
    textures: TableTextures,
    settings: Settings,
    view: View,
    capacity = { width: view.width, height: view.height },
  ): Target {
    try {
      return this.run(shot, textures, settings, view, capacity);
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  private run(
    shot: Shot,
    textures: TableTextures,
    settings: Settings,
    view: View,
    capacity: { width: number; height: number },
  ): Target {
    const { context, programs } = this.renderer;
    const { gl } = context;
    const { width, height } = view;
    const film = filmInfo(settings.film);
    const pixel =
      (FORMATS[settings.format]!.width * 1000) / Math.max(view.frameWidth, view.frameHeight);
    const physical: Physical = { film, pixel };

    if (
      !this.output ||
      !this.targets ||
      this.output.width !== capacity.width ||
      this.output.height !== capacity.height
    ) {
      this.free(this.output);
      this.dropTargets();
      const half = () => this.target(capacity.width, capacity.height, "half");
      this.output = this.target(capacity.width, capacity.height, this.outputFormat);
      this.targets = { light: half(), spread: half(), first: half(), second: half() };
    }

    const { targets } = this;

    const place = [shot.id, view.frameWidth, view.frameHeight, view.x, view.y, width, height].join(
      "|",
    );
    const exposureKey = [
      shot.id,
      settings.film,
      settings.warmth,
      settings.tint,
      settings.flatten,
      settings.lights,
      settings.format,
      ...layerExposure(settings, textures.tables.grayOffsetEv),
    ].join("|");
    const lightKey = [place, exposureKey, settings.softness].join("|");
    const lightChanged = lightKey !== this.lightKey;

    if (lightChanged) {
      this.drawLight(targets, shot, textures, settings, view, physical);
      this.lightKey = lightKey;
    }

    const inhibitKey = [
      lightKey,
      settings.halation,
      settings.halationSize,
      settings.halationWarmth,
      settings.couplers,
      settings.couplerRadius,
      settings.development,
      film.type === "positive" ? settings.contrast : 0,
    ].join("|");

    if (inhibitKey !== this.inhibitKey) {
      this.drawInhibition(targets, shot, textures, settings, view, physical, exposureKey);
      this.inhibitKey = inhibitKey;
    }

    const spread = Math.max(0.1, (GRAIN_WIDTH * settings.grainSize) / 100 / pixel);
    const cell = Math.max(1, spread);
    const area = (cell * pixel) ** 2;
    context.attach([this.output]);
    gl.viewport(0, 0, width, height);
    const finish = programs.finish.use();
    this.renderer.setPhoto(finish, shot.photo, shot.look, view.frameWidth, view.frameHeight);
    finish
      .texture("uCurves", textures.curves)
      .texture("uLogExposure", targets.first.texture)
      .texture("uInhibition", targets.second.texture)
      .texture("uLut", textures.lut, gl.TEXTURE_3D)
      .float("uOrigin", view.x, view.y)
      .float("uDensityMax", ...textures.tables.densityMax.map((value) => value / DENSITY_HEADROOM))
      .float("uDensityScale", DENSITY_HEADROOM)
      .float("uLutSize", textures.tables.lutSize)
      .float("uGrain", (settings.grain / 100) * SCAN_SHARPENING * Math.sqrt(film.grainArea / area))
      .float("uGrainColor", settings.grainColor / 100)
      .float("uGrainCell", cell)
      .float("uGrainSpread", spread / cell)
      .seed("uSeed", shot.seed)
      .float("uStrength", settings.strength / 100)
      .float("uDither", this.outputFormat === "byte" ? 1 : 0)
      .draw();

    return this.output;
  }

  private drawLight(
    targets: Working,
    shot: Shot,
    textures: TableTextures,
    settings: Settings,
    view: View,
    { pixel }: Physical,
  ): void {
    this.renderer.expose(
      targets.light,
      view.width,
      view.height,
      { ...view, photo: shot.photo, look: shot.look },
      textures,
      settings,
    );
    // Negative softness sharpens against the normal amount of spread.
    const scale = (settings.softness < 0 ? 1 : settings.softness / 100) / pixel;
    this.spread(
      {
        input: targets.light,
        output: targets.spread,
        first: targets.first,
        second: targets.second,
      },
      view,
      SPREAD.narrow.map((value) => value * scale) as Vec3,
      SPREAD.wide.map((value) => value * scale) as Vec3,
      SPREAD.wideShare,
      Math.max(0, -settings.softness / 100),
    );
  }

  private spread(
    { input, output, first, second }: Record<"input" | "output" | "first" | "second", Target>,
    size: { width: number; height: number },
    narrowSigma: Vec3,
    wideSigma: Vec3,
    wideShare: Vec3,
    sharpen: number,
  ): void {
    const { context, programs } = this.renderer;
    const { gl } = context;
    const radius = kernelRadius(wideSigma, MAX_BLUR_RADIUS);
    const narrowKernel = blurKernel(narrowSigma, radius);
    const wideKernel = blurKernel(wideSigma, radius);
    gl.viewport(0, 0, size.width, size.height);
    context.attach([first, second]);
    programs.spreadAcross
      .use()
      .texture("uInput", input.texture)
      .int("uSize", size.width, size.height)
      .int("uRadius", radius)
      .vectors("uNarrow", narrowKernel)
      .vectors("uWide", wideKernel)
      .draw();
    context.attach([output]);
    programs.spreadDown
      .use()
      .texture("uInput", first.texture)
      .texture("uInputWide", second.texture)
      .texture("uSharp", input.texture)
      .int("uSize", size.width, size.height)
      .int("uRadius", radius)
      .vectors("uNarrow", narrowKernel)
      .vectors("uWide", wideKernel)
      .float("uWideShare", ...wideShare)
      .float("uSharpen", sharpen)
      .draw();
  }

  private drawInhibition(
    targets: Working,
    shot: Shot,
    textures: TableTextures,
    settings: Settings,
    view: View,
    physical: Physical,
    exposureKey: string,
  ): void {
    const { context, programs } = this.renderer;
    const { gl } = context;
    const { film, pixel } = physical;
    const halation = this.halationMap(shot, textures, settings, view, physical, exposureKey);
    const amounts = halationAmounts(film, settings);
    context.attach([targets.first, targets.second]);
    gl.viewport(0, 0, view.width, view.height);
    const program = programs.inhibit
      .use()
      .texture("uInput", targets.spread.texture)
      .texture("uHalation", halation.texture)
      .texture("uCurves", textures.curves)
      .float(
        "uHalationMap",
        view.x / view.frameWidth,
        view.y / view.frameHeight,
        1 / view.frameWidth,
        1 / view.frameHeight,
      )
      .float("uHalationAmount", ...amounts)
      .float("uDensityMax", ...textures.tables.densityMax.map((value) => value / DENSITY_HEADROOM))
      .int("uPositive", film.type === "positive" ? 1 : 0);
    // Rows give and columns receive, so the shader needs the transposed matrix.
    const m = textures.tables.couplers;
    program.matrix("uCouplers", [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]).draw();

    const sigma = settings.couplerRadius / pixel;

    if (sigma < 0.2) {
      return;
    }

    const radius = kernelRadius([sigma, sigma, sigma], MAX_BLUR_RADIUS);
    const kernel = blurKernel([sigma, sigma, sigma], radius);

    for (const [from, to, x, y] of [
      [targets.second, targets.light, 1, 0],
      [targets.light, targets.second, 0, 1],
    ] as const) {
      context.attach([to]);
      programs.blur
        .use()
        .texture("uInput", from.texture)
        .int("uSize", view.width, view.height)
        .int("uRadius", radius)
        .int("uDirection", x, y)
        .vectors("uNarrow", kernel)
        .draw();
    }
  }

  private halationMap(
    shot: Shot,
    textures: TableTextures,
    settings: Settings,
    view: View,
    { film }: Physical,
    exposureKey: string,
  ): Target {
    const key = [
      exposureKey,
      settings.halationSize,
      Math.min(HALATION_MAP_LIMIT, Math.max(view.frameWidth, view.frameHeight)),
    ].join("|");

    if (this.halation?.key === key) {
      return this.halation.map;
    }

    const { context, programs } = this.renderer;
    const { gl } = context;
    const sigma = (filmTraits(film).halationSigma * settings.halationSize) / 100;
    const frame = FORMATS[settings.format]!.width * 1000;
    const long = Math.round(
      Math.min(
        HALATION_MAP_LIMIT,
        Math.max(view.frameWidth, view.frameHeight),
        Math.max(64, (frame / sigma) * 2),
      ),
    );
    const ratio = long / Math.max(view.frameWidth, view.frameHeight);
    const width = Math.max(1, Math.round(view.frameWidth * ratio));
    const height = Math.max(1, Math.round(view.frameHeight * ratio));
    const [large, small, first, second, map] = [2, 1, 1, 1, 1].map((n) =>
      this.target(width * n, height * n, "half"),
    ) as [Target, Target, Target, Target, Target];

    this.renderer.expose(
      large,
      width * 2,
      height * 2,
      {
        photo: shot.overview,
        look: shot.look,
        frameWidth: width * 2,
        frameHeight: height * 2,
        x: 0,
        y: 0,
      },
      textures,
      settings,
    );
    context.attach([small]);
    gl.viewport(0, 0, width, height);
    programs.halve
      .use()
      .texture("uInput", large.texture)
      .float("uTexel", 1 / width, 1 / height)
      .draw();
    const pixels = (sigma * long) / frame;
    const sigmas = (scale: number) => [pixels * scale, pixels * scale, pixels * scale] as Vec3;
    const share: Vec3 = [BOUNCE.wideShare, BOUNCE.wideShare, BOUNCE.wideShare];
    this.spread(
      { input: small, output: map, first, second },
      { width, height },
      sigmas(BOUNCE.narrow),
      sigmas(BOUNCE.wide),
      share,
      0,
    );
    this.free(large, small, first, second, this.halation?.map);
    this.halation = { key, map };

    return map;
  }
}

/** Pixels around a tile that influence it. */
export function tileMargin(settings: Settings, frameWidth: number, frameHeight: number): number {
  const pixel = (FORMATS[settings.format]!.width * 1000) / Math.max(frameWidth, frameHeight);
  const softness = settings.softness < 0 ? 1 : settings.softness / 100;
  const spread = kernelRadius(
    SPREAD.wide.map((value) => (value * softness) / pixel) as Vec3,
    MAX_BLUR_RADIUS,
  );
  const coupler = settings.couplerRadius / pixel;

  return spread + kernelRadius([coupler, coupler, coupler], MAX_BLUR_RADIUS) + 1;
}

export function halationAmounts(film: FilmInfo, settings: Settings): Vec3 {
  const [red, green, blue] = filmTraits(film).halation;
  const strength = settings.halation / 100;
  // Red light travels deepest. A warmer glow means less green in it, a neutral glow means more.
  const warmth = 2 ** (-settings.halationWarmth / 50);

  return [red * strength, green * strength * warmth, blue * strength * warmth];
}

/** Share of a bell curve that falls on each pixel, for three channels. */
export function blurKernel(sigmas: Vec3, radius: number): Float32Array {
  const kernel = new Float32Array((MAX_BLUR_RADIUS + 1) * 3);

  sigmas.forEach((sigma, channel) => {
    let total = 0;

    for (let i = 0; i <= radius; i++) {
      const share =
        sigma < 0.05
          ? Number(i === 0)
          : normalCdf((i + 0.5) / sigma) - normalCdf((i - 0.5) / sigma);
      kernel[i * 3 + channel] = share;
      total += i === 0 ? share : 2 * share;
    }

    for (let i = 0; i <= radius; i++) {
      kernel[i * 3 + channel]! /= total;
    }
  });

  return kernel;
}
