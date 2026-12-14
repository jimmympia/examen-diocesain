
function response(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

async function audit(db, userId, action, entityType, entityId, details = {}) {
  await db.prepare(`
    INSERT INTO audit_logs
      (user_id, action, entity_type, entity_id, details)
    VALUES (?, ?, ?, ?, ?)
  `).bind(
    userId,
    action,
    entityType,
    entityId,
    JSON.stringify(details)
  ).run();
}

export async function handleAcademics(request, env, user) {
  if (user.role !== "admin") {
    return response({ error: "Accès réservé à l'administration." }, 403);
  }

  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  // Consulter les sessions, examens et classes.
  if (path === "/api/admin/academics" && method === "GET") {
    const [sessions, exams, classes] = await Promise.all([
      env.DB.prepare(`
        SELECT id, name, is_active
        FROM academic_sessions
        ORDER BY name DESC
      `).all(),

      env.DB.prepare(`
        SELECT id, code, name
        FROM exams
        ORDER BY id
      `).all(),

      env.DB.prepare(`
        SELECT c.id, c.code, c.name, c.series,
               e.id AS exam_id, e.name AS exam_name
        FROM school_classes c
        JOIN exams e ON e.id = c.exam_id
        ORDER BY e.id, c.name
      `).all()
    ]);

    return response({
      sessions: sessions.results || [],
      exams: exams.results || [],
      classes: classes.results || []
    });
  }

  // Liste des matières.
  if (path === "/api/admin/subjects" && method === "GET") {
    const result = await env.DB.prepare(`
      SELECT id, name, is_active
      FROM subjects
      ORDER BY name COLLATE NOCASE
    `).all();

    return response({ subjects: result.results || [] });
  }

  // Création d'une matière.
  if (path === "/api/admin/subjects" && method === "POST") {
    const body = await request.json().catch(() => null);

    if (!body ||
        typeof body.name !== "string" ||
        body.name.trim().length < 2 ||
        body.name.trim().length > 100) {
      return response({ error: "Nom de matière invalide." }, 400);
    }

    try {
      const result = await env.DB.prepare(`
        INSERT INTO subjects (name)
        VALUES (?)
      `).bind(body.name.trim()).run();

      const subjectId = result.meta.last_row_id;

      await audit(
        env.DB, user.user_id, "SUBJECT_CREATED",
        "subject", subjectId, { name: body.name.trim() }
      );

      return response({
        ok: true,
        message: "Matière créée.",
        subjectId
      }, 201);
    } catch (error) {
      if (String(error.message).includes("UNIQUE")) {
        return response({ error: "Cette matière existe déjà." }, 409);
      }
      throw error;
    }
  }

  // Désactivation ou réactivation d'une matière.
  const subjectMatch = path.match(
    /^\/api\/admin\/subjects\/(\d+)\/status$/
  );

  if (subjectMatch && method === "PATCH") {
    const subjectId = Number(subjectMatch[1]);
    const body = await request.json().catch(() => null);

    if (!body || typeof body.active !== "boolean") {
      return response({ error: "Statut invalide." }, 400);
    }

    const subject = await env.DB.prepare(`
      SELECT id FROM subjects WHERE id = ?
    `).bind(subjectId).first();

    if (!subject) {
      return response({ error: "Matière introuvable." }, 404);
    }

    await env.DB.prepare(`
      UPDATE subjects SET is_active = ? WHERE id = ?
    `).bind(body.active ? 1 : 0, subjectId).run();

    await audit(
      env.DB, user.user_id,
      body.active ? "SUBJECT_ACTIVATED" : "SUBJECT_DEACTIVATED",
      "subject", subjectId
    );

    return response({ ok: true, message: "Statut de la matière modifié." });
  }

  // Liste des attributions.
  if (path === "/api/admin/assignments" && method === "GET") {
    const result = await env.DB.prepare(`
      SELECT
        a.id,
        a.session_id,
        s.name AS session_name,
        a.exam_id,
        e.name AS exam_name,
        a.class_id,
        c.name AS class_name,
        a.subject_id,
        sub.name AS subject_name,
        a.teacher_id,
        u.full_name AS teacher_name,
        u.username AS teacher_username,
        a.coefficient
      FROM assignments a
      JOIN academic_sessions s ON s.id = a.session_id
      JOIN exams e ON e.id = a.exam_id
      JOIN school_classes c ON c.id = a.class_id
      JOIN subjects sub ON sub.id = a.subject_id
      JOIN users u ON u.id = a.teacher_id
      ORDER BY s.name DESC, e.name, c.name, sub.name
    `).all();

    return response({ assignments: result.results || [] });
  }

  // Création d'une attribution.
  if (path === "/api/admin/assignments" && method === "POST") {
    const body = await request.json().catch(() => null);

    const sessionId = Number(body?.sessionId);
    const examId = Number(body?.examId);
    const classId = Number(body?.classId);
    const subjectId = Number(body?.subjectId);
    const teacherId = Number(body?.teacherId);
    const coefficient = Number(body?.coefficient);

    if (
      !Number.isSafeInteger(sessionId) || sessionId <= 0 ||
      !Number.isSafeInteger(examId) || examId <= 0 ||
      !Number.isSafeInteger(classId) || classId <= 0 ||
      !Number.isSafeInteger(subjectId) || subjectId <= 0 ||
      !Number.isSafeInteger(teacherId) || teacherId <= 0 ||
      !Number.isFinite(coefficient) || coefficient <= 0 || coefficient > 100
    ) {
      return response({ error: "Données d'attribution invalides." }, 400);
    }

    const [session, schoolClass, subject, teacher] = await Promise.all([
      env.DB.prepare(`
        SELECT id FROM academic_sessions
        WHERE id = ? AND is_active = 1
      `).bind(sessionId).first(),

      env.DB.prepare(`
        SELECT id FROM school_classes
        WHERE id = ? AND exam_id = ?
      `).bind(classId, examId).first(),

      env.DB.prepare(`
        SELECT id FROM subjects
        WHERE id = ? AND is_active = 1
      `).bind(subjectId).first(),

      env.DB.prepare(`
        SELECT id FROM users
        WHERE id = ? AND role = 'teacher' AND is_active = 1
      `).bind(teacherId).first()
    ]);

    if (!session) {
      return response({ error: "Session académique inactive ou introuvable." }, 400);
    }

    if (!schoolClass) {
      return response({ error: "Cette classe ne correspond pas à cet examen." }, 400);
    }

    if (!subject) {
      return response({ error: "Matière inactive ou introuvable." }, 400);
    }

    if (!teacher) {
      return response({ error: "Enseignant inactif ou introuvable." }, 400);
    }

    try {
      const result = await env.DB.prepare(`
        INSERT INTO assignments (
          session_id,
          exam_id,
          class_id,
          subject_id,
          teacher_id,
          coefficient
        )
        VALUES (?, ?, ?, ?, ?, ?)
      `).bind(
        sessionId,
        examId,
        classId,
        subjectId,
        teacherId,
        coefficient
      ).run();

      const assignmentId = result.meta.last_row_id;

      await audit(
        env.DB, user.user_id,
        "ASSIGNMENT_CREATED",
        "assignment", assignmentId,
        {
          sessionId,
          examId,
          classId,
          subjectId,
          teacherId,
          coefficient
        }
      );

      return response({
        ok: true,
        message: "Attribution créée.",
        assignmentId
      }, 201);

    } catch (error) {
      if (String(error.message).includes("UNIQUE")) {
        return response({
          error: "Cette matière est déjà attribuée à un enseignant pour cette classe, cet examen et cette session."
        }, 409);
      }
      throw error;
    }
  }

  return response({ error: "Route académique introuvable." }, 404);
}
