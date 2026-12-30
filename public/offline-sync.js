/* Synchronisation testable et idempotente de la file locale des notes. */
(() => {
  "use strict";
  const activeSyncs = new Map();

  function sameScore(left, right) {
    const a = Number(left), b = Number(right);
    return Number.isFinite(a) && Number.isFinite(b) &&
      a >= 0 && a <= 20 && b >= 0 && b <= 20 &&
      Math.round(a * 100) === Math.round(b * 100);
  }

  async function perform({ userId, queue, send }) {
    const rows = await queue.list(userId);
    const summary = {
      total: rows.length, confirmed: 0, conflicts: 0,
      errors: 0, remaining: 0, stopped: false
    };

    for (const row of rows) {
      if (row.status === "conflict") {
        summary.conflicts++;
        continue;
      }

      try {
        const result = await send(row);

        if (result?.alreadyExists === true) {
          if (sameScore(result.mark?.score, row.score)) {
            await queue.remove(row.id);
            summary.confirmed++;
          } else {
            row.status = "conflict";
            row.lastError = "Une note différente est déjà enregistrée. Aucune modification n'a été faite.";
            await queue.update(row);
            summary.conflicts++;
          }
          continue;
        }

        if (result?.success === true) {
          await queue.remove(row.id);
          summary.confirmed++;
          continue;
        }

        row.status = "error";
        row.lastError = "Le serveur n'a pas confirmé l'enregistrement. La note est conservée.";
        await queue.update(row);
        summary.errors++;
      } catch (error) {
        const status = Number(error?.status) || 0;
        row.status = status === 401 ? "pending" : "error";
        row.lastError = error?.message || "Synchronisation impossible.";
        await queue.update(row);
        summary.errors++;

        // 401 : session à renouveler. Réseau inconnu ou 5xx :
        // le serveur peut avoir enregistré la note avant la coupure.
        // On arrête pour éviter de multiplier les requêtes incertaines.
        if (!status || status === 401 || status >= 500) {
          summary.stopped = true;
          break;
        }
        // 400/403/404/409 : erreur propre à cette entrée.
        // La conserver, mais poursuivre les autres notes.
      }
    }

    summary.remaining = (await queue.list(userId)).length;
    return summary;
  }

  async function syncPendingMarks(options) {
    const userId = Number(options?.userId);
    if (!Number.isSafeInteger(userId) || userId <= 0) {
      throw new Error("Compte enseignant invalide pour la synchronisation.");
    }
    if (!options?.queue || typeof options.queue.list !== "function" ||
        typeof options.queue.update !== "function" ||
        typeof options.queue.remove !== "function" ||
        typeof options.send !== "function") {
      throw new Error("Dépendances de synchronisation incomplètes.");
    }

    if (activeSyncs.has(userId)) return { skipped: true, reason: "already-running" };

    const running = perform({ ...options, userId });
    activeSyncs.set(userId, running);
    try {
      return await running;
    } finally {
      if (activeSyncs.get(userId) === running) activeSyncs.delete(userId);
    }
  }

  const api = Object.freeze({ syncPendingMarks, sameScore });
  if (typeof window !== "undefined") window.ExamOfflineSync = api;
  else if (typeof globalThis !== "undefined") globalThis.ExamOfflineSync = api;
})();