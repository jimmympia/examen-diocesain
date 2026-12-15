
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

function getIp(request) {
  return request.headers.get("CF-Connecting-IP") || "unavailable";
}

async function readBody(request) {
  try {
    const body = await request.json();

    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body)
    ) {
      return null;
    }

    return body;
  } catch {
    return null;
  }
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

export async function handleSessions(request, env, user) {
  if (user.role !== "admin") {
    return json({ error: "Accès interdit." }, 403);
  }

  const userId = Number(user.id ?? user.user_id);

  if (!validId(userId)) {
    return json({ error: "Utilisateur invalide." }, 401);
  }

  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  // =====================================================
  // 1. CONSULTER LES SESSIONS
  // =====================================================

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

  // =====================================================
  // 2. CRÉER UNE SESSION
  // =====================================================

  if (method === "POST" && path === "/api/admin/sessions") {
    const body = await readBody(request);

    if (!body) {
      return json({
        error: "Corps de requête invalide."
      }, 400);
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

    try {
      const result = await env.DB.batch([
        env.DB.prepare(`
          INSERT INTO academic_sessions (
            name,
            is_active
          )
          VALUES (?, 0)
        `).bind(name),

        env.DB.prepare(`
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
            'ACADEMIC_SESSION_CREATED',
            'academic_session',
            id,
            ?,
            ?
          FROM academic_sessions
          WHERE name = ?
        `).bind(
          userId,
          JSON.stringify({ name }),
          getIp(request),
          name
        )
      ]);

      if (
        Number(result[0]?.meta?.changes || 0) !== 1 ||
        Number(result[1]?.meta?.changes || 0) !== 1
      ) {
        return json({
          error: "La création de la session n'a pas pu être confirmée."
        }, 500);
      }

      return json({
        success: true,
        message: "Session académique créée.",
        sessionId: result[0].meta.last_row_id
      }, 201);

    } catch (error) {
      const message = String(error?.message || "").toLowerCase();

      if (
        message.includes("unique") ||
        message.includes("constraint")
      ) {
        return json({
          error: "Cette session académique existe déjà."
        }, 409);
      }

      return json({
        error: "Impossible de créer cette session."
      }, 500);
    }
  }


  // =====================================================
  // 3. ACTIVER UNE SESSION
  // =====================================================

  const activateMatch = path.match(
    /^\/api\/admin\/sessions\/(\d+)\/activate$/
  );

  if (method === "POST" && activateMatch) {
    const numericSessionId = validId(activateMatch[1])
      ? Number(activateMatch[1])
      : null;

    if (!numericSessionId) {
      return json({
        error: "Identifiant de session invalide."
      }, 400);
    }

    const session = await env.DB.prepare(`
      SELECT
        id,
        name,
        is_active
      FROM academic_sessions
      WHERE id = ?
    `).bind(numericSessionId).first();

    if (!session) {
      return json({
        error: "Session introuvable."
      }, 404);
    }

    if (Number(session.is_active) === 1) {
      return json({
        success: true,
        message: "Cette session est déjà active."
      });
    }

    try {
      const result = await env.DB.batch([
        // 1. Ne désactiver l'ancienne session que si
        // la session demandée existe et est encore inactive.
        env.DB.prepare(`
          UPDATE academic_sessions
          SET is_active = 0
          WHERE is_active = 1
            AND EXISTS (
              SELECT 1
              FROM academic_sessions
              WHERE id = ?
                AND is_active = 0
            )
        `).bind(numericSessionId),

        // 2. Activer la session demandée.
        env.DB.prepare(`
          UPDATE academic_sessions
          SET is_active = 1
          WHERE id = ?
            AND is_active = 0
        `).bind(numericSessionId),

        // 3. Enregistrer l'activation dans le journal.
        env.DB.prepare(`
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
            'ACADEMIC_SESSION_ACTIVATED',
            'academic_session',
            id,
            ?,
            ?
          FROM academic_sessions
          WHERE id = ?
            AND is_active = 1
        `).bind(
          userId,
          JSON.stringify({
            activated: session.name
          }),
          getIp(request),
          numericSessionId
        )
      ]);

      if (
        !result ||
        result.length !== 3 ||
        Number(result[2]?.meta?.changes || 0) !== 1
      ) {
        return json({
          error: "L'activation et son journal n'ont pas pu être confirmés."
        }, 409);
      }

      // Vérification de l'état réellement enregistré.
      const activatedSession = await env.DB.prepare(`
        SELECT id, is_active
        FROM academic_sessions
        WHERE id = ?
      `).bind(numericSessionId).first();

      if (
        !activatedSession ||
        Number(activatedSession.is_active) !== 1
      ) {
        return json({
          error: "La session n'a pas pu être activée. Actualisez la liste."
        }, 409);
      }

    } catch (error) {
      const message = String(error?.message || "").toLowerCase();

      if (
        message.includes("unique") ||
        message.includes("constraint")
      ) {
        return json({
          error: "Une activation concurrente ou une contrainte de base de données a empêché cette opération."
        }, 409);
      }

      return json({
        error: "Impossible d'activer cette session."
      }, 500);
    }

    return json({
      success: true,
      message: `La session ${session.name} est maintenant active.`
    });
  }



  return null;
}
