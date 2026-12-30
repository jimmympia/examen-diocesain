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
        _rows: rows,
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
        delete(key) { rows.delete(key); return { result: undefined }; },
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
      tx.objectStore = () => wrapped;
      return tx;
    }
  };
  return {
    open() {
      const request = { result: db, onupgradeneeded: null, onsuccess: null, onerror: null };
      queueMicrotask(() => { request.onupgradeneeded?.(); request.onsuccess?.(); });
      return request;
    },
    seed(storeName, value) { stores.get(storeName).put(value); },
    rows(storeName) { return [...stores.get(storeName)._rows.values()]; }
  };
}

function loadQueue(source, indexedDB) {
  const window = { indexedDB };
  runInNewContext(source, {
    window, indexedDB, crypto: webcrypto, TextEncoder, TextDecoder,
    Date, Math, Promise, Error, structuredClone, queueMicrotask, console
  });
  return window.ExamOfflineMarks;
}

test("file locale : chiffrement obligatoire, séparation par compte et doublons", async () => {
  const source = await readFile(new URL("../public/offline-marks.js", import.meta.url), "utf8");
  const db = createIndexedDb(), queue = loadQueue(source, db);
  await assert.rejects(queue.enqueue(12, { assignmentId: 4, candidateId: 91, score: 14.5 }), /déverrouille/);
  const user = { id: 12, username: "prof12", full_name: "Professeur", role: "teacher" };
  await queue.saveWorkspace(user, "482951", { assignments: [], candidatesByAssignment: {} });
  const first = await queue.enqueue(12, { assignmentId: 4, candidateId: 91, tableNumber: "A-091", score: 14.5 });
  assert.equal(first.status, "pending");
  assert.equal((await queue.list(12)).length, 1);
  assert.equal((await queue.list(13)).length, 0);
  const stored = db.rows("pending-marks")[0];
  assert.equal(stored.encrypted, true);
  assert.equal("score" in stored, false);
  await assert.rejects(queue.enqueue(12, { assignmentId: 4, candidateId: 91, score: 15 }), /déjà en attente/);
  first.status = "conflict";
  first.lastError = "Score différent";
  await queue.update(first);
  assert.equal((await queue.list(12))[0].status, "conflict");
  await queue.remove(first.id);
  assert.equal((await queue.list(12)).length, 0);
});

test("migration des anciennes notes en clair sans perte et refus d'un autre code", async () => {
  const source = await readFile(new URL("../public/offline-marks.js", import.meta.url), "utf8");
  const db = createIndexedDb(), queue = loadQueue(source, db);
  await queue.hasWorkspace("enseignant27");
  db.seed("pending-marks", {
    id: "legacy-1", userId: 27, assignmentId: 8, candidateId: 71,
    tableNumber: "B-071", score: 13.5, createdAt: "2026-12-30T10:00:00.000Z",
    status: "pending", lastError: null
  });
  const user = { id: 27, username: "enseignant27", full_name: "Enseignant Test", role: "teacher" };
  const workspace = {
    assignments: [{ assignment_id: 8, class_name: "3e A", subject_name: "Mathématiques" }],
    candidatesByAssignment: { "8": [{ candidate_id: 71, table_number: "B-071", mark_entered: 0 }] }
  };
  await queue.saveWorkspace(user, "482951", workspace);
  const stored = db.rows("pending-marks")[0];
  assert.equal(stored.encrypted, true);
  assert.equal("score" in stored, false);
  const unlocked = await queue.unlockWorkspace("enseignant27", "482951");
  assert.equal(unlocked.user.id, 27);
  assert.equal(unlocked.assignments[0].assignment_id, 8);
  assert.equal(unlocked.candidatesByAssignment["8"][0].candidate_id, 71);
  const migrated = (await queue.list(27))[0];
  assert.equal(migrated.id, "legacy-1");
  assert.equal(migrated.score, 13.5);
  assert.equal(migrated.status, "pending");
  await assert.rejects(queue.unlockWorkspace("enseignant27", "000000"), /incorrect/);
  await assert.rejects(queue.saveWorkspace(user, "000000", workspace), /ancien code/);
  assert.equal(db.rows("pending-marks").length, 1);
});

test("après redémarrage, le code local est requis pour relire la file chiffrée", async () => {
  const source = await readFile(new URL("../public/offline-marks.js", import.meta.url), "utf8");
  const db = createIndexedDb();
  let queue = loadQueue(source, db);
  const user = { id: 32, username: "prof32", full_name: "Prof 32", role: "teacher" };
  await queue.saveWorkspace(user, "123456", { assignments: [], candidatesByAssignment: {} });
  await queue.enqueue(32, { assignmentId: 2, candidateId: 4, score: 17 });
  queue = loadQueue(source, db);
  await assert.rejects(queue.list(32), /Déverrouille ou active/);
  await queue.unlockWorkspace("prof32", "123456");
  assert.equal((await queue.list(32))[0].score, 17);
});