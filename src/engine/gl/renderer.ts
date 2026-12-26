import { SRGB_TO_P3, XYZ_TO_SRGB, multiply, RGB_TO_XYZ } from "../color";
import type { Framing } from "../crop";
import {
  curvesKey,
  EDIT_CURVE_SIZE,
  EDIT_KEYS,
  editCurves,
  mixerValues,
  toneValues,
  usesCurves,
  usesMixer,
  usesTones,
} from "../edit";
import {
  CURVE_SIZE,
  DENSITY_HEADROOM,
  filmTraits,
  filmWidth,
  layerExposure,
  normalCdf,
  paperFor,
  sceneMatrix,
} from "../film-model";
import type { Settings } from "../settings";
import { filmInfo, LAB_SCAN, TC_SIZE } from "../stocks";
import type { FilmInfo, Mat3, Tables, Vec3 } from "../types";
import { Context, Program, type Target, type TargetFormat } from "./context";
import type { PhotoLook, PhotoTexture } from "./photo";
import {
  BLUR,
  BLUR_RADIUS,
  EXPOSE,
  FINISH,
  HALVE,
  INHIBIT,
  LAMPS,
  PRESENT,
  SCENE,
  SPREAD,
} from "./shaders";

const UNCHANGED: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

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
  /** The part of the photo that is in the picture. */
  framing: Pick<Framing, "toPhoto" | "reach" | "photo">;
  /** Changes when the photo or its crop changes. */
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
/** Both sides of the picture in which lamps are found, whatever shape the photo has. */
const LAMP_GRID = { width: 1024, height: 1024 };
/** A bell curve reaches this many sigmas. The rest is too weak to see. */
const REACH = 3;
/** Pictures are made this much smaller at most. */
const SMALLEST_SCALE = 1 / 16;
/** Blurs that are narrower than this, in pixels, are left out. */
const NARROWEST = 0.1;
/** Pixels of the halation map per sigma of its blur. With fewer, small lamps lose their glow. */
const HALATION_DETAIL = 2;

/**
 * Light spread inside the emulsion, in micrometres: a sharp core plus a long tail, written as two bell curves
 * with the same total width.
 */
const EMULSION = {
  narrow: [7.3, 7.3, 6.8] as Vec3,
  wide: [23.4, 24.4, 22.9] as Vec3,
  wideShare: [0.294, 0.245, 0.252] as Vec3,
};
/** Width of a dye cloud, in micrometres. */
const GRAIN_WIDTH = 4;
/**
 * In scans, the grain of the three layers looks the same up close. Only coarse blotches, this wide in micrometres,
 * have a colour of their own. Measured in a lab scan of Portra 400.
 */
const BLOTCH_WIDTH = 60;
/** Grain in the same scan is stronger than on the film itself. An enlarger does not sharpen like the scanner. */
const SCAN_SHARPENING = 1.6;

/** Light of a leak on each layer, where middle gray is 1. The base of the film lets mostly red light through. */
const LEAK: Vec3 = [40, 12, 2];

