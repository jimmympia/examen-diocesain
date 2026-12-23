
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

const MAX_JSON_BODY_SIZE = 16 * 1024;

function getIp(request) {
  return request.headers.get("CF-Connecting-IP") || "unavailable";
}

async function readBody(request) {
  const contentLength = Number(
    request.headers.get("Content-Length") || 0
  );

  if (
    Number.isFinite(contentLength) &&
    contentLength > MAX_JSON_BODY_SIZE
  ) {
    return null;
  }

  if (!request.body) {
    return null;
  }

  const reader = request.body.getReader();
  const chunks = [];
  let totalSize = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      totalSize += value.byteLength;

      if (totalSize > MAX_JSON_BODY_SIZE) {
        await reader.cancel();
        return null;
      }

      chunks.push(value);
    }

    const combined = new Uint8Array(totalSize);
    let offset = 0;

    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }

    const text = new TextDecoder("utf-8", {
      fatal: true
    }).decode(combined);

    const body = JSON.parse(text);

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
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Le lecteur peut déjà être libéré.
    }
  }
}

function validId(value) {
  return (
    (typeof value === "number" || typeof value === "string") &&
    /^\d+$/.test(String(value)) &&
    Number.isSafeInteger(Number(value)) &&
    Number(value) > 0
  );
}

export async function handleSessions(request, env, user) {
  if (user.role !== "admin") {
    return json({
      error: "Accès interdit."
    }, 403);
  }

  const rawUserId = user.id ?? user.user_id;

  if (!validId(rawUserId)) {
    return json({
      error: "Utilisateur invalide."
    }, 401);
  }

  const userId = Number(rawUserId);

  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  // =====================================================
  // 1. CONSULTER LES SESSIONS
  // =====================================================

  if (
    method === "GET" &&
    path === "/api/admin/sessions"
  ) {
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

  if (
    method === "POST" &&
    path === "/api/admin/sessions"
  ) {
    const body = await readBody(request);

    if (!body) {
      return json({
        error: "Corps de requête invalide ou trop volumineux."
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
        !result ||
        result.length !== 2 ||
        Number(result[0]?.meta?.changes || 0) !== 1 ||
        Number(result[1]?.meta?.changes || 0) !== 1
      ) {
        return json({
          error: "La création de la session n'a pas pu être confirmée."
        }, 500);
      }

      const sessionId = Number(
        result[0]?.meta?.last_row_id
      );

      if (
        !Number.isSafeInteger(sessionId) ||
        sessionId <= 0
      ) {
        return json({
          error: "La session a été créée, mais son identifiant n'a pas pu être confirmé."
        }, 500);
      }

      return json({
        success: true,
        message: "Session académique créée.",
        sessionId
      }, 201);

    } catch (error) {
      const message = String(
        error?.message || ""
      ).toLowerCase();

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

  if (
    method === "POST" &&
    activateMatch
  ) {
    const rawSessionId = activateMatch[1];

    if (!validId(rawSessionId)) {
      return json({
        error: "Identifiant de session invalide."
      }, 400);
    }

    const sessionId = Number(rawSessionId);

    const session = await env.DB.prepare(`
      SELECT
        id,
        name,
        is_active
      FROM academic_sessions
      WHERE id = ?
    `).bind(sessionId).first();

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

    // Le batch D1 exécute les opérations ensemble.
    // Si une opération échoue, le lot est annulé.

    try {
      const result = await env.DB.batch([

        // 1. Désactiver l'ancienne session active.
        env.DB.prepare(`
          UPDATE academic_sessions
          SET is_active = 0
          WHERE is_active = 1
            AND id != ?
        `).bind(sessionId),

        // 2. Activer la session demandée.
        env.DB.prepare(`
          UPDATE academic_sessions
          SET is_active = 1
          WHERE id = ?
            AND is_active = 0
        `).bind(sessionId),

        // 3. Enregistrer l'opération dans le journal.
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
          sessionId
        )
      ]);

      if (
        !result ||
        result.length !== 3 ||
        Number(result[1]?.meta?.changes || 0) !== 1 ||
        Number(result[2]?.meta?.changes || 0) !== 1
      ) {
        return json({
          error: "L'activation et son journal n'ont pas pu être confirmés."
        }, 409);
      }

      // 4. Vérification finale de la session activée.
      const activatedSession = await env.DB.prepare(`
        SELECT
          id,
          name,
          is_active
        FROM academic_sessions
        WHERE id = ?
      `).bind(sessionId).first();

      if (
        !activatedSession ||
        Number(activatedSession.is_active) !== 1
      ) {
        return json({
          error: "La session n'a pas pu être activée. Actualisez la liste."
        }, 409);
      }

    } catch (error) {
      const message = String(
        error?.message || ""
      ).toLowerCase();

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
