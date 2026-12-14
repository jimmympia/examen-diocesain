
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

async function audit(env, user, action, entityType, entityId, details) {
  await env.DB.prepare(`
    INSERT INTO audit_logs
      (user_id, action, entity_type, entity_id, details)
    VALUES (?, ?, ?, ?, ?)
  `).bind(
    user.user_id,
    action,
    entityType,
    entityId,
    JSON.stringify(details)
  ).run();
}

export async function handleDeadlines(request, env, user) {
  if (user.role !== "admin") {
    return json({ error: "Accès réservé à l'administration." }, 403);
  }

  const url = new URL(request.url);
  const path = url.pathname;

  if (path === "/api/admin/deadlines" && request.method === "GET") {
    const result = await env.DB.prepare(`
      SELECT d.*, s.name AS session_name,
             e.name AS exam_name, c.name AS class_name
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

    if (
      !Number.isInteger(sessionId) || sessionId <= 0 ||
      !Number.isInteger(examId) || examId <= 0 ||
      !Number.isInteger(classId) || classId <= 0 ||
      !Number.isFinite(openDate.getTime()) ||
      !Number.isFinite(closeDate.getTime()) ||
      closeDate <= openDate
    ) {
      return json({ error: "Paramètres ou dates invalides." }, 400);
    }

    const assignment = await env.DB.prepare(`
      SELECT a.id
      FROM assignments a
      JOIN academic_sessions s ON s.id = a.session_id
      JOIN school_classes c
        ON c.id = a.class_id
       AND c.exam_id = a.exam_id
      WHERE a.session_id = ?
        AND a.exam_id = ?
        AND a.class_id = ?
        AND s.is_active = 1
      LIMIT 1
    `).bind(sessionId, examId, classId).first();

    if (!assignment) {
      return json({
        error: "Aucune attribution valide dans une session active pour cet examen et cette classe."
      }, 400);
    }

    await env.DB.prepare(`
      INSERT INTO deadlines
        (session_id, exam_id, class_id,
         opens_at, closes_at, is_active, updated_at)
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
      openDate.toISOString(),
      closeDate.toISOString()
    ).run();

    await audit(
      env,
      user,
      "deadline_updated",
      "deadline",
      `${sessionId}-${examId}-${classId}`,
      {
        opensAt: openDate.toISOString(),
        closesAt: closeDate.toISOString()
      }
    );

    return json({
      success: true,
      message: "Délai enregistré avec succès."
    });
  }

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
      !reason ||
      reason.length > 500
    ) {
      return json({
        error: "Nouvelle date et motif obligatoires (500 caractères maximum)."
      }, 400);
    }

    const assignment = await env.DB.prepare(`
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
      return json({ error: "Ce délai est désactivé." }, 400);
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

    await env.DB.prepare(`
      INSERT INTO deadline_extensions
        (assignment_id, new_closing_at, reason, granted_by)
      VALUES (?, ?, ?, ?)
    `).bind(
      assignmentId,
      newClosingAt.toISOString(),
      reason,
      user.user_id
    ).run();

    await audit(
      env,
      user,
      "deadline_extension_granted",
      "assignment",
      assignmentId,
      {
        newClosingAt: newClosingAt.toISOString(),
        reason
      }
    );

    return json({
      success: true,
      message: "Prolongation accordée avec succès."
    });
  }

  return json({ error: "Route délais introuvable." }, 404);
}
