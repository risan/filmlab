import { decodePhoto, PREVIEW_SIZE, type DecodedPhoto } from "../io/decode";
import { WorkerClient } from "../worker-client";
import { tablesKey } from "./film-model";
import {
  closePixels,
  photoPart,
  wholePhoto,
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
import type { Settings } from "./settings";
import type { Tables } from "./types";

export type CompareMode = "slider" | "beside" | "off";

export interface Photo {
  id: string;
  file: File;
  /** Every photo gets its own grain pattern. */
  seed: number;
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
}

export interface Layout {
  /** Picture area on the canvas, in canvas pixels. */
  left: number;
  top: number;
  width: number;
  height: number;
  scale: number;
}

interface OpenPhoto {
  photo: Photo;
  decoded: Omit<DecodedPhoto, "overview">;
  overview: PhotoTexture;
  detail?: { part: PhotoTexture; key: string };
}

const DRAFT_SIZE = 17;
const FINAL_SIZE = 33;
const TILE = 1024;
/** Keeps memory use reasonable on large, dense screens. */
const MAX_CANVAS_PIXELS = 4_000_000;
const THUMBNAIL_CACHE = 40;

const nextTick = () => new Promise<void>((resolve) => setTimeout(resolve, 4));

export class Engine {
  stage: Stage = {
    compare: "slider",
    split: 0.5,
    original: false,
    zoom: 0,
    centerX: 0.5,
    centerY: 0.5,
  };
  onError: (error: unknown) => void = () => {};
  onLayout: (layout: Layout) => void = () => {};

  private renderer: Renderer;
  private preview: Pipeline;
  private small: Pipeline;
  /** The page colour around the photo. */
  background: [number, number, number] = [0, 0, 0];
  private readonly tableWorker = new WorkerClient(
    () => new Worker(new URL("./tables.worker.ts", import.meta.url), { type: "module" }),
  );
  private readonly smallTables = new Map<string, Promise<Tables>>();
  private open?: OpenPhoto;
  private opening = 0;
  private textures?: TableTextures;
  private wanted?: { settings: Settings; draft: boolean };
  private drawn?: Settings;
  private building = false;
  private scheduled = false;
  private full?: { id: string; pixels: Promise<Pixels> };
  private lastPhoto?: Photo;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new Renderer(canvas);
    this.preview = new Pipeline(this.renderer);
    this.small = new Pipeline(this.renderer);
    canvas.addEventListener("webglcontextlost", (event) => event.preventDefault());
    canvas.addEventListener("webglcontextrestored", () => this.restore());
  }

  private restore(): void {
    this.renderer = new Renderer(this.canvas);
    this.preview = new Pipeline(this.renderer);
    this.small = new Pipeline(this.renderer);
    this.textures = undefined;
    this.open = undefined;

    if (this.lastPhoto) {
      this.show(this.lastPhoto).catch(this.onError);
    }

    void this.sync();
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
    this.lastPhoto = photo;
    const turn = ++this.opening;
    const { overview, ...decoded } = await decodePhoto(
      photo.file,
      this.renderer.context.pictureSpace,
      false,
    );

    if (turn !== this.opening) {
      closePixels(overview);

      return false;
    }

    this.close();
    this.open = { photo, decoded, overview: wholePhoto(this.renderer.context, overview) };
    closePixels(overview);
    this.invalidate();

    return true;
  }

  get photoSize(): { width: number; height: number } | undefined {
    return (
      this.open && { width: this.open.decoded.fullWidth, height: this.open.decoded.fullHeight }
    );
  }

  /** Forgets the open photo and frees its memory. */
  close(): void {
    this.renderer.releasePhoto(this.open?.overview);
    this.renderer.releasePhoto(this.open?.detail?.part);
    this.open = undefined;
    this.dropFull();
    this.invalidate();
  }

  clear(): void {
    this.opening++;
    this.lastPhoto = undefined;
    this.close();
  }

  private dropFull(): void {
    this.full?.pixels.then(closePixels, () => {});
    this.full = undefined;
  }

  /** `draft` uses smaller colour tables, for smooth movement while a slider is dragged. */
  update(settings: Settings, draft: boolean): void {
    this.wanted = { settings: { ...settings }, draft };
    void this.sync();
  }

  private async sync(): Promise<void> {
    if (this.building || !this.wanted) {
      return;
    }

    const { settings, draft } = this.wanted;
    const size = draft ? DRAFT_SIZE : FINAL_SIZE;
    const current = this.textures?.tables;
    // Sliders that do not touch the colour tables keep the good ones.
    const fits =
      current &&
      (current.key === tablesKey(settings, FINAL_SIZE) ||
        current.key === tablesKey(settings, size));

    if (fits) {
      this.drawn = settings;
      this.invalidate();

      return;
    }

    this.building = true;

    try {
      const tables = await this.buildTables(settings, size);
      this.renderer.release(this.textures);
      this.textures = this.renderer.upload(tables);
      this.drawn = settings;
      this.invalidate();
    } catch (error) {
      if (this.wanted.settings === settings) {
        this.wanted = undefined;
      }

      this.onError(error);
    } finally {
      this.building = false;
    }

    if (this.wanted && (this.wanted.settings !== settings || this.wanted.draft !== draft)) {
      void this.sync();
    }
  }

  private buildTables(settings: Settings, size: number): Promise<Tables> {
    return this.tableWorker.request<Tables>({ settings: { ...settings }, size });
  }

  invalidate(): void {
    if (this.scheduled) {
      return;
    }

    this.scheduled = true;
    requestAnimationFrame(() => {
      this.scheduled = false;
      this.draw();
    });
  }

  private view(): View | undefined {
    if (!this.open) {
      return undefined;
    }

    const { fullWidth, fullHeight } = this.open.decoded;
    const areaWidth =
      this.stage.compare === "beside" ? Math.floor(this.canvas.width / 2) - 2 : this.canvas.width;
    const areaHeight = this.canvas.height;
    const scale = this.stage.zoom || Math.min(areaWidth / fullWidth, areaHeight / fullHeight);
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
    const view = this.view();

    if (!open || !textures || !drawn || !view || view.width < 1 || view.height < 1) {
      this.renderer.clear(this.background);

      return;
    }

    const needsDetail =
      Math.max(view.frameWidth, view.frameHeight) > PREVIEW_SIZE * 1.1 &&
      Math.max(open.decoded.fullWidth, open.decoded.fullHeight) > PREVIEW_SIZE;

    if (needsDetail) {
      this.loadDetail(open, view);
    } else if (open.detail) {
      this.renderer.releasePhoto(open.detail.part);
      open.detail = undefined;
      this.dropFull();
    }

    const photo =
      needsDetail && open.detail && covers(open.detail.part, view)
        ? open.detail.part
        : open.overview;
    const shot = this.shot(open, photo, photo === open.overview ? "overview" : open.detail!.key);
    const film = this.preview.render(shot, textures, drawn, view);
    const left = Math.round((canvas.width - view.width) / 2);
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
      this.background,
    );
    this.onLayout({
      left,
      top: Math.round((canvas.height - view.height) / 2),
      width: view.width,
      height: view.height,
      scale: view.frameWidth / open.decoded.fullWidth,
    });
  }

  private shot(open: OpenPhoto, photo: PhotoTexture, part: string): Shot {
    return {
      photo,
      overview: open.overview,
      look: open.decoded.look,
      id: `${open.photo.id}/${part}`,
      seed: open.photo.seed,
    };
  }

  /** Reads the visible part of the photo in full size. The picture stays soft until it arrives. */
  private loadDetail(open: OpenPhoto, view: View): void {
    if (open.detail && covers(open.detail.part, view)) {
      return;
    }

    if (this.full?.id === open.photo.id) {
      return;
    }

    const { photo } = open;
    const entry = { id: photo.id, pixels: this.decodeFull(photo) };
    this.full = entry;
    entry.pixels.then(
      () => this.cutDetail(open),
      (error: unknown) => {
        this.full = undefined;
        this.onError(error);
      },
    );
  }

  private async decodeFull(photo: Photo): Promise<Pixels> {
    const { full, overview } = await decodePhoto(
      photo.file,
      this.renderer.context.pictureSpace,
      true,
    );
    closePixels(overview);

    return full;
  }

  private async cutDetail(open: OpenPhoto): Promise<void> {
    // The view can move while a part is being cut, so repeat until the visible part is there.
    for (;;) {
      const full = this.full;
      const view = this.view();

      if (this.open !== open || full?.id !== open.photo.id || !view || !this.stage.zoom) {
        return;
      }

      if (!open.detail || !covers(open.detail.part, view)) {
        const pixels = await full.pixels;
        const ratio = pixels.width / view.frameWidth;
        const padX = view.width * 0.25;
        const padY = view.height * 0.25;
        const part = photoPart(
          this.renderer.context,
          pixels,
          clip(
            {
              x: (view.x - padX) * ratio,
              y: (view.y - padY) * ratio,
              width: (view.width + padX * 2) * ratio,
              height: (view.height + padY * 2) * ratio,
            },
            pixels,
          ),
        );

        if (this.open !== open) {
          this.renderer.releasePhoto(part);

          return;
        }

        this.renderer.releasePhoto(open.detail?.part);
        open.detail = { part, key: `${part.left},${part.top},${part.width}` };
        this.invalidate();
      }

      await nextTick();
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
  }

  /** Draws a small version of a picture, for the film list and the roll. */
  async drawThumbnail(
    target: HTMLCanvasElement,
    source: ImageBitmap,
    settings: Settings,
    seed: number,
  ): Promise<void> {
    const key = tablesKey(settings, DRAFT_SIZE);
    let promise = this.smallTables.get(key);

    if (!promise) {
      promise = this.buildTables(settings, DRAFT_SIZE);
      promise.catch(() => this.smallTables.delete(key));
      this.smallTables.set(key, promise);

      if (this.smallTables.size > THUMBNAIL_CACHE) {
        this.smallTables.delete(this.smallTables.keys().next().value!);
      }
    }

    const tables = await promise;
    const { renderer } = this;
    const { gl } = renderer.context;
    const { width, height } = source;

    if (gl.isContextLost() || width === 0) {
      return;
    }

    const photo = renderer.context.picture(source, true);
    const overview: PhotoTexture = { texture: photo, left: 0, top: 0, width: 1, height: 1 };
    const textures = renderer.upload(tables);
    const shot: Shot = {
      photo: overview,
      overview,
      look: { linear: false, space: renderer.context.pictureSpace, clip: 1 },
      id: `small/${seed}/${width}x${height}/${key}/${Math.random()}`,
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
    const image = new ImageData(width, height);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, image.data);
    renderer.release(textures);
    renderer.releasePhoto(overview);
    target.width = width;
    target.height = height;
    target.getContext("2d")!.putImageData(image, 0, 0);
  }

  /**
   * Draws the photo in full size, tile by tile, so large photos need little graphics memory.
   * Tiles arrive from left to right and top to bottom.
   */
  async renderFull(
    photo: Photo,
    settings: Settings,
    longSide: number,
    depth: 8 | 16,
    begin: (width: number, height: number) => void,
    tile: (pixels: Uint8ClampedArray<ArrayBuffer> | Float32Array<ArrayBuffer>, area: Rect) => void,
  ): Promise<void> {
    const { renderer } = this;
    const { context } = renderer;
    const [tables, decoded] = await Promise.all([
      this.buildTables(settings, FINAL_SIZE),
      decodePhoto(photo.file, context.pictureSpace, true),
    ]);
    const { full: pixels, look } = decoded;
    const pipeline = new Pipeline(renderer, depth === 8 ? "byte" : "half");
    const textures = renderer.upload(tables);
    const overview = wholePhoto(context, decoded.overview);
    closePixels(decoded.overview);

    try {
      const scale = Math.min(1, longSide / Math.max(pixels.width, pixels.height));
      const frameWidth = Math.max(1, Math.round(pixels.width * scale));
      const frameHeight = Math.max(1, Math.round(pixels.height * scale));
      const margin = tileMargin(settings, frameWidth, frameHeight);
      const capacity = {
        width: Math.min(frameWidth, TILE + margin * 2),
        height: Math.min(frameHeight, TILE + margin * 2),
      };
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
          const source = {
            x: view.x / scale,
            y: view.y / scale,
            width: view.width / scale,
            height: view.height / scale,
          };
          const part = photoPart(context, pixels, source, scale < 0.75);
          const shot: Shot = {
            photo: part,
            overview,
            look,
            id: `${photo.id}/full`,
            seed: photo.seed,
          };
          pipeline.render(shot, textures, settings, view, capacity);
          const result = await this.readBack({ ...area, x: x - left, y: y - top }, depth);
          renderer.releasePhoto(part);
          tile(result, area);
        }
      }
    } finally {
      pipeline.dispose();
      renderer.release(textures);
      renderer.releasePhoto(overview);
      closePixels(pixels);
    }
  }

  /** Copies the last result to normal memory without making the page wait for the GPU. */
  private async readBack(
    area: Rect,
    depth: 8 | 16,
  ): Promise<Uint8ClampedArray<ArrayBuffer> | Float32Array<ArrayBuffer>> {
    const { gl } = this.renderer.context;
    const count = area.width * area.height * 4;
    const pixels = depth === 8 ? new Uint8ClampedArray(count) : new Float32Array(count);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, pixels.byteLength, gl.STREAM_READ);
    gl.readPixels(
      area.x,
      area.y,
      area.width,
      area.height,
      gl.RGBA,
      depth === 8 ? gl.UNSIGNED_BYTE : gl.FLOAT,
      0,
    );
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();

    while (fence && gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED) {
      await nextTick();
    }

    if (gl.isContextLost()) {
      throw new Error("The graphics card stopped responding");
    }

    gl.deleteSync(fence);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, pixels);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    gl.deleteBuffer(buffer);

    return pixels;
  }
}

function covers(part: PhotoTexture, view: View): boolean {
  const left = view.x / view.frameWidth;
  const top = view.y / view.frameHeight;
  const edge = 1e-4;

  return (
    part.left <= left + edge &&
    part.top <= top + edge &&
    part.left + part.width >= left + view.width / view.frameWidth - edge &&
    part.top + part.height >= top + view.height / view.frameHeight - edge
  );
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