interface Physical {
  film: FilmInfo;
  /** Size of one pixel on the film, in micrometres. */
  pixel: number;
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
      scene: new Program(gl, SCENE),
      lamps: new Program(gl, LAMPS),
      blur: new Program(gl, BLUR),
      halve: new Program(gl, HALVE),
      spread: new Program(gl, SPREAD),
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
        exposure: this.context.pixels(
          tables.exposure,
          TC_SIZE,
          { x: 0, y: 0, width: TC_SIZE, height: TC_SIZE },
          false,
        ),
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
    { look, framing }: Shot,
    frame: Pick<View, "frameWidth" | "frameHeight">,
  ): void {
    program
      .texture("uPhoto", photo.texture)
      .matrix("uPhotoMap", textureMap(photo, framing, frame))
      .int("uLinear", look.linear ? 1 : 0)
      .matrix("uToWide", look.space === "srgb" ? SRGB_TO_P3 : UNCHANGED)
      .matrix("uToSrgb", multiply(XYZ_TO_SRGB, RGB_TO_XYZ[look.space]));
  }

  /** Turns `photo`, all of the shot or a part of it, into the exposure of the film layers. */
  expose(
    target: Target,
    view: View,
    shot: Shot,
    photo: PhotoTexture,
    textures: TableTextures,
    settings: Settings,
    /** Only works with a `photo` that is all of the shot. */
    lamps?: { stops: number; light: Target },
  ): void {
    const { look } = shot;
    const gain = layerExposure(settings, textures.tables.grayOffsetEv).map((ev) => 2 ** ev);
    this.context.attach([target]);
    this.context.gl.viewport(0, 0, view.width, view.height);
    const program = this.programs.expose.use();
    this.setPhoto(program, photo, shot, view);
    program
      .texture("uExposure", textures.exposure)
      .float("uOrigin", view.x, view.y)
      .matrix("uToXyz", sceneMatrix(look.space === "srgb" ? "p3" : look.space, settings))
      .float("uGain", ...gain)
      .float("uFlatten", settings.flatten / 100)
      .float("uLights", settings.lights)
      .float("uLamps", lamps ? 2 ** lamps.stops : 0)
      .texture("uLampLight", (lamps?.light ?? photo).texture)
      .float("uClip", look.clip)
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
  present(
    shot: Shot,
    film: Target,
    view: View,
    mode: SplitMode,
    top: number,
    background: Vec3,
  ): void {
    const { gl } = this.context;
    const { width, height } = this.canvas;
    this.clear(background);
    gl.enable(gl.SCISSOR_TEST);
    const program = this.programs.present.use();
    this.setPhoto(program, shot.photo, shot, view);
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
      gl.scissor(x, height - top - view.height, view.width, view.height);
      program.float("uOffset", x, top).float("uSplit", area.split).draw();
    }

    gl.disable(gl.SCISSOR_TEST);
  }
}

type Size = Pick<View, "width" | "height">;
type Frame = Pick<View, "frameWidth" | "frameHeight">;

/**
 * A picture in the corner of a texture. Strongly blurred ones are kept at a smaller size. Their pixels always
 * lie on the same grid over the whole photo, so a picture stays the same when another part of it is drawn.
 */
interface Picture extends Size {
  target: Target;
  /** 1 for full size, 0.5 for half and so on. */
  scale: number;
  /** Place of the first pixel in the whole photo, counted in pixels of this scale. */
  x: number;
  y: number;
}

/** Runs the steps of the film simulation and keeps the results, so a change only repeats what it affects. */
export class Pipeline {
  /** Four pictures of working memory. One holds `light`; the other steps share the rest. */
  private targets: Target[] = [];
  private output?: Target;
  private outputKey = "";
  /** Exposure of the layers after light has spread in the emulsion. */
  private light?: { key: string; target: Target };
  private developed?: { key: string; exposure: Target; inhibition: Picture };
  private halation?: { key: string; map: Target };
  /** The light of the lamps in a whole photo. */
  private lamps?: { photo: WebGLTexture; light: Target };
  private editCurves?: { key: string; texture: WebGLTexture };
  /** Everything above and all temporary pictures, so nothing is left behind when a step fails. */
  private readonly owned = new Set<Target>();

  constructor(
    private readonly renderer: Renderer,
    private readonly outputFormat: TargetFormat = "byte",
  ) {}

  dispose(): void {
    this.free(...this.owned);
    this.halation = undefined;
    this.lamps = undefined;
    this.output = undefined;
    this.renderer.context.delete(this.editCurves?.texture);
    this.editCurves = undefined;
  }

  private target({ width, height }: Size, format: TargetFormat = "half", mipmaps = false): Target {
    const target = this.renderer.context.target(width, height, format, mipmaps);
    this.owned.add(target);

    return target;
  }

  private free(...targets: Target[]): void {
    for (const target of targets) {
      this.owned.delete(target);
      this.renderer.context.delete(target.texture);
    }
  }

