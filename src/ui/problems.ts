import { FILM_OUTDATED, FILM_UNAVAILABLE } from "../engine/load";
import { UNSUPPORTED_COLORS } from "../io/heif";

const ADVICE: Record<string, string> = {
  [UNSUPPORTED_COLORS]:
    "This browser cannot read HDR or other special colours. Use Safari, or save the photo as JPEG first.",
  [FILM_OUTDATED]:
    "Film Lab was updated in the meantime. Save your photos, then reload this page to use this film.",
  [FILM_UNAVAILABLE]: "This film could not be loaded. Check your internet connection.",
};

export const isOutdated = (error: unknown): boolean =>
  error instanceof Error && error.message === FILM_OUTDATED;

/** Tells the user what to do about an error, or `otherwise` when the error says nothing special. */
export function advice(error: unknown, otherwise: string): string {
  return (error instanceof Error && ADVICE[error.message]) || otherwise;
}
