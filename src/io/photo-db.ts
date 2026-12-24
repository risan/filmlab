import type { Thumbnail } from "./decode";

/** What is kept next to the file of a photo. The look and the crop change often, so the file is stored on its own. */
export interface PhotoRecord {
  id: string;
  order: number;
  seed: number;
  own?: unknown;
  crop?: unknown;
  thumbnail?: Thumbnail;
}

const RECORDS = "photos";
const FILES = "files";
let database: Promise<IDBDatabase> | undefined;

const answer = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.addEventListener("success", () => resolve(request.result));
    request.addEventListener("error", () => reject(request.error));
  });

function open(): Promise<IDBDatabase> {
  const request = indexedDB.open("filmlab", 1);
  request.addEventListener("upgradeneeded", () => {
    request.result.createObjectStore(RECORDS, { keyPath: "id" });
    request.result.createObjectStore(FILES);
  });

  return answer(request).then((opened) => {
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
  });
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

    await stored.catch(() => {});
    throw error;
  }
}

export const readRecords = (): Promise<PhotoRecord[]> =>
  run("readonly", (records) => answer(records.getAll()));

/** Missing when the photo was removed in the meantime. */
export const readFile = (id: string): Promise<File | undefined> =>
  run("readonly", (_, files) => answer(files.get(id)));

export const storePhoto = (record: PhotoRecord, file: File): Promise<unknown> =>
  run("readwrite", (records, files) =>
    Promise.all([answer(records.put(record)), answer(files.put(file, record.id))]),
  );

export const updateRecord = (record: PhotoRecord): Promise<unknown> =>
  run("readwrite", (records) => answer(records.put(record)));

export const removePhotos = (ids: string[]): Promise<unknown> =>
  run("readwrite", (records, files) =>
    Promise.all(ids.flatMap((id) => [answer(records.delete(id)), answer(files.delete(id))])),
  );
