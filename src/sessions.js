
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

async function audit(env, user, action, entityId, details) {
  await env.DB.prepare(`
    INSERT INTO audit_logs
      (user_id, action, entity_type, entity_id, details)
    VALUES (?, ?, 'academic_session', ?, ?)
  `).bind(
    user.id,
    action,
    String(entityId),
    JSON.stringify(details)
  ).run();
}

export async function handleSessions(request, env, user) {
  if (user.role !== "admin") {
    return json({ error: "Accès interdit." }, 403);
  }

  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  // CONSULTER LES SESSIONS
  if (method === "GET" && path === "/api/admin/sessions") {
    const result = await env.DB.prepare(`
      SELECT
        id,
        name,
        is_active,
        created_at
      FROM academic_sessions
      ORDER BY name DESC
    `).all();

    return json({
      sessions: result.results || []
    });
  }

  // CRÉER UNE SESSION
  if (method === "POST" && path === "/api/admin/sessions") {
    let body;

    try {
      body = await request.json();
    } catch {
      return json({ error: "Corps de requête invalide." }, 400);
    }

    const name = typeof body.name === "string"
      ? body.name.trim()
      : "";

    const match = name.match(/^(\d{4})-(\d{4})$/);

    if (
      !match ||
      Number(match[2]) !== Number(match[1]) + 1
    ) {
      return json({
        error: "Format invalide. Exemple attendu : 2027-2028."
      }, 400);
    }

    const existing = await env.DB.prepare(`
      SELECT id
      FROM academic_sessions
      WHERE name = ?
    `).bind(name).first();

    if (existing) {
      return json({
        error: "Cette session académique existe déjà."
      }, 409);
    }

    const result = await env.DB.prepare(`
      INSERT INTO academic_sessions (name, is_active)
      VALUES (?, 0)
    `).bind(name).run();

    const sessionId = result.meta.last_row_id;

    await audit(
      env,
      user,
      "ACADEMIC_SESSION_CREATED",
      sessionId,
      { name }
    );

    return json({
      success: true,
      message: "Session académique créée.",
      sessionId
    }, 201);
  }

  // ACTIVER UNE SESSION
  const activateMatch = path.match(
    /^\/api\/admin\/sessions\/(\d+)\/activate$/
  );

  if (method === "POST" && activateMatch) {
    const sessionId = Number(activateMatch[1]);

    const session = await env.DB.prepare(`
      SELECT id, name, is_active
      FROM academic_sessions
      WHERE id = ?
    `).bind(sessionId).first();

    if (!session) {
      return json({ error: "Session introuvable." }, 404);
    }

    if (session.is_active === 1) {
      return json({
        success: true,
        message: "Cette session est déjà active."
      });
    }

    const previous = await env.DB.prepare(`
      SELECT id, name
      FROM academic_sessions
      WHERE is_active = 1
    `).first();

    try {
      await env.DB.batch([
        env.DB.prepare(`
          UPDATE academic_sessions
          SET is_active = 0
          WHERE is_active = 1
        `),

        env.DB.prepare(`
          UPDATE academic_sessions
          SET is_active = 1
          WHERE id = ?
        `).bind(sessionId),

        env.DB.prepare(`
          INSERT INTO audit_logs
            (user_id, action, entity_type, entity_id, details)
          VALUES (?, ?, 'academic_session', ?, ?)
        `).bind(
          user.id,
          "ACADEMIC_SESSION_ACTIVATED",
          String(sessionId),
          JSON.stringify({
            activated: session.name,
            previous: previous || null
          })
        )
      ]);
    } catch {
      return json({
        error: "Impossible d'activer cette session. Vérifiez la base de données."
      }, 500);
    }

    return json({
      success: true,
      message: `La session ${session.name} est maintenant active.`
    });
  }

  return null;
}
