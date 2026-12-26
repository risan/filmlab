import {
  decodeDetails,
  decodeFull,
  decodeOverview,
  NotNeededError,
  PREVIEW_SIZE,
  type DecodedPhoto,
  type Thumbnail,
} from "../io/decode";
import { WorkerClient } from "../worker-client";
import { framing, photoArea, uncropped, WHOLE, type Crop, type Framing } from "./crop";
import type { Target } from "./gl/context";
import { tablesKey, usedSettings } from "./film-model";
import {
  closePixels,
  photoPart,
  wholePhoto,
  type PhotoLook,
  type PhotoTexture,
  type Pixels,
  type Rect,
} from "./gl/photo";
import {
  Pipeline,
  Renderer,
  tileMargin,
  type Shot,
  type TableTextures,
  type View,
} from "./gl/renderer";
import { DEFAULTS, type Settings } from "./settings";
import type { Tables, Vec3 } from "./types";

export type CompareMode = "slider" | "beside" | "off";

export interface Photo {
  id: string;
  file: File;
  /** Every photo gets its own pattern of grain and dust. */
  seed: number;
  crop?: Crop;
}

export interface Stage {
  compare: CompareMode;
  /** Position of the comparison slider, from 0 to 1 across the picture. */
  split: number;
  /** Shows only the original, for example while a key is held. */
  original: boolean;
  /** Screen pixels per photo pixel, or zero to fit the photo to the screen. */
  zoom: number;
  centerX: number;
  centerY: number;
  /** Shows the photo without its crop, for choosing one. */
  whole: boolean;
  /** Space to leave around a picture with this size, when it is fitted to the screen. */
  margins?: (width: number, height: number) => Margins;
}

/** The space around a picture. Left and right have the same. */
export interface Margins {
  x: number;
  top: number;
  bottom: number;
}

export interface Layout {
  /** The result as a whole, also the parts outside of the canvas. */
  result: Rect & { canvasWidth: number; canvasHeight: number };
  /** Whether the result is in the right half, next to the original. */
  beside: boolean;
  /** Whether it is the photo without its crop. */
  whole: boolean;
  /** Picture area on the canvas, in canvas pixels. */
  left: number;
  top: number;
  width: number;
  height: number;
  scale: number;
  /** Point of the photo in the middle of the picture, from 0 to 1. */
  centerX: number;
  centerY: number;
}

/** A part of the picture, for looking at it closely. */
export interface Place {
  /** How much larger than the whole picture on the same canvas. */
  zoom: number;
  /** Point of the picture in the middle, from 0 to 1. */
  x: number;
  y: number;
}

/** A part of the photo in full size, on the graphics card. */
interface Detail {
  part: PhotoTexture;
  key: string;
  /** Size of the texture compared with the same part of the photo. */
  scale: number;
  /** Whether it has smaller versions. Only with them can it be drawn much smaller. */
  smaller: boolean;
}

interface OpenPhoto {
  photo: Photo;
  decoded: Omit<DecodedPhoto, "overview">;
  overview: PhotoTexture;
  /** Long side of the overview, in pixels. */
  overviewSize: number;
  /** Of the whole photo. Another object means that a photo was opened. */
  size: { width: number; height: number };
  detail?: Detail;
}

/** The photo in full size, for looking at details. It has no pixels while it is being decoded. */
interface FullSize {
  id: string;
  pixels?: Pixels;
}

interface TableJob {
  settings: Settings;
  draft: boolean;
}

type TilePixels = Uint8ClampedArray<ArrayBuffer> | Float32Array<ArrayBuffer>;

/** What the picture on screen shows. */
export interface Look {
  /** The film in the picture. It differs from the chosen one until that one is loaded. */
  film?: string;
  /** Why the chosen film is not in the picture. Missing while it is loading. */
  error?: unknown;
}

const DRAFT_SIZE = 17;
const FINAL_SIZE = 33;
const TILE = 1024;
/** Keeps memory use reasonable on large, dense screens. */
const MAX_CANVAS_PIXELS = 4_000_000;
/** Largest part of a photo that is put on the graphics card for looking at details. */
const MAX_DETAIL_PIXELS = 16_000_000;
const THUMBNAIL_CACHE = 64;
/** As many films as can be compared at once. */
const LARGE_CACHE = 4;

const nextTick = () => new Promise<void>((resolve) => setTimeout(resolve, 4));

export class Engine {
  stage: Stage = {
    compare: "slider",
    split: 0.5,
    original: false,
    zoom: 0,
    centerX: 0.5,
    centerY: 0.5,
    whole: false,
  };
  onError: (error: unknown) => void = () => {};
  onLayout: (layout: Layout) => void = () => {};
  onLook: (look: Look) => void = () => {};
  /** After the graphics card was lost and came back. */
  onRestore: () => void = () => {};
  /** The photo is there in full size, so what `drawOpen` enlarged can be sharp now. */
  onFullSize: () => void = () => {};

