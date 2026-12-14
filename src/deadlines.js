
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" }
  });
}

async function audit(env, user, action, entityType, entityId, details) {
  await env.DB.prepare(`
    INSERT INTO audit_logs
      (user_id, action, entity_type, entity_id, details)
    VALUES (?, ?, ?, ?, ?)
  `).bind(
    user.user_id, action, entityType, entityId,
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
      JOIN school_classes c ON c.id = d.class_id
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
    const opensAt = body.opensAt;
    const closesAt = body.closesAt;

    const openDate = new Date(opensAt);
    const closeDate = new Date(closesAt);

    if (!Number.isInteger(sessionId) || !Number.isInteger(examId) ||
        !Number.isInteger(classId) ||
        !Number.isFinite(openDate.getTime()) ||
        !Number.isFinite(closeDate.getTime()) ||
        closeDate <= openDate) {
      return json({ error: "Paramètres ou dates invalides." }, 400);
    }

    const assignment = await env.DB.prepare(`
      SELECT id FROM assignments
      WHERE session_id = ? AND exam_id = ? AND class_id = ?
      LIMIT 1
    `).bind(sessionId, examId, classId).first();

    if (!assignment) {
      return json({ error: "Aucune attribution n'existe pour cet examen et cette classe." }, 400);
    }

    await env.DB.prepare(`
      INSERT INTO deadlines
        (session_id, exam_id, class_id, opens_at, closes_at, is_active, updated_at)
      VALUES (?, ?, ?, ?, ?, 1, CURRENT_TIMESTAMP)
      ON CONFLICT(session_id, exam_id, class_id)
      DO UPDATE SET
        opens_at = excluded.opens_at,
        closes_at = excluded.closes_at,
        is_active = 1,
        updated_at = CURRENT_TIMESTAMP
    `).bind(
      sessionId, examId, classId,
      openDate.toISOString(), closeDate.toISOString()
    ).run();

    await audit(env, user, "deadline_updated", "deadline",
      `${sessionId}-${examId}-${classId}`,
      { opensAt: openDate.toISOString(), closesAt: closeDate.toISOString() });

    return json({ success: true });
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

    if (!Number.isFinite(newClosingAt.getTime()) || !reason) {
      return json({ error: "Nouvelle date et motif obligatoires." }, 400);
    }

    const assignment = await env.DB.prepare(`
      SELECT a.id, d.closes_at
      FROM assignments a
      JOIN deadlines d
        ON d.session_id = a.session_id
       AND d.exam_id = a.exam_id
       AND d.class_id = a.class_id
      WHERE a.id = ?
    `).bind(assignmentId).first();

    if (!assignment) {
      return json({ error: "Attribution ou délai introuvable." }, 404);
    }

    if (newClosingAt <= new Date(assignment.closes_at)) {
      return json({ error: "La prolongation doit repousser la date de fermeture." }, 400);
    }

    await env.DB.prepare(`
      INSERT INTO deadline_extensions
        (assignment_id, new_closing_at, reason, granted_by)
      VALUES (?, ?, ?, ?)
    `).bind(
      assignmentId, newClosingAt.toISOString(), reason, user.user_id
    ).run();

    await audit(env, user, "deadline_extension_granted",
      "assignment", assignmentId,
      { newClosingAt: newClosingAt.toISOString(), reason });

    return json({ success: true });
  }

  return json({ error: "Route délais introuvable." }, 404);
}
