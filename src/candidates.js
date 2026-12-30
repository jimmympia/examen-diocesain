
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

const MAX_JSON_BODY_SIZE = 128 * 1024;

export function normalizeGescoApiUrl(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  try {
    const endpoint = new URL(value.trim());
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname);
    if (!(endpoint.protocol === "https:" || (endpoint.protocol === "http:" && loopback)) ||
        endpoint.username || endpoint.password || endpoint.search || endpoint.hash) return "";
    return endpoint.toString().replace(/\/+$/, "");
  } catch {
    return "";
  }
}

function validId(value) {
  if (
    (typeof value !== "number" && typeof value !== "string") ||
    !/^\d+$/.test(String(value)) ||
    !Number.isSafeInteger(Number(value)) ||
    Number(value) <= 0
  ) {
    return false;
  }

  return true;
}

export function matchesGescoSchoolYear(sessionName, roster, expectedSchoolYearId = null) {
  const expectedLabel = typeof sessionName === "string" ? sessionName.trim() : "";
  const actualLabel = typeof roster?.schoolYear?.label === "string"
    ? roster.schoolYear.label.trim()
    : "";
  const validYearId = expectedSchoolYearId === null ||
    (validId(expectedSchoolYearId) && validId(roster?.schoolYear?.id) &&
      String(roster.schoolYear.id) === String(expectedSchoolYearId));
  return expectedLabel.length > 0 && actualLabel.length > 0 &&
    expectedLabel === actualLabel && validYearId;
}

export function normalizeGescoSearchStudents(data) {
  return Array.isArray(data?.students)
    ? data.students.slice(0, 15).filter(student =>
        student &&
        validId(student.id) &&
        typeof student.studentNumber === "string" &&
        typeof student.lastName === "string" &&
        typeof student.firstNames === "string" &&
        validId(student.schoolYearId) &&
        typeof student.schoolYear === "string" &&
        typeof student.className === "string"
      ).map(student => ({
        id: String(student.id),
        studentNumber: student.studentNumber,
        lastName: student.lastName,
        firstNames: student.firstNames,
        schoolYearId: String(student.schoolYearId),
        schoolYear: student.schoolYear,
        className: student.className
      }))
    : [];
}

async function readBody(request) {
  try {
    const contentType = (
      request.headers.get("Content-Type") || ""
    ).split(";")[0].trim().toLowerCase();

    if (contentType !== "application/json") {
      return null;
    }

    const contentLength = request.headers.get("Content-Length");

    if (
      contentLength !== null &&
      (
        !/^\d+$/.test(contentLength) ||
        Number(contentLength) > MAX_JSON_BODY_SIZE
      )
    ) {
      return null;
    }

    if (!request.body) {
      return null;
    }

    const reader = request.body.getReader();
    const chunks = [];
    let totalSize = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();

        if (done) break;

        totalSize += value.byteLength;

        if (totalSize > MAX_JSON_BODY_SIZE) {
          await reader.cancel();
          return null;
        }

        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }

    const combined = new Uint8Array(totalSize);
    let offset = 0;

    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }

    const decoded = new TextDecoder("utf-8", {
      fatal: true
    }).decode(combined);

    const body = JSON.parse(decoded);

    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body)
    ) {
      return null;
    }

    return body;
  } catch {
    return null;
  }
}

function getClientIp(request) {
  return request.headers.get("CF-Connecting-IP") || "unavailable";
}

function normalizeClassName(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}


export function buildGescoClassLookup(classes) {
  const classByName = new Map();
  const ambiguousNames = new Set();

  for (const schoolClass of Array.isArray(classes) ? classes : []) {
    const key = normalizeClassName(schoolClass?.name);
    if (!key || !validId(schoolClass?.id)) continue;

    if (classByName.has(key)) {
      classByName.delete(key);
      ambiguousNames.add(key);
      continue;
    }

    if (!ambiguousNames.has(key)) {
      classByName.set(key, Number(schoolClass.id));
    }
  }

  return { classByName, ambiguousNames };
}

export function resolveGescoClassId(classes, className) {
  const normalizedName = normalizeClassName(className);
  if (!normalizedName) return { status: "missing", classId: null };
  const { classByName, ambiguousNames } = buildGescoClassLookup(classes);
  if (ambiguousNames.has(normalizedName)) {
    return { status: "ambiguous", classId: null };
  }
  const classId = classByName.get(normalizedName);
  return classId
    ? { status: "matched", classId }
    : { status: "missing", classId: null };
}

function normalizeName(value) {
  return value.trim().replace(/\s+/g, " ");
}

function nameKey(lastName, firstName, sex) {
  return [
    normalizeName(lastName).toLowerCase(),
    normalizeName(firstName).toLowerCase(),
    String(sex).trim().toUpperCase()
  ].join("|");
}

function randomTableNumber(availableNumbers) {
  if (
    !Array.isArray(availableNumbers) ||
    availableNumbers.length === 0
  ) {
    return null;
  }

  const values = new Uint32Array(1);

  const limit =
    Math.floor(0x100000000 / availableNumbers.length) *
    availableNumbers.length;

  let value;

  do {
    crypto.getRandomValues(values);
    value = values[0];
  } while (value >= limit);

  return availableNumbers[value % availableNumbers.length];
}

function isTableNumberConflict(error) {
  const message = String(error?.message || error).toLowerCase();

  return (
    message.includes("unique") &&
    message.includes("candidates.session_id") &&
    message.includes("candidates.table_number")
  );
}

function getAvailableNumbers(usedNumbers) {
  const available = [];

  for (let number = 0; number < 10000; number++) {
    const tableNumber = String(number).padStart(4, "0");

    if (!usedNumbers.has(tableNumber)) {
      available.push(tableNumber);
    }
  }

  return available;
}

function findDuplicate(candidates, lastName, firstName, sex) {
  const targetKey = nameKey(lastName, firstName, sex);

  return candidates.find(candidate =>
    nameKey(
      candidate.last_name,
      candidate.first_name,
      candidate.sex
    ) === targetKey
  ) || null;
}

export function classifyGescoCandidateConflict(candidates, lastName, firstName, sex, classId) {
  const candidate = findDuplicate(candidates, lastName, firstName, sex);
  if (!candidate) return null;
  return {
    type: Number(candidate.class_id) === Number(classId)
      ? "homonym_link"
      : "class_mismatch",
    candidate
  };
}

