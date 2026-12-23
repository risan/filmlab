import { VERTEX } from "./shaders";
import type { Mat3, Vec3 } from "../types";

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
  }

  /** Colour space that pictures have after upload. */
  get pictureSpace(): "srgb" | "p3" {
    return "unpackColorSpace" in this.gl && this.gl.unpackColorSpace === "display-p3"
      ? "p3"
      : "srgb";
  }

  private setFilter(target: number, min: number, mag: number): void {
    const { gl } = this;
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, min);
    gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, mag);

    for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) {
      gl.texParameteri(target, axis, gl.CLAMP_TO_EDGE);
    }
  }

  target(width: number, height: number, format: TargetFormat): Target {
    const { gl } = this;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, format === "half" ? gl.RGBA16F : gl.RGBA8, width, height);
    this.setFilter(gl.TEXTURE_2D, gl.LINEAR, gl.LINEAR);

    // Drawing into a texture without memory does nothing, and the result would be kept as if it were fine.
    try {
      this.check();
    } catch (error) {
      gl.deleteTexture(texture);
      throw error;
    }

    return { texture, width, height };
  }

  /** 8-bit picture. The GPU turns its sRGB curve into linear light when it is read. */
  picture(source: ImageBitmap | OffscreenCanvas, mipmaps: boolean): WebGLTexture {
    const { gl } = this;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
    this.finishPicture(mipmaps);

    return texture;
  }

  /** Linear half float RGB pixels, for RAW photos. Reads one rectangle out of a larger array. */
  pixels(
    data: Uint16Array<ArrayBuffer>,
    stride: number,
    x: number,
    y: number,
    width: number,
    height: number,
    mipmaps: boolean,
  ): WebGLTexture {
    const { gl } = this;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, stride);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, x);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB16F, width, height, 0, gl.RGB, gl.HALF_FLOAT, data);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);

    if (!mipmaps) {
      this.finishPicture(false);

      return texture;
    }

    // Three-channel float textures cannot have mipmaps, so copy the photo into four channels.
    this.finishPicture(false);
    const copy = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, copy);
    gl.texStorage2D(
      gl.TEXTURE_2D,
      Math.floor(Math.log2(Math.max(width, height))) + 1,
      gl.RGBA16F,
      width,
      height,
    );
    this.attach([{ texture: copy, width, height }]);

    return this.withCopy(texture, copy, width, height);
  }

  private withCopy(
    from: WebGLTexture,
    to: WebGLTexture,
    width: number,
    height: number,
  ): WebGLTexture {
    const { gl } = this;
    this.copyProgram ??= new Program(
      gl,
      `#version 300 es
precision highp float;
uniform highp sampler2D uInput;
out vec4 color;
void main() { color = vec4(texelFetch(uInput, ivec2(gl_FragCoord.xy), 0).rgb, 1.0); }`,
    );
    gl.viewport(0, 0, width, height);
    this.copyProgram.use().texture("uInput", from).draw();
    gl.deleteTexture(from);
    gl.bindTexture(gl.TEXTURE_2D, to);
    this.finishPicture(true);

    return to;
  }

  private copyProgram?: Program;

  private finishPicture(mipmaps: boolean): void {
    const { gl } = this;

    if (mipmaps) {
      gl.generateMipmap(gl.TEXTURE_2D);
    }

    this.setFilter(gl.TEXTURE_2D, mipmaps ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR, gl.LINEAR);
  }

  table(width: number, height: number, data: Float32Array<ArrayBuffer>): WebGLTexture {
    const { gl } = this;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.FLOAT, data);
    this.setFilter(gl.TEXTURE_2D, gl.LINEAR, gl.LINEAR);

    return texture;
  }

  halfTable(size: number, data: Uint16Array<ArrayBuffer>): WebGLTexture {
    const { gl } = this;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB16F, size, size, 0, gl.RGB, gl.HALF_FLOAT, data);
    this.setFilter(gl.TEXTURE_2D, gl.LINEAR, gl.LINEAR);

    return texture;
  }

  cube(size: number, data: Float32Array<ArrayBuffer>): WebGLTexture {
    const { gl } = this;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_3D, texture);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, size, size, size, 0, gl.RGBA, gl.FLOAT, data);
    this.setFilter(gl.TEXTURE_3D, gl.LINEAR, gl.LINEAR);

    return texture;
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

export function kernelRadius(sigmas: Vec3, limit: number): number {
  return Math.min(limit, Math.ceil(Math.max(...sigmas) * 3));
}
