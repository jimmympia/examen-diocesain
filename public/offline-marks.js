/* File locale durable des notes en attente. Aucun jeton d'authentification n'est stocké. */
(() => {
  "use strict";
  const DB_NAME = "examens-diocesains-offline";
  const STORE = "pending-marks";
  let opening;

  function openDb() {
    if (!("indexedDB" in window)) {
      return Promise.reject(new Error("Le stockage hors ligne n'est pas disponible sur cet appareil."));
    }
    if (!opening) {
      opening = new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, 1);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(STORE)) {
            const store = db.createObjectStore(STORE, { keyPath: "id" });
            store.createIndex("userId", "userId", { unique: false });
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error("Impossible d'ouvrir le stockage local."));
        request.onblocked = () => reject(new Error("Le stockage local est bloqué par un autre onglet."));
      });
    }
    return opening;
  }

  async function transact(mode, operation) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const store = tx.objectStore(STORE);
      let result;
      try { result = operation(store); } catch (error) { reject(error); return; }
      tx.oncomplete = () => resolve(result?.result);
      tx.onerror = () => reject(tx.error || new Error("Erreur du stockage local."));
      tx.onabort = () => reject(tx.error || new Error("Enregistrement local interrompu."));
    });
  }

  async function list(userId) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const request = tx.objectStore(STORE).index("userId").getAll(Number(userId));
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
  }

  window.ExamOfflineMarks = Object.freeze({
    async enqueue(userId, mark) {
      const existing = await list(userId);
      if (existing.some(item => item.assignmentId === Number(mark.assignmentId) && item.candidateId === Number(mark.candidateId))) {
        throw new Error("Une note pour ce candidat est déjà en attente sur cet appareil. Synchronisez-la avant toute nouvelle saisie.");
      }
      const record = {
        id: (crypto.randomUUID ? crypto.randomUUID() : `op-${Date.now()}-${Math.random().toString(16).slice(2)}`),
        userId: Number(userId),
        assignmentId: Number(mark.assignmentId),
        candidateId: Number(mark.candidateId),
        tableNumber: String(mark.tableNumber || ""),
        score: Number(mark.score),
        createdAt: new Date().toISOString(),
        status: "pending",
        lastError: null
      };
      await transact("readwrite", store => store.add(record));
      return record;
    },
    list,
    async update(record) {
      await transact("readwrite", store => store.put(record));
    },
    async remove(id) {
      await transact("readwrite", store => store.delete(id));
    }
  });
})();
