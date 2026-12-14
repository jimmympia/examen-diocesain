
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

export async function handleDeadlines(request, env, user) {
  if (user.role !== "admin") {
    return json({ error: "Accès réservé à l'administration." }, 403);
  }

  const db = env.DB;
  const url = new URL(request.url);
  const path = url.pathname;

  // =====================================================
  // CONSULTER LES DELAIS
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

    return json({ deadlines: result.results || [] });
  }

  // =====================================================
  // CREER OU MODIFIER UN DELAI
  // =====================================================

  if (path === "/api/admin/deadlines" && request.method === "POST") {
    let body;

    try {
      body = await request.json();
    } catch {
      return json({ error: "Données JSON invalides." }, 400);
    }

    const sessionId = Number(body.sessionId);
    const examId = Number(body.examId);
    const classId = Number(body.classId);

    const openDate = new Date(body.opensAt);
    const closeDate = new Date(body.closesAt);
    const reason = String(body.reason || "").trim();

    if (
      !Number.isInteger(sessionId) || sessionId <= 0 ||
      !Number.isInteger(examId) || examId <= 0 ||
      !Number.isInteger(classId) || classId <= 0 ||
      !Number.isFinite(openDate.getTime()) ||
      !Number.isFinite(closeDate.getTime()) ||
      closeDate <= openDate ||
      reason.length < 3 ||
      reason.length > 500
    ) {
      return json({
        error: "Paramètres, dates ou motif invalides. Le motif doit contenir au moins 3 caractères."
      }, 400);
    }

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

    const assignment = await db.prepare(`
      SELECT a.id
      FROM assignments a
      JOIN school_classes c
        ON c.id = a.class_id
       AND c.exam_id = a.exam_id
      WHERE a.session_id = ?
        AND a.exam_id = ?
        AND a.class_id = ?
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

    const opensAt = openDate.toISOString();
    const closesAt = closeDate.toISOString();

    const deadlineStatement = db.prepare(`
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
    );

    const historyStatement = existing
      ? db.prepare(`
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
            id, ?, ?, ?, ?, ?, ?, ?, ?, ?
          FROM deadlines
          WHERE session_id = ?
            AND exam_id = ?
            AND class_id = ?
        `).bind(
          sessionId,
          examId,
          classId,
          existing.opens_at,
          existing.closes_at,
          opensAt,
          closesAt,
          reason,
          user.user_id,
          sessionId,
          examId,
          classId
        )
      : db.prepare(`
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
            id, ?, ?, ?, NULL, NULL, ?, ?, ?, ?
          FROM deadlines
          WHERE session_id = ?
            AND exam_id = ?
            AND class_id = ?
        `).bind(
          sessionId,
          examId,
          classId,
          opensAt,
          closesAt,
          reason,
          user.user_id,
          sessionId,
          examId,
          classId
        );

    const auditStatement = db.prepare(`
      INSERT INTO audit_logs (
        user_id,
        action,
        entity_type,
        entity_id,
        details
      )
      SELECT ?, ?, 'deadline', ?, ?
      WHERE EXISTS (
        SELECT 1
        FROM deadlines
        WHERE session_id = ?
          AND exam_id = ?
          AND class_id = ?
      )
    `).bind(
      user.user_id,
      existing ? "deadline_updated" : "deadline_created",
      `${sessionId}-${examId}-${classId}`,
      JSON.stringify({
        oldOpensAt: existing?.opens_at || null,
        oldClosesAt: existing?.closes_at || null,
        newOpensAt: opensAt,
        newClosesAt: closesAt,
        reason
      }),
      sessionId,
      examId,
      classId
    );

    await db.batch([
      deadlineStatement,
      historyStatement,
      auditStatement
    ]);

    return json({
      success: true,
      message: existing
        ? "Délai modifié et historique enregistré."
        : "Délai créé et historique enregistré."
    });
  }

  // =====================================================
  // ACCORDER UNE PROLONGATION INDIVIDUELLE
  // =====================================================

  const extensionMatch = path.match(
    /^\/api\/admin\/assignments\/(\d+)\/extension$/
  );

  if (extensionMatch && request.method === "POST") {
    const assignmentId = Number(extensionMatch[1]);

    let body;

    try {
      body = await request.json();
    } catch {
      return json({ error: "Données JSON invalides." }, 400);
    }

    const newClosingAt = new Date(body.newClosingAt);
    const reason = String(body.reason || "").trim();

    if (
      !Number.isInteger(assignmentId) ||
      assignmentId <= 0 ||
      !Number.isFinite(newClosingAt.getTime()) ||
      reason.length < 5 ||
      reason.length > 500
    ) {
      return json({
        error: "Nouvelle date et motif obligatoires. Le motif doit contenir au moins 5 caractères."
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

    if (newClosingAt <= currentClosingAt) {
      return json({
        error: "La nouvelle date doit être postérieure à la fermeture actuelle."
      }, 400);
    }

    if (newClosingAt <= new Date()) {
      return json({
        error: "La nouvelle date de fermeture doit être dans le futur."
      }, 400);
    }

    const extensionStatement = db.prepare(`
      INSERT INTO deadline_extensions (
        assignment_id,
        new_closing_at,
        reason,
        granted_by
      )
      SELECT ?, ?, ?, ?
      WHERE EXISTS (
        SELECT 1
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
      )
    `).bind(
      assignmentId,
      newClosingAt.toISOString(),
      reason,
      user.user_id,
      assignmentId
    );

    const extensionAuditStatement = db.prepare(`
      INSERT INTO audit_logs (
        user_id,
        action,
        entity_type,
        entity_id,
        details
      )
      SELECT ?, ?, 'assignment', ?, ?
      WHERE EXISTS (
        SELECT 1
        FROM deadline_extensions
        WHERE assignment_id = ?
          AND new_closing_at = ?
          AND granted_by = ?
      )
    `).bind(
      user.user_id,
      "deadline_extension_granted",
      assignmentId,
      JSON.stringify({
        newClosingAt: newClosingAt.toISOString(),
        reason
      }),
      assignmentId,
      newClosingAt.toISOString(),
      user.user_id
    );

    const results = await db.batch([
      extensionStatement,
      extensionAuditStatement
    ]);

    if (
      !results[0]?.meta?.changes ||
      !results[1]?.meta?.changes
    ) {
      return json({
        error: "La prolongation n'a pas pu être enregistrée."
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
