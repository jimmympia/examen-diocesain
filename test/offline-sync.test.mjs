import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

async function loadSync() {
  const source = await readFile(new URL("../public/offline-sync.js", import.meta.url), "utf8");
  const window = {};
  runInNewContext(source, { window, Map, Number, Math, Error, Object, Promise });
  return window.ExamOfflineSync;
}

function fakeQueue(initial) {
  const rows = new Map(initial.map(row => [row.id, structuredClone(row)]));
  return {
    rows,
    async list(userId) {
      return [...rows.values()].filter(row => Number(row.userId) === Number(userId)).map(row => structuredClone(row));
    },
    async update(row) { rows.set(row.id, structuredClone(row)); },
    async remove(id) { rows.delete(id); }
  };
}

const row = (id, score = 12, status = "pending") => ({
  id, userId: 7, assignmentId: 3, candidateId: id, score, status, lastError: null
});

test("confirme les notes insérées et les doublons identiques, sans écraser les notes différentes", async () => {
  const sync = await loadSync();
  const queue = fakeQueue([row("new", 12.5), row("same", 14), row("different", 9)]);
  const responses = {
    new: { success: true },
    same: { success: true, alreadyExists: true, mark: { score: "14.00" } },
    different: { success: true, alreadyExists: true, mark: { score: 15 } }
  };
  const result = await sync.syncPendingMarks({ userId: 7, queue, send: async item => responses[item.id] });
  assert.equal(result.confirmed, 2);
  assert.equal(result.conflicts, 1);
  assert.equal(result.remaining, 1);
  assert.equal(queue.rows.get("different").status, "conflict");
  assert.equal(queue.rows.get("different").score, 9);
});

test("une erreur 401 arrête l'envoi et conserve toutes les notes restantes", async () => {
  const sync = await loadSync();
  const queue = fakeQueue([row("first"), row("second")]);
  let calls = 0;
  const result = await sync.syncPendingMarks({
    userId: 7, queue,
    send: async () => { calls++; const error = new Error("Session expirée"); error.status = 401; throw error; }
  });
  assert.equal(calls, 1);
  assert.equal(result.stopped, true);
  assert.equal(result.remaining, 2);
  assert.equal(queue.rows.get("first").status, "pending");
  assert.equal(queue.rows.get("second").status, "pending");
});

test("les erreurs HTTP par entrée ne bloquent pas les notes suivantes", async () => {
  const sync = await loadSync();
  const queue = fakeQueue([row("forbidden"), row("missing"), row("valid")]);
  const result = await sync.syncPendingMarks({
    userId: 7, queue,
    send: async item => {
      if (item.id === "forbidden") { const e = new Error("Interdit"); e.status = 403; throw e; }
      if (item.id === "missing") { const e = new Error("Candidat absent"); e.status = 404; throw e; }
      return { success: true };
    }
  });
  assert.equal(result.confirmed, 1);
  assert.equal(result.errors, 2);
  assert.equal(result.remaining, 2);
  assert.equal(queue.rows.get("forbidden").status, "error");
  assert.equal(queue.rows.get("missing").status, "error");
});

test("une coupure réseau ou une erreur 5xx arrête la boucle sans retirer la note", async () => {
  for (const status of [0, 503]) {
    const sync = await loadSync();
    const queue = fakeQueue([row("first"), row("second")]);
    let calls = 0;
    const result = await sync.syncPendingMarks({
      userId: 7, queue,
      send: async () => {
        calls++;
        const error = new Error("Indisponible");
        if (status) error.status = status;
        throw error;
      }
    });
    assert.equal(calls, 1);
    assert.equal(result.stopped, true);
    assert.equal(result.remaining, 2);
  }
});

test("une synchronisation concurrente du même compte ne double pas les envois", async () => {
  const sync = await loadSync();
  const queue = fakeQueue([row("one")]);
  let release;
  let calls = 0;
  const send = async () => {
    calls++;
    await new Promise(resolve => { release = resolve; });
    return { success: true };
  };
  const first = sync.syncPendingMarks({ userId: 7, queue, send });
  await Promise.resolve();
  const second = await sync.syncPendingMarks({ userId: 7, queue, send });
  assert.equal(second.skipped, true);
  release();
  const result = await first;
  assert.equal(calls, 1);
  assert.equal(result.confirmed, 1);
  assert.equal(result.remaining, 0);
});

test("les conflits connus sont ignorés et une réponse non confirmée reste en file", async () => {
  const sync = await loadSync();
  const queue = fakeQueue([row("conflict", 8, "conflict"), row("uncertain")]);
  let calls = 0;
  const result = await sync.syncPendingMarks({
    userId: 7, queue,
    send: async () => { calls++; return { success: false }; }
  });
  assert.equal(calls, 1);
  assert.equal(result.conflicts, 1);
  assert.equal(result.errors, 1);
  assert.equal(result.remaining, 2);
});