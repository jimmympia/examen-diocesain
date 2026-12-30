import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { webcrypto } from "node:crypto";

function createIndexedDb() {
  const rows = new Map();
  const db = {
    objectStoreNames: { contains: () => false },
    createObjectStore: () => ({ createIndex() {} }),
    transaction: () => {
      const complete = tx => queueMicrotask(() => tx.oncomplete?.());
      const store = {
        add(value) {
          if (rows.has(value.id)) throw new Error("ConstraintError");
          rows.set(value.id, structuredClone(value));
          complete(tx);
          return { result: value.id };
        },
        put(value) {
          rows.set(value.id, structuredClone(value));
          complete(tx);
          return { result: value.id };
        },
        delete(id) {
          rows.delete(id);
          complete(tx);
          return { result: undefined };
        },
        index: () => ({
          getAll: userId => {
            const request = { result: [...rows.values()].filter(row => row.userId === userId), onsuccess: null, onerror: null };
            queueMicrotask(() => request.onsuccess?.());
            return request;
          }
        })
      };
      const tx = {
        objectStore: () => store,
        oncomplete: null,
        onerror: null,
        onabort: null
      };
      return tx;
    }
  };
  return {
    open: () => {
      const request = { result: db, onupgradeneeded: null, onsuccess: null, onerror: null };
      queueMicrotask(() => {
        request.onupgradeneeded?.();
        request.onsuccess?.();
      });
      return request;
    }
  };
}

test("file locale : persistance, séparation par enseignant, doublons et suppression", async () => {
  const source = await readFile(new URL("../public/offline-marks.js", import.meta.url), "utf8");
  const window = { indexedDB: createIndexedDb() };
  runInNewContext(source, {
    window,
    indexedDB: window.indexedDB,
    crypto: webcrypto,
    Date,
    Math,
    Promise,
    Error,
    structuredClone,
    queueMicrotask,
    console
  });

  const queue = window.ExamOfflineMarks;
  const first = await queue.enqueue(12, {
    assignmentId: 4,
    candidateId: 91,
    tableNumber: "A-091",
    score: 14.5
  });

  assert.equal(first.userId, 12);
  assert.equal(first.status, "pending");
  assert.equal(first.score, 14.5);
  assert.equal((await queue.list(12)).length, 1);
  assert.equal((await queue.list(13)).length, 0);

  await assert.rejects(
    queue.enqueue(12, { assignmentId: 4, candidateId: 91, score: 15 }),
    /déjà en attente/
  );

  first.status = "conflict";
  first.lastError = "Score différent";
  await queue.update(first);
  assert.equal((await queue.list(12))[0].status, "conflict");

  await queue.remove(first.id);
  assert.equal((await queue.list(12)).length, 0);
});
