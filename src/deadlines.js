
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

const MAX_JSON_BODY_SIZE = 16 * 1024;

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

async function readBody(request) {
  try {
    const contentType = request.headers.get("Content-Type") || "";

    if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
      return null;
    }

    const rawLength = request.headers.get("Content-Length");

    if (
      rawLength !== null &&
      (
        !/^\d+$/.test(rawLength) ||
        Number(rawLength) > MAX_JSON_BODY_SIZE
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

        if (done) {
          break;
        }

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

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return null;
    }

    return body;
  } catch {
    return null;
  }
}

function getClientIp(request) {
  return request.headers.get("CF-Connecting-IP") || null;
}

function parseDate(value) {
  if (typeof value !== "string") {
    return null;
  }

  const match = value.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|([+-])(\d{2}):(\d{2}))$/
  );

  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6] || 0);

  const offsetHour = Number(match[10] || 0);
  const offsetMinute = Number(match[11] || 0);

  if (
    year < 1000 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    hour > 23 ||
    minute > 59 ||
    second > 59 ||
    offsetHour > 14 ||
    offsetMinute > 59 ||
    (offsetHour === 14 && offsetMinute !== 0)
  ) {
    return null;
  }

  const daysInMonth = new Date(
    Date.UTC(year, month, 0)
  ).getUTCDate();

  if (day > daysInMonth) {
    return null;
  }

  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) {
    return null;
  }

  return date;
}

function validReason(value) {
  return (
    typeof value === "string" &&
    value.trim().length >= 5 &&
    value.trim().length <= 500
  );
}

