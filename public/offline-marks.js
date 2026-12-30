/* File locale des notes en attente et espace enseignant chiffré. Aucun jeton serveur n'est conservé. */
(() => {
  "use strict";
  const DB_NAME = "examens-diocesains-offline";
  const MARKS = "pending-marks";
  const WORKSPACE = "teacher-workspace";
  let opening;
  function openDb() {
    if (!("indexedDB" in window)) return Promise.reject(new Error("Le stockage hors ligne n'est pas disponible."));
    if (!opening) opening = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 2);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(MARKS)) {
          const store = db.createObjectStore(MARKS, { keyPath: "id" });
          store.createIndex("userId", "userId", { unique: false });
        }
        if (!db.objectStoreNames.contains(WORKSPACE)) {
          const store = db.createObjectStore(WORKSPACE, { keyPath: "userId" });
          store.createIndex("username", "username", { unique: true });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Impossible d'ouvrir le stockage local."));
      request.onblocked = () => reject(new Error("Ferme les autres onglets de l'application puis réessaie."));
    });
    return opening;
  }
  async function transaction(storeName, mode, operation) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      let request;
      try { request = operation(store); } catch (error) { reject(error); return; }
      tx.oncomplete = () => resolve(request && request.result);
      tx.onerror = () => reject(tx.error || new Error("Erreur du stockage local."));
      tx.onabort = () => reject(tx.error || new Error("Enregistrement local interrompu."));
    });
  }
  async function list(userId) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(MARKS, "readonly");
      const request = tx.objectStore(MARKS).index("userId").getAll(Number(userId));
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
  }
  async function deriveKey(pin, salt) {
    const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(String(pin)), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: 250000, hash: "SHA-256" }, material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }
  async function encryptPayload(pin, salt, payload) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(pin, salt);
    const plain = new TextEncoder().encode(JSON.stringify(payload));
    const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plain);
    return { iv: Array.from(iv), ciphertext: Array.from(new Uint8Array(cipher)) };
  }
  async function decryptPayload(pin, record) {
    const key = await deriveKey(pin, new Uint8Array(record.salt));
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: new Uint8Array(record.iv) }, key, new Uint8Array(record.ciphertext));
    return JSON.parse(new TextDecoder().decode(plain));
  }
  async function workspaceByUsername(username) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(WORKSPACE, "readonly");
      const request = tx.objectStore(WORKSPACE).index("username").get(String(username).trim().toLowerCase());
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
  }
  async function saveWorkspace(user, pin, workspace) {
    if (!user || !user.id || !user.username || !["teacher", "admin"].includes(user.role)) throw new Error("Profil enseignant invalide pour le stockage hors ligne.");
    if (!/^\d{6,12}$/.test(String(pin))) throw new Error("Le code hors ligne doit contenir de 6 à 12 chiffres.");
    const existing = await workspaceByUsername(user.username);
    if (existing && Number(existing.userId) !== Number(user.id)) throw new Error("Un autre compte utilise déjà cet identifiant local.");
    const salt = existing ? existing.salt : Array.from(crypto.getRandomValues(new Uint8Array(16)));
    const payload = {
      user: { id: Number(user.id), username: String(user.username), full_name: String(user.full_name || ""), role: user.role },
      assignments: Array.isArray(workspace.assignments) ? workspace.assignments : [],
      candidatesByAssignment: workspace.candidatesByAssignment || {},
      savedAt: new Date().toISOString()
    };
    const encrypted = await encryptPayload(pin, new Uint8Array(salt), payload);
    await transaction(WORKSPACE, "readwrite", store => store.put({
      userId: Number(user.id), username: String(user.username).trim().toLowerCase(), salt,
      iv: encrypted.iv, ciphertext: encrypted.ciphertext, updatedAt: payload.savedAt
    }));
    return { updatedAt: payload.savedAt };
  }
  async function unlockWorkspace(username, pin) {
    const record = await workspaceByUsername(username);
    if (!record) throw new Error("Aucun espace hors ligne n'a été préparé pour cet identifiant sur cet appareil.");
    try {
      const payload = await decryptPayload(pin, record);
      return Object.assign({}, payload, { updatedAt: record.updatedAt });
    } catch {
      throw new Error("Code hors ligne incorrect ou données locales illisibles.");
    }
  }
  async function hasWorkspace(username) { return Boolean(await workspaceByUsername(username)); }
  window.ExamOfflineMarks = Object.freeze({
    async enqueue(userId, mark) {
      const existing = await list(userId);
      if (existing.some(item => item.assignmentId === Number(mark.assignmentId) && item.candidateId === Number(mark.candidateId))) throw new Error("Une note pour ce candidat est déjà en attente sur cet appareil. Synchronisez-la avant toute nouvelle saisie.");
      const record = {
        id: (crypto.randomUUID ? crypto.randomUUID() : "op-" + Date.now() + "-" + Math.random().toString(16).slice(2)),
        userId: Number(userId), assignmentId: Number(mark.assignmentId), candidateId: Number(mark.candidateId),
        tableNumber: String(mark.tableNumber || ""), score: Number(mark.score),
        createdAt: new Date().toISOString(), status: "pending", lastError: null
      };
      await transaction(MARKS, "readwrite", store => store.add(record));
      return record;
    },
    list,
    async update(record) { await transaction(MARKS, "readwrite", store => store.put(record)); },
    async remove(id) { await transaction(MARKS, "readwrite", store => store.delete(id)); },
    saveWorkspace, unlockWorkspace, hasWorkspace
  });
})();