  private allocate(size: Size): void {
    this.free(...this.targets, ...(this.output ? [this.output] : []));
    this.light = undefined;
    this.developed = undefined;
    this.outputKey = "";
    this.output = this.target(size, this.outputFormat);
    this.targets = [];

    for (let i = 0; i < 4; i++) {
      this.targets.push(this.target(size));
    }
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
    capacity: Size = view,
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
    capacity: Size,
  ): Target {
    const film = filmInfo(settings.film);
    const physical: Physical = { film, pixel: pixelSize(settings, view, shot.framing.reach) };

    if (this.output?.width !== capacity.width || this.output.height !== capacity.height) {
      this.allocate(capacity);
    }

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
    const lightKey = [
      exposureKey,
      view.frameWidth,
      view.frameHeight,
      view.x,
      view.y,
      view.width,
      view.height,
      settings.softness,
    ].join("|");

    if (lightKey !== this.light?.key) {
      this.light = {
        key: lightKey,
        target: this.drawLight(shot, textures, settings, view, physical),
      };
    }

    const developKey = [
      lightKey,
      settings.halation,
      settings.halationSize,
      settings.halationWarmth,
      settings.couplers,
      settings.couplerRadius,
      settings.development,
      settings.leak,
      settings.leakPlace,
      film.type === "negative" ? 0 : settings.contrast,
    ].join("|");

    if (developKey !== this.developed?.key) {
      this.developed = {
        key: developKey,
        ...this.develop(this.light.target, shot, textures, settings, view, physical, exposureKey),
      };
    }

    const outputKey = [
      developKey,
      textures.tables.key,
      settings.grain,
      settings.grainSize,
      settings.grainColor,
      settings.strength,
      ...EDIT_KEYS.map((key) => settings[key]),
      shot.seed,
    ].join("|");

    if (outputKey !== this.outputKey) {
      this.finish(this.output!, this.developed, shot, textures, settings, view, physical);
      this.outputKey = outputKey;
    }

    // The caller may read the pixels, also when nothing had to be drawn.
    this.renderer.context.attach([this.output!]);

    return this.output!;
  }

  private finish(
    output: Target,
    { exposure, inhibition }: { exposure: Target; inhibition: Picture },
    shot: Shot,
    textures: TableTextures,
    settings: Settings,
    view: View,
    { film, pixel }: Physical,
  ): void {
    const { context, programs } = this.renderer;
    const { gl } = context;
    const spread = Math.max(0.1, (GRAIN_WIDTH * settings.grainSize) / 100 / pixel);
    const cell = Math.max(1, spread);
    const blotch = Math.max(1, (BLOTCH_WIDTH * settings.grainSize) / 100 / pixel);
    const paper = paperFor(film, settings);
    const sharpening = paper === null || paper === LAB_SCAN ? SCAN_SHARPENING : 1;
    const grain = ((settings.grain / 100) * sharpening) / pixel;
    // Fine grain stays at every position of the slider: the blotches take at most two thirds.
    const ownShare = settings.grainColor / (settings.grainColor + 50);
    // Making a texture takes the place of one that is in use, so this comes before all others.
    const curves = this.curveTexture(settings);
    context.attach([output]);
    gl.viewport(0, 0, view.width, view.height);
    const program = programs.finish.use();
    this.renderer.setPhoto(program, shot.photo, shot, view);
    setPicture(program, "uInhibition", inhibition, view);
    program
      .texture("uCurves", textures.curves)
      .texture("uLogExposure", exposure.texture)
      .texture("uLut", textures.lut, gl.TEXTURE_3D)
      .float("uOrigin", view.x, view.y)
      .float("uDensityMax", ...textures.tables.densityMax.map((value) => value / DENSITY_HEADROOM))
      .float("uDensityScale", DENSITY_HEADROOM)
      .float("uLutSize", textures.tables.lutSize)
      .float("uGrain", (grain * Math.sqrt(1 - ownShare)) / cell)
      .float("uGrainCell", cell)
      .float("uGrainSpread", spread / cell)
      .int("uGrainReach", Math.min(2, Math.floor((spread / cell) * REACH)))
      .float("uBlotch", (grain * Math.sqrt(ownShare)) / blotch)
      .float("uBlotchCell", blotch)
      .seed("uSeed", shot.seed)
      .float("uStrength", settings.strength / 100)
      .int("uMono", film.mono ? 1 : 0)
      .float("uDust", settings.dust / 100)
      .float("uDustTone", film.type === "positive" ? 0.03 : 0.95)
      .float("uMillimetres", pixel / 1000)
      .matrix("uFilmMap", filmMap(settings, shot.framing, view))
      .float("uDither", this.outputFormat === "byte" ? 1 : 0);
    this.setEdits(program, curves, shot, settings, view);
    program.draw();
  }