export async function handleDeadlines(request, env, user) {
  const url = new URL(request.url);
  const path = url.pathname;

  const isDeadlinesRoute =
    path === "/api/admin/deadlines";

  const extensionMatch = path.match(
    /^\/api\/admin\/assignments\/(\d+)\/extension$/
  );

  // Laisser les autres modules traiter leurs propres routes.
  if (!isDeadlinesRoute && !extensionMatch) {
    return null;
  }

  // Vérifier la méthode avant le traitement.
  if (
    (isDeadlinesRoute &&
      request.method !== "GET" &&
      request.method !== "POST") ||
    (extensionMatch && request.method !== "POST")
  ) {
    return json({
      error: "Méthode non autorisée."
    }, 405);
  }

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

  const db = env.DB;
  const ipAddress = getClientIp(request);

  // Vérifier que l'administrateur existe et reste actif.
  const activeAdmin = await db.prepare(`
    SELECT id
    FROM users
    WHERE id = ?
      AND role = 'admin'
      AND is_active = 1
  `).bind(userId).first();

  if (!activeAdmin) {
    return json({
      error: "Compte administrateur inactif ou inexistant."
    }, 403);
  }

  // =====================================================
  // 1. CONSULTER LES DÉLAIS
  // =====================================================

  if (
    path === "/api/admin/deadlines" &&
    request.method === "GET"
  ) {
    const result = await db.prepare(`
      SELECT
        d.id,
        d.session_id,
        d.exam_id,
        d.class_id,
        d.opens_at,
        d.closes_at,
        d.is_active,
        d.updated_at,
        s.name AS session_name,
        e.name AS exam_name,
        c.name AS class_name
      FROM deadlines d
      JOIN academic_sessions s
        ON s.id = d.session_id
      JOIN exams e
        ON e.id = d.exam_id
      JOIN school_classes c
        ON c.id = d.class_id
       AND c.exam_id = d.exam_id
      ORDER BY
        d.closes_at,
        s.name DESC,
        c.name
    `).all();

    return json({
      deadlines: result.results || []
    });
  }

  // =====================================================
  // 2. CRÉER OU MODIFIER UN DÉLAI
  // =====================================================

  if (
    path === "/api/admin/deadlines" &&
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
        error: "Identifiants de session, examen ou classe invalides."
      }, 400);
    }

    const sessionId = Number(body.sessionId);
    const examId = Number(body.examId);
    const classId = Number(body.classId);

    const openDate = parseDate(body.opensAt);
    const closeDate = parseDate(body.closesAt);

    const reason = typeof body.reason === "string"
      ? body.reason.trim()
      : "";

    if (
      !openDate ||
      !closeDate ||
      closeDate <= openDate ||
      reason.length < 5 ||
      reason.length > 500
    ) {
      return json({
        error: "Dates invalides ou motif incorrect. Le motif doit contenir entre 5 et 500 caractères et la fermeture doit être postérieure à l'ouverture."
      }, 400);
    }

    const opensAt = openDate.toISOString();
    const closesAt = closeDate.toISOString();

    // Vérification initiale de la session active.
    const session = await db.prepare(`
      SELECT id
      FROM academic_sessions
      WHERE id = ?
        AND is_active = 1
    `).bind(sessionId).first();

    if (!session) {
      return json({
        error: "La session académique n'est pas active."
      }, 400);
    }

    // Vérifier la correspondance classe / examen.
    const schoolClass = await db.prepare(`
      SELECT id
      FROM school_classes
      WHERE id = ?
        AND exam_id = ?
    `).bind(classId, examId).first();

    if (!schoolClass) {
      return json({
        error: "Cette classe ne correspond pas à cet examen."
      }, 400);
    }

    // Vérifier qu'une attribution existe.
    const assignment = await db.prepare(`
  SELECT a.id
  FROM assignments a
  INNER JOIN subjects sub
    ON sub.id = a.subject_id
   AND sub.is_active = 1
  WHERE a.session_id = ?
    AND a.exam_id = ?
    AND a.class_id = ?
  LIMIT 1
`).bind(
  sessionId,
  examId,
  classId
).first();

    if (!assignment) {
      return json({
        error: "Aucune attribution valide pour cet examen et cette classe."
      }, 400);
    }

    // Les conditions sont revérifiées au moment de l'écriture.
    // La migration 0015 gère automatiquement l'historique
    // et l'audit des modifications effectives.

    const deadlineStatement = db.prepare(`
      INSERT INTO deadlines (
        session_id,
        exam_id,
        class_id,
        opens_at,
        closes_at,
        is_active,
        updated_at,
        change_reason,
        changed_by,
        change_ip_address
      )
      SELECT
        ?, ?, ?, ?, ?, 1,
        CURRENT_TIMESTAMP,
        ?, ?, ?
      WHERE EXISTS (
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
      AND EXISTS (
  SELECT 1
  FROM assignments a
  INNER JOIN subjects sub
    ON sub.id = a.subject_id
   AND sub.is_active = 1
  WHERE a.session_id = ?
    AND a.exam_id = ?
    AND a.class_id = ?
)
      AND EXISTS (
        SELECT 1
        FROM users
        WHERE id = ?
          AND role = 'admin'
          AND is_active = 1
      )
      ON CONFLICT(session_id, exam_id, class_id)
      DO UPDATE SET
        opens_at = excluded.opens_at,
        closes_at = excluded.closes_at,
        is_active = 1,
        updated_at = CURRENT_TIMESTAMP,
        change_reason = excluded.change_reason,
        changed_by = excluded.changed_by,
        change_ip_address = excluded.change_ip_address
    `).bind(
      sessionId,
      examId,
      classId,
      opensAt,
      closesAt,
      reason,
      userId,
      ipAddress,
      sessionId,
      classId,
      examId,
      sessionId,
      examId,
      classId,
      userId
    );

    const result = await deadlineStatement.run();

    if (
      !result.success ||
      Number(result.meta?.changes || 0) !== 1
    ) {
      return json({
        error: "La création ou la modification du délai n'a pas pu être confirmée."
      }, 500);
    }

    return json({
      success: true,
      message: "Délai enregistré. L'historique et l'audit sont gérés automatiquement."
    });
  }

  // =====================================================
  // 3. ACCORDER UNE PROLONGATION INDIVIDUELLE
  // =====================================================

  if (
    extensionMatch &&
    request.method === "POST"
  ) {
    const assignmentId = extensionMatch[1];

    if (!validId(assignmentId)) {
      return json({
        error: "Identifiant d'attribution invalide."
      }, 400);
    }

    const body = await readBody(request);

    if (!body) {
      return json({
        error: "Données JSON invalides ou trop volumineuses."
      }, 400);
    }

    const newClosingDate = parseDate(body.newClosingAt);

    const reason = typeof body.reason === "string"
      ? body.reason.trim()
      : "";

    if (
      !newClosingDate ||
      !validReason(reason)
    ) {
      return json({
        error: "Nouvelle date invalide ou motif incorrect. Le motif doit contenir entre 5 et 500 caractères."
      }, 400);
    }

    const newClosingAt = newClosingDate.toISOString();

    if (newClosingDate.getTime() <= Date.now()) {
      return json({
        error: "La nouvelle date de fermeture doit être dans le futur."
      }, 400);
    }

    // Vérifier l'attribution, sa session et son délai.
    const assignment = await db.prepare(`
      SELECT
        a.id,
        d.closes_at,
        d.is_active,
        (
          SELECT MAX(de.new_closing_at)
          FROM deadline_extensions de
          WHERE de.assignment_id = a.id
        ) AS latest_extension
      FROM assignments a
      JOIN academic_sessions s
        ON s.id = a.session_id
      JOIN school_classes c
        ON c.id = a.class_id
       AND c.exam_id = a.exam_id
      JOIN deadlines d
        ON d.session_id = a.session_id
       AND d.exam_id = a.exam_id
       AND d.class_id = a.class_id
       JOIN subjects sub
  ON sub.id = a.subject_id
 AND sub.is_active = 1
      WHERE a.id = ?
        AND s.is_active = 1
    `).bind(Number(assignmentId)).first();

    if (!assignment) {
      return json({
        error: "Attribution ou délai introuvable dans une session active."
      }, 404);
    }

    if (Number(assignment.is_active) !== 1) {
      return json({
        error: "Ce délai est désactivé."
      }, 400);
    }

    const currentClosingAt = parseDate(
      assignment.latest_extension ?? assignment.closes_at
    );

    if (
      !currentClosingAt ||
      newClosingDate.getTime() <= currentClosingAt.getTime()
    ) {
      return json({
        error: "La nouvelle date doit être postérieure à la fermeture actuelle."
      }, 400);
    }

    // Vérification définitive en SQL :
    // session, délai, date et administrateur actif.
    const extensionStatement = db.prepare(`
      INSERT INTO deadline_extensions (
        assignment_id,
        new_closing_at,
        reason,
        granted_by
      )
      SELECT
        a.id,
        ?,
        ?,
        ?
      FROM assignments a
      JOIN academic_sessions s
        ON s.id = a.session_id
      JOIN school_classes c
        ON c.id = a.class_id
       AND c.exam_id = a.exam_id
      JOIN deadlines d
        ON d.session_id = a.session_id
       AND d.exam_id = a.exam_id
       AND d.class_id = a.class_id
       JOIN subjects sub
  ON sub.id = a.subject_id
 AND sub.is_active = 1
      WHERE a.id = ?
        AND s.is_active = 1
        AND d.is_active = 1
        AND julianday(?) > julianday('now')
        AND julianday(?) > julianday(
          COALESCE(
            (
              SELECT MAX(de.new_closing_at)
              FROM deadline_extensions de
              WHERE de.assignment_id = a.id
            ),
            d.closes_at
          )
        )
        AND EXISTS (
          SELECT 1
          FROM users
          WHERE id = ?
            AND role = 'admin'
            AND is_active = 1
        )
    `).bind(
      newClosingAt,
      reason,
      userId,
      Number(assignmentId),
      newClosingAt,
      newClosingAt,
      userId
    );

    // La migration 0014 génère automatiquement
    // l'audit associé à l'identifiant exact
    // de la prolongation créée.

    const result = await extensionStatement.run();

    if (
      !result.success ||
      Number(result.meta?.changes || 0) !== 1
    ) {
      return json({
        error: "La prolongation n'a pas pu être enregistrée. Vérifiez que le délai est toujours actif et que la nouvelle date dépasse la fermeture actuelle."
      }, 409);
    }

    return json({
      success: true,
      message: "Prolongation accordée et audit enregistré."
    });
  }

  return null;
}
