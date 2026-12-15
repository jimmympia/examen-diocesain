
function response(data, status = 200) {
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

export async function handleAcademics(request, env, user) {
  if (user.role !== "admin") {
    return response({ error: "Accès réservé à l'administration." }, 403);
  }

  const userId = Number(user.id ?? user.user_id);

  if (!validId(userId)) {
    return response({ error: "Utilisateur invalide." }, 401);
  }

  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  const db = env.DB;
  const ipAddress = getClientIp(request);

  // Consulter les sessions, examens et classes.
  if (path === "/api/admin/academics" && method === "GET") {
    const [sessions, exams, classes] = await Promise.all([
      db.prepare(`
        SELECT id, name, is_active
        FROM academic_sessions
        ORDER BY name DESC
      `).all(),

      db.prepare(`
        SELECT id, code, name
        FROM exams
        ORDER BY id
      `).all(),

      db.prepare(`
        SELECT
          c.id,
          c.code,
          c.name,
          c.series,
          e.id AS exam_id,
          e.name AS exam_name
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
    const result = await db.prepare(`
      SELECT id, name, is_active
      FROM subjects
      ORDER BY name COLLATE NOCASE
    `).all();

    return response({
      subjects: result.results || []
    });
  }

  // Création d'une matière.
  if (path === "/api/admin/subjects" && method === "POST") {
    const body = await readBody(request);

    if (
      !body ||
      typeof body.name !== "string" ||
      body.name.trim().length < 2 ||
      body.name.trim().length > 100
    ) {
      return response({ error: "Nom de matière invalide." }, 400);
    }

    const name = body.name.trim();

    try {
      const results = await db.batch([
        db.prepare(`
          INSERT INTO subjects (name)
          VALUES (?)
        `).bind(name),

        db.prepare(`
          INSERT INTO audit_logs (
            user_id,
            action,
            entity_type,
            entity_id,
            details,
            ip_address
          )
          SELECT ?, 'SUBJECT_CREATED', 'subject', id, ?, ?
          FROM subjects
          WHERE name = ?
        `).bind(
          userId,
          JSON.stringify({ name }),
          ipAddress,
          name
        )
      ]);

      if (
        results.length !== 2 ||
        results[0].meta.changes !== 1 ||
        results[1].meta.changes !== 1
      ) {
        return response({
          error: "La création de la matière n'a pas pu être confirmée."
        }, 500);
      }

      return response({
        ok: true,
        message: "Matière créée."
      }, 201);

    } catch (error) {
      if (String(error.message).includes("UNIQUE")) {
        return response({
          error: "Cette matière existe déjà."
        }, 409);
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

    if (!validId(subjectId)) {
      return response({ error: "Identifiant de matière invalide." }, 400);
    }

    const body = await readBody(request);

    if (!body || typeof body.active !== "boolean") {
      return response({ error: "Statut invalide." }, 400);
    }

    const subject = await db.prepare(`
      SELECT id, is_active
      FROM subjects
      WHERE id = ?
    `).bind(subjectId).first();

    if (!subject) {
      return response({ error: "Matière introuvable." }, 404);
    }

    const newStatus = body.active ? 1 : 0;

    if (subject.is_active === newStatus) {
      return response({
        ok: true,
        message: "Le statut de la matière est déjà à jour."
      });
    }

    const action = body.active
      ? "SUBJECT_ACTIVATED"
      : "SUBJECT_DEACTIVATED";

    const results = await db.batch([
      db.prepare(`
        UPDATE subjects
        SET is_active = ?
        WHERE id = ?
      `).bind(newStatus, subjectId),

      db.prepare(`
        INSERT INTO audit_logs (
          user_id,
          action,
          entity_type,
          entity_id,
          details,
          ip_address
        )
        SELECT ?, ?, 'subject', id, ?, ?
        FROM subjects
        WHERE id = ? AND is_active = ?
      `).bind(
        userId,
        action,
        JSON.stringify({ is_active: newStatus }),
        ipAddress,
        subjectId,
        newStatus
      )
    ]);

    if (
      results.length !== 2 ||
      results[0].meta.changes !== 1 ||
      results[1].meta.changes !== 1
    ) {
      return response({
        error: "La modification du statut n'a pas pu être confirmée."
      }, 409);
    }

    return response({
      ok: true,
      message: "Statut de la matière modifié."
    });
  }

  // Liste des attributions.
  if (path === "/api/admin/assignments" && method === "GET") {
    const result = await db.prepare(`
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

    return response({
      assignments: result.results || []
    });
  }

  // Création d'une attribution.
  if (path === "/api/admin/assignments" && method === "POST") {
    const body = await readBody(request);

    if (!body) {
      return response({ error: "Données invalides." }, 400);
    }

    const sessionId = Number(body.sessionId);
    const examId = Number(body.examId);
    const classId = Number(body.classId);
    const subjectId = Number(body.subjectId);
    const teacherId = Number(body.teacherId);
    const coefficient = Number(body.coefficient);

    if (
      !validId(sessionId) ||
      !validId(examId) ||
      !validId(classId) ||
      !validId(subjectId) ||
      !validId(teacherId) ||
      typeof body.coefficient === "boolean" ||
      body.coefficient === null ||
      body.coefficient === "" ||
      !Number.isFinite(coefficient) ||
      coefficient <= 0
    ) {
      return response({
        error: "Données d'attribution invalides."
      }, 400);
    }

    const [session, schoolClass, subject, teacher] = await Promise.all([
      db.prepare(`
        SELECT id
        FROM academic_sessions
        WHERE id = ? AND is_active = 1
      `).bind(sessionId).first(),

      db.prepare(`
        SELECT id
        FROM school_classes
        WHERE id = ? AND exam_id = ?
      `).bind(classId, examId).first(),

      db.prepare(`
        SELECT id
        FROM subjects
        WHERE id = ? AND is_active = 1
      `).bind(subjectId).first(),

      db.prepare(`
        SELECT id
        FROM users
        WHERE id = ?
          AND role = 'teacher'
          AND is_active = 1
      `).bind(teacherId).first()
    ]);

    if (!session) {
      return response({
        error: "Session académique inactive ou introuvable."
      }, 400);
    }

    if (!schoolClass) {
      return response({
        error: "Cette classe ne correspond pas à cet examen."
      }, 400);
    }

    if (!subject) {
      return response({
        error: "Matière inactive ou introuvable."
      }, 400);
    }

    if (!teacher) {
      return response({
        error: "Enseignant inactif ou introuvable."
      }, 400);
    }

    try {
      const details = {
        sessionId,
        examId,
        classId,
        subjectId,
        teacherId,
        coefficient
      };

      const results = await db.batch([
        db.prepare(`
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
          SELECT ?, 'ASSIGNMENT_CREATED', 'assignment', id, ?, ?
          FROM assignments
          WHERE session_id = ?
            AND exam_id = ?
            AND class_id = ?
            AND subject_id = ?
        `).bind(
          userId,
          JSON.stringify(details),
          ipAddress,
          sessionId,
          examId,
          classId,
          subjectId
        )
      ]);

      if (
        results.length !== 2 ||
        results[0].meta.changes !== 1 ||
        results[1].meta.changes !== 1
      ) {
        return response({
          error: "La création de l'attribution n'a pas pu être confirmée."
        }, 500);
      }

      return response({
        ok: true,
        message: "Attribution créée."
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

  return response({
    error: "Route académique introuvable."
  }, 404);
}
