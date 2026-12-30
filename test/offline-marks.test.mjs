import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { webcrypto } from "node:crypto";
import { TextEncoder, TextDecoder } from "node:util";

function createIndexedDb() {
  const stores = new Map();
  const db = {
    objectStoreNames: { contains: name => stores.has(name) },
    createObjectStore(name, options) {
      const rows = new Map();
      const store = {
        keyPath: options.keyPath,
        createIndex() {},
        add(value) {
          const key = value[options.keyPath];
          if (rows.has(key)) throw new Error("ConstraintError");
          rows.set(key, structuredClone(value));
          return { result: key };
        },
        put(value) {
          const key = value[options.keyPath];
          rows.set(key, structuredClone(value));
          return { result: key };
        },
        delete(key) {
          rows.delete(key);
          return { result: undefined };
        },
        index() {
          return {
            getAll(value) {
              const request = { result: [...rows.values()].filter(row => row.userId === value), onsuccess: null, onerror: null };
              queueMicrotask(() => request.onsuccess?.());
              return request;
            },
            get(value) {
              const request = { result: [...rows.values()].find(row => row.username === value), onsuccess: null, onerror: null };
              queueMicrotask(() => request.onsuccess?.());
              return request;
            }
          };
        }
      };
      stores.set(name, store);
      return store;
    },
    transaction(name) {
      const store = stores.get(name);
      const tx = { oncomplete: null, onerror: null, onabort: null };
      const wrapped = Object.create(store);
      for (const method of ["add", "put", "delete"]) {
        wrapped[method] = (...args) => {
          const request = store[method](...args);
          queueMicrotask(() => tx.oncomplete?.());
          return request;
        };
      }
      return { objectStore: () => wrapped, oncomplete: null, onerror: null, onabort: null };
    }
  };
  return {
    open() {
      const request = { result: db, onupgradeneeded: null, onsuccess: null, onerror: null };
      queueMicrotask(() => {
        request.onupgradeneeded?.();
        request.onsuccess?.();
      });
      return request;
    }
  };
}

test("file locale : séparation par enseignant, doublons, mise à jour et suppression", async () => {
  const source = await readFile(new URL("../public/offline-marks.js", import.meta.url), "utf8");
  const window = { indexedDB: createIndexedDb() };
  runInNewContext(source, {
    window, indexedDB: window.indexedDB, crypto: webcrypto,
    TextEncoder, TextDecoder, Date, Math, Promise, Error,
    structuredClone, queueMicrotask, console
  });
  const queue = window.ExamOfflineMarks;
  const first = await queue.enqueue(12, { assignmentId: 4, candidateId: 91, tableNumber: "A-091", score: 14.5 });
  assert.equal(first.userId, 12);
  assert.equal(first.status, "pending");
  assert.equal(first.score, 14.5);
  assert.equal((await queue.list(12)).length, 1);
  assert.equal((await queue.list(13)).length, 0);
  await assert.rejects(queue.enqueue(12, { assignmentId: 4, candidateId: 91, score: 15 }), /déjà en attente/);
  first.status = "conflict";
  first.lastError = "Score différent";
  await queue.update(first);
  assert.equal((await queue.list(12))[0].status, "conflict");
  await queue.remove(first.id);
  assert.equal((await queue.list(12)).length, 0);
});

test("espace enseignant : chiffrement, déverrouillage et refus d'un mauvais code", async () => {
  const source = await readFile(new URL("../public/offline-marks.js", import.meta.url), "utf8");
  const window = { indexedDB: createIndexedDb() };
  runInNewContext(source, {
    window, indexedDB: window.indexedDB, crypto: webcrypto,
    TextEncoder, TextDecoder, Date, Math, Promise, Error,
    structuredClone, queueMicrotask, console
  });
  const queue = window.ExamOfflineMarks;
  const user = { id: 27, username: "enseignant27", full_name: "Enseignant Test", role: "teacher" };
  const workspace = {
    assignments: [{ assignment_id: 8, class_name: "3e A", subject_name: "Mathématiques" }],
    candidatesByAssignment: { "8": [{ candidate_id: 71, table_number: "B-071", mark_entered: 0 }] }
  };
  await queue.saveWorkspace(user, "482951", workspace);
  const unlocked = await queue.unlockWorkspace("enseignant27", "482951");
  assert.equal(unlocked.user.id, 27);
  assert.equal(unlocked.assignments[0].assignment_id, 8);
  assert.equal(unlocked.candidatesByAssignment["8"][0].candidate_id, 71);
  await assert.rejects(queue.unlockWorkspace("enseignant27", "000000"), /incorrect/);
  assert.equal(await queue.hasWorkspace("enseignant27"), true);
});
