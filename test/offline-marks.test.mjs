import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { webcrypto } from "node:crypto";

class FakeStore {
  constructor() { this.rows = new Map(); }
  createIndex() {}
  add(value) {
    if (this.rows.has(value.id)) throw new Error("ConstraintError");
    this.rows.set(value.id, structuredClone(value));
    return { result: value.id };
  }
  put(value) {
    this.rows.set(value.id, structuredClone(value));
    return { result: value.id };
  }
  delete(id) {
    this.rows.delete(id);
    return { result: undefined };
  }
  index() {
    return {
      getAll: userId => ({
        get result() {
          return [...this.rows.values()].filter(row => row.userId === userId);
        }
      })
    };
  }
}

function createIndexedDb() {
  const store = new FakeStore();
  const db = {
    objectStoreNames: { contains: name => name === "pending-marks" },
    createObjectStore: () => store,
    transaction: () => {
      const tx = {
        objectStore: () => store,
        oncomplete: null,
        onerror: null,
        onabort: null
      };
      for (const method of ["add", "put", "delete"]) {
        const original = store[method].bind(store);
        store[method] = (...args) => {
          const request = original(...args);
          queueMicrotask(() => tx.oncomplete?.());
          return request;
        };
      }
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
  const window = {};
  runInNewContext(source, {
    window,
    indexedDB: createIndexedDb(),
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
