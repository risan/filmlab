const float = new Float32Array(1);
const bits = new Uint32Array(float.buffer);

/** A number from zero on as the bits of a half float. */
export function toHalf(value: number): number {
  float[0] = value;
  const f = bits[0]!;
  const exponent = ((f >> 23) & 255) - 112;

  if (exponent <= 0) {
    return Math.round(value * 2 ** 24);
  }

  return Math.min(0x7bff, (exponent << 10) + ((f >> 13) & 1023) + ((f >> 12) & 1));
}
