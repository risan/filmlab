import type { Thumbnail } from "./decode";

/** What is kept next to the file of a photo. The look and the crop change often, so the file is stored on its own. */
export interface PhotoRecord {
  id: string;
  order: number;
  seed: number;
  own?: unknown;
  crop?: unknown;
  /** The first version kept a blob as `thumbnail`. It must not find anything else there, should it ever come back. */
  preview?: Thumbnail;
  /** Removed, but it could still be brought back when this page ended. */
  removed?: boolean;
}

const RECORDS = "photos";
const FILES = "files";
let database: Promise<IDBDatabase> | undefined;

function answer<T>(request: IDBRequest<T>): Promise<T> {
  const result = new Promise<T>((resolve, reject) => {
    request.addEventListener("success", () => resolve(request.result));
    request.addEventListener("error", () => reject(request.error));
  });
  // When one request of several fails, nobody waits for the others.
  result.catch(() => {});

  return result;
}

async function open(): Promise<IDBDatabase> {
  const request = indexedDB.open("filmlab", 1);
  request.addEventListener("upgradeneeded", () => {
    request.result.createObjectStore(RECORDS, { keyPath: "id" });
    request.result.createObjectStore(FILES);
  });

  const opened = await answer(request);
  const forget = () => {
    database = undefined;
  };
  opened.addEventListener("close", forget);
  // A newer version of this site, in another tab, waits for this one.
  opened.addEventListener("versionchange", () => {
    opened.close();
    forget();
  });

  return opened;
}

/**
 * Runs one transaction, and waits until everything in it is really stored. All requests have to be made at once: the
 * page can be about to close, and then only a transaction that is complete by now is still stored.
 */
async function run<T>(
  mode: IDBTransactionMode,
  work: (records: IDBObjectStore, files: IDBObjectStore) => Promise<T>,
): Promise<T> {
  const start = async () => {
    database ??= open();
    database.catch(() => {
      database = undefined;
    });

    return (await database).transaction([RECORDS, FILES], mode);
  };
  // Safari closes the database of a page that was in the background for long, and says so only here.
  const transaction = await start().catch(() => {
    database = undefined;

    return start();
  });
  const stored = new Promise<void>((resolve, reject) => {
    transaction.addEventListener("complete", () => resolve());
    transaction.addEventListener("abort", () => reject(transaction.error));
  });
  stored.catch(() => {});

  try {
    const result = work(transaction.objectStore(RECORDS), transaction.objectStore(FILES));
    transaction.commit();
    const [value] = await Promise.all([result, stored]);

    return value;
  } catch (error) {
    // Some browsers refuse a file at once. The record before it must not stay without its file.
    try {
      transaction.abort();
    } catch {
      // It has already ended by itself.
    }

    throw error;
  }
}

/** Some private windows have none. */
export const hasStorage = (): Promise<boolean> =>
  run("readonly", (records) => answer(records.count())).then(
    () => true,
    () => false,
  );

export const readRecords = (): Promise<PhotoRecord[]> =>
  run("readonly", (records) => answer(records.getAll()));

export const readFile = (id: string): Promise<File | undefined> =>
  run("readonly", (_, files) => answer(files.get(id)));

export const storePhoto = (record: PhotoRecord, file: File): Promise<unknown> =>
  run("readwrite", (records, files) =>
    Promise.all([answer(records.put(record)), answer(files.put(file, record.id))]),
  );

/**
 * Safari cannot store files in a private window, and then never ends that transaction. Everything after it would wait
 * forever.
 */
export const isStuck = (error: unknown): boolean =>
  error instanceof DOMException && error.name === "UnknownError";

/** Stores all of them or none. */
export const updateRecords = (changed: PhotoRecord[]): Promise<unknown> =>
  run("readwrite", (records) => Promise.all(changed.map((record) => answer(records.put(record)))));

export const removePhotos = (ids: string[]): Promise<unknown> =>
  run("readwrite", (records, files) =>
    Promise.all(ids.flatMap((id) => [answer(records.delete(id)), answer(files.delete(id))])),
  );