  /** What is not in use is switched off, so a picture without edits stays exactly as it was. */
  private setEdits(
    program: Program,
    curves: WebGLTexture | undefined,
    shot: Shot,
    settings: Settings,
    view: View,
  ): void {
    program
      .texture("uOverview", shot.overview.texture)
      .matrix("uOverviewMap", textureMap(shot.overview, shot.framing, view))
      .float("uClarity", settings.clarity / 100)
      .int("uUseCurves", usesCurves(settings) ? 1 : 0)
      .texture("uEditCurves", curves ?? shot.overview.texture)
      .int("uUseMixer", usesMixer(settings) ? 1 : 0)
      .vectors("uMixer", mixerValues(settings))
      .float("uVibrance", settings.vibrance / 100)
      .int("uUseTones", usesTones(settings) ? 1 : 0)
      .vectors("uTones", toneValues(settings))
      .float("uToneBalance", settings.toneBalance / 100)
      .float("uVignette", (settings.vignette / 100) * 0.8, (settings.vignetteSize / 100) * 0.9)
      .float("uFrame", view.frameWidth, view.frameHeight);
  }

  private curveTexture(settings: Settings): WebGLTexture | undefined {
    if (!usesCurves(settings)) {
      return undefined;
    }

    const key = curvesKey(settings);

    if (this.editCurves?.key !== key) {
      const { context } = this.renderer;
      context.delete(this.editCurves?.texture);
      this.editCurves = undefined;
      this.editCurves = {
        key,
        texture: context.create(
          () => context.table(EDIT_CURVE_SIZE, 1, editCurves(settings)),
          (texture) => context.delete(texture),
        ),
      };
    }

    return this.editCurves.texture;
  }

  private drawLight(
    shot: Shot,
    textures: TableTextures,
    settings: Settings,
    view: View,
    { pixel }: Physical,
  ): Target {
    const [target, ...free] = this.targets as [Target, Target, Target, Target];
    this.renderer.expose(target, view, shot, shot.photo, textures, settings);
    const { narrow, wide } = emulsionBlur(settings, pixel);

    return this.spread(
      { ...view, target, scale: 1 },
      free,
      narrow,
      wide,
      EMULSION.wideShare,
      Math.max(0, -settings.softness / 100),
    );
  }

  /** Spreads light as a narrow and a wide bell curve. Draws into one of the `free` textures and returns it. */
  private spread(
    light: Picture,
    free: [Target, Target, Target],
    narrowSigmas: Vec3,
    wideSigmas: Vec3,
    wideShare: Vec3,
    sharpen: number,
  ): Target {
    const { context, programs } = this.renderer;
    const { gl } = context;
    const narrow = this.blur(light, free[0], free[1], narrowSigmas);
    const [first, second] = free.filter((target) => target !== narrow.target) as [Target, Target];
    const wide = this.blur(narrow, first, second, missingBlur(narrowSigmas, wideSigmas));
    const output = free.find((target) => target !== narrow.target && target !== wide.target)!;
    context.attach([output]);
    gl.viewport(0, 0, light.width, light.height);
    const program = programs.spread.use().texture("uInput", light.target.texture);
    setPicture(program, "uNarrow", narrow, light);
    setPicture(program, "uWide", wide, light);
    program
      .float("uWideShare", ...wideShare)
      .float("uSharpen", sharpen)
      .draw();

    return output;
  }

