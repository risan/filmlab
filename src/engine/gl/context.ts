import type { Rect } from "./photo";
import { COPY, VERTEX } from "./shaders";
import type { Mat3 } from "../types";

export class UnsupportedError extends Error {}

export interface Target {
  texture: WebGLTexture;
  width: number;
  height: number;
}

export type TargetFormat = "half" | "byte";

/** One compiled shader with its uniforms. */
export class Program {
  private readonly program: WebGLProgram;
  private readonly locations = new Map<string, WebGLUniformLocation | null>();
  private units = 0;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    fragment: string,
  ) {
    const program = gl.createProgram();

    for (const [type, source] of [
      [gl.VERTEX_SHADER, VERTEX],
      [gl.FRAGMENT_SHADER, fragment],
    ] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }

    gl.linkProgram(program);
    this.program = program;
  }

  /** Waits for the compiler, so call it once all programs are created. */
  check(): void {
    const { gl, program } = this;

    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
      const logs =
        gl.getAttachedShaders(program)?.map((shader) => gl.getShaderInfoLog(shader)) ?? [];
      throw new Error(`Shader failed: ${gl.getProgramInfoLog(program)} ${logs.join(" ")}`);
    }
  }

  use(): this {
    this.gl.useProgram(this.program);
    this.units = 0;

    return this;
  }

  private at(name: string): WebGLUniformLocation | null {
    let location = this.locations.get(name);

    if (location === undefined) {
      location = this.gl.getUniformLocation(this.program, name);
      this.locations.set(name, location);
    }

    return location;
  }

  texture(name: string, texture: WebGLTexture, target: number = this.gl.TEXTURE_2D): this {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + this.units);
    gl.bindTexture(target, texture);
    gl.uniform1i(this.at(name), this.units);
    this.units += 1;

    return this;
  }

  float(name: string, ...values: number[]): this {
    const location = this.at(name);

    if (values.length === 1) {
      this.gl.uniform1f(location, values[0]!);
    } else if (values.length === 2) {
      this.gl.uniform2fv(location, values);
    } else if (values.length === 3) {
      this.gl.uniform3fv(location, values);
    } else {
      this.gl.uniform4fv(location, values);
    }

    return this;
  }

  int(name: string, ...values: number[]): this {
    const location = this.at(name);

    if (values.length === 1) {
      this.gl.uniform1i(location, values[0]!);
    } else {
      this.gl.uniform2iv(location, values);
    }

    return this;
  }

  seed(name: string, value: number): this {
    this.gl.uniform1ui(this.at(name), value);

    return this;
  }

  vectors(name: string, values: Float32Array): this {
    this.gl.uniform3fv(this.at(name), values);

    return this;
  }

  /** Row-major matrix, applied as matrix times column vector. */
  matrix(name: string, value: Mat3): this {
    this.gl.uniformMatrix3fv(this.at(name), true, value);

    return this;
  }

  draw(): void {
    this.gl.drawArrays(this.gl.TRIANGLES, 0, 3);
  }
}

