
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

function randomTableNumber() {
  const values = new Uint32Array(1);
  crypto.getRandomValues(values);
  return String(values[0] % 10000).padStart(4, "0");
}

export async function handleCandidates(request, env, user) {
  if (user.role !== "admin") {
    return json({ error: "Accès réservé à l'administration." }, 403);
  }

  const url = new URL(request.url);
  const path = url.pathname;

  if (path === "/api/admin/candidates" && request.method === "GET") {
    const sessionId = url.searchParams.get("sessionId");

    let query = `
      SELECT
        c.id,
        c.session_id,
        c.class_id,
        c.table_number,
        c.last_name,
        c.first_name,
        c.sex,
        c.is_active,
        sc.name AS class_name,
        s.name AS session_name
      FROM candidates c
      JOIN school_classes sc ON sc.id = c.class_id
      JOIN academic_sessions s ON s.id = c.session_id
    `;

    const params = [];

    if (sessionId) {
      const id = Number(sessionId);

      if (!Number.isInteger(id) || id <= 0) {
        return json({ error: "Identifiant de session invalide." }, 400);
      }

      query += " WHERE c.session_id = ?";
      params.push(id);
    }

    query += `
      ORDER BY s.name DESC, sc.name, c.last_name, c.first_name
    `;

    const result = await env.DB.prepare(query).bind(...params).all();

    return json({ candidates: result.results || [] });
  }

  if (path === "/api/admin/candidates" && request.method === "POST") {
    let body;

    try {
      body = await request.json();
    } catch {
      return json({ error: "Données JSON invalides." }, 400);
    }

    const sessionId = Number(body.sessionId);
    const classId = Number(body.classId);

    const lastName = typeof body.lastName === "string"
      ? body.lastName.trim()
      : "";

    const firstName = typeof body.firstName === "string"
      ? body.firstName.trim()
      : "";

    const sex = typeof body.sex === "string"
      ? body.sex.trim().toUpperCase()
      : "";

    if (
      !Number.isInteger(sessionId) || sessionId <= 0 ||
      !Number.isInteger(classId) || classId <= 0 ||
      !lastName || lastName.length > 80 ||
      !firstName || firstName.length > 100 ||
      !["M", "F"].includes(sex)
    ) {
      return json({
        error: "Informations du candidat incomplètes ou invalides."
      }, 400);
    }

    const session = await env.DB.prepare(`
      SELECT id
      FROM academic_sessions
      WHERE id = ? AND is_active = 1
    `).bind(sessionId).first();

    if (!session) {
      return json({
        error: "Session inexistante ou inactive."
      }, 400);
    }

    const schoolClass = await env.DB.prepare(`
      SELECT c.id, c.exam_id
      FROM school_classes c
      JOIN exams e ON e.id = c.exam_id
      WHERE c.id = ?
    `).bind(classId).first();

    if (!schoolClass) {
      return json({
        error: "Classe inexistante ou non associée à un examen."
      }, 400);
    }

    // Évite une inscription identique dans deux classes
    // de la même session.
    const duplicate = await env.DB.prepare(`
      SELECT id, class_id, table_number
      FROM candidates
      WHERE session_id = ?
        AND last_name = ? COLLATE NOCASE
        AND first_name = ? COLLATE NOCASE
        AND sex = ?
      LIMIT 1
    `).bind(
      sessionId,
      lastName,
      firstName,
      sex
    ).first();

    if (duplicate) {
      return json({
        error: "Un candidat portant les mêmes nom, prénom et sexe existe déjà dans cette session.",
        existingClassId: duplicate.class_id,
        existingTableNumber: duplicate.table_number
      }, 409);
    }

    const count = await env.DB.prepare(`
      SELECT COUNT(*) AS total
      FROM candidates
      WHERE session_id = ?
    `).bind(sessionId).first();

    if (Number(count.total) >= 10000) {
      return json({
        error: "Plus aucun numéro de table disponible pour cette session."
      }, 409);
    }

    // Plusieurs tentatives pour gérer les inscriptions simultanées.
    for (let attempt = 0; attempt < 10; attempt++) {
      const tableNumber = randomTableNumber();

      try {
        const result = await env.DB.prepare(`
          INSERT INTO candidates
            (session_id, class_id, table_number,
             last_name, first_name, sex)
          VALUES (?, ?, ?, ?, ?, ?)
        `).bind(
          sessionId,
          classId,
          tableNumber,
          lastName,
          firstName,
          sex
        ).run();

        const candidateId = result.meta.last_row_id;

        await audit(
          env,
          user,
          "candidate_created",
          "candidate",
          candidateId,
          {
            sessionId,
            classId,
            tableNumber
          }
        );

        return json({
          success: true,
          candidate: {
            id: candidateId,
            tableNumber,
            lastName,
            firstName,
            sex,
            classId,
            sessionId
          }
        }, 201);

      } catch (error) {
        if (String(error.message).includes("UNIQUE")) {
          continue;
        }

        throw error;
      }
    }

    return json({
      error: "Impossible de générer un numéro de table disponible. Réessayez."
    }, 503);
  }

  return json({ error: "Route candidats introuvable." }, 404);
}