export async function handleCandidates(request, env, user) {
  if (!user || user.role !== "admin") {
    return json({
      error: "Accès réservé à l'administration."
    }, 403);
  }

  const userId = Number(user.id ?? user.user_id);

  if (!validId(userId)) {
    return json({
      error: "Utilisateur invalide."
    }, 401);
  }

  const url = new URL(request.url);
  const path = url.pathname;
  const db = env.DB;
  const ipAddress = getClientIp(request);

  // Vérifier que l'administrateur existe toujours et est actif.

  const administrator = await db.prepare(`
    SELECT id
    FROM users
    WHERE id = ?
      AND role = 'admin'
      AND is_active = 1
  `).bind(userId).first();

  if (!administrator) {
    return json({
      error: "Compte administrateur inexistant ou désactivé."
    }, 403);
  }

  // Historique des synchronisations GESCO : consultation réservée à l'administration.
  if (path === "/api/admin/candidates/gesco-sync-audit" && request.method === "GET") {
    const requestedLimit = Number(url.searchParams.get("limit") || 20);
    const limit = Number.isInteger(requestedLimit)
      ? Math.min(Math.max(requestedLimit, 1), 100)
      : 20;

    const result = await db.prepare(`
      SELECT
        a.id,
        a.action,
        a.entity_type,
        a.local_entity_id,
        a.external_entity_id,
        a.school_year_id,
        a.status,
        a.details_json,
        a.created_at,
        u.full_name AS performed_by_name
      FROM integration_sync_audit a
      LEFT JOIN users u ON u.id = a.performed_by
      WHERE a.integration_name = 'gesco'
        AND a.action = 'candidate_sync'
      ORDER BY a.id DESC
      LIMIT ?
    `).bind(limit).all();

    const audits = (result.results || []).map(row => {
      let details = {};
      try {
        details = JSON.parse(row.details_json || "{}");
        if (!details || typeof details !== "object" || Array.isArray(details)) details = {};
      } catch {
        details = {};
      }
      return {
        id: row.id,
        action: row.action,
        entityType: row.entity_type,
        examensSessionId: row.local_entity_id,
        gescoSchoolYearId: row.school_year_id || row.external_entity_id,
        status: row.status,
        createdAt: row.created_at,
        performedBy: row.performed_by_name || "Compte supprimé",
        details
      };
    });

    return json({ success: true, total: audits.length, audits });
  }

  // =====================================================
  // 1. RECHERCHER LES ÉLÈVES GESCO (PROXY SERVEUR)
  // =====================================================

  if (
    path === "/api/admin/candidates/gesco-search" &&
    request.method === "GET"
  ) {
    const query = (url.searchParams.get("q") || "").trim().slice(0, 100);

    if (query.length < 2) {
      return json({
        error: "Saisissez au moins deux caractères pour lancer la recherche."
      }, 400);
    }

    const gescoUrl = normalizeGescoApiUrl(env.GESCO_API_URL);
    const sharedSecret = env.GESCO_EXAMENS_SHARED_SECRET;

    if (
      !gescoUrl ||
      typeof sharedSecret !== "string" ||
      sharedSecret.length < 32
    ) {
      return json({
        error: "La connexion sécurisée à GESCO n'est pas configurée."
      }, 503);
    }

    let response;
    try {
      response = await fetch(
        `${gescoUrl}/api/integrations/examens/students/search?q=${encodeURIComponent(query)}`,
        {
          method: "GET",
          headers: {
            "Accept": "application/json",
            "X-Examens-Integration-Key": sharedSecret
          },
          redirect: "manual",
          signal: AbortSignal.timeout(7000)
        }
      );
    } catch (error) {
      console.error("GESCO student search unavailable:", error);
      return json({
        error: "GESCO est momentanément inaccessible."
      }, 502);
    }

    if (!response.ok) {
      console.error("GESCO student search returned HTTP", response.status);
      return json({
        error: response.status === 401 || response.status === 503
          ? "La connexion sécurisée à GESCO est refusée ou non configurée."
          : "La recherche GESCO a échoué."
      }, response.status === 503 ? 503 : 502);
    }

    let data;
    try {
      data = await response.json();
    } catch {
      return json({ error: "Réponse GESCO invalide." }, 502);
    }

    const students = normalizeGescoSearchStudents(data);

    return json({ success: true, students });
  }

  // =====================================================
  // 1B. INSCRIRE UN ÉLÈVE GESCO APRÈS VÉRIFICATION SERVEUR
  // =====================================================

  if (
    path === "/api/admin/candidates/from-gesco" &&
    request.method === "POST"
  ) {
    const body = await readBody(request);
    if (!body || !validId(body.gescoStudentId) ||
        typeof body.gescoSchoolYearId !== "string" ||
        !body.gescoSchoolYearId.trim() ||
        body.gescoSchoolYearId.length > 128 ||
        !validId(body.sessionId) || !validId(body.classId)) {
      return json({ error: "Élève GESCO, année, session ou classe invalide." }, 400);
    }

    const gescoUrl = normalizeGescoApiUrl(env.GESCO_API_URL);
    const sharedSecret = env.GESCO_EXAMENS_SHARED_SECRET;
    if (!gescoUrl || typeof sharedSecret !== "string" || sharedSecret.length < 32) {
      return json({ error: "La connexion sécurisée à GESCO n'est pas configurée." }, 503);
    }

    // Rechercher côté serveur avec l'identifiant officiel. Les noms envoyés
    // par le navigateur ne sont jamais utilisés pour créer le candidat.
    let verification;
    try {
      const response = await fetch(
        `${gescoUrl}/api/integrations/examens/students/next-year?schoolYearId=${encodeURIComponent(body.gescoSchoolYearId)}`,
        {
          headers: { "Accept": "application/json", "X-Examens-Integration-Key": sharedSecret },
          redirect: "manual",
          signal: AbortSignal.timeout(7000)
        }
      );
      if (!response.ok) {
        return json({ error: "Impossible de vérifier l'élève auprès de GESCO." }, 502);
      }
      verification = await response.json();
    } catch (error) {
      console.error("GESCO candidate verification unavailable:", error);
      return json({ error: "GESCO est momentanément inaccessible." }, 502);
    }

    const official = Array.isArray(verification?.students)
      ? verification.students.find(student =>
          String(student.id) === String(body.gescoStudentId) &&
          String(student.schoolYearId) === body.gescoSchoolYearId
        )
      : null;
    if (!official || typeof official.lastName !== "string" ||
        typeof official.firstNames !== "string" ||
        typeof official.studentNumber !== "string") {
      return json({ error: "Élève ou année scolaire non vérifié dans GESCO. Relancez la recherche." }, 404);
    }

    // Le sexe doit être confirmé par la fiche officielle GESCO,
    // jamais repris uniquement depuis les données du navigateur.
    const officialSex = String(official.sex || "").trim().toUpperCase();
    if (!["M", "F"].includes(officialSex)) {
      return json({
        error: "Le sexe de la fiche officielle GESCO est absent ou invalide. Vérifiez le dossier dans GESCO."
      }, 422);
    }

    const sessionId = Number(body.sessionId);
    const classId = Number(body.classId);
    const lastName = normalizeName(official.lastName);
    const firstName = normalizeName(official.firstNames);
    if (lastName.length < 2 || lastName.length > 80 ||
        firstName.length < 2 || firstName.length > 100) {
      return json({ error: "Les données officielles GESCO ne respectent pas les limites locales." }, 422);
    }

    const session = await db.prepare(
      "SELECT id, name FROM academic_sessions WHERE id = ? AND is_active = 1"
    ).bind(sessionId).first();
    const schoolClass = await db.prepare(
      "SELECT c.id, c.exam_id, c.name FROM school_classes c JOIN exams e ON e.id = c.exam_id WHERE c.id = ?"
    ).bind(classId).first();
    if (!session || !schoolClass) {
      return json({ error: "Session inactive ou classe invalide." }, 400);
    }
    if (!matchesGescoSchoolYear(session.name, verification, body.gescoSchoolYearId)) {
      return json({
        error: "L'année scolaire GESCO ne correspond pas à la session Examens sélectionnée.",
        code: "SCHOOL_YEAR_SESSION_MISMATCH"
      }, 409);
    }

    const officialClassName = normalizeClassName(official.className);
    const localClassesResult = await db.prepare(
      "SELECT id, name FROM school_classes"
    ).all();
    const classResolution = resolveGescoClassId(
      localClassesResult.results || [],
      official.className
    );
    if (classResolution.status === "ambiguous") {
      return json({
        error: "Plusieurs classes locales portent ce nom : correspondance ambiguë, intervention administrative nécessaire."
      }, 409);
    }
    if (classResolution.status !== "matched" ||
        Number(classResolution.classId) !== classId ||
        officialClassName !== normalizeClassName(schoolClass.name)) {
      return json({
        error: "La classe choisie ne correspond pas à l'unique classe locale correspondant à la classe officielle de l'élève dans GESCO."
      }, 409);
    }

    const linked = await db.prepare(
      "SELECT id, session_id, class_id, table_number FROM candidates WHERE gesco_student_id = ? AND gesco_school_year_id = ? LIMIT 1"
    ).bind(String(official.id), String(body.gescoSchoolYearId)).first();
    if (linked) {
      return json({
        error: "Cet élève GESCO est déjà lié à un candidat local.",
        existingCandidate: {
          id: linked.id, sessionId: linked.session_id,
          classId: linked.class_id, tableNumber: linked.table_number
        }
      }, 409);
    }

    const existingResult = await db.prepare(
      "SELECT id, class_id, table_number, last_name, first_name, sex FROM candidates WHERE session_id = ?"
    ).bind(sessionId).all();
    const existing = existingResult.results || [];
    const duplicate = findDuplicate(existing, lastName, firstName, officialSex);
    if (duplicate) {
      return json({
        error: "Un candidat local porte déjà les mêmes nom, prénom et sexe. Vérifiez sa fiche et utilisez la liaison GESCO existante.",
        existingCandidate: {
          id: duplicate.id, classId: duplicate.class_id,
          tableNumber: duplicate.table_number
        }
      }, 409);
    }

    const availableNumbers = getAvailableNumbers(new Set(existing.map(row => row.table_number)));
    for (let attempt = 0; attempt < 10 && availableNumbers.length; attempt++) {
      const tableNumber = randomTableNumber(availableNumbers);
      try {
        const details = {
          gescoStudentId: String(official.id),
          gescoSchoolYearId: body.gescoSchoolYearId,
          studentNumber: official.studentNumber,
          sessionId, classId, examId: schoolClass.exam_id,
          tableNumber, lastName, firstName, sex: officialSex
        };
        const results = await db.batch([
          db.prepare(`
            INSERT INTO candidates (
              session_id, class_id, table_number, last_name, first_name, sex,
              gesco_student_id, gesco_school_year_id
            )
            SELECT ?, ?, ?, ?, ?, ?, ?, ?
            WHERE EXISTS (SELECT 1 FROM users WHERE id = ? AND role = 'admin' AND is_active = 1)
              AND EXISTS (SELECT 1 FROM academic_sessions WHERE id = ? AND is_active = 1)
              AND EXISTS (SELECT 1 FROM school_classes WHERE id = ? AND exam_id = ?)
              AND NOT EXISTS (SELECT 1 FROM candidates WHERE gesco_student_id = ? AND gesco_school_year_id = ?)
          `).bind(
            sessionId, classId, tableNumber, lastName, firstName, officialSex,
            String(official.id), body.gescoSchoolYearId,
            userId, sessionId, classId, schoolClass.exam_id, String(official.id), String(body.gescoSchoolYearId)
          ),
          db.prepare(`
            INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, ip_address)
            SELECT ?, 'CANDIDATE_CREATED_FROM_GESCO', 'candidate', id, ?, ?
            FROM candidates WHERE session_id = ? AND table_number = ? AND gesco_student_id = ?
          `).bind(userId, JSON.stringify(details), ipAddress, sessionId, tableNumber, String(official.id)),
          db.prepare(`
            INSERT INTO integration_sync_audit (
              integration_name, action, entity_type, local_entity_id,
              external_entity_id, school_year_id, status, details_json, performed_by
            )
            SELECT 'gesco', 'candidate_sync', 'candidate', id, ?, ?, 'success', ?, ?
            FROM candidates WHERE session_id = ? AND table_number = ? AND gesco_student_id = ?
          `).bind(
            String(official.id), body.gescoSchoolYearId, JSON.stringify(details),
            userId, sessionId, tableNumber, String(official.id)
          )
        ]);
        if (!results || results.length !== 3 ||
            results.some(result => Number(result?.meta?.changes || 0) !== 1)) {
          throw new Error("Création ou journalisation incomplète.");
        }
        return json({
          success: true,
          message: "Élève GESCO inscrit et lié automatiquement.",
          candidate: {
            id: results[0].meta.last_row_id, tableNumber,
            lastName, firstName, sex: officialSex, classId, sessionId,
            gescoStudentId: String(official.id),
            gescoSchoolYearId: body.gescoSchoolYearId
          }
        }, 201);
      } catch (error) {
        console.error("Erreur inscription depuis GESCO:", error);
        if (isTableNumberConflict(error)) {
          const index = availableNumbers.indexOf(tableNumber);
          if (index >= 0) availableNumbers.splice(index, 1);
          continue;
        }
        return json({ error: "L'inscription depuis GESCO a échoué. Vérifiez la liste des candidats avant de recommencer." }, 500);
      }
    }
    return json({ error: "Aucun numéro de table disponible ou impossible de créer le candidat." }, 503);
  }

  // Synchronisation du roster GESCO de l'année cible : sans écraser les candidats existants.
  if (path === "/api/admin/candidates/gesco-sync" && request.method === "POST") {
    const body = await readBody(request);
    if (!body || !validId(body.sessionId) || !validId(body.gescoSchoolYearId)) {
      return json({ error: "Session Examens ou année GESCO invalide." }, 400);
    }
    const gescoUrl = normalizeGescoApiUrl(env.GESCO_API_URL);
    const sharedSecret = env.GESCO_EXAMENS_SHARED_SECRET;
    if (!gescoUrl || typeof sharedSecret !== "string" || sharedSecret.length < 32) {
      return json({ error: "La connexion sécurisée à GESCO n'est pas configurée." }, 503);
    }
    const sessionId = Number(body.sessionId);
    const targetYearId = Number(body.gescoSchoolYearId);
    const session = await db.prepare("SELECT id, name FROM academic_sessions WHERE id = ? AND is_active = 1").bind(sessionId).first();
    if (!session) return json({ error: "Session Examens inactive." }, 400);

    let response;
    try {
      response = await fetch(`${gescoUrl}/api/integrations/examens/students/next-year?schoolYearId=${targetYearId}`, {
        headers: { Accept: "application/json", "X-Examens-Integration-Key": sharedSecret },
        redirect: "manual",
        signal: AbortSignal.timeout(10000)
      });
    } catch (error) {
      console.error("GESCO roster sync unavailable:", error);
      return json({ error: "GESCO est momentanément inaccessible." }, 502);
    }
    if (!response.ok) return json({ error: "L'export du roster GESCO a échoué." }, 502);
    let roster;
    try { roster = await response.json(); } catch { return json({ error: "Réponse GESCO invalide." }, 502); }
    if (!Array.isArray(roster?.students) || roster.students.length > 1000) {
      return json({ error: "Roster GESCO absent ou trop volumineux." }, 502);
    }
    const gescoYearLabel = typeof roster.schoolYear?.label === "string" ? roster.schoolYear.label.trim() : "";
    if (!matchesGescoSchoolYear(session.name, roster, targetYearId)) {
      return json({
        error: "L'année scolaire GESCO ne correspond pas à la session Examens sélectionnée.",
        code: "SCHOOL_YEAR_SESSION_MISMATCH",
        examensSession: session.name,
        gescoSchoolYear: gescoYearLabel || null
      }, 409);
    }

    const classesResult = await db.prepare("SELECT id, name FROM school_classes").all();
    const { classByName, ambiguousNames } = buildGescoClassLookup(classesResult.results || []);
    const existingResult = await db.prepare("SELECT id, session_id, class_id, table_number, last_name, first_name, sex, gesco_student_id FROM candidates WHERE session_id = ?").bind(sessionId).all();
    const existing = existingResult.results || [];

    // Une identité GESCO est unique par année scolaire dans toute la base,
    // même si le candidat local est rattaché à une autre session d'examen.
    const linkedYearResult = await db.prepare(`
      SELECT gesco_student_id
      FROM candidates
      WHERE gesco_school_year_id = ?
        AND gesco_student_id IS NOT NULL
        AND trim(gesco_student_id) <> ''
    `).bind(String(targetYearId)).all();
    const linkedIds = new Set(
      (linkedYearResult.results || []).map(row => String(row.gesco_student_id))
    );

    const usedNumbers = new Set(existing.map(row => row.table_number));
    // Sécurité : une requête sans choix explicite reste une prévisualisation.
    // Seul dryRun:false autorise l'écriture réelle dans la base.
    const dryRun = body.dryRun !== false;
    let created = 0, alreadyLinked = 0, skipped = 0;
    const conflicts = [];

    for (const student of roster.students) {
      if (!student || !validId(student.id) || String(student.schoolYearId) !== String(targetYearId) ||
          !["M", "F"].includes(String(student.sex || "").toUpperCase()) ||
          typeof student.lastName !== "string" || typeof student.firstNames !== "string" ||
          typeof student.studentNumber !== "string") { skipped++; continue; }
      const externalId = String(student.id);
      if (linkedIds.has(externalId)) { alreadyLinked++; continue; }
      const normalizedClassName = normalizeClassName(student.className);
      const classId = classByName.get(normalizedClassName);
      if (!classId) {
        skipped++;
        conflicts.push({
          studentNumber: student.studentNumber,
          className: student.className,
          reason: ambiguousNames.has(normalizedClassName)
            ? "Plusieurs classes locales portent ce nom : correspondance ambiguë, intervention administrative nécessaire."
            : "Classe GESCO absente des classes locales."
        });
        continue;
      }
      const lastName = normalizeName(student.lastName), firstName = normalizeName(student.firstNames);
      if (lastName.length < 2 || lastName.length > 80 || firstName.length < 2 || firstName.length > 100) { skipped++; continue; }
      const duplicateConflict = classifyGescoCandidateConflict(
        existing, lastName, firstName, student.sex, classId
      );
      if (duplicateConflict) {
        skipped++;
        const duplicate = duplicateConflict.candidate;
        conflicts.push({
          type: duplicateConflict.type,
          studentNumber: student.studentNumber,
          gescoStudentId: externalId,
          gescoSchoolYearId: String(targetYearId),
          gescoLastName: lastName,
          gescoFirstName: firstName,
          gescoSex: String(student.sex).toUpperCase(),
          className: student.className,
          localCandidateId: duplicate.id,
          localTableNumber: duplicate.table_number,
          localLastName: duplicate.last_name,
          localFirstName: duplicate.first_name,
          reason: duplicateConflict.type === "homonym_link"
            ? "Candidat homonyme déjà présent : vérifiez l'identité puis confirmez la liaison."
            : "Un candidat de même identité existe dans une autre classe : vérification administrative nécessaire."
        });
        continue;
      }
      const tableNumber = randomTableNumber(getAvailableNumbers(usedNumbers));
      if (!tableNumber) { skipped++; conflicts.push({ studentNumber: student.studentNumber, reason: "Numéros de table épuisés." }); continue; }
      if (dryRun) {
        created++;
        linkedIds.add(externalId);
        usedNumbers.add(tableNumber);
        // Inclure aussi les candidats prévus dans le contrôle des homonymes :
        // deux fiches GESCO distinctes ne doivent pas créer silencieusement
        // deux candidats locaux portant la même identité.
        existing.push({
          id: null,
          class_id: classId,
          table_number: tableNumber,
          last_name: lastName,
          first_name: firstName,
          sex: String(student.sex).toUpperCase()
        });
        continue;
      }
      try {
        const result = await db.prepare(`
          INSERT INTO candidates (session_id, class_id, table_number, last_name, first_name, sex, gesco_student_id, gesco_school_year_id)
          SELECT ?, ?, ?, ?, ?, ?, ?, ?
          WHERE NOT EXISTS (SELECT 1 FROM candidates WHERE gesco_student_id = ? AND gesco_school_year_id = ?)
        `).bind(sessionId, classId, tableNumber, lastName, firstName, String(student.sex).toUpperCase(), externalId, String(targetYearId), externalId, String(targetYearId)).run();
        if (Number(result.meta?.changes || 0) !== 1) { alreadyLinked++; continue; }
        created++;
        linkedIds.add(externalId);
        usedNumbers.add(tableNumber);
        // Garder en mémoire les insertions de cette synchronisation pour
        // détecter les homonymes qui apparaissent plus loin dans le roster.
        existing.push({
          id: result.meta?.last_row_id ?? null,
          class_id: classId,
          table_number: tableNumber,
          last_name: lastName,
          first_name: firstName,
          sex: String(student.sex).toUpperCase()
        });
      } catch (error) {
        console.error("GESCO roster candidate insert failed:", error);
        skipped++;
        conflicts.push({ studentNumber: student.studentNumber, reason: "Erreur d'insertion locale." });
      }
    }
    if (!dryRun) {
      const auditStatus = skipped > 0 ? "partial" : "success";
      await db.prepare(`
        INSERT INTO integration_sync_audit (integration_name, action, entity_type, local_entity_id, external_entity_id, school_year_id, status, details_json, performed_by)
        VALUES ('gesco', 'candidate_sync', 'candidate_batch', ?, ?, ?, ?, ?, ?)
      `).bind(
        sessionId, String(targetYearId), String(targetYearId), auditStatus,
        JSON.stringify({
          examensSessionId: sessionId,
          examensSessionLabel: String(session.name).trim(),
          gescoSchoolYearId: String(targetYearId),
          gescoSchoolYearLabel: gescoYearLabel,
          created, alreadyLinked, skipped,
          conflictCount: conflicts.length,
          rosterCount: roster.students.length
        }),
        userId
      ).run();
    }
    return json({ success: true, preview: dryRun, created, alreadyLinked, skipped, total: roster.students.length, conflicts });
  }

  // =====================================================
  // 1. CONSULTER LES CANDIDATS
  // =====================================================

  if (
    path === "/api/admin/candidates" &&
    request.method === "GET"
  ) {
    const sessionId = url.searchParams.get("sessionId");

    let query = `
      SELECT
        c.id,
        c.session_id,
        c.class_id,
        c.table_number,
        c.last_name,
        c.first_name,
        c.sex,
        c.is_active,
        c.gesco_student_id,
        c.gesco_school_year_id,
        sc.name AS class_name,
        s.name AS session_name
      FROM candidates c
      JOIN school_classes sc ON sc.id = c.class_id
      JOIN academic_sessions s ON s.id = c.session_id
    `;

    const params = [];

    if (sessionId !== null) {
      if (!validId(sessionId)) {
        return json({
          error: "Identifiant de session invalide."
        }, 400);
      }

      query += " WHERE c.session_id = ?";
      params.push(Number(sessionId));
    }

    query += `
      ORDER BY
        s.name DESC,
        sc.name,
        c.last_name COLLATE NOCASE,
        c.first_name COLLATE NOCASE
    `;

    const result = await db.prepare(query)
      .bind(...params)
      .all();

    return json({
      candidates: result.results || []
    });
  }

  // =====================================================
  // 2. IMPORTER PLUSIEURS CANDIDATS
  // =====================================================

  if (
    path === "/api/admin/candidates/import" &&
    request.method === "POST"
  ) {
    const body = await readBody(request);

    if (!body) {
      return json({
        error: "Données JSON invalides ou trop volumineuses."
      }, 400);
    }

    if (
      !validId(body.sessionId) ||
      !validId(body.examId) ||
      !validId(body.classId)
    ) {
      return json({
        error: "Session, examen ou classe invalide."
      }, 400);
    }

    if (
      !Array.isArray(body.candidates) ||
      body.candidates.length === 0 ||
      body.candidates.length > 200
    ) {
      return json({
        error: "La liste doit contenir entre 1 et 200 candidats."
      }, 400);
    }

    const sessionId = Number(body.sessionId);
    const examId = Number(body.examId);
    const classId = Number(body.classId);

    const session = await db.prepare(`
      SELECT id
      FROM academic_sessions
      WHERE id = ?
        AND is_active = 1
    `).bind(sessionId).first();

    if (!session) {
      return json({
        error: "Session inexistante ou inactive."
      }, 400);
    }

    const schoolClass = await db.prepare(`
      SELECT c.id
      FROM school_classes c
      JOIN exams e ON e.id = c.exam_id
      WHERE c.id = ?
        AND e.id = ?
    `).bind(classId, examId).first();

    if (!schoolClass) {
      return json({
        error: "Cette classe ne correspond pas à l'examen sélectionné."
      }, 400);
    }

    // Récupérer les candidats déjà inscrits dans la session.

    const existingResult = await db.prepare(`
      SELECT
        last_name,
        first_name,
        sex,
        table_number
      FROM candidates
      WHERE session_id = ?
    `).bind(sessionId).all();

    const existing = existingResult.results || [];

    const knownNames = new Set(
      existing.map(row =>
        nameKey(row.last_name, row.first_name, row.sex)
      )
    );

    const usedNumbers = new Set(
      existing.map(row => row.table_number)
    );

    const accepted = [];
    const rejected = [];

    for (let i = 0; i < body.candidates.length; i++) {
      const row = body.candidates[i];
      const line = i + 1;

      if (
        !row ||
        typeof row !== "object" ||
        Array.isArray(row)
      ) {
        rejected.push({
          line,
          reason: "Données de candidat invalides."
        });
        continue;
      }

      const lastName = typeof row.lastName === "string"
        ? normalizeName(row.lastName)
        : "";

      const firstName = typeof row.firstName === "string"
        ? normalizeName(row.firstName)
        : "";

      const sex = typeof row.sex === "string"
        ? row.sex.trim().toUpperCase()
        : "";

      if (
        lastName.length < 2 ||
        lastName.length > 80 ||
        firstName.length < 2 ||
        firstName.length > 100 ||
        !["M", "F"].includes(sex)
      ) {
        rejected.push({
          line,
          reason: "Nom, prénom ou sexe invalide."
        });
        continue;
      }

      const key = nameKey(lastName, firstName, sex);

      if (knownNames.has(key)) {
        rejected.push({
          line,
          lastName,
          firstName,
          reason:
            "Un candidat portant les mêmes nom, prénom et sexe existe déjà dans cette session."
        });
        continue;
      }

      // Réserver le nom immédiatement pour empêcher
      // les doublons à l'intérieur du même fichier importé.

      knownNames.add(key);

      accepted.push({
        lastName,
        firstName,
        sex
      });
    }

    if (accepted.length === 0) {
      return json({
        success: true,
        imported: 0,
        rejected,
        message: "Aucun candidat valide à importer."
      });
    }

    const availableNumbers = getAvailableNumbers(usedNumbers);

    if (availableNumbers.length < accepted.length) {
      return json({
        error: "Nombre insuffisant de numéros de table disponibles."
      }, 409);
    }

    const statements = [];

    for (const candidate of accepted) {
      const tableNumber = randomTableNumber(availableNumbers);

      const index = availableNumbers.indexOf(tableNumber);

      if (index === -1) {
        return json({
          error: "Impossible de générer un numéro de table unique."
        }, 503);
      }

      // Retirer immédiatement le numéro choisi.

      availableNumbers.splice(index, 1);

      const details = {
        sessionId,
        examId,
        classId,
        tableNumber,
        ...candidate
      };

      // Inscrire le candidat en revérifiant les autorisations
      // et l'état actif de la session au moment de l'insertion.

      statements.push(
        db.prepare(`
          INSERT INTO candidates (
            session_id,
            class_id,
            table_number,
            last_name,
            first_name,
            sex
          )
          SELECT ?, ?, ?, ?, ?, ?
          WHERE EXISTS (
            SELECT 1
            FROM users
            WHERE id = ?
              AND role = 'admin'
              AND is_active = 1
          )
          AND EXISTS (
            SELECT 1
            FROM academic_sessions
            WHERE id = ?
              AND is_active = 1
          )
          AND EXISTS (
            SELECT 1
            FROM school_classes
            WHERE id = ?
              AND exam_id = ?
          )
        `).bind(
          sessionId,
          classId,
          tableNumber,
          candidate.lastName,
          candidate.firstName,
          candidate.sex,
          userId,
          sessionId,
          classId,
          examId
        )
      );

      // Journaliser précisément le candidat inséré.

      statements.push(
        db.prepare(`
          INSERT INTO audit_logs (
            user_id,
            action,
            entity_type,
            entity_id,
            details,
            ip_address
          )
          SELECT
            ?,
            'CANDIDATE_IMPORTED',
            'candidate',
            id,
            ?,
            ?
          FROM candidates
          WHERE session_id = ?
            AND table_number = ?
        `).bind(
          userId,
          JSON.stringify(details),
          ipAddress,
          sessionId,
          tableNumber
        )
      );
    }

    try {
      const results = await db.batch(statements);

      if (!results || results.length !== accepted.length * 2) {
        throw new Error("Résultat de lot incomplet.");
      }

      for (let i = 0; i < results.length; i += 2) {
        if (
          Number(results[i]?.meta?.changes || 0) !== 1 ||
          Number(results[i + 1]?.meta?.changes || 0) !== 1
        ) {
          throw new Error(
            "Une inscription ou sa journalisation a échoué."
          );
        }
      }

      return json({
        success: true,
        imported: accepted.length,
        rejected,
        message:
          `${accepted.length} candidat(s) importé(s) avec succès.`
      }, 201);

    } catch (error) {
      console.error(
        "Erreur importation candidats :",
        error
      );

      if (isTableNumberConflict(error)) {
        return json({
          error:
            "Un conflit de numéros de table est survenu. Relancez l'importation."
        }, 409);
      }

      return json({
        error:
          "L'importation a échoué. Vérifiez l'état des inscriptions avant de relancer."
      }, 500);
    }
  }

  // =====================================================
  // 3. CRÉER UN CANDIDAT
  // =====================================================

  if (
    path === "/api/admin/candidates" &&
    request.method === "POST"
  ) {
    const body = await readBody(request);

    if (!body) {
      return json({
        error: "Données JSON invalides ou trop volumineuses."
      }, 400);
    }

    if (
      !validId(body.sessionId) ||
      !validId(body.classId)
    ) {
      return json({
        error: "Identifiant de session ou de classe invalide."
      }, 400);
    }

    const sessionId = Number(body.sessionId);
    const classId = Number(body.classId);

    const lastName = typeof body.lastName === "string"
      ? normalizeName(body.lastName)
      : "";

    const firstName = typeof body.firstName === "string"
      ? normalizeName(body.firstName)
      : "";

    const sex = typeof body.sex === "string"
      ? body.sex.trim().toUpperCase()
      : "";

    if (
      lastName.length < 2 ||
      lastName.length > 80 ||
      firstName.length < 2 ||
      firstName.length > 100 ||
      !["M", "F"].includes(sex)
    ) {
      return json({
        error: "Nom, prénom ou sexe invalide."
      }, 400);
    }

    // Vérifier la session active.

    const session = await db.prepare(`
      SELECT id
      FROM academic_sessions
      WHERE id = ?
        AND is_active = 1
    `).bind(sessionId).first();

    if (!session) {
      return json({
        error: "Session inexistante ou inactive."
      }, 400);
    }

    // Vérifier la classe.

    const schoolClass = await db.prepare(`
      SELECT
        c.id,
        c.exam_id
      FROM school_classes c
      JOIN exams e ON e.id = c.exam_id
      WHERE c.id = ?
    `).bind(classId).first();

    if (!schoolClass) {
      return json({
        error: "Classe inexistante ou non associée à un examen."
      }, 400);
    }

    // Détecter les homonymes dans toute la session.
    // La comparaison est effectuée après normalisation.

    const existingResult = await db.prepare(`
      SELECT
        id,
        class_id,
        table_number,
        last_name,
        first_name,
        sex
      FROM candidates
      WHERE session_id = ?
    `).bind(sessionId).all();

    const existingCandidates = existingResult.results || [];

    const duplicate = findDuplicate(
      existingCandidates,
      lastName,
      firstName,
      sex
    );

    if (duplicate && body.confirmDuplicate !== true) {
      return json({
        duplicateWarning: true,
        message:
          "Un candidat portant les mêmes nom, prénom et sexe existe déjà dans cette session. Vérifiez qu'il ne s'agit pas de la même personne avant de confirmer.",
        existingClassId: duplicate.class_id,
        existingTableNumber: duplicate.table_number
      }, 409);
    }

    // Récupérer les numéros déjà utilisés.

    const usedNumbers = new Set(
      existingCandidates.map(row => row.table_number)
    );

    const availableNumbers = getAvailableNumbers(usedNumbers);

    if (availableNumbers.length === 0) {
      return json({
        error:
          "Plus aucun numéro de table disponible pour cette session."
      }, 409);
    }

    // Créer le candidat et son audit dans une même opération.

    for (let attempt = 0; attempt < 10; attempt++) {
      const tableNumber = randomTableNumber(availableNumbers);

      if (!tableNumber) {
        break;
      }

      try {
        const details = {
          sessionId,
          classId,
          examId: schoolClass.exam_id,
          tableNumber,
          lastName,
          firstName,
          sex
        };

        const results = await db.batch([
          db.prepare(`
            INSERT INTO candidates (
              session_id,
              class_id,
              table_number,
              last_name,
              first_name,
              sex
            )
            SELECT ?, ?, ?, ?, ?, ?
            WHERE EXISTS (
              SELECT 1
              FROM users
              WHERE id = ?
                AND role = 'admin'
                AND is_active = 1
            )
            AND EXISTS (
              SELECT 1
              FROM academic_sessions
              WHERE id = ?
                AND is_active = 1
            )
            AND EXISTS (
              SELECT 1
              FROM school_classes c
              JOIN exams e ON e.id = c.exam_id
              WHERE c.id = ?
                AND e.id = ?
            )
          `).bind(
            sessionId,
            classId,
            tableNumber,
            lastName,
            firstName,
            sex,
            userId,
            sessionId,
            classId,
            schoolClass.exam_id
          ),

          db.prepare(`
            INSERT INTO audit_logs (
              user_id,
              action,
              entity_type,
              entity_id,
              details,
              ip_address
            )
            SELECT
              ?,
              'CANDIDATE_CREATED',
              'candidate',
              id,
              ?,
              ?
            FROM candidates
            WHERE session_id = ?
              AND table_number = ?
          `).bind(
            userId,
            JSON.stringify(details),
            ipAddress,
            sessionId,
            tableNumber
          )
        ]);

        if (
          !results ||
          results.length !== 2 ||
          Number(results[0]?.meta?.changes || 0) !== 1 ||
          Number(results[1]?.meta?.changes || 0) !== 1
        ) {
          throw new Error(
            "La création ou la journalisation du candidat a échoué."
          );
        }

        const candidateId = results[0].meta.last_row_id;

        return json({
          success: true,
          message: "Candidat enregistré.",
          candidate: {
            id: candidateId,
            tableNumber,
            lastName,
            firstName,
            sex,
            classId,
            sessionId
          }
        }, 201);

      } catch (error) {
        console.error(
          "Erreur création candidat :",
          error
        );

        if (isTableNumberConflict(error)) {
          const index = availableNumbers.indexOf(tableNumber);

          if (index !== -1) {
            availableNumbers.splice(index, 1);
          }

          if (availableNumbers.length === 0) {
            return json({
              error: "Plus aucun numéro de table disponible."
            }, 409);
          }

          continue;
        }

        if (
          String(error?.message || error)
            .toLowerCase()
            .includes("unique")
        ) {
          return json({
            error:
              "Une contrainte d'unicité empêche cette inscription."
          }, 409);
        }

        return json({
          error:
            "La création du candidat a échoué. Réessayez."
        }, 500);
      }
    }

    return json({
      error:
        "Impossible de générer un numéro de table disponible. Réessayez."
    }, 503);
  }

  
  // =====================================================
  // 4. MODIFIER LES INFORMATIONS D'UN CANDIDAT
  // =====================================================

  const candidateEditMatch = path.match(
    /^\/api\/admin\/candidates\/(\d+)$/
  );

  if (
    candidateEditMatch &&
    request.method === "PATCH"
  ) {
    const candidateId = Number(candidateEditMatch[1]);

    if (!validId(candidateId)) {
      return json({
        error: "Identifiant de candidat invalide."
      }, 400);
    }

    const body = await readBody(request);

    if (
      !body ||
      typeof body.lastName !== "string" ||
      typeof body.firstName !== "string" ||
      !["M", "F"].includes(body.sex)
    ) {
      return json({
        error: "Les informations du candidat sont invalides."
      }, 400);
    }

    const lastName = normalizeName(body.lastName);
    const firstName = normalizeName(body.firstName);

    if (
      lastName.length < 2 ||
      lastName.length > 80 ||
      firstName.length < 2 ||
      firstName.length > 100
    ) {
      return json({
        error: "Le nom ou le prénom ne respecte pas les limites autorisées."
      }, 400);
    }

    const current = await db.prepare(`
      SELECT
        id,
        session_id,
        class_id,
        table_number,
        last_name,
        first_name,
        sex,
        is_active
      FROM candidates
      WHERE id = ?
    `).bind(candidateId).first();

    if (!current) {
      return json({
        error: "Candidat introuvable."
      }, 404);
    }

    const previous = {
      lastName: current.last_name,
      firstName: current.first_name,
      sex: current.sex
    };

    const updated = {
      lastName,
      firstName,
      sex: body.sex
    };

    if (
      previous.lastName === updated.lastName &&
      previous.firstName === updated.firstName &&
      previous.sex === updated.sex
    ) {
      return json({
        success: true,
        unchanged: true,
        message: "Les informations du candidat sont déjà à jour."
      });
    }

    const duplicate = await db.prepare(`
      SELECT id
      FROM candidates
      WHERE session_id = ?
        AND id != ?
        AND LOWER(TRIM(last_name)) = LOWER(TRIM(?))
        AND LOWER(TRIM(first_name)) = LOWER(TRIM(?))
      LIMIT 1
    `).bind(
      current.session_id,
      candidateId,
      lastName,
      firstName
    ).first();

    if (duplicate) {
      return json({
        error: "Un autre candidat de cette session porte déjà ce nom et ce prénom."
      }, 409);
    }

    const details = {
      candidateId,
      sessionId: current.session_id,
      classId: current.class_id,
      tableNumber: current.table_number,
      before: previous,
      after: updated
    };

    try {
      const results = await db.batch([
        db.prepare(`
          UPDATE candidates
          SET
            last_name = ?,
            first_name = ?,
            sex = ?
          WHERE id = ?
            AND last_name = ?
            AND first_name = ?
            AND sex = ?
            AND EXISTS (
              SELECT 1
              FROM users
              WHERE id = ?
                AND role = 'admin'
                AND is_active = 1
            )
        `).bind(
          lastName,
          firstName,
          body.sex,
          candidateId,
          current.last_name,
          current.first_name,
          current.sex,
          userId
        ),

        db.prepare(`
          INSERT INTO audit_logs (
            user_id,
            action,
            entity_type,
            entity_id,
            details,
            ip_address
          )
          SELECT ?, 'CANDIDATE_UPDATED', 'candidate', id, ?, ?
          FROM candidates
          WHERE id = ?
            AND last_name = ?
            AND first_name = ?
            AND sex = ?
        `).bind(
          userId,
          JSON.stringify(details),
          ipAddress,
          candidateId,
          lastName,
          firstName,
          body.sex
        )
      ]);

      if (
        !results ||
        results.length !== 2 ||
        Number(results[0]?.meta?.changes || 0) !== 1 ||
        Number(results[1]?.meta?.changes || 0) !== 1
      ) {
        throw new Error(
          "Modification du candidat ou journalisation incomplète."
        );
      }

      return json({
        success: true,
        message: "Les informations du candidat ont été modifiées."
      });

    } catch (error) {
      console.error(
        "Erreur de modification du candidat :",
        error
      );

      return json({
        error: "Impossible de modifier les informations du candidat."
      }, 500);
    }
  }


  // =====================================================
  // 4. LIER UN CANDIDAT À SON IDENTITÉ GESCO
  // =====================================================

  const gescoLinkMatch = path.match(
    /^\/api\/admin\/candidates\/(\d+)\/gesco-link$/
  );

  if (gescoLinkMatch && request.method === "POST") {
    const candidateId = Number(gescoLinkMatch[1]);

    if (!validId(candidateId)) {
      return json({ error: "Identifiant de candidat invalide." }, 400);
    }

    const body = await readBody(request);
    const gescoStudentId = typeof body?.gescoStudentId === "string"
      ? body.gescoStudentId.trim()
      : "";
    const gescoSchoolYearId = typeof body?.gescoSchoolYearId === "string"
      ? body.gescoSchoolYearId.trim()
      : "";

    if (
      !body ||
      gescoStudentId.length < 1 ||
      gescoStudentId.length > 64 ||
      gescoSchoolYearId.length < 1 ||
      gescoSchoolYearId.length > 64
    ) {
      return json({
        error: "Les identifiants GESCO de l'élève et de l'année scolaire sont obligatoires (1 à 64 caractères)."
      }, 400);
    }

    const current = await db.prepare(`
      SELECT c.id, c.session_id, c.class_id, c.table_number,
             c.last_name, c.first_name, c.sex, c.gesco_student_id,
             c.gesco_school_year_id, sc.name AS class_name
      FROM candidates c
      JOIN school_classes sc ON sc.id = c.class_id
      WHERE c.id = ?
    `).bind(candidateId).first();

    if (!current) {
      return json({ error: "Candidat local introuvable." }, 404);
    }

    // Ne jamais remplacer silencieusement une liaison GESCO déjà établie.
    // Une correction d'identité doit suivre une procédure administrative distincte.
    const existingGescoId = String(current.gesco_student_id || "").trim();
    const existingGescoYearId = String(current.gesco_school_year_id || "").trim();
    if (
      (existingGescoId && existingGescoId !== gescoStudentId) ||
      (existingGescoYearId && existingGescoYearId !== gescoSchoolYearId)
    ) {
      return json({
        error: "Ce candidat possède déjà une liaison GESCO différente. Aucune modification effectuée."
      }, 409);
    }

    // Vérifier l'identité auprès de GESCO : les identifiants saisis
    // manuellement ne suffisent jamais à autoriser une liaison.
    const gescoUrl = normalizeGescoApiUrl(env.GESCO_API_URL);
    const sharedSecret = env.GESCO_EXAMENS_SHARED_SECRET;
    if (!gescoUrl || typeof sharedSecret !== "string" || sharedSecret.length < 32) {
      return json({ error: "La connexion sécurisée à GESCO n'est pas configurée." }, 503);
    }

    let officialData;
    try {
      const verificationResponse = await fetch(
        `${gescoUrl}/api/integrations/examens/students/next-year?schoolYearId=${encodeURIComponent(gescoSchoolYearId)}`,
        {
          headers: {
            "Accept": "application/json",
            "X-Examens-Integration-Key": sharedSecret
          },
          redirect: "manual",
          signal: AbortSignal.timeout(7000)
        }
      );
      if (!verificationResponse.ok) {
        return json({ error: "Impossible de vérifier cet élève auprès de GESCO." }, 502);
      }
      officialData = await verificationResponse.json();
    } catch (error) {
      console.error("GESCO manual link verification unavailable:", error);
      return json({ error: "GESCO est momentanément inaccessible." }, 502);
    }

    const official = Array.isArray(officialData?.students)
      ? officialData.students.find(student =>
          String(student?.id) === gescoStudentId &&
          String(student?.schoolYearId) === gescoSchoolYearId
        )
      : null;

    if (!official) {
      return json({ error: "Identifiant élève ou année scolaire introuvable dans GESCO." }, 404);
    }

    const officialSex = String(official.sex || "").trim().toUpperCase();
    const sameIdentity =
      nameKey(current.last_name, current.first_name, current.sex) ===
      nameKey(
        normalizeName(String(official.lastName || "")),
        normalizeName(String(official.firstNames || "")),
        officialSex
      );

    if (!sameIdentity) {
      return json({
        error: "L'identité GESCO ne correspond pas exactement au nom, prénom et sexe du candidat local. Aucune liaison effectuée."
      }, 409);
    }

    if (String(current.class_name).trim().toLowerCase() !== String(official.className || "").trim().toLowerCase()) {
      return json({
        error: "La classe du candidat local ne correspond pas à celle de GESCO. Aucune liaison effectuée."
      }, 409);
    }

    const linkedElsewhere = await db.prepare(`
      SELECT id, last_name, first_name, table_number
      FROM candidates
      WHERE gesco_student_id = ?
        AND gesco_school_year_id = ?
        AND id <> ?
      LIMIT 1
    `).bind(gescoStudentId, gescoSchoolYearId, candidateId).first();

    if (linkedElsewhere) {
      return json({
        error: "Cet identifiant GESCO est déjà lié à un autre candidat local.",
        linkedCandidateId: linkedElsewhere.id
      }, 409);
    }

    const details = {
      candidateId,
      sessionId: current.session_id,
      classId: current.class_id,
      tableNumber: current.table_number,
      before: {
        gescoStudentId: current.gesco_student_id || null,
        gescoSchoolYearId: current.gesco_school_year_id || null
      },
      after: { gescoStudentId, gescoSchoolYearId }
    };

    try {
      const results = await db.batch([
        db.prepare(`
          UPDATE candidates
          SET gesco_student_id = ?,
              gesco_school_year_id = ?
          WHERE id = ?
            AND EXISTS (
              SELECT 1 FROM users
              WHERE id = ?
                AND role = 'admin'
                AND is_active = 1
            )
        `).bind(gescoStudentId, gescoSchoolYearId, candidateId, userId),

        db.prepare(`
          INSERT INTO integration_sync_audit (
            integration_name, action, entity_type,
            local_entity_id, external_entity_id,
            school_year_id, status, details_json, performed_by
          )
          SELECT 'gesco', 'candidate_link', 'candidate',
                 id, ?, ?, 'success', ?, ?
          FROM candidates
          WHERE id = ?
            AND gesco_student_id = ?
            AND gesco_school_year_id = ?
        `).bind(
          gescoStudentId,
          gescoSchoolYearId,
          JSON.stringify(details),
          userId,
          candidateId,
          gescoStudentId,
          gescoSchoolYearId
        )
      ]);

      if (
        !results ||
        results.length !== 2 ||
        Number(results[0]?.meta?.changes || 0) !== 1 ||
        Number(results[1]?.meta?.changes || 0) !== 1
      ) {
        throw new Error("Liaison ou journalisation incomplète.");
      }

      return json({
        success: true,
        message: "Candidat lié à GESCO. Ses notes et son numéro de table sont inchangés."
      });

    } catch (error) {
      console.error("Erreur de liaison GESCO candidat :", error);
      const message = String(error?.message || error).toLowerCase();

      if (message.includes("unique") || message.includes("gesco_student_id")) {
        return json({
          error: "Cet identifiant GESCO est déjà associé à un autre candidat."
        }, 409);
      }

      return json({
        error: "Impossible d'enregistrer la liaison GESCO."
      }, 500);
    }
  }

  // =====================================================
  // 4. ACTIVER OU DÉSACTIVER UN CANDIDAT
  // =====================================================

  const candidateStatusMatch = path.match(
    /^\/api\/admin\/candidates\/(\d+)\/status$/
  );

  if (
    candidateStatusMatch &&
    request.method === "PATCH"
  ) {
    const candidateId = Number(candidateStatusMatch[1]);

    if (!validId(candidateId)) {
      return json({ error: "Identifiant de candidat invalide." }, 400);
    }

    const body = await readBody(request);

    if (!body || typeof body.active !== "boolean") {
      return json({
        error: "Le nouveau statut du candidat est invalide."
      }, 400);
    }

    const current = await db.prepare(`
      SELECT id, session_id, class_id, table_number,
             last_name, first_name, is_active
      FROM candidates
      WHERE id = ?
    `).bind(candidateId).first();

    if (!current) {
      return json({ error: "Candidat introuvable." }, 404);
    }

    const previousActive = Number(current.is_active) === 1;
    const nextActive = body.active;

    if (previousActive === nextActive) {
      return json({
        success: true,
        unchanged: true,
        active: previousActive,
        message: "Le statut du candidat est déjà à jour."
      });
    }

    const details = {
      candidateId,
      sessionId: current.session_id,
      classId: current.class_id,
      tableNumber: current.table_number,
      previousActive,
      newActive: nextActive
    };

    try {
      const results = await db.batch([
        db.prepare(`
          UPDATE candidates
          SET is_active = ?
          WHERE id = ?
            AND is_active = ?
            AND EXISTS (
              SELECT 1
              FROM users
              WHERE id = ?
                AND role = 'admin'
                AND is_active = 1
            )
        `).bind(
          nextActive ? 1 : 0,
          candidateId,
          previousActive ? 1 : 0,
          userId
        ),

        db.prepare(`
          INSERT INTO audit_logs (
            user_id,
            action,
            entity_type,
            entity_id,
            details,
            ip_address
          )
          SELECT ?, ?, 'candidate', id, ?, ?
          FROM candidates
          WHERE id = ?
            AND is_active = ?
        `).bind(
          userId,
          nextActive
            ? "CANDIDATE_ACTIVATED"
            : "CANDIDATE_DEACTIVATED",
          JSON.stringify(details),
          ipAddress,
          candidateId,
          nextActive ? 1 : 0
        )
      ]);

      if (
        !results ||
        results.length !== 2 ||
        Number(results[0]?.meta?.changes || 0) !== 1 ||
        Number(results[1]?.meta?.changes || 0) !== 1
      ) {
        throw new Error("Modification du statut ou journalisation incomplète.");
      }

      return json({
        success: true,
        active: nextActive,
        message: nextActive
          ? "Candidat réactivé."
          : "Candidat désactivé. Ses notes et son historique sont conservés."
      });

    } catch (error) {
      console.error("Erreur de modification du statut candidat :", error);
      return json({
        error: "Impossible de modifier le statut du candidat."
      }, 500);
    }
  }


  
  // =====================================================
  // 4. GÉNÉRER LES LISTES DE CANDIDATS
  // =====================================================

  if (
    path === "/api/admin/candidates/lists" &&
    request.method === "GET"
  ) {
    const sessionId = url.searchParams.get("sessionId");
    const examId = url.searchParams.get("examId");
    const classId = url.searchParams.get("classId");
    const listType = url.searchParams.get("type");

    if (
      !validId(sessionId) ||
      !validId(examId) ||
      !validId(classId)
    ) {
      return json({
        error: "Session, examen ou classe invalide."
      }, 400);
    }

    if (
      !["anonymous", "correspondence"].includes(listType)
    ) {
      return json({
        error:
          "Type de liste invalide. Utilisez anonymous ou correspondence."
      }, 400);
    }

    const result = await db.prepare(`
      SELECT
        c.table_number,
        c.last_name,
        c.first_name,
        sc.name AS class_name,
        e.name AS exam_name,
        e.code AS exam_code,
        s.name AS session_name
      FROM candidates c
      JOIN school_classes sc ON sc.id = c.class_id
      JOIN exams e ON e.id = sc.exam_id
      JOIN academic_sessions s ON s.id = c.session_id
      WHERE c.session_id = ?
        AND sc.exam_id = ?
        AND c.class_id = ?
        AND c.is_active = 1
      ORDER BY
        c.table_number COLLATE NOCASE
    `).bind(
      Number(sessionId),
      Number(examId),
      Number(classId)
    ).all();

    const candidates = result.results || [];

    if (candidates.length === 0) {
      return json({
        success: true,
        message: "Aucun candidat actif dans cette classe.",
        candidates: []
      });
    }

    const header = {
      sessionName: candidates[0].session_name,
      examName: candidates[0].exam_name,
      examCode: candidates[0].exam_code,
      className: candidates[0].class_name,
      total: candidates.length,
      type: listType
    };

    // Liste anonyme : aucun nom ni prénom.

    if (listType === "anonymous") {
      return json({
        success: true,
        header,
        candidates: candidates.map((candidate, index) => ({
          order: index + 1,
          tableNumber: candidate.table_number
        }))
      });
    }

    // Liste nominative de correspondance.

    return json({
      success: true,
      header,
      candidates: candidates.map((candidate, index) => ({
        order: index + 1,
        tableNumber: candidate.table_number,
        lastName: candidate.last_name,
        firstName: candidate.first_name
      }))
    });
  }

  return json({
    error: "Route candidats introuvable."
  }, 404);
}