/** Thin layer over WebGL2: textures, render targets and nothing else. */
export class Context {
  readonly gl: WebGL2RenderingContext;
  private readonly framebuffer: WebGLFramebuffer;
  /** Whether bitmaps get the colour space of this context on upload. Safari keeps their own numbers. */
  readonly convertsColors: boolean;

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
    });

    if (!gl) {
      throw new UnsupportedError("WebGL2 is not available");
    }

    if (
      !gl.getExtension("EXT_color_buffer_float") &&
      !gl.getExtension("EXT_color_buffer_half_float")
    ) {
      throw new UnsupportedError("Half float render targets are not available");
    }

    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
    gl.disable(gl.DITHER);

    // Asking for wide gamut keeps the strong colours that phones save in Display P3.
    if ("unpackColorSpace" in gl) {
      gl.unpackColorSpace = "display-p3";
    }

    this.gl = gl;
    this.framebuffer = gl.createFramebuffer();
    this.convertsColors = this.testColors();
  }

  /** Uploads one pixel from the other colour space and looks whether its numbers change. */
  private testColors(): boolean {
    const { gl } = this;
    const other = this.pictureSpace === "p3" ? "srgb" : "display-p3";
    const canvas = new OffscreenCanvas(1, 1);
    const drawing = canvas.getContext("2d", { colorSpace: other })!;
    drawing.fillStyle = `color(${other} 0.6 0.4 0.3)`;
    drawing.fillRect(0, 0, 1, 1);
    const bitmap = canvas.transferToImageBitmap();
    const texture = this.picture(bitmap, { x: 0, y: 0, width: 1, height: 1 }, false);
    const pixel = new Uint8Array(4);
    this.attach([{ texture, width: 1, height: 1 }]);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    gl.deleteTexture(texture);
    bitmap.close();

    return pixel[3] === 255 && Math.abs(pixel[0]! - 0.6 * 255) > 3;
  }

  /** Colour space that pictures have after upload. */
  get pictureSpace(): "srgb" | "p3" {
    return "unpackColorSpace" in this.gl && this.gl.unpackColorSpace === "display-p3"
      ? "p3"
      : "srgb";
  }

  /** Makes a texture that is read smoothly between its pixels. `fill` gives it a size and its content. */
  private texture(fill: () => void, target: number = this.gl.TEXTURE_2D): WebGLTexture {
    const { gl } = this;
    const texture = gl.createTexture();
    gl.bindTexture(target, texture);

    try {
      fill();
    } catch (error) {
      gl.deleteTexture(texture);
      throw error;
    }

    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR);

    for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) {
      gl.texParameteri(target, axis, gl.CLAMP_TO_EDGE);
    }

    return texture;
  }

  /** With `mipmaps`, there is room for them. shrinkable() fills them. */
  target(width: number, height: number, format: TargetFormat, mipmaps = false): Target {
    const { gl } = this;
    const levels = mipmaps ? Math.floor(Math.log2(Math.max(width, height))) + 1 : 1;
    const texture = this.texture(() =>
      gl.texStorage2D(
        gl.TEXTURE_2D,
        levels,
        format === "half" ? gl.RGBA16F : gl.RGBA8,
        width,
        height,
      ),
    );

    // Drawing into a texture without memory does nothing, and the result would be kept as if it were fine.
    try {
      this.check();
    } catch (error) {
      gl.deleteTexture(texture);
      throw error;
    }

    return { texture, width, height };
  }

  /** Makes a texture from one rectangle of a larger picture. `rowLength` is only needed for plain numbers. */
  private cut({ x, y }: Rect, rowLength: number, fill: () => void): WebGLTexture {
    const { gl } = this;
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, rowLength);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, x);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y);

    try {
      return this.texture(fill);
    } finally {
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    }
  }

  /** After something was drawn into it, this prepares it for being read at a reduced size. */
  shrinkable({ texture }: Target): void {
    this.gl.bindTexture(this.gl.TEXTURE_2D, texture);
    this.addMipmaps();
  }

  /** Prepares the last texture for being drawn at a reduced size. */
  private addMipmaps(): void {
    const { gl } = this;
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  }

  /** 8-bit picture. The GPU turns its sRGB curve into linear light when it is read. */
  picture(source: ImageBitmap | OffscreenCanvas, area: Rect, mipmaps: boolean): WebGLTexture {
    const { gl } = this;
    const { width, height } = area;
    const [format, type] = [gl.RGBA, gl.UNSIGNED_BYTE];
    const texture = this.cut(area, 0, () =>
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, width, height, 0, format, type, source),
    );

    if (mipmaps) {
      this.addMipmaps();
    }

    return texture;
  }

  /** Linear half float RGB pixels, for RAW photos. */
  pixels(
    data: Uint16Array<ArrayBuffer>,
    rowLength: number,
    area: Rect,
    mipmaps: boolean,
  ): WebGLTexture {
    const { gl } = this;
    const { width, height } = area;
    const texture = this.cut(area, rowLength, () =>
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB16F, width, height, 0, gl.RGB, gl.HALF_FLOAT, data),
    );

    return mipmaps ? this.withMipmaps(texture, width, height) : texture;
  }

  /** Three-channel float textures cannot have mipmaps, so this copies the photo into four channels. */
  private withMipmaps(from: WebGLTexture, width: number, height: number): WebGLTexture {
    const { gl } = this;
    const levels = Math.floor(Math.log2(Math.max(width, height))) + 1;
    const texture = this.texture(() =>
      gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA16F, width, height),
    );
    this.attach([{ texture, width, height }]);
    this.copyProgram ??= new Program(gl, COPY);
    gl.viewport(0, 0, width, height);
    this.copyProgram.use().texture("uInput", from).draw();
    gl.deleteTexture(from);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    this.addMipmaps();

    return texture;
  }

  private copyProgram?: Program;

  table(width: number, height: number, data: Float32Array<ArrayBuffer>): WebGLTexture {
    const { gl } = this;

    return this.texture(() =>
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.FLOAT, data),
    );
  }

  cube(size: number, data: Float32Array<ArrayBuffer>): WebGLTexture {
    const { gl } = this;

    return this.texture(
      () =>
        gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, size, size, size, 0, gl.RGBA, gl.FLOAT, data),
      gl.TEXTURE_3D,
    );
  }

  /** Sends the next draws into one or two textures. */
  attach(targets: Target[]): void {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffer);

    for (const slot of [0, 1]) {
      gl.framebufferTexture2D(
        gl.FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0 + slot,
        gl.TEXTURE_2D,
        targets[slot]?.texture ?? null,
        0,
      );
    }

    gl.drawBuffers(targets.map((_, slot) => gl.COLOR_ATTACHMENT0 + slot));
  }

  /** Copies the used corner of a picture into a smaller one. Skips pixels, which is enough for counting. */
  shrink(from: Target, { width, height }: { width: number; height: number }, to: Target): void {
    const { gl } = this;
    const source = gl.createFramebuffer();
    this.attach([to]);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, source);
    gl.framebufferTexture2D(
      gl.READ_FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      from.texture,
      0,
    );
    const [mask, filter] = [gl.COLOR_BUFFER_BIT, gl.NEAREST];
    gl.blitFramebuffer(0, 0, width, height, 0, 0, to.width, to.height, mask, filter);
    gl.deleteFramebuffer(source);
  }

  /** Clears errors of earlier work, so `check` only sees what comes after. */
  forgetErrors(): void {
    this.takeError();
  }

  /** Fails when WebGL reported an error. It never throws by itself, and what did not fit stays black. */
  check(): void {
    const error = this.takeError();

    if (error || this.gl.isContextLost()) {
      throw new Error(`The graphics card could not draw this photo (${error})`);
    }
  }

  /** Makes something that needs graphics memory. Fails, and frees the rest of it, when it does not fit. */
  create<T>(make: () => T, release: (made: T) => void): T {
    this.forgetErrors();
    const made = make();

    try {
      this.check();
    } catch (error) {
      release(made);
      throw error;
    }

    return made;
  }

  private takeError(): number {
    const { gl } = this;
    const first = gl.getError();

    while (!gl.isContextLost() && gl.getError() !== gl.NO_ERROR) {
      // Every kind of error has its own flag, and each call clears one.
    }

    return first;
  }

  delete(...textures: (WebGLTexture | undefined)[]): void {
    for (const texture of textures) {
      if (texture) {
        this.gl.deleteTexture(texture);
      }
    }
  }
}
