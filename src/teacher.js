
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

export async function handleTeacher(request, env, user) {
  if (user.role !== "teacher") {
    return json({ error: "Accès réservé aux enseignants." }, 403);
  }

  const db = env.DB;
  const url = new URL(request.url);
  const path = url.pathname;

  // =====================================================
  // LISTE DES ATTRIBUTIONS DE L'ENSEIGNANT
  // =====================================================

  if (path === "/api/teacher/assignments" && request.method === "GET") {
    const result = await db.prepare(`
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

  // =====================================================
  // LISTE ANONYME DES CANDIDATS
  // =====================================================

  const candidatesMatch = path.match(
    /^\/api\/teacher\/assignments\/(\d+)\/candidates$/
  );

  if (candidatesMatch && request.method === "GET") {
    const assignmentId = Number(candidatesMatch[1]);

    if (!Number.isSafeInteger(assignmentId) || assignmentId <= 0) {
      return json({
        error: "Identifiant d'attribution invalide."
      }, 400);
    }

    const assignment = await db.prepare(`
      SELECT
        a.id,
        a.session_id,
        a.class_id
      FROM assignments a
      JOIN academic_sessions s ON s.id = a.session_id
      JOIN subjects sub ON sub.id = a.subject_id
      WHERE a.id = ?
        AND a.teacher_id = ?
        AND s.is_active = 1
        AND sub.is_active = 1
    `).bind(assignmentId, user.user_id).first();

    if (!assignment) {
      return json({
        error: "Attribution introuvable ou inactive."
      }, 404);
    }

    const result = await db.prepare(`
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

    return json({
      candidates: result.results || []
    });
  }

  // =====================================================
  // SAISIE D'UNE NOTE
  // =====================================================

  if (path === "/api/teacher/marks" && request.method === "POST") {
    let body;

    try {
      body = await request.json();
    } catch {
      return json({
        error: "Données JSON invalides."
      }, 400);
    }

    const assignmentId = Number(body.assignmentId);
    const candidateId = Number(body.candidateId);
    const scoreText = String(body.score ?? "").trim();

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

    // Vérifier que l'attribution appartient à l'enseignant.
    const assignment = await db.prepare(`
      SELECT
        a.id,
        a.session_id,
        a.exam_id,
        a.class_id
      FROM assignments a
      JOIN academic_sessions s ON s.id = a.session_id
      JOIN subjects sub ON sub.id = a.subject_id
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
        error: "Attribution introuvable ou inactive."
      }, 404);
    }

    // Vérifier que le candidat appartient à cette classe
    // et à cette session.
    const candidate = await db.prepare(`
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

    // Une note déjà enregistrée ne peut pas être modifiée.
    const existingMark = await db.prepare(`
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

    // Insertion conditionnelle : toutes les vérifications
    // essentielles sont répétées directement dans D1.
    // Cela évite une saisie après fermeture du délai.
    const insertStatement = db.prepare(`
      INSERT INTO marks (
        assignment_id,
        candidate_id,
        score,
        entered_by,
        is_locked
      )
      SELECT ?, ?, ?, ?, 1
      WHERE EXISTS (
        SELECT 1
        FROM assignments a
        JOIN academic_sessions s
          ON s.id = a.session_id
        JOIN subjects sub
          ON sub.id = a.subject_id
        JOIN deadlines d
          ON d.session_id = a.session_id
         AND d.exam_id = a.exam_id
         AND d.class_id = a.class_id
        JOIN candidates c
          ON c.id = ?
         AND c.session_id = a.session_id
         AND c.class_id = a.class_id
         AND c.is_active = 1
        WHERE a.id = ?
          AND a.teacher_id = ?
          AND s.is_active = 1
          AND sub.is_active = 1
          AND d.is_active = 1
          AND strftime('%Y-%m-%dT%H:%M:%fZ', 'now') >= d.opens_at
          AND strftime('%Y-%m-%dT%H:%M:%fZ', 'now') <
            COALESCE(
              (
                SELECT MAX(x.new_closing_at)
                FROM deadline_extensions x
                WHERE x.assignment_id = a.id
              ),
              d.closes_at
            )
          AND NOT EXISTS (
            SELECT 1
            FROM marks m
            WHERE m.assignment_id = a.id
              AND m.candidate_id = c.id
          )
      )
    `).bind(
      assignmentId,
      candidateId,
      score,
      user.user_id,
      candidateId,
      assignmentId,
      user.user_id
    );

    // L'audit est inséré dans le même batch que la note.
    const auditStatement = db.prepare(`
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
        'mark_entered',
        'mark',
        m.id,
        ?,
        ?
      FROM marks m
      WHERE m.assignment_id = ?
        AND m.candidate_id = ?
        AND m.entered_by = ?
    `).bind(
      user.user_id,
      JSON.stringify({
        assignmentId,
        candidateId,
        score
      }),
      request.headers.get("CF-Connecting-IP") || null,
      assignmentId,
      candidateId,
      user.user_id
    );

    try {
      const results = await db.batch([
        insertStatement,
        auditStatement
      ]);

      if (!results[0]?.meta?.changes) {
        return json({
          error: "La saisie est impossible : le délai est fermé, désactivé ou pas encore ouvert, ou une note existe déjà."
        }, 403);
      }

      if (!results[1]?.meta?.changes) {
        return json({
          error: "L'enregistrement et son audit n'ont pas pu être confirmés."
        }, 500);
      }

      return json({
        success: true,
        locked: true,
        message: "Note enregistrée et verrouillée."
      }, 201);

    } catch (error) {
      if (
        String(error.message).includes("UNIQUE") ||
        String(error.message).includes("constraint")
      ) {
        return json({
          error: "Une note existe déjà pour ce candidat ou les données ne sont plus valides."
        }, 409);
      }

      throw error;
    }
  }

  return json({
    error: "Route enseignant introuvable."
  }, 404);
}
