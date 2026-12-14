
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
  return Number.isSafeInteger(Number(value)) && Number(value) > 0;
}

function validScore(value) {
  if (
    typeof value !== "number" &&
    typeof value !== "string"
  ) {
    return false;
  }

  const text = String(value).trim();

  if (!/^(?:0|[1-9]\d?)(?:\.\d{1,2})?$/.test(text)) {
    return false;
  }

  const score = Number(text);

  return Number.isFinite(score) && score >= 0 && score <= 20;
}

function nowISO() {
  return new Date().toISOString();
}

export async function handleTeacher(request, env, user) {
  const userId = Number(user.id ?? user.user_id);

  if (
    user.role !== "teacher" ||
    !Number.isSafeInteger(userId) ||
    userId <= 0
  ) {
    return json({ error: "Accès réservé aux enseignants." }, 403);
  }

  const method = request.method;
  const url = new URL(request.url);
  const pathname = url.pathname;

  // Vérification complémentaire du compte enseignant.
  const activeTeacher = await env.DB.prepare(`
    SELECT id
    FROM users
    WHERE id = ?
      AND role = 'teacher'
      AND is_active = 1
  `).bind(userId).first();

  if (!activeTeacher) {
    return json({ error: "Compte enseignant inactif ou inexistant." }, 403);
  }

  // ==========================================================
  // LISTE DES ATTRIBUTIONS DE L'ENSEIGNANT
  // GET /api/teacher/assignments
  // ==========================================================

  if (method === "GET" && pathname === "/api/teacher/assignments") {
    const result = await env.DB.prepare(`
      SELECT
        a.id AS assignment_id,
        a.session_id,
        s.name AS session_name,
        a.exam_id,
        e.code AS exam_code,
        e.name AS exam_name,
        a.class_id,
        c.code AS class_code,
        c.name AS class_name,
        c.series,
        a.subject_id,
        sub.name AS subject_name,
        a.coefficient,
        d.opens_at,
        d.closes_at,
        d.is_active AS deadline_active,
        (
          SELECT MAX(de.new_closing_at)
          FROM deadline_extensions de
          WHERE de.assignment_id = a.id
        ) AS extension_closing_at
      FROM assignments a
      INNER JOIN academic_sessions s
        ON s.id = a.session_id
      INNER JOIN exams e
        ON e.id = a.exam_id
      INNER JOIN school_classes c
        ON c.id = a.class_id
      INNER JOIN subjects sub
        ON sub.id = a.subject_id
      INNER JOIN users u
        ON u.id = a.teacher_id
      LEFT JOIN deadlines d
        ON d.session_id = a.session_id
       AND d.exam_id = a.exam_id
       AND d.class_id = a.class_id
      WHERE a.teacher_id = ?
        AND s.is_active = 1
        AND sub.is_active = 1
        AND u.role = 'teacher'
        AND u.is_active = 1
      ORDER BY e.id, c.id, sub.name
    `).bind(userId).all();

    const assignments = (result.results || []).map(item => {
      const effectiveClosingAt =
        item.extension_closing_at &&
        item.extension_closing_at > item.closes_at
          ? item.extension_closing_at
          : item.closes_at;

      return {
        ...item,
        effective_closing_at: effectiveClosingAt
      };
    });

    return json({ assignments });
  }

  // ==========================================================
  // CANDIDATS ANONYMES D'UNE ATTRIBUTION
  // GET /api/teacher/assignments/:id/candidates
  // ==========================================================

  const candidatesMatch = pathname.match(
    /^\/api\/teacher\/assignments\/(\d+)\/candidates$/
  );

  if (method === "GET" && candidatesMatch) {
    const assignmentId = Number(candidatesMatch[1]);

    if (!validId(assignmentId)) {
      return json({ error: "Attribution invalide." }, 400);
    }

    const assignment = await env.DB.prepare(`
      SELECT
        a.id AS assignment_id,
        a.session_id,
        a.exam_id,
        a.class_id,
        a.subject_id,
        d.opens_at,
        d.closes_at,
        d.is_active AS deadline_active,
        (
          SELECT MAX(de.new_closing_at)
          FROM deadline_extensions de
          WHERE de.assignment_id = a.id
        ) AS extension_closing_at
      FROM assignments a
      INNER JOIN academic_sessions s
        ON s.id = a.session_id
      INNER JOIN subjects sub
        ON sub.id = a.subject_id
      INNER JOIN users u
        ON u.id = a.teacher_id
      LEFT JOIN deadlines d
        ON d.session_id = a.session_id
       AND d.exam_id = a.exam_id
       AND d.class_id = a.class_id
      WHERE a.id = ?
        AND a.teacher_id = ?
        AND s.is_active = 1
        AND sub.is_active = 1
        AND u.role = 'teacher'
        AND u.is_active = 1
    `).bind(assignmentId, userId).first();

    if (!assignment) {
      return json({ error: "Attribution introuvable ou non autorisée." }, 404);
    }

    const effectiveClosingAt =
      assignment.extension_closing_at &&
      assignment.extension_closing_at > assignment.closes_at
        ? assignment.extension_closing_at
        : assignment.closes_at;

    const candidates = await env.DB.prepare(`
      SELECT
        c.id AS candidate_id,
        c.table_number,
        m.score,
        CASE
          WHEN m.id IS NULL THEN 0
          ELSE 1
        END AS mark_entered,
        COALESCE(m.is_locked, 0) AS mark_locked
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

    return json({
      candidates: candidates.results || [],
      deadline: {
        opens_at: assignment.opens_at,
        closes_at: assignment.closes_at,
        effective_closing_at: effectiveClosingAt,
        is_active: Boolean(assignment.deadline_active)
      }
    });
  }

  // ==========================================================
  // SAISIE D'UNE NOTE
  // POST /api/teacher/marks
  // ==========================================================

  if (method === "POST" && pathname === "/api/teacher/marks") {
    let body;

    try {
      body = await request.json();
    } catch {
      return json({ error: "Corps de requête invalide." }, 400);
    }

    const assignmentId = Number(body.assignmentId);
    const candidateId = Number(body.candidateId);
    const scoreText = String(body.score ?? "").trim();

    if (
      !validId(assignmentId) ||
      !validId(candidateId) ||
      !validScore(scoreText)
    ) {
      return json({
        error: "Attribution, candidat ou note invalide."
      }, 400);
    }

    const score = Number(scoreText);
    const timestamp = nowISO();

    // Vérifier que l'attribution appartient toujours à cet enseignant.
    const assignment = await env.DB.prepare(`
      SELECT
        a.id,
        a.session_id,
        a.exam_id,
        a.class_id,
        a.subject_id
      FROM assignments a
      INNER JOIN academic_sessions s
        ON s.id = a.session_id
      INNER JOIN subjects sub
        ON sub.id = a.subject_id
      INNER JOIN users u
        ON u.id = a.teacher_id
      WHERE a.id = ?
        AND a.teacher_id = ?
        AND s.is_active = 1
        AND sub.is_active = 1
        AND u.role = 'teacher'
        AND u.is_active = 1
    `).bind(assignmentId, userId).first();

    if (!assignment) {
      return json({
        error: "Attribution introuvable ou non autorisée."
      }, 403);
    }

    // Vérifier que le candidat appartient à la bonne session et classe.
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
        error: "Candidat introuvable pour cette attribution."
      }, 404);
    }

    // Une note déjà enregistrée ne peut jamais être modifiée
    // par l'enseignant.
    const existingMark = await env.DB.prepare(`
      SELECT id
      FROM marks
      WHERE assignment_id = ?
        AND candidate_id = ?
    `).bind(assignmentId, candidateId).first();

    if (existingMark) {
      return json({
        error: "Une note existe déjà pour ce candidat. Toute correction doit suivre la procédure officielle."
      }, 409);
    }

    // Insertion conditionnelle : le serveur revérifie le délai,
    // l'enseignant, l'attribution et le candidat au moment de l'écriture.
    const insertStatement = env.DB.prepare(`
      INSERT INTO marks (
        assignment_id,
        candidate_id,
        score,
        entered_by,
        is_locked,
        created_at,
        updated_at
      )
      SELECT
        a.id,
        c.id,
        ?,
        ?,
        1,
        ?,
        ?
      FROM assignments a
      INNER JOIN academic_sessions s
        ON s.id = a.session_id
      INNER JOIN subjects sub
        ON sub.id = a.subject_id
      INNER JOIN users u
        ON u.id = a.teacher_id
      INNER JOIN candidates c
        ON c.id = ?
       AND c.session_id = a.session_id
       AND c.class_id = a.class_id
       AND c.is_active = 1
      INNER JOIN deadlines d
        ON d.session_id = a.session_id
       AND d.exam_id = a.exam_id
       AND d.class_id = a.class_id
       AND d.is_active = 1
      WHERE a.id = ?
        AND a.teacher_id = ?
        AND s.is_active = 1
        AND sub.is_active = 1
        AND u.role = 'teacher'
        AND u.is_active = 1
        AND d.opens_at <= ?
        AND COALESCE(
          (
            SELECT MAX(de.new_closing_at)
            FROM deadline_extensions de
            WHERE de.assignment_id = a.id
          ),
          d.closes_at
        ) >= ?
        AND NOT EXISTS (
          SELECT 1
          FROM marks existing
          WHERE existing.assignment_id = a.id
            AND existing.candidate_id = c.id
        )
    `).bind(
      score,
      userId,
      timestamp,
      timestamp,
      candidateId,
      assignmentId,
      userId,
      timestamp,
      timestamp
    );

    // L'audit est lié à la note créée à cet instant précis.
    // La migration 0009 renforcera cette garantie par un trigger.
    const auditStatement = env.DB.prepare(`
      INSERT INTO audit_logs (
        user_id,
        action,
        entity_type,
        entity_id,
        details,
        ip_address,
        created_at
      )
      SELECT
        ?,
        'MARK_ENTERED',
        'mark',
        m.id,
        json_object(
          'assignment_id', m.assignment_id,
          'candidate_id', m.candidate_id,
          'score', m.score
        ),
        ?,
        ?
      FROM marks m
      WHERE m.assignment_id = ?
        AND m.candidate_id = ?
        AND m.entered_by = ?
        AND m.created_at = ?
        AND m.score = ?
    `).bind(
      userId,
      request.headers.get("CF-Connecting-IP"),
      timestamp,
      assignmentId,
      candidateId,
      userId,
      timestamp,
      score
    );

    try {
      const results = await env.DB.batch([
        insertStatement,
        auditStatement
      ]);

      const inserted = Number(results[0]?.meta?.changes || 0);
      const audited = Number(results[1]?.meta?.changes || 0);

      if (inserted !== 1 || audited !== 1) {
        return json({
          error: "La note n'a pas pu être enregistrée. Vérifiez le délai ou contactez l'administrateur."
        }, 409);
      }

      return json({
        ok: true,
        message: "Note enregistrée et verrouillée."
      }, 201);
    } catch (error) {
      const message = String(error?.message || "");

      if (
        message.includes("UNIQUE constraint failed") ||
        message.includes("UNIQUE")
      ) {
        return json({
          error: "Une note existe déjà pour ce candidat."
        }, 409);
      }

      return json({
        error: "Erreur lors de l'enregistrement de la note."
      }, 500);
    }
  }

  return json({ error: "Route enseignant introuvable." }, 404);
}
