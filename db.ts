import type { DocRecord, FolderRecord, PageRecord } from "../types";

const DB_NAME = "eduspace";
const DB_VERSION = 1;

export class StorageError extends Error {
  quota: boolean;
  constructor(message: string, quota = false) {
    super(message);
    this.quota = quota;
  }
}

function toStorageError(e: unknown): StorageError {
  const err = e as { name?: string; message?: string } | null;
  if (err?.name === "QuotaExceededError")
    return new StorageError("Device storage is full. Free some space or delete old documents.", true);
  return new StorageError(err?.message || "Storage error");
}

let dbPromise: Promise<IDBDatabase> | null = null;

export function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new StorageError("IndexedDB is not available in this browser."));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("docs")) db.createObjectStore("docs", { keyPath: "id" });
      if (!db.objectStoreNames.contains("folders")) db.createObjectStore("folders", { keyPath: "id" });
      if (!db.objectStoreNames.contains("pages")) {
        const s = db.createObjectStore("pages", { keyPath: "id" });
        s.createIndex("docId", "docId");
      }
      if (!db.objectStoreNames.contains("blobs")) db.createObjectStore("blobs", { keyPath: "id" });
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(toStorageError(req.error));
    };
    req.onblocked = () => reject(new StorageError("Database is blocked by another tab."));
  });
  return dbPromise;
}

type StoreName = "docs" | "folders" | "pages" | "blobs";

/** Run work inside one transaction and resolve when it fully commits. */
async function tx<T>(
  stores: StoreName[],
  mode: IDBTransactionMode,
  work: (t: IDBTransaction) => Promise<T> | T,
): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    let result: T;
    let t: IDBTransaction;
    try {
      t = db.transaction(stores, mode);
    } catch (e) {
      reject(toStorageError(e));
      return;
    }
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(toStorageError(t.error));
    t.onabort = () => reject(toStorageError(t.error));
    Promise.resolve(work(t)).then(
      (r) => {
        result = r;
      },
      (e) => {
        try {
          t.abort();
        } catch {}
        reject(toStorageError(e));
      },
    );
  });
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => {
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

export const listDocs = () => tx(["docs"], "readonly", (t) => req(t.objectStore("docs").getAll() as IDBRequest<DocRecord[]>));
export const listFolders = () =>
  tx(["folders"], "readonly", (t) => req(t.objectStore("folders").getAll() as IDBRequest<FolderRecord[]>));
export const getDoc = (id: string) =>
  tx(["docs"], "readonly", (t) => req(t.objectStore("docs").get(id) as IDBRequest<DocRecord | undefined>));
export const putDoc = (d: DocRecord) => tx(["docs"], "readwrite", (t) => void t.objectStore("docs").put(d));
export const putFolder = (f: FolderRecord) =>
  tx(["folders"], "readwrite", (t) => void t.objectStore("folders").put(f));
export const deleteFolderRow = (id: string) =>
  tx(["folders"], "readwrite", (t) => void t.objectStore("folders").delete(id));

export const getPagesByDoc = (docId: string) =>
  tx(["pages"], "readonly", (t) =>
    req(t.objectStore("pages").index("docId").getAll(docId) as IDBRequest<PageRecord[]>),
  );

export const savePagesAndDoc = (pages: PageRecord[], removedIds: string[], doc: DocRecord) =>
  tx(["pages", "docs"], "readwrite", (t) => {
    const ps = t.objectStore("pages");
    for (const p of pages) ps.put(p);
    for (const id of removedIds) ps.delete(id);
    t.objectStore("docs").put(doc);
  });

export const putManyPages = (pages: PageRecord[]) =>
  tx(["pages"], "readwrite", (t) => {
    const ps = t.objectStore("pages");
    for (const p of pages) ps.put(p);
  });

export const putBlob = (id: string, blob: Blob) =>
  tx(["blobs"], "readwrite", (t) => void t.objectStore("blobs").put({ id, blob }));

export const getBlob = (id: string) =>
  tx(["blobs"], "readonly", async (t) => {
    const r = (await req(t.objectStore("blobs").get(id))) as { id: string; blob: Blob } | undefined;
    return r?.blob ?? null;
  });

export const deleteDocData = (docId: string, pageIds: string[], blobIds: string[]) =>
  tx(["docs", "pages", "blobs"], "readwrite", (t) => {
    t.objectStore("docs").delete(docId);
    for (const p of pageIds) t.objectStore("pages").delete(p);
    for (const b of blobIds) t.objectStore("blobs").delete(b);
  });

export async function requestPersistence(): Promise<void> {
  try {
    if (navigator.storage?.persist) await navigator.storage.persist();
  } catch {}
}