  /** Draws into the two free textures by turns, and returns the last result. `sigmas` are in full-size pixels. */
  private blur(input: Picture, free: Target, next: Target, sigmas: Vec3): Picture {
    const { context, programs } = this.renderer;
    const { gl } = context;
    const { scale, radius } = blurPlan(sigmas, input.scale);
    let result = input;
    const draw = (program: Program, area: Omit<Picture, "target">) => {
      context.attach([free]);
      gl.viewport(0, 0, area.width, area.height);
      program.draw();
      result = { ...area, target: free };
      [free, next] = [next, free];
    };

    if (radius === 0) {
      return input;
    }

    while (result.scale > scale) {
      const { x, y, width, height } = result;
      const left = Math.floor(x / 2);
      const top = Math.floor(y / 2);
      const program = programs.halve.use();
      setPicture(program, "uInput", result, { x: left, y: top, scale: result.scale / 2 });
      draw(program, {
        x: left,
        y: top,
        width: Math.ceil((x + width) / 2) - left,
        height: Math.ceil((y + height) / 2) - top,
        scale: result.scale / 2,
      });
    }

    const kernel = blurKernel(sigmas.map((sigma) => sigma * scale) as Vec3, radius);

    for (const direction of [
      [1, 0],
      [0, 1],
    ]) {
      const program = programs.blur
        .use()
        .texture("uInput", result.target.texture)
        .int("uSize", result.width, result.height)
        .int("uDirection", ...direction)
        .int("uRadius", radius)
        .vectors("uKernel", kernel);
      draw(program, result);
    }

    return result;
  }

  /** Adds halation, and finds how much the developed layers hold back each other. */
  private develop(
    light: Target,
    shot: Shot,
    textures: TableTextures,
    settings: Settings,
    view: View,
    { film, pixel }: Physical,
    exposureKey: string,
  ): { exposure: Target; inhibition: Picture } {
    const { context, programs } = this.renderer;
    const halation = this.halationMap(shot, textures, settings, view, film, exposureKey);
    const [exposure, target, free] = this.targets.filter((item) => item !== light) as [
      Target,
      Target,
      Target,
    ];
    context.attach([exposure, target]);
    context.gl.viewport(0, 0, view.width, view.height);
    // Rows give and columns receive, so the shader needs the transposed matrix.
    const m = textures.tables.couplers;
    programs.inhibit
      .use()
      .texture("uInput", light.texture)
      .texture("uHalation", halation.texture)
      .texture("uCurves", textures.curves)
      .float(
        "uHalationMap",
        view.x / view.frameWidth,
        view.y / view.frameHeight,
        1 / view.frameWidth,
        1 / view.frameHeight,
      )
      .float("uHalationAmount", ...halationAmounts(film, settings))
      .float("uLeak", ...leakLight(film, settings))
      .float("uLeakPlace", settings.leakPlace / 100)
      .float(
        "uShape",
        view.frameWidth / Math.max(view.frameWidth, view.frameHeight),
        view.frameHeight / Math.max(view.frameWidth, view.frameHeight),
      )
      .float("uDensityMax", ...textures.tables.densityMax.map((value) => value / DENSITY_HEADROOM))
      .int("uPositive", film.type === "positive" ? 1 : 0)
      .matrix("uCouplers", [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]])
      .draw();
    const sigma = settings.couplerRadius / pixel;

