import { createClientId } from "@/shared/lib/clientId";
import type { ComicDramaDocument } from "@/shared/api/comicDrama";
import type { DramaDraft } from "./comicDramaDraft";

const STORE = "drafts";
export type RecoveryCopy = {
  id: string;
  scope: string;
  updated: number;
  stamp: string;
  baseVersion: number;
  document: ComicDramaDocument;
};

let connection: Promise<IDBDatabase> | undefined;

function database() {
  if (!connection) {
    connection = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("agenvas-comic-drama", 2);
      request.onupgradeneeded = () => {
        // The retired canvas editor used numerically unrelated revisions. Its local recovery
        // copies cannot be applied to standalone series. This database is drama-only.
        if (request.result.objectStoreNames.contains(STORE)) request.result.deleteObjectStore(STORE);
        const drafts = request.result.createObjectStore(STORE, { keyPath: "id" });
        drafts.createIndex("scope", "scope");
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          connection = undefined;
        };
        resolve(db);
      };
    }).catch(error => {
      connection = undefined;
      throw error;
    });
  }
  return connection;
}

// Each branch gets an independent slot. A second window can never overwrite the first window's edits.
// Only the editable document is persisted. Fetch the true base revision from the authorized project on recovery.
export async function backupDraft(scope: string, draft: DramaDraft) {
  const db = await database();
  const copy: RecoveryCopy = {
    id: draft.slot,
    scope,
    updated: Date.now(),
    stamp: createClientId(),
    baseVersion: draft.base.version,
    document: draft.document,
  };
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    tx.objectStore(STORE).put(copy);
  });
}

export async function readBackups(scope: string) {
  const db = await database();
  return new Promise<RecoveryCopy[]>((resolve, reject) => {
    const records = db.transaction(STORE).objectStore(STORE).index("scope").getAll(scope);
    records.onsuccess = () => {
      const copies: RecoveryCopy[] = records.result;
      resolve(copies.sort((a, b) => b.updated - a.updated));
    };
    records.onerror = () => reject(records.error);
  });
}

export async function removeBackup(id: string, expected?: RecoveryCopy) {
  const db = await database();
  return new Promise<boolean>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    let removed = false;
    tx.oncomplete = () => resolve(removed);
    tx.onabort = () => reject(tx.error);
    const store = tx.objectStore(STORE);
    if (!expected) {
      store.delete(id);
      removed = true;
      return;
    }
    // Compare and delete within a single transaction, including writes in the same millisecond.
    const read = store.get(id);
    read.onsuccess = () => {
      const latest: RecoveryCopy | undefined = read.result;
      if (latest && latest.scope === expected.scope && latest.stamp === expected.stamp) {
        store.delete(id);
        removed = true;
      }
    };
  });
}