  private renderer: Renderer;
  private preview: Pipeline;
  private small: Pipeline;
  /** The page colour around the photo. */
  background: [number, number, number] = [0, 0, 0];
  private readonly tableWorker = new WorkerClient(
    () => new Worker(new URL("./tables.worker.ts", import.meta.url), { type: "module" }),
  );
  private readonly smallTables = new Map<string, Promise<Tables>>();
  private readonly largeTables = new Map<string, Promise<Tables>>();
  /** The last picture that was used for a thumbnail. The film list draws the same one on every film. */
  private smallPhoto?: { source: Thumbnail; photo: PhotoTexture; id: string };
  private nextSmallId = 0;
  private open?: OpenPhoto;
  private opening = 0;
  private textures?: TableTextures;
  private wanted?: TableJob;
  private drawn?: Settings;
  private building?: TableJob;
  private scheduled = false;
  private full?: FullSize;
  private lastPhoto?: Photo;
  /** Gets 64 counts for red, then green, then blue, each time the picture has changed. */
  onHistogram?: (counts: Uint32Array) => void;
  private comparing = false;
  private measuring = false;
  private measureAgain = false;
  /** Ends when the engine does. */
  private readonly life = new AbortController();
  /** What the last drawing showed. */
  private shown?: { shot: Shot; view: View };

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new Renderer(canvas);
    this.preview = new Pipeline(this.renderer);
    this.small = new Pipeline(this.renderer);
    const { signal } = this.life;
    canvas.addEventListener("webglcontextlost", (event) => event.preventDefault(), { signal });
    canvas.addEventListener("webglcontextrestored", () => this.restore(), { signal });
  }

  private restore(): void {
    this.renderer = new Renderer(this.canvas);
    this.preview = new Pipeline(this.renderer);
    this.small = new Pipeline(this.renderer);
    this.textures = undefined;
    this.smallPhoto = undefined;
    this.building = undefined;
    this.open = undefined;

    if (this.lastPhoto) {
      this.show(this.lastPhoto).catch(this.onError);
    }

    void this.sync();
    this.onRestore();
  }

  /** Largest canvas size for a given area on screen. */
  static canvasSize(
    width: number,
    height: number,
    density: number,
  ): { width: number; height: number } {
    const scale = Math.min(density, 2, Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, width * height)));

    return {
      width: Math.max(2, Math.round(width * scale)),
      height: Math.max(2, Math.round(height * scale)),
    };
  }

  resize(width: number, height: number): void {
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
      this.invalidate();
    }
  }

  /** Opens a photo for editing. Returns false when another photo was opened in the meantime. */
  async show(photo: Photo): Promise<boolean> {
    // The photo before must not stay on screen under a new name, and its memory is needed for this one.
    this.close();
    this.lastPhoto = photo;
    const turn = ++this.opening;
    const wanted = () => turn === this.opening;
    let result: DecodedPhoto;

    try {
      result = await decodeOverview(photo.file, this.renderer.context.pictureSpace, { wanted });
    } catch (error) {
      if (error instanceof NotNeededError) {
        return false;
      }

      throw error;
    }

    const { overview, ...decoded } = result;

    try {
      // A lost graphics card comes back later, and then this photo is opened again.
      if (!wanted() || this.renderer.context.gl.isContextLost()) {
        return false;
      }

      this.open = {
        // Its crop can have changed since then.
        photo: this.lastPhoto,
        decoded,
        overview: this.renderer.uploadPhoto((context) => wholePhoto(context, overview)),
        overviewSize: Math.max(overview.width, overview.height),
        size: { width: decoded.fullWidth, height: decoded.fullHeight },
      };
    } finally {
      closePixels(overview);
    }

    this.invalidate();

    return true;
  }

  /** Size of the picture in pixels of the photo, after its crop. */
  get pictureSize(): { width: number; height: number } | undefined {
    return this.open && this.framing(this.open);
  }

  /** Size of the whole photo. */
  get photoSize(): { width: number; height: number } | undefined {
    return this.open?.size;
  }

  /** Changes the crop of a photo, which may still be opening. */
  setCrop(id: string, crop?: Crop): void {
    if (this.lastPhoto?.id === id) {
      this.lastPhoto = { ...this.lastPhoto, crop };
    }

    if (this.open?.photo.id === id) {
      this.open.photo = { ...this.open.photo, crop };
      this.invalidate();
    }
  }

  private framing({ photo, decoded }: OpenPhoto): Framing {
    const crop = photo.crop ?? WHOLE;

    return framing(this.stage.whole ? uncropped(crop) : crop, {
      width: decoded.fullWidth,
      height: decoded.fullHeight,
    });
  }

  /** Forgets the open photo and frees its memory. */
  close(): void {
    this.renderer.releasePhoto(this.open?.overview);
    this.renderer.releasePhoto(this.open?.detail?.part);
    this.open = undefined;
    this.shown = undefined;
    this.dropFull();
    this.invalidate();
  }

  clear(): void {
    this.opening++;
    this.lastPhoto = undefined;
    this.renderer.releasePhoto(this.smallPhoto?.photo);
    this.smallPhoto = undefined;
    this.close();
  }

  /** Stops the worker and frees the memory, for a page that goes on without this engine. It cannot be used again. */
  destroy(): void {
    this.life.abort();
    this.wanted = undefined;
    this.building = undefined;
    this.clear();
    this.renderer.release(this.textures);
    this.textures = undefined;
    this.preview.dispose();
    this.small.dispose();
    this.tableWorker.fail(new Error("The engine was destroyed"));
  }

  private dropFull(): void {
    if (this.full?.pixels) {
      closePixels(this.full.pixels);
    }

    this.full = undefined;
  }

  /** `draft` uses smaller colour tables, for smooth movement while a slider is dragged. */
  update(settings: Settings, draft: boolean): void {
    this.wanted = { settings: usedSettings(settings), draft };
    void this.sync();
  }

  private async sync(): Promise<void> {
    const job = this.wanted;

    if (!job) {
      return;
    }

    const { settings, draft } = job;

    // While a slider moves, the newest values wait for the tables that are being made. A film that is
    // still loading is different: nobody waits for it any more when another one was chosen.
    if (this.building?.settings.film === settings.film) {
      return;
    }

    this.building = undefined;
    const size = draft ? DRAFT_SIZE : FINAL_SIZE;
    const current = this.textures?.tables;
    // Sliders that do not touch the colour tables keep the good ones.
    const fits =
      current &&
      (current.key === tablesKey(settings, FINAL_SIZE) ||
        current.key === tablesKey(settings, size));

    if (fits) {
      this.present(settings);

      return;
    }

    this.building = job;
    this.onLook({ film: this.drawn?.film });
    let problem: unknown;

    try {
      const tables = await this.buildTables(settings, size);

      if (this.building !== job) {
        return;
      }

      const textures = this.renderer.upload(tables);
      this.renderer.release(this.textures);
      this.textures = textures;
      this.present(settings);
    } catch (error) {
      // Not worth a message when the card was lost: everything is made again when it comes back.
      if (this.building !== job || this.renderer.context.gl.isContextLost()) {
        return;
      }

      console.error(error);
      problem = error;
    }

    this.building = undefined;

    if (this.wanted !== job) {
      void this.sync();
    } else if (problem) {
      this.wanted = undefined;
      this.onLook({ film: this.drawn?.film, error: problem });
    }
  }

  private present(settings: Settings): void {
    this.drawn = settings;
    this.onLook({ film: settings.film });
    this.invalidate();
  }

  private buildTables(settings: Settings, size: number): Promise<Tables> {
    // The worker would start again.
    if (this.life.signal.aborted) {
      return Promise.reject(new Error("The engine was destroyed"));
    }

    return this.tableWorker.request<Tables>({ settings, size });
  }

  /** Keeps the newest tables, up to `limit`. */
  private cachedTables(
    cache: Map<string, Promise<Tables>>,
    limit: number,
    settings: Settings,
    size: number,
  ): Promise<Tables> {
    const key = tablesKey(settings, size);
    let promise = cache.get(key);

    if (!promise) {
      promise = this.buildTables(settings, size);
      promise.catch(() => cache.delete(key));
      cache.set(key, promise);

      if (cache.size > limit) {
        cache.delete(cache.keys().next().value!);
      }
    }

    return promise;
  }

  invalidate(): void {
    if (this.scheduled) {
      return;
    }

    this.scheduled = true;
    requestAnimationFrame(() => {
      this.scheduled = false;

      if (!this.life.signal.aborted) {
        this.draw();
      }
    });
  }

  private margins(width: number, height: number): Margins {
    return this.stage.margins?.(width, height) ?? { x: 0, top: 0, bottom: 0 };
  }

  /** The row of the canvas where the picture starts. With more space below than above, it is not in the middle. */
  private topOf(view: View): number {
    const { top, bottom } = this.margins(view.frameWidth, view.frameHeight);
    const free = this.canvas.height - view.height;

    return Math.round((free - Math.min(free, bottom - top)) / 2);
  }

  private view({ width: fullWidth, height: fullHeight }: Framing): View {
    const areaWidth =
      this.stage.compare === "beside" ? Math.floor(this.canvas.width / 2) - 2 : this.canvas.width;
    const areaHeight = this.canvas.height;
    const { x, top, bottom } = this.margins(fullWidth, fullHeight);
    const scale =
      this.stage.zoom ||
      Math.min(areaWidth / (fullWidth + 2 * x), areaHeight / (fullHeight + top + bottom));
    const frameWidth = Math.max(1, Math.round(fullWidth * scale));
    const frameHeight = Math.max(1, Math.round(fullHeight * scale));
    const width = Math.min(frameWidth, areaWidth);
    const height = Math.min(frameHeight, areaHeight);

    return {
      frameWidth,
      frameHeight,
      width,
      height,
      x: Math.round(
        Math.min(frameWidth - width, Math.max(0, this.stage.centerX * frameWidth - width / 2)),
      ),
      y: Math.round(
        Math.min(frameHeight - height, Math.max(0, this.stage.centerY * frameHeight - height / 2)),
      ),
    };
  }

  private draw(): void {
    const { open, textures, drawn, canvas, stage } = this;
    const frame = open && this.framing(open);
    const view = frame && this.view(frame);

    if (!open || !textures || !drawn || !view || view.width < 1 || view.height < 1) {
      this.renderer.clear(this.background);

      return;
    }

    const needsDetail = this.needsDetail(open, view, frame);

    if (needsDetail) {
      this.loadDetail(open, view, frame);
    }

    const usesDetail = needsDetail && canDraw(open.detail, view, frame);

    // What was loaded for a comparison can be of no use for the viewer.
    if (!usesDetail && !this.comparing) {
      this.dropDetail(open);

      if (!needsDetail || !this.detailArea(open, view, frame)) {
        this.dropFull();
      }
    }

    const photo = usesDetail ? open.detail!.part : open.overview;
    const shot = this.shot(
      open,
      photo,
      frame,
      photo === open.overview ? "overview" : open.detail!.key,
    );
    this.shown = { shot, view };
    let film: Target;

    try {
      film = this.preview.render(shot, textures, drawn, view);
    } catch (error) {
      this.renderer.clear(this.background);

      if (!this.renderer.context.gl.isContextLost()) {
        this.onError(error);
      }

      return;
    }

    const left = Math.round((canvas.width - view.width) / 2);
    const top = this.topOf(view);
    const split = stage.original
      ? canvas.width
      : stage.compare === "slider"
        ? left + stage.split * view.width
        : 0;
    this.renderer.present(
      shot,
      film,
      view,
      stage.compare === "beside" && !stage.original
        ? { kind: "beside" }
        : { kind: "single", split },
      top,
      this.background,
    );
    const beside = stage.compare === "beside" && !stage.original;
    this.onLayout({
      result: {
        x: (beside ? Math.round(canvas.width * 0.75 - view.width / 2) : left) - view.x,
        y: top - view.y,
        width: view.frameWidth,
        height: view.frameHeight,
        canvasWidth: canvas.width,
        canvasHeight: canvas.height,
      },
      beside,
      whole: stage.whole,
      left,
      top,
      width: view.width,
      height: view.height,
      scale: view.frameWidth / frame.width,
      centerX: (view.x + view.width / 2) / view.frameWidth,
      centerY: (view.y + view.height / 2) / view.frameHeight,
    });
    void this.measure(film, view);
  }

  /** Counts the tones of the picture for a histogram. While one is being counted, only the last request stays. */
  private async measure(film: Target, view: View): Promise<void> {
    const { onHistogram, open } = this;

    if (!onHistogram) {
      return;
    }

    if (this.measuring) {
      this.measureAgain = true;

      return;
    }

    this.measuring = true;
    this.measureAgain = false;
    const { context } = this.renderer;
    const size = { width: Math.min(256, view.width), height: Math.min(192, view.height) };
    let small: Target | undefined;

    try {
      small = context.target(size.width, size.height, "byte");
      context.shrink(film, view, small);
      const pixels = new Uint8ClampedArray(size.width * size.height * 4);
      context.attach([small]);
      await this.readBack({ x: 0, y: 0, ...size }, pixels);

      // Meanwhile another photo can be open, or nobody wants to know any more.
      if (this.onHistogram === onHistogram && this.open === open) {
        onHistogram(countTones(pixels));
      }
    } catch (error) {
      // A picture without its histogram is still fine. The next change tries again.
      console.warn(error);
    } finally {
      context.delete(small?.texture);
      this.measuring = false;
    }

    if (this.measureAgain) {
      this.invalidate();
    }
  }

  /**
   * The colour at a place on the canvas, before the mixer and the tints changed it: what a user points at to change
   * exactly that colour.
   */
  colorAt(x: number, y: number): Vec3 | undefined {
    const { shown, textures, drawn, canvas } = this;

    if (!shown || !this.open || !textures || !drawn) {
      return undefined;
    }

    const { view, shot } = shown;
    const areaWidth = this.stage.compare === "beside" ? canvas.width / 2 : canvas.width;
    const left = Math.floor((x % areaWidth) - (areaWidth - view.width) / 2);
    const top = Math.floor(y - this.topOf(view));

    if (left < 0 || top < 0 || left >= view.width || top >= view.height) {
      return undefined;
    }

    const plain = { ...drawn, vignette: 0, dust: 0 };

    for (const key of Object.keys(DEFAULTS) as (keyof Settings)[]) {
      if (/^(mix|tone|vibrance)/.test(key)) {
        Object.assign(plain, { [key]: DEFAULTS[key] });
      }
    }

    this.preview.render(shot, textures, plain, view);
    // An average, because grain gives every pixel a colour of its own.
    const area = clip({ x: left - 4, y: top - 4, width: 9, height: 9 }, view);
    const pixels = new Uint8Array(area.width * area.height * 4);
    const { gl } = this.renderer.context;
    gl.readPixels(area.x, area.y, area.width, area.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    this.invalidate();
    const mean = [0, 1, 2].map((k) => {
      let sum = 0;

      for (let i = k; i < pixels.length; i += 4) {
        sum += pixels[i]!;
      }

      return sum / (pixels.length / 4) / 255;
    });

    return mean as Vec3;
  }

  /** Whether the overview has fewer pixels than the picture. `limit` is its long side. */
  private needsDetail(
    { decoded }: OpenPhoto,
    view: View,
    frame: Framing,
    limit = PREVIEW_SIZE * 1.1,
  ): boolean {
    return (
      Math.max(view.frameWidth, view.frameHeight) / frame.reach > limit &&
      Math.max(decoded.fullWidth, decoded.fullHeight) > Math.min(limit, PREVIEW_SIZE)
    );
  }

  private shot(open: OpenPhoto, photo: PhotoTexture, frame: Framing, part: string): Shot {
    return {
      photo,
      overview: open.overview,
      look: open.decoded.look,
      framing: frame,
      id: `${open.photo.id}/${part}/${frame.toPhoto}`,
      seed: open.photo.seed,
    };
  }

  /** Whether the part of the photo on the graphics card is as good for this view as a new one. */
  private hasDetail({ detail }: OpenPhoto, view: View, frame: Framing): boolean {
    return (
      canDraw(detail, view, frame) &&
      detail.scale > Math.min(1, view.frameWidth / frame.width) * 0.99
    );
  }

  private dropDetail(open: OpenPhoto): void {
    this.renderer.releasePhoto(open.detail?.part);
    open.detail = undefined;
  }

  /**
   * The part of the photo to put on the graphics card for a view, or nothing when that is not possible. `extra` is what
   * it has on every side, so not every small move needs a new part.
   */
  private detailArea(
    { decoded }: OpenPhoto,
    view: View,
    frame: Framing,
    extra = 0.25,
  ): { area: Rect; scale: number } | undefined {
    const { fullWidth, fullHeight, look } = decoded;
    const padX = view.width * extra;
    const padY = view.height * extra;
    const padded = photoArea(
      frame,
      shareOf({
        ...view,
        x: view.x - padX,
        y: view.y - padY,
        width: view.width + padX * 2,
        height: view.height + padY * 2,
      }),
    );
    const area = {
      x: padded.x * fullWidth,
      y: padded.y * fullHeight,
      width: padded.width * fullWidth,
      height: padded.height * fullHeight,
    };
    const { gl } = this.renderer.context;
    const scale = Math.min(
      1,
      Math.sqrt(MAX_DETAIL_PIXELS / (area.width * area.height)),
      (gl.getParameter(gl.MAX_TEXTURE_SIZE) - 4) / Math.max(area.width, area.height),
    );

    // RAW pixels cannot be made smaller here, so the overview stays until a smaller part is visible.
    // Until then, developing the whole photo would only take time and memory.
    return scale < 1 && look.linear ? undefined : { area, scale };
  }

  /** Gets the visible part of the photo in full size. The picture stays soft until it is there. */
  private loadDetail(open: OpenPhoto, view: View, frame: Framing, isCloseUp = false): void {
    if (this.hasDetail(open, view, frame)) {
      return;
    }

    // Whoever compares films looks at one place for longer, so there it may also be just what is visible.
    const wanted =
      this.detailArea(open, view, frame) ??
      (isCloseUp ? this.detailArea(open, view, frame, 0) : undefined);

    if (!wanted) {
      return;
    }

    const { area, scale } = wanted;

    if (this.full?.id !== open.photo.id) {
      this.dropFull();
      void this.loadFull(open.photo, open.decoded.look);

      return;
    }

    const { pixels } = this.full;

    if (!pixels) {
      return;
    }

    // First, so there is never memory for two of them, and none is left when the next one fails.
    this.dropDetail(open);

    try {
      const smaller = isMuchSmaller((frame.width / view.frameWidth) * scale);
      const part = this.renderer.uploadPhoto((context) =>
        photoPart(context, pixels, area, smaller, scale),
      );
      open.detail = {
        part,
        scale,
        smaller,
        key: `${part.left},${part.top},${part.width},${scale}`,
      };
    } catch (error) {
      // The overview still works. Without pixels, this photo is not tried again on every move.
      console.error(error);
      closePixels(pixels);
      this.full.pixels = undefined;
    }
  }

  private async loadFull(photo: Photo, look: PhotoLook): Promise<void> {
    const full: FullSize = { id: photo.id };
    this.full = full;
    const wanted = () => this.full === full;

    try {
      const pixels = await decodeDetails(photo.file, look, { wanted });

      if (wanted()) {
        full.pixels = pixels;
        this.invalidate();
        this.onFullSize();
      } else {
        closePixels(pixels);
      }
    } catch (error) {
      // The entry stays without pixels, so the photo is not tried again on every move.
      if (wanted()) {
        this.onError(error);
      }
    }
  }

  /**
   * Draws a small version of a picture, for the film list and the roll. Returns false when it was not
   * drawn, because it was no longer wanted or the graphics card was not ready.
   */
  async drawThumbnail(
    target: HTMLCanvasElement,
    source: Thumbnail,
    look: Settings,
    seed: number,
    wanted: () => boolean,
    crop: Crop = WHOLE,
  ): Promise<boolean> {
    const settings = usedSettings(look);
    const tables = await this.cachedTables(this.smallTables, THUMBNAIL_CACHE, settings, DRAFT_SIZE);

    if (!wanted()) {
      return false;
    }

    const { renderer } = this;
    const { gl } = renderer.context;

    if (this.smallPhoto?.source !== source) {
      const bitmap = await createImageBitmap(new Blob([source.picture]));

      try {
        if (!wanted() || gl.isContextLost()) {
          return false;
        }

        const photo = renderer.uploadPhoto((context) =>
          wholePhoto(context, {
            kind: "bitmap",
            bitmap,
            width: bitmap.width,
            height: bitmap.height,
          }),
        );
        renderer.releasePhoto(this.smallPhoto?.photo);
        this.smallPhoto = { source, photo, id: `small/${this.nextSmallId++}` };
      } finally {
        bitmap.close();
      }
    }

    const { photo, id } = this.smallPhoto;
    const frame = framing(crop, source);
    const { width, height } = frame;
    const image = new ImageData(width, height);
    const textures = renderer.upload(tables);

    try {
      const shot: Shot = {
        photo,
        overview: photo,
        look: { linear: false, space: renderer.context.pictureSpace, clip: 1 },
        framing: frame,
        id: `${id}/${frame.toPhoto}`,
        seed,
      };
      this.small.render(shot, textures, settings, {
        frameWidth: width,
        frameHeight: height,
        x: 0,
        y: 0,
        width,
        height,
      });
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, image.data);
      renderer.context.check();
    } catch (error) {
      this.small.dispose();
      throw error;
    } finally {
      renderer.release(textures);
    }

    target.width = width;
    target.height = height;
    target.getContext("2d")!.putImageData(image, 0, 0);

    return true;
  }

  /** While films are compared, `drawOpen` can need the photo in full size. The viewer must not throw it away. */
  setComparing(on: boolean): void {
    this.comparing = on;
    this.invalidate();
  }

  /**
   * Draws the open photo with other settings on another canvas, to compare films. `size` is the one on
   * screen, in the shape of the picture. An enlarged `place` can be soft until `onFullSize`. Returns false when it was not drawn, because it was no longer wanted, or
   * because no photo is open, or another one or another crop in the meantime.
   */
  async drawOpen(
    target: HTMLCanvasElement,
    look: Settings,
    size: { width: number; height: number },
    wanted: () => boolean,
    place: Place = { zoom: 1, x: 0.5, y: 0.5 },
  ): Promise<boolean> {
    const { open } = this;

    if (!open) {
      return false;
    }

    // Every change of the crop makes a new one.
    const { photo } = open;
    const isCurrent = () => wanted() && this.open === open && open.photo === photo;
    const frame = this.framing(open);
    const settings = usedSettings(look);
    const tables = await this.cachedTables(this.largeTables, LARGE_CACHE, settings, FINAL_SIZE);
    const { renderer } = this;

    if (!isCurrent() || renderer.context.gl.isContextLost()) {
      return false;
    }

    const { width, height } = Engine.canvasSize(size.width, size.height, window.devicePixelRatio);
    const frameWidth = Math.round(width * place.zoom);
    const frameHeight = Math.round(height * place.zoom);
    const start = (middle: number, whole: number, part: number) =>
      Math.min(whole - part, Math.max(0, Math.round(middle * whole - part / 2)));
    const view = {
      frameWidth,
      frameHeight,
      x: start(place.x, frameWidth, width),
      y: start(place.y, frameHeight, height),
      width,
      height,
    };

    if (place.zoom > 1 && this.needsDetail(open, view, frame, open.overviewSize)) {
      this.loadDetail(open, view, frame, true);
    }

    const { detail } = open;
    // A small crop is sharper in the part that the viewer has loaded for it.
    const shot = canDraw(detail, view, frame)
      ? this.shot(open, detail.part, frame, detail.key)
      : this.shot(open, open.overview, frame, "overview");
    const image = new ImageData(width, height);
    // Its memory is needed for a moment only, and several films would need it at the same time.
    const pipeline = new Pipeline(renderer);
    const textures = renderer.upload(tables);
    let reading: Promise<void>;

    try {
      pipeline.render(shot, textures, settings, view);
      reading = this.readBack({ x: 0, y: 0, width, height }, image.data);
    } finally {
      pipeline.dispose();
      renderer.release(textures);
    }

    await reading;

    if (!isCurrent()) {
      return false;
    }

    target.width = width;
    target.height = height;
    target.getContext("2d")!.putImageData(image, 0, 0);

    return true;
  }

  /**
   * Draws the photo in full size, tile by tile, so large photos need little graphics memory.
   * Tiles arrive from left to right and top to bottom. Their pixels are only valid during the call.
   */
  async renderFull(
    photo: Photo,
    wantedSettings: Settings,
    longSide: number,
    depth: 8 | 16,
    begin: (width: number, height: number) => void,
    tile: (pixels: TilePixels, area: Rect) => void,
    wanted?: () => boolean,
    /** What `longSide` counts, for a picture that gets something around it. */
    longest: (width: number, height: number) => number = Math.max,
  ): Promise<void> {
    const { renderer } = this;
    const { context } = renderer;
    const settings = usedSettings(wantedSettings);
    // First, because without the film there is no reason to decode a large photo.
    const tables = await this.buildTables(settings, FINAL_SIZE);
    const crop = photo.crop ?? WHOLE;
    const decoded = await decodeFull(photo.file, context.pictureSpace, longSide, { wanted }, crop);
    const { full: pixels, look, fullWidth, fullHeight } = decoded;
    const frame = framing(crop, { width: fullWidth, height: fullHeight });
    let pipeline: Pipeline | undefined;
    let textures: TableTextures | undefined;
    let overview: PhotoTexture | undefined;

    try {
      pipeline = new Pipeline(renderer, depth === 8 ? "byte" : "half");
      textures = renderer.upload(tables);
      overview = renderer.uploadPhoto(() => wholePhoto(context, decoded.overview));
      closePixels(decoded.overview);
      const sizeFor = (side: number) => {
        const share = Math.min(1, side / longest(frame.width, frame.height));

        return {
          scale: share,
          frameWidth: Math.max(1, Math.round(frame.width * share)),
          frameHeight: Math.max(1, Math.round(frame.height * share)),
        };
      };
      // What is around the picture is rounded by itself, so together they can be a little too large. A picture alone
      // always fits at once.
      const limit = Math.round(longSide);
      let side = longSide;

      while (side > 1 && longest(sizeFor(side).frameWidth, sizeFor(side).frameHeight) > limit) {
        side -= 0.5;
      }

      const { scale, frameWidth, frameHeight } = sizeFor(side);
      /** Pixels of the photo for each pixel of the picture. */
      const step = pixels.width / fullWidth / scale;
      const margin = tileMargin(settings, { frameWidth, frameHeight }, frame.reach);
      const capacity = {
        width: Math.min(frameWidth, TILE + margin * 2),
        height: Math.min(frameHeight, TILE + margin * 2),
      };
      // One buffer for all tiles. New ones would pile up until the browser cleans its memory.
      const values = Math.min(TILE, frameWidth) * Math.min(TILE, frameHeight) * 4;
      const buffer = depth === 8 ? new Uint8ClampedArray(values) : new Float32Array(values);
      begin(frameWidth, frameHeight);

      for (let y = 0; y < frameHeight; y += TILE) {
        for (let x = 0; x < frameWidth; x += TILE) {
          const area = {
            x,
            y,
            width: Math.min(TILE, frameWidth - x),
            height: Math.min(TILE, frameHeight - y),
          };
          const left = Math.max(0, x - margin);
          const top = Math.max(0, y - margin);
          const view: View = {
            frameWidth,
            frameHeight,
            x: left,
            y: top,
            width: Math.min(frameWidth, x + area.width + margin) - left,
            height: Math.min(frameHeight, y + area.height + margin) - top,
          };
          const used = photoArea(frame, shareOf(view));
          const source = {
            x: used.x * pixels.width,
            y: used.y * pixels.height,
            width: used.width * pixels.width,
            height: used.height * pixels.height,
          };
          const part = renderer.uploadPhoto(() =>
            photoPart(context, pixels, source, isMuchSmaller(step)),
          );
          const shot: Shot = {
            photo: part,
            overview,
            look,
            framing: frame,
            id: `${photo.id}/full`,
            seed: photo.seed,
          };

          try {
            pipeline.render(shot, textures, settings, view, capacity);
            const result = buffer.subarray(0, area.width * area.height * 4);
            await this.readBack({ ...area, x: x - left, y: y - top }, result);
            tile(result, area);
          } finally {
            renderer.releasePhoto(part);
          }
        }
      }
    } finally {
      pipeline?.dispose();
      renderer.release(textures);
      renderer.releasePhoto(overview);
      closePixels(decoded.overview);
      closePixels(pixels);
    }
  }

  /** What a look does to single colours. `light` holds linear sRGB as half floats, three per colour. */
  async renderColors(
    look: Settings,
    light: Uint16Array<ArrayBuffer>,
    width: number,
  ): Promise<Float32Array> {
    const { renderer } = this;
    const settings = usedSettings(look);
    const tables = await this.buildTables(settings, FINAL_SIZE);
    const height = light.length / 3 / width;
    const pipeline = new Pipeline(renderer, "half");
    const textures = renderer.upload(tables);
    let photo: PhotoTexture | undefined;

    try {
      photo = renderer.uploadPhoto((context) =>
        wholePhoto(context, { kind: "raw", data: light, width, height }),
      );
      const shot: Shot = {
        photo,
        overview: photo,
        look: { linear: false, space: "srgb", clip: 1 },
        framing: framing(WHOLE, { width, height }),
        id: "colors",
        seed: 1,
      };
      pipeline.render(shot, textures, settings, {
        frameWidth: width,
        frameHeight: height,
        x: 0,
        y: 0,
        width,
        height,
      });
      const colors = new Float32Array(width * height * 4);
      await this.readBack({ x: 0, y: 0, width, height }, colors);

      return colors;
    } finally {
      pipeline.dispose();
      renderer.release(textures);
      renderer.releasePhoto(photo);
    }
  }

  /**
   * Copies the last result to normal memory without making the page wait for the GPU. The preview can draw
   * during the wait, so errors are checked before it, and its own errors are forgotten after it.
   */
  private async readBack(area: Rect, pixels: TilePixels): Promise<void> {
    const { context } = this.renderer;
    const { gl } = context;
    const buffer = gl.createBuffer();
    let fence: WebGLSync | null = null;

    try {
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, pixels.byteLength, gl.STREAM_READ);
      gl.readPixels(
        area.x,
        area.y,
        area.width,
        area.height,
        gl.RGBA,
        pixels instanceof Float32Array ? gl.FLOAT : gl.UNSIGNED_BYTE,
        0,
      );
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      context.check();
      let status = fence ? gl.clientWaitSync(fence, 0, 0) : gl.WAIT_FAILED;

      while (status === gl.TIMEOUT_EXPIRED) {
        await nextTick();
        status = gl.clientWaitSync(fence!, 0, 0);
      }

      if (status !== gl.ALREADY_SIGNALED && status !== gl.CONDITION_SATISFIED) {
        throw new Error("The graphics card stopped working on this photo");
      }

      context.forgetErrors();
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, pixels);
      context.check();
    } finally {
      gl.deleteSync(fence);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      gl.deleteBuffer(buffer);
    }
  }
}

