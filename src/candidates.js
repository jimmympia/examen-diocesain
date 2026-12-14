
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
      SELECT c.id, c.session_id, c.class_id, c.table_number,
             c.last_name, c.first_name, c.sex, c.is_active,
             sc.name AS class_name, s.name AS session_name
      FROM candidates c
      JOIN school_classes sc ON sc.id = c.class_id
      JOIN academic_sessions s ON s.id = c.session_id
    `;

    const params = [];
    if (sessionId) {
      query += " WHERE c.session_id = ?";
      params.push(sessionId);
    }

    query += " ORDER BY s.name DESC, sc.name, c.last_name, c.first_name";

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
    const lastName = String(body.lastName || "").trim();
    const firstName = String(body.firstName || "").trim();
    const sex = String(body.sex || "").toUpperCase();

    if (!Number.isInteger(sessionId) || !Number.isInteger(classId) ||
        !lastName || !firstName || !["M", "F"].includes(sex)) {
      return json({ error: "Informations du candidat incomplètes ou invalides." }, 400);
    }

    const session = await env.DB.prepare(`
      SELECT id FROM academic_sessions WHERE id = ? AND is_active = 1
    `).bind(sessionId).first();

    const schoolClass = await env.DB.prepare(`
      SELECT id FROM school_classes WHERE id = ? AND is_active = 1
    `).bind(classId).first();

    if (!session || !schoolClass) {
      return json({ error: "Session ou classe inactive ou inexistante." }, 400);
    }

    const count = await env.DB.prepare(`
      SELECT COUNT(*) AS total FROM candidates WHERE session_id = ?
    `).bind(sessionId).first();

    if (Number(count.total) >= 10000) {
      return json({ error: "Plus aucun numéro de table disponible pour cette session." }, 409);
    }

    let tableNumber = null;

    for (let attempt = 0; attempt < 100; attempt++) {
      const candidateNumber = randomTableNumber();

      const existing = await env.DB.prepare(`
        SELECT id FROM candidates
        WHERE session_id = ? AND table_number = ?
      `).bind(sessionId, candidateNumber).first();

      if (!existing) {
        tableNumber = candidateNumber;
        break;
      }
    }

    if (tableNumber === null) {
      return json({ error: "Impossible de générer un numéro disponible. Réessayez." }, 503);
    }

    try {
      const result = await env.DB.prepare(`
        INSERT INTO candidates
          (session_id, class_id, table_number, last_name, first_name, sex)
        VALUES (?, ?, ?, ?, ?, ?)
      `).bind(
        sessionId, classId, tableNumber, lastName, firstName, sex
      ).run();

      const candidateId = result.meta.last_row_id;

      await audit(env, user, "candidate_created", "candidate",
        candidateId, { sessionId, classId, tableNumber });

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
        return json({ error: "Conflit de numéro de table. Réessayez." }, 409);
      }
      throw error;
    }
  }

  return json({ error: "Route candidats introuvable." }, 404);
}
