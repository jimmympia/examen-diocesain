
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

async function audit(env, request, user, action, entityType, entityId, details) {
  await env.DB.prepare(`
    INSERT INTO audit_logs
      (user_id, action, entity_type, entity_id, details, ip_address)
    VALUES (?, ?, ?, ?, ?, ?)
  `).bind(
    user.user_id,
    action,
    entityType,
    entityId,
    JSON.stringify(details),
    request.headers.get("CF-Connecting-IP") || null
  ).run();
}

export async function handleTeacher(request, env, user) {
  if (user.role !== "teacher") {
    return json({ error: "Accès réservé aux enseignants." }, 403);
  }

  const url = new URL(request.url);
  const path = url.pathname;

  // Liste des attributions de l'enseignant.
  if (path === "/api/teacher/assignments" && request.method === "GET") {
    const result = await env.DB.prepare(`
      SELECT
        a.id AS assignment_id,
        s.name AS session_name,
        e.name AS exam_name,
        c.name AS class_name,
        sub.name AS subject_name,
        a.coefficient,
        d.opens_at,
        d.closes_at,
        d.is_active AS deadline_active,
        (
          SELECT MAX(x.new_closing_at)
          FROM deadline_extensions x
          WHERE x.assignment_id = a.id
        ) AS extension_closes_at
      FROM assignments a
      JOIN academic_sessions s ON s.id = a.session_id
      JOIN exams e ON e.id = a.exam_id
      JOIN school_classes c ON c.id = a.class_id
      JOIN subjects sub ON sub.id = a.subject_id
      LEFT JOIN deadlines d
        ON d.session_id = a.session_id
       AND d.exam_id = a.exam_id
       AND d.class_id = a.class_id
      WHERE a.teacher_id = ?
        AND s.is_active = 1
        AND sub.is_active = 1
      ORDER BY s.name DESC, e.name, c.name, sub.name
    `).bind(user.user_id).all();

    return json({ assignments: result.results || [] });
  }

  // Liste anonyme des candidats d'une attribution.
  const candidatesMatch = path.match(
    /^\/api\/teacher\/assignments\/(\d+)\/candidates$/
  );

  if (candidatesMatch && request.method === "GET") {
    const assignmentId = Number(candidatesMatch[1]);

    if (!Number.isSafeInteger(assignmentId) || assignmentId <= 0) {
      return json({ error: "Identifiant d'attribution invalide." }, 400);
    }

    const assignment = await env.DB.prepare(`
      SELECT a.id, a.session_id, a.class_id
      FROM assignments a
      JOIN academic_sessions s ON s.id = a.session_id
      JOIN subjects sub ON sub.id = a.subject_id
      WHERE a.id = ?
        AND a.teacher_id = ?
        AND s.is_active = 1
        AND sub.is_active = 1
    `).bind(assignmentId, user.user_id).first();

    if (!assignment) {
      return json({ error: "Attribution introuvable ou inactive." }, 404);
    }

    const result = await env.DB.prepare(`
      SELECT
        c.id AS candidate_id,
        c.table_number,
        m.score,
        CASE WHEN m.id IS NULL THEN 0 ELSE 1 END AS mark_entered,
        CASE WHEN m.is_locked = 1 THEN 1 ELSE 0 END AS mark_locked
      FROM candidates c
      LEFT JOIN marks m
        ON m.candidate_id = c.id
       AND m.assignment_id = ?
      WHERE c.session_id = ?
        AND c.class_id = ?
        AND c.is_active = 1
      ORDER BY c.table_number
    `).bind(
      assignmentId,
      assignment.session_id,
      assignment.class_id
    ).all();

    return json({ candidates: result.results || [] });
  }

  // Saisie d'une note.
  if (path === "/api/teacher/marks" && request.method === "POST") {
    let body;

    try {
      body = await request.json();
    } catch {
      return json({ error: "Données JSON invalides." }, 400);
    }

    const assignmentId = Number(body.assignmentId);
    const candidateId = Number(body.candidateId);

    const scoreText = String(body.score ?? "").trim();

    // Autorise 0 à 20, avec au maximum deux décimales.
    const validScoreFormat =
      /^(?:0|[1-9]|1[0-9]|20)(?:\.\d{1,2})?$/.test(scoreText);

    const score = Number(scoreText);

    if (
      !Number.isSafeInteger(assignmentId) ||
      assignmentId <= 0 ||
      !Number.isSafeInteger(candidateId) ||
      candidateId <= 0 ||
      !validScoreFormat ||
      !Number.isFinite(score) ||
      score < 0 ||
      score > 20
    ) {
      return json({
        error: "Attribution, candidat ou note invalide. La note doit être comprise entre 0 et 20 avec deux décimales maximum."
      }, 400);
    }

    const assignment = await env.DB.prepare(`
      SELECT
        a.id,
        a.session_id,
        a.exam_id,
        a.class_id,
        d.opens_at,
        d.closes_at,
        d.is_active,
        (
          SELECT MAX(x.new_closing_at)
          FROM deadline_extensions x
          WHERE x.assignment_id = a.id
        ) AS extension_closes_at
      FROM assignments a
      JOIN academic_sessions s ON s.id = a.session_id
      JOIN subjects sub ON sub.id = a.subject_id
      JOIN deadlines d
        ON d.session_id = a.session_id
       AND d.exam_id = a.exam_id
       AND d.class_id = a.class_id
      WHERE a.id = ?
        AND a.teacher_id = ?
        AND s.is_active = 1
        AND sub.is_active = 1
    `).bind(
      assignmentId,
      user.user_id
    ).first();

    if (!assignment) {
      return json({
        error: "Attribution ou délai introuvable, ou attribution inactive."
      }, 404);
    }

    const candidate = await env.DB.prepare(`
      SELECT id
      FROM candidates
      WHERE id = ?
        AND session_id = ?
        AND class_id = ?
        AND is_active = 1
    `).bind(
      candidateId,
      assignment.session_id,
      assignment.class_id
    ).first();

    if (!candidate) {
      return json({
        error: "Candidat non autorisé pour cette attribution."
      }, 403);
    }

    const existingMark = await env.DB.prepare(`
      SELECT id
      FROM marks
      WHERE assignment_id = ?
        AND candidate_id = ?
    `).bind(
      assignmentId,
      candidateId
    ).first();

    if (existingMark) {
      return json({
        error: "Cette note existe déjà et est verrouillée. Une demande de correction doit être adressée à l'administration."
      }, 409);
    }

    const now = new Date();
    const opensAt = new Date(assignment.opens_at);
    const normalClose = new Date(assignment.closes_at);

    const extensionClose = assignment.extension_closes_at
      ? new Date(assignment.extension_closes_at)
      : null;

    const effectiveClose =
      extensionClose && extensionClose > normalClose
        ? extensionClose
        : normalClose;

    if (
      assignment.is_active !== 1 ||
      !Number.isFinite(opensAt.getTime()) ||
      !Number.isFinite(effectiveClose.getTime()) ||
      now < opensAt ||
      now >= effectiveClose
    ) {
      return json({
        error: "La période de saisie est fermée, désactivée ou n'a pas encore commencé."
      }, 403);
    }

    try {
      const result = await env.DB.prepare(`
        INSERT INTO marks
          (assignment_id, candidate_id, score, entered_by, is_locked)
        VALUES (?, ?, ?, ?, 1)
      `).bind(
        assignmentId,
        candidateId,
        score,
        user.user_id
      ).run();

      await audit(
        env,
        request,
        user,
        "mark_entered",
        "mark",
        result.meta.last_row_id,
        {
          assignmentId,
          candidateId,
          score
        }
      );

      return json({
        success: true,
        locked: true,
        message: "Note enregistrée et verrouillée."
      }, 201);

    } catch (error) {
      if (String(error.message).includes("UNIQUE")) {
        return json({
          error: "Une note existe déjà pour ce candidat."
        }, 409);
      }

      throw error;
    }
  }

  return json({
    error: "Route enseignant introuvable."
  }, 404);
}