/** Whether so many pixels of a photo for each pixel of the picture need a texture that is made for it. */
const isMuchSmaller = (pixels: number) => pixels > 1.33;

/** Whether this part of the photo covers the view, and has smaller versions if it would get jagged without them. */
function canDraw(detail: Detail | undefined, view: View, frame: Framing): detail is Detail {
  return (
    detail !== undefined &&
    covers(detail.part, photoArea(frame, shareOf(view))) &&
    (detail.smaller || !isMuchSmaller((frame.width / view.frameWidth) * detail.scale))
  );
}

/** The visible part of the picture, from 0 to 1. */
function shareOf({ x, y, width, height, frameWidth, frameHeight }: View): Rect {
  return {
    x: x / frameWidth,
    y: y / frameHeight,
    width: width / frameWidth,
    height: height / frameHeight,
  };
}

/** Whether a texture holds an area of the photo, given from 0 to 1. */
function covers(part: PhotoTexture, { x, y, width, height }: Rect): boolean {
  const edge = 1e-4;

  return (
    part.left <= x + edge &&
    part.top <= y + edge &&
    part.left + part.width >= x + width - edge &&
    part.top + part.height >= y + height - edge
  );
}

const TONE_COUNTS = 64;

/** 64 counts for red, then green, then blue. */
function countTones(pixels: Uint8ClampedArray): Uint32Array {
  const counts = new Uint32Array(TONE_COUNTS * 3);

  for (let i = 0; i < pixels.length; i += 4) {
    for (let k = 0; k < 3; k++) {
      counts[k * TONE_COUNTS + (pixels[i + k]! >> 2)]!++;
    }
  }

  return counts;
}

function clip(area: Rect, bounds: { width: number; height: number }): Rect {
  const x = Math.max(0, area.x);
  const y = Math.max(0, area.y);

  return {
    x,
    y,
    width: Math.min(bounds.width, area.x + area.width) - x,
    height: Math.min(bounds.height, area.y + area.height) - y,
  };
}
