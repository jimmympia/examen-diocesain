
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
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

async function readBody(request) {
  try {
    const body = await request.json();

    if (!body || typeof body !== "object" || Array.isArray(body)) {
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

function parseDate(value) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
  ) {
    return null;
  }

  const date = new Date(value);

  return Number.isFinite(date.getTime()) ? date : null;
}

export async function handleDeadlines(request, env, user) {
  if (user.role !== "admin") {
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
  const url = new URL(request.url);
  const path = url.pathname;
  const ipAddress = getClientIp(request);

  // =====================================================
  // CONSULTER LES DÉLAIS
  // =====================================================

  if (path === "/api/admin/deadlines" && request.method === "GET") {
    const result = await db.prepare(`
      SELECT
        d.*,
        s.name AS session_name,
        e.name AS exam_name,
        c.name AS class_name
      FROM deadlines d
      JOIN academic_sessions s ON s.id = d.session_id
      JOIN exams e ON e.id = d.exam_id
      JOIN school_classes c
        ON c.id = d.class_id
       AND c.exam_id = d.exam_id
      ORDER BY d.closes_at
    `).all();

    return json({
      deadlines: result.results || []
    });
  }

  // =====================================================
  // CRÉER OU MODIFIER UN DÉLAI
  // =====================================================

  if (path === "/api/admin/deadlines" && request.method === "POST") {
    const body = await readBody(request);

    if (!body) {
      return json({
        error: "Données JSON invalides."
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

    const session = await db.prepare(`
      SELECT id
      FROM academic_sessions
      WHERE id = ? AND is_active = 1
    `).bind(sessionId).first();

    if (!session) {
      return json({
        error: "La session académique n'est pas active."
      }, 400);
    }

    const schoolClass = await db.prepare(`
      SELECT id
      FROM school_classes
      WHERE id = ? AND exam_id = ?
    `).bind(classId, examId).first();

    if (!schoolClass) {
      return json({
        error: "Cette classe ne correspond pas à cet examen."
      }, 400);
    }

    const assignment = await db.prepare(`
      SELECT id
      FROM assignments
      WHERE session_id = ?
        AND exam_id = ?
        AND class_id = ?
      LIMIT 1
    `).bind(sessionId, examId, classId).first();

    if (!assignment) {
      return json({
        error: "Aucune attribution valide pour cet examen et cette classe."
      }, 400);
    }

    const existing = await db.prepare(`
      SELECT id, opens_at, closes_at
      FROM deadlines
      WHERE session_id = ?
        AND exam_id = ?
        AND class_id = ?
    `).bind(sessionId, examId, classId).first();

    const action = existing
      ? "DEADLINE_UPDATED"
      : "DEADLINE_CREATED";

    const details = {
      oldOpensAt: existing?.opens_at || null,
      oldClosesAt: existing?.closes_at || null,
      newOpensAt: opensAt,
      newClosesAt: closesAt,
      reason
    };

    try {
      const results = await db.batch([
        // Création ou mise à jour du délai.
        db.prepare(`
          INSERT INTO deadlines (
            session_id,
            exam_id,
            class_id,
            opens_at,
            closes_at,
            is_active,
            updated_at
          )
          VALUES (?, ?, ?, ?, ?, 1, CURRENT_TIMESTAMP)
          ON CONFLICT(session_id, exam_id, class_id)
          DO UPDATE SET
            opens_at = excluded.opens_at,
            closes_at = excluded.closes_at,
            is_active = 1,
            updated_at = CURRENT_TIMESTAMP
        `).bind(
          sessionId,
          examId,
          classId,
          opensAt,
          closesAt
        ),

        // Enregistrement de l'historique.
        db.prepare(`
          INSERT INTO deadline_history (
            deadline_id,
            session_id,
            exam_id,
            class_id,
            old_opens_at,
            old_closes_at,
            new_opens_at,
            new_closes_at,
            reason,
            changed_by
          )
          SELECT
            id,
            ?,
            ?,
            ?,
            ?,
            ?,
            ?,
            ?,
            ?,
            ?
          FROM deadlines
          WHERE session_id = ?
            AND exam_id = ?
            AND class_id = ?
        `).bind(
          sessionId,
          examId,
          classId,
          existing?.opens_at || null,
          existing?.closes_at || null,
          opensAt,
          closesAt,
          reason,
          userId,
          sessionId,
          examId,
          classId
        ),

        // Journal d'audit avec l'identifiant réel du délai.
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
            ?,
            'deadline',
            id,
            ?,
            ?
          FROM deadlines
          WHERE session_id = ?
            AND exam_id = ?
            AND class_id = ?
        `).bind(
          userId,
          action,
          JSON.stringify(details),
          ipAddress,
          sessionId,
          examId,
          classId
        )
      ]);

      if (
        results.length !== 3 ||
        results[0].meta.changes !== 1 ||
        results[1].meta.changes !== 1 ||
        results[2].meta.changes !== 1
      ) {
        return json({
          error: "La création du délai et de son historique n'a pas pu être confirmée."
        }, 500);
      }

      return json({
        success: true,
        message: existing
          ? "Délai modifié et historique enregistré."
          : "Délai créé et historique enregistré."
      });

    } catch (error) {
      throw error;
    }
  }

  // =====================================================
  // ACCORDER UNE PROLONGATION INDIVIDUELLE
  // =====================================================

  const extensionMatch = path.match(
    /^\/api\/admin\/assignments\/(\d+)\/extension$/
  );

  if (extensionMatch && request.method === "POST") {
    const assignmentId = Number(extensionMatch[1]);

    if (!validId(assignmentId)) {
      return json({
        error: "Identifiant d'attribution invalide."
      }, 400);
    }

    const body = await readBody(request);

    if (!body) {
      return json({
        error: "Données JSON invalides."
      }, 400);
    }

    const newClosingDate = parseDate(body.newClosingAt);

    const reason = typeof body.reason === "string"
      ? body.reason.trim()
      : "";

    if (
      !newClosingDate ||
      reason.length < 5 ||
      reason.length > 500
    ) {
      return json({
        error: "Nouvelle date invalide ou motif incorrect. Le motif doit contenir entre 5 et 500 caractères."
      }, 400);
    }

    const newClosingAt = newClosingDate.toISOString();

    if (newClosingDate <= new Date()) {
      return json({
        error: "La nouvelle date de fermeture doit être dans le futur."
      }, 400);
    }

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
      WHERE a.id = ?
        AND s.is_active = 1
    `).bind(assignmentId).first();

    if (!assignment) {
      return json({
        error: "Attribution ou délai introuvable dans une session active."
      }, 404);
    }

    if (assignment.is_active !== 1) {
      return json({
        error: "Ce délai est désactivé."
      }, 400);
    }

    const currentClosingAt = new Date(
      assignment.latest_extension || assignment.closes_at
    );

    if (
      !Number.isFinite(currentClosingAt.getTime()) ||
      newClosingDate <= currentClosingAt
    ) {
      return json({
        error: "La nouvelle date doit être postérieure à la fermeture actuelle."
      }, 400);
    }

    const extensionDetails = {
      assignmentId,
      newClosingAt,
      previousClosingAt: currentClosingAt.toISOString(),
      reason
    };

    // Le contrôle de la date actuelle est également effectué
    // dans la requête SQL, au moment de l'insertion.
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
      JOIN deadlines d
        ON d.session_id = a.session_id
       AND d.exam_id = a.exam_id
       AND d.class_id = a.class_id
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
    `).bind(
      newClosingAt,
      reason,
      userId,
      assignmentId,
      newClosingAt,
      newClosingAt
    );

    const extensionAuditStatement = db.prepare(`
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
        'DEADLINE_EXTENSION_GRANTED',
        'assignment',
        ?,
        ?,
        ?
      WHERE EXISTS (
        SELECT 1
        FROM deadline_extensions
        WHERE assignment_id = ?
          AND new_closing_at = ?
          AND granted_by = ?
      )
    `).bind(
      userId,
      assignmentId,
      JSON.stringify(extensionDetails),
      ipAddress,
      assignmentId,
      newClosingAt,
      userId
    );

    const results = await db.batch([
      extensionStatement,
      extensionAuditStatement
    ]);

    if (
      results.length !== 2 ||
      results[0].meta.changes !== 1 ||
      results[1].meta.changes !== 1
    ) {
      return json({
        error: "La prolongation n'a pas pu être enregistrée. Vérifiez que le délai est toujours actif et que la nouvelle date est postérieure à la fermeture actuelle."
      }, 409);
    }

    return json({
      success: true,
      message: "Prolongation accordée et audit enregistré."
    });
  }

  return json({
    error: "Route délais introuvable."
  }, 404);
}
