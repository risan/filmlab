import type { Engine } from "../engine/engine";
import { toHalf } from "../engine/half";
import { decodeSrgb } from "../engine/color";
import type { Settings } from "../engine/settings";

/** Colours along each side of the cube. Programs for video accept this size everywhere. */
export const LUT_SIZE = 33;

/** A colour table knows one colour at a time. This is what depends on the pixels around it, or on their place. */
const BETWEEN_PIXELS = {
  grain: 0,
  halation: 0,
  softness: 0,
  couplerRadius: 0,
  clarity: 0,
  vignette: 0,
  leak: 0,
  dust: 0,
} satisfies Partial<Settings>;

/** The colours of a look as a .cube file, for normal video in Rec. 709 or sRGB. */
export async function lookToCube(engine: Engine, look: Settings, title: string): Promise<Blob> {
  const count = LUT_SIZE ** 3;
  const light = new Uint16Array(count * 3);

  for (let i = 0; i < count; i++) {
    // Red changes fastest, as in the file.
    const steps = [
      i % LUT_SIZE,
      Math.floor(i / LUT_SIZE) % LUT_SIZE,
      Math.floor(i / LUT_SIZE ** 2),
    ];
    steps.forEach((step, k) => {
      light[i * 3 + k] = toHalf(decodeSrgb(step / (LUT_SIZE - 1)));
    });
  }

  const colors = await engine.renderColors({ ...look, ...BETWEEN_PIXELS }, light, LUT_SIZE ** 2);
  const lines = Array.from({ length: count }, (_, i) =>
    [0, 1, 2].map((k) => Math.min(1, Math.max(0, colors[i * 4 + k]!)).toFixed(6)).join(" "),
  );

  return new Blob([
    `# Made with Film Lab, https://filmlab.risanb.com\n# For normal video in Rec. 709 or sRGB, not for log\n`,
    `TITLE "${title.replaceAll(/["\p{Cc}]/gu, "")}"\nLUT_3D_SIZE ${LUT_SIZE}\n\n`,
    `${lines.join("\n")}\n`,
  ]);
}