    return {
      exposure,
      inhibition: this.blur({ ...view, target, scale: 1 }, free, target, [sigma, sigma, sigma]),
    };
  }

  /**
   * Finds lamps on a grid that only depends on the photo. Otherwise some would come and go with the size of the picture,
   * the size of the glow or the crop.
   */
  private lampLight(shot: Shot): Target {
    const { overview, look, framing } = shot;

    if (this.lamps?.photo === overview.texture) {
      return this.lamps.light;
    }

    const { context, programs } = this.renderer;
    const { width, height } = LAMP_GRID;
    const frame = { frameWidth: width, frameHeight: height };
    const whole = { ...shot, framing: { ...framing, toPhoto: UNCHANGED } };
    const scene = this.target(LAMP_GRID, "half", true);
    const light = this.target(LAMP_GRID, "half", true);
    context.gl.viewport(0, 0, width, height);
    context.attach([scene]);
    this.renderer.setPhoto(programs.scene.use(), overview, whole, frame);
    const toXyz = RGB_TO_XYZ[look.space === "srgb" ? "p3" : look.space];
    programs.scene
      .float("uClip", look.clip)
      .float("uLuminance", toXyz[3], toXyz[4], toXyz[5])
      .draw();
    context.shrinkable(scene);
    context.attach([light]);
    this.renderer.setPhoto(programs.lamps.use(), overview, whole, frame);
    programs.lamps.texture("uScene", scene.texture).draw();
    context.shrinkable(light);
    this.free(scene, ...(this.lamps ? [this.lamps.light] : []));
    this.lamps = { photo: overview.texture, light };

    return light;
  }

  private halationMap(
    shot: Shot,
    textures: TableTextures,
    settings: Settings,
    { frameWidth, frameHeight }: View,
    film: FilmInfo,
    exposureKey: string,
  ): Target {
    const frame = Math.max(frameWidth, frameHeight);
    const { halation, lamps } = filmTraits(film);
    // Sigmas as a share of the picture's long side.
    const width = filmWidth(settings) * 1000 * shot.framing.reach;
    // Without halation the size is zero as well.
    const scale = Math.max(settings.halationSize, 1) / 100 / width;
    const long = Math.round(
      Math.min(
        HALATION_MAP_LIMIT,
        frame,
        Math.max(64, HALATION_DETAIL / (halation.narrow * scale)),
      ),
    );
    const key = [exposureKey, settings.halationSize, long].join("|");

    if (this.halation?.key === key) {
      return this.halation.map;
    }

    const { context, programs } = this.renderer;
    const size = {
      width: Math.max(1, Math.round((frameWidth * long) / frame)),
      height: Math.max(1, Math.round((frameHeight * long) / frame)),
    };
    const double = { width: size.width * 2, height: size.height * 2 };
    const light = lamps > 0 ? { stops: lamps, light: this.lampLight(shot) } : undefined;
    const large = this.target(double);
    const [small, ...free] = Array.from({ length: 4 }, () => this.target(size)) as [
      Target,
      Target,
      Target,
      Target,
    ];
    const whole = { x: 0, y: 0, frameWidth: double.width, frameHeight: double.height, ...double };
    this.renderer.expose(large, whole, shot, shot.overview, textures, settings, light);
    context.attach([small]);
    context.gl.viewport(0, 0, size.width, size.height);
    const start = { x: 0, y: 0 };
    const halve = programs.halve.use();
    setPicture(halve, "uInput", { ...start, ...double, target: large, scale: 2 }, start);
    halve.draw();
    const same = (value: number): Vec3 => [value, value, value];
    const map = this.spread(
      { ...start, ...size, scale: 1, target: small },
      free,
      same(halation.narrow * scale * long),
      same(halation.wide * scale * long),
      same(halation.wideShare),
      0,
    );
    this.free(
      large,
      small,
      ...free.filter((target) => target !== map),
      ...(this.halation ? [this.halation.map] : []),
    );
    this.halation = { key, map };

    return map;
  }
}

/** Lets a shader read a picture while it draws something that starts at `x` and `y`. */
function setPicture(
  program: Program,
  name: string,
  picture: Picture,
  { x, y, scale = 1 }: Pick<Picture, "x" | "y"> & { scale?: number },
): void {
  const step = picture.scale / scale;
  program
    .texture(name, picture.target.texture)
    .float(`${name}Size`, picture.width, picture.height)
    .float(`${name}Map`, step, x * step - picture.x, y * step - picture.y);
}

/** Blurring twice adds up. This is what a narrow curve still needs to become the wide one. */
function missingBlur(narrow: Vec3, wide: Vec3): Vec3 {
  return wide.map((sigma, k) => Math.sqrt(sigma ** 2 - narrow[k]! ** 2)) as Vec3;
}

/** The scale at which a picture is blurred, and how many pixels of that scale the blur reaches. */
function blurPlan(sigmas: Vec3, scale: number): { scale: number; radius: number } {
  const widest = Math.max(...sigmas);

  if (widest < NARROWEST) {
    return { scale, radius: 0 };
  }

  while (widest * scale * REACH > BLUR_RADIUS && scale > SMALLEST_SCALE) {
    scale /= 2;
  }

  return { scale, radius: Math.min(BLUR_RADIUS, Math.ceil(widest * scale * REACH)) };
}

