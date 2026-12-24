/**
 * Remembers which photos are being opened. A photo that is too large for a phone ends the whole page, and the browser
 * then loads it again. Without this, the same photo would end it again, on every visit.
 */
const KEY = "filmlab.opening";
const opening = new Set<string>();

function read(): string[] {
  try {
    const ids: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? "[]");

    return Array.isArray(ids) ? ids : [];
  } catch {
    return [];
  }
}

function write(): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify([...opening]));
  } catch {
    // Storage is blocked in some private windows, which do not keep photos either.
  }
}

/** The photos that were being opened when this page stopped the last time. */
export const stoppedAt = new Set(read());

export async function whileOpening<T>(id: string, open: () => Promise<T>): Promise<T> {
  opening.add(id);
  write();

  try {
    return await open();
  } finally {
    opening.delete(id);
    write();
  }
}

/** Somebody leaves or reloads the page. That says nothing about the photos that are still opening. */
export function forgetOpening(): void {
  opening.clear();
  write();
}