/** How far away a pixel can be and still count, after one or more blurs in a row. */
function blurReach(blurs: Vec3[]): number {
  let scale = 1;
  let reach = 0;

  for (const sigmas of blurs) {
    const plan = blurPlan(sigmas, scale);
    scale = plan.scale;
    reach += plan.radius / scale;
  }

  // Each pixel of a smaller picture stands for several, and reading between two of them adds one more.
  return scale < 1 ? reach + 2 / scale : reach;
}

/** Light spread in the emulsion as sigmas in pixels: the narrow and the wide curve. */
function emulsionBlur(settings: Settings, pixel: number): { narrow: Vec3; wide: Vec3 } {
  // Negative softness sharpens against the normal amount of spread.
  const { spread } = filmTraits(filmInfo(settings.film));
  const scale = ((settings.softness < 0 ? 1 : settings.softness / 100) * spread) / pixel;

  return {
    narrow: EMULSION.narrow.map((value) => value * scale) as Vec3,
    wide: EMULSION.wide.map((value) => value * scale) as Vec3,
  };
}

/** Size of one pixel on the film, in micrometres. */
function pixelSize(settings: Settings, { frameWidth, frameHeight }: Frame, reach: number): number {
  return (filmWidth(settings) * 1000 * reach) / Math.max(frameWidth, frameHeight);
}

/** From pixels of the picture to places in a texture that holds all of a photo or a part of it. */
function textureMap(
  photo: PhotoTexture,
  { toPhoto: m }: Pick<Framing, "toPhoto">,
  { frameWidth, frameHeight }: Frame,
): Mat3 {
  return [
    m[0] / (frameWidth * photo.width),
    m[1] / (frameHeight * photo.width),
    (m[2] - photo.left) / photo.width,
    m[3] / (frameWidth * photo.height),
    m[4] / (frameHeight * photo.height),
    (m[5] - photo.top) / photo.height,
    0,
    0,
    1,
  ];
}

/**
 * From pixels of the picture to millimetres on the film, with the first number along the way that the film moves
 * through the camera. Dust stays at its place in the photo when the crop changes.
 */
function filmMap(
  settings: Settings,
  { toPhoto: m, photo }: Shot["framing"],
  { frameWidth, frameHeight }: Frame,
): Mat3 {
  const scale = filmWidth(settings) / Math.max(photo.width, photo.height);
  const [across, down] = [photo.width * scale, photo.height * scale];
  const x = [(m[0] * across) / frameWidth, (m[1] * across) / frameHeight, m[2] * across] as const;
  const y = [(m[3] * down) / frameWidth, (m[4] * down) / frameHeight, m[5] * down] as const;

  // The size of a small picture is rounded. Without the margin, square photos would turn their dust at some sizes.
  return down > across * 1.02 ? [...y, ...x, 0, 0, 1] : [...x, ...y, 0, 0, 1];
}

/** Pixels around a tile that influence it. `reach` is explained at Framing. */
export function tileMargin(settings: Settings, frame: Frame, reach = 1): number {
  const pixel = pixelSize(settings, frame, reach);
  const { narrow, wide } = emulsionBlur(settings, pixel);
  const sigma = settings.couplerRadius / pixel;

  return blurReach([narrow, missingBlur(narrow, wide)]) + blurReach([[sigma, sigma, sigma]]);
}

export function halationAmounts(film: FilmInfo, settings: Settings): Vec3 {
  const [red, green, blue] = filmTraits(film).halation.amount;
  const strength = settings.halation / 100;
  // Red light travels deepest. A warmer glow means less green in it, a neutral glow means more.
  const warmth = 2 ** (-settings.halationWarmth / 50);

  return [red * strength, green * strength * warmth, blue * strength * warmth];
}

function leakLight(film: FilmInfo, settings: Settings): Vec3 {
  const amount = (settings.leak / 100) ** 2;

  // The three layers of black and white film are one and the same.
  return LEAK.map((value) => (film.mono ? LEAK[0] : value) * amount) as Vec3;
}

/** Share of a bell curve that falls on each pixel, for three channels. */
export function blurKernel(sigmas: Vec3, radius: number): Float32Array {
  const kernel = new Float32Array((BLUR_RADIUS + 1) * 3);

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
