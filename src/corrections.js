import {
  calculateResults,
  getLatestPublication
} from "./results.js";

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

function validId(value) {
  return (
    (typeof value === "number" || typeof value === "string") &&
    /^\d+$/.test(String(value)) &&
    Number.isSafeInteger(Number(value)) &&
    Number(value) > 0
  );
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

function getIp(request) {
  return request.headers.get("CF-Connecting-IP") || "unavailable";
}

function nowISO() {
  return new Date().toISOString();
}

// Lecture JSON avec une limite stricte de 16 Ko.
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
      // Le lecteur peut déjà avoir été libéré.
    }
  }
}

export async function handleCorrections(request, env, user) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  const rawUserId = user.id ?? user.user_id;

  if (!validId(rawUserId)) {
    return json({
      error: "Session utilisateur invalide."
    }, 401);
  }

  const userId = Number(rawUserId);

  // =====================================================
  // DEMANDE DE CORRECTION PAR UN ENSEIGNANT OU ADMIN
  // =====================================================

  if (
    ["teacher", "admin"].includes(user.role) &&
    method === "POST" &&
    path === "/api/teacher/correction-requests"
  ) {
    const body = await readBody(request);

    if (!body) {
      return json({
        error: "Corps de requête invalide ou trop volumineux."
      }, 400);
    }

    if (
      !validId(body.markId) ||
      !validScore(body.proposedScore) ||
      typeof body.reason !== "string" ||
      body.reason.trim().length < 5 ||
      body.reason.trim().length > 500
    ) {
      return json({
        error: "Informations de correction invalides. Le motif doit contenir entre 5 et 500 caractères."
      }, 400);
    }

    const markId = Number(body.markId);
    const proposedScore = Number(body.proposedScore);
    const reason = body.reason.trim();
    const timestamp = nowISO();
    const requestIp = getIp(request);

    const mark = await env.DB.prepare(`
      SELECT
        m.id,
        m.score,
        m.is_locked,
        a.teacher_id,
        s.is_active AS session_active,
        sub.is_active AS subject_active,
        u.is_active AS teacher_active
      FROM marks m
      INNER JOIN assignments a
        ON a.id = m.assignment_id
      INNER JOIN academic_sessions s
        ON s.id = a.session_id
      INNER JOIN subjects sub
        ON sub.id = a.subject_id
      INNER JOIN users u
        ON u.id = a.teacher_id
      WHERE m.id = ?
    `).bind(markId).first();

    if (!mark || Number(mark.teacher_id) !== userId) {
      return json({
        error: "Note introuvable ou accès interdit."
      }, 404);
    }

    if (
      Number(mark.teacher_active) !== 1 ||
      Number(mark.session_active) !== 1 ||
      Number(mark.subject_active) !== 1
    ) {
      return json({
        error: "Votre compte, la session ou la matière n'est pas actif."
      }, 403);
    }

    if (Number(mark.is_locked) !== 1) {
      return json({
        error: "Cette note n'est pas verrouillée."
      }, 409);
    }

    const oldScore = Number(mark.score);

    if (oldScore === proposedScore) {
      return json({
        error: "La nouvelle note est identique à l'ancienne."
      }, 400);
    }

    try {
      const result = await env.DB.prepare(`
        INSERT INTO mark_correction_requests (
          mark_id,
          requested_by,
          old_score,
          proposed_score,
          reason,
          status,
          created_at,
          request_ip_address
        )
        SELECT
          ?,
          ?,
          m.score,
          ?,
          ?,
          'pending',
          ?,
          ?
        FROM marks m
        INNER JOIN assignments a
          ON a.id = m.assignment_id
        INNER JOIN academic_sessions s
          ON s.id = a.session_id
        INNER JOIN subjects sub
          ON sub.id = a.subject_id
        INNER JOIN users u
          ON u.id = a.teacher_id
        WHERE m.id = ?
          AND m.score = ?
          AND m.is_locked = 1
          AND a.teacher_id = ?
          AND s.is_active = 1
          AND sub.is_active = 1
          AND u.role IN ('teacher', 'admin')
          AND u.is_active = 1
        RETURNING id
      `).bind(
        markId,
        userId,
        proposedScore,
        reason,
        timestamp,
        requestIp,
        markId,
        oldScore,
        userId
      ).first();

      if (!result) {
        return json({
          error: "La note a changé ou les conditions de demande ne sont plus réunies."
        }, 409);
      }

      return json({
        success: true,
        message: "Demande de correction envoyée à l'administration.",
        requestId: result.id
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
          error: "Une demande de correction est déjà en attente pour cette note."
        }, 409);
      }

      return json({
        error: "Impossible d'enregistrer la demande de correction."
      }, 500);
    }
  }

  // =====================================================
  // LISTE DES DEMANDES PERSONNELLES
  // =====================================================

  if (
    ["teacher", "admin"].includes(user.role) &&
    method === "GET" &&
    path === "/api/teacher/correction-requests"
  ) {
    const status = url.searchParams.get("status");

    if (
      status &&
      !["pending", "approved", "rejected"].includes(status)
    ) {
      return json({
        error: "Statut invalide."
      }, 400);
    }

    let query = `
      SELECT
        cr.id,
        cr.mark_id,
        cr.old_score,
        cr.proposed_score,
        cr.reason,
        cr.rejection_reason,
        cr.status,
        cr.created_at,
        cr.reviewed_at,
        reviewer.full_name AS reviewer_name,
        ac.name AS session_name,
        e.name AS exam_name,
        c.name AS class_name,
        s.name AS subject_name,
        ca.table_number
      FROM mark_correction_requests cr
      INNER JOIN marks m
        ON m.id = cr.mark_id
      INNER JOIN assignments a
        ON a.id = m.assignment_id
      INNER JOIN academic_sessions ac
        ON ac.id = a.session_id
      INNER JOIN exams e
        ON e.id = a.exam_id
      INNER JOIN school_classes c
        ON c.id = a.class_id
      INNER JOIN subjects s
        ON s.id = a.subject_id
      INNER JOIN candidates ca
        ON ca.id = m.candidate_id
      LEFT JOIN users reviewer
        ON reviewer.id = cr.reviewed_by
      WHERE cr.requested_by = ?
    `;

    const bindings = [userId];

    if (status) {
      query += " AND cr.status = ?";
      bindings.push(status);
    }

    query += " ORDER BY cr.created_at DESC, cr.id DESC";

    const result = await env.DB.prepare(query)
      .bind(...bindings)
      .all();

    return json({
      requests: result.results || []
    });
  }

  // =====================================================
  // LISTE DES DEMANDES POUR L'ADMINISTRATEUR
  // =====================================================

  if (
    user.role === "admin" &&
    method === "GET" &&
    path === "/api/admin/correction-requests"
  ) {
    const status = url.searchParams.get("status");

    if (
      status &&
      !["pending", "approved", "rejected"].includes(status)
    ) {
      return json({
        error: "Statut invalide."
      }, 400);
    }

    let query = `
      SELECT
        cr.id,
        cr.mark_id,
        cr.requested_by,
        cr.old_score,
        cr.proposed_score,
        cr.reason,
        cr.rejection_reason,
        cr.status,
        cr.created_at,
        cr.reviewed_at,
        cr.reviewed_by,
        a.session_id,
        ac.name AS session_name,
        e.name AS exam_name,
        c.name AS class_name,
        s.name AS subject_name,
        teacher.full_name AS teacher_name,
        reviewer.full_name AS reviewer_name,
        ca.table_number
      FROM mark_correction_requests cr
      INNER JOIN marks m
        ON m.id = cr.mark_id
      INNER JOIN assignments a
        ON a.id = m.assignment_id
      INNER JOIN academic_sessions ac
        ON ac.id = a.session_id
      INNER JOIN exams e
        ON e.id = a.exam_id
      INNER JOIN school_classes c
        ON c.id = a.class_id
      INNER JOIN subjects s
        ON s.id = a.subject_id
      INNER JOIN users teacher
        ON teacher.id = cr.requested_by
      INNER JOIN candidates ca
        ON ca.id = m.candidate_id
      LEFT JOIN users reviewer
        ON reviewer.id = cr.reviewed_by
    `;

    const bindings = [];

    if (status) {
      query += " WHERE cr.status = ?";
      bindings.push(status);
    }

    query += " ORDER BY cr.created_at DESC, cr.id DESC";

    const result = await env.DB.prepare(query)
      .bind(...bindings)
      .all();

    return json({
      requests: result.results || []
    });
  }

  // =====================================================
  // APPROBATION OU REJET PAR L'ADMINISTRATEUR
  // =====================================================

  const reviewMatch = path.match(
    /^\/api\/admin\/correction-requests\/(\d+)\/review$/
  );

  if (
    user.role === "admin" &&
    method === "POST" &&
    reviewMatch
  ) {
    const requestIdRaw = reviewMatch[1];

    if (!validId(requestIdRaw)) {
      return json({
        error: "Identifiant de demande invalide."
      }, 400);
    }

    const requestId = Number(requestIdRaw);
    const body = await readBody(request);

    if (
      !body ||
      !["approved", "rejected"].includes(body.decision)
    ) {
      return json({
        error: "Demande ou décision invalide."
      }, 400);
    }

    if (
      body.decision === "rejected" &&
      (
        typeof body.reason !== "string" ||
        body.reason.trim().length < 5 ||
        body.reason.trim().length > 500
      )
    ) {
      return json({
        error: "Le motif du rejet doit comporter entre 5 et 500 caractères."
      }, 400);
    }

    const correction = await env.DB.prepare(`
  SELECT
    cr.id,
    cr.mark_id,
    cr.requested_by,
    cr.old_score,
    cr.proposed_score,
    cr.reason,
    cr.status,
    m.score AS current_score,
    a.session_id,
    a.exam_id,
    a.class_id,
    ac.is_active AS session_active
  FROM mark_correction_requests cr
  INNER JOIN marks m
    ON m.id = cr.mark_id
  INNER JOIN assignments a
    ON a.id = m.assignment_id
  INNER JOIN academic_sessions ac
    ON ac.id = a.session_id
  WHERE cr.id = ?
`).bind(requestId).first();

    if (!correction) {
      return json({
        error: "Demande introuvable."
      }, 404);
    }

    if (correction.status !== "pending") {
      return json({
        error: "Cette demande a déjà été traitée."
      }, 409);
    }

    const oldScore = Number(correction.old_score);
    const newScore = Number(correction.proposed_score);
    const currentScore = Number(correction.current_score);
    const now = nowISO();
    const reviewIp = getIp(request);

    if (
      !validScore(oldScore) ||
      !validScore(newScore) ||
      currentScore !== oldScore ||
      oldScore === newScore
    ) {
      return json({
        error: "La note a changé depuis la demande. Une vérification administrative est nécessaire."
      }, 409);
    }

    // -----------------------------------------------------
    // APPROBATION
    // -----------------------------------------------------

    
if (body.decision === "approved") {
  try {
    const result = await env.DB.batch([

      // 1. Créer l'autorisation temporaire.
      env.DB.prepare(`
        INSERT INTO mark_correction_authorizations (
          request_id,
          mark_id,
          reviewer_id,
          old_score,
          new_score
        )
        VALUES (?, ?, ?, ?, ?)
      `).bind(
        requestId,
        correction.mark_id,
        userId,
        oldScore,
        newScore
      ),

      // 2. Modifier la note.
      env.DB.prepare(`
        UPDATE marks
        SET score = ?,
            updated_at = ?
        WHERE id = ?
          AND score = ?
          AND is_locked = 1
          AND EXISTS (
            SELECT 1
            FROM mark_correction_requests cr
            WHERE cr.id = ?
              AND cr.mark_id = marks.id
              AND cr.status = 'pending'
              AND cr.old_score = marks.score
              AND cr.proposed_score = ?
          )
      `).bind(
        newScore,
        now,
        correction.mark_id,
        oldScore,
        requestId,
        newScore
      ),

      // 3. Approuver officiellement la demande.
      env.DB.prepare(`
        UPDATE mark_correction_requests
        SET status = 'approved',
            reviewed_by = ?,
            reviewed_at = ?,
            review_ip_address = ?
        WHERE id = ?
          AND status = 'pending'
          AND old_score = ?
          AND proposed_score = ?
          AND EXISTS (
            SELECT 1
            FROM marks m
            WHERE m.id = mark_correction_requests.mark_id
              AND m.score = ?
              AND m.updated_at = ?
          )
      `).bind(
        userId,
        now,
        reviewIp,
        requestId,
        oldScore,
        newScore,
        newScore,
        now
      ),

      // 4. Supprimer l'autorisation temporaire.
      env.DB.prepare(`
        DELETE FROM mark_correction_authorizations
        WHERE request_id = ?
          AND mark_id = ?
      `).bind(
        requestId,
        correction.mark_id
      )

    ]);

    const authorizationCreated = Number(
      result[0]?.meta?.changes || 0
    );

    const markUpdated = Number(
      result[1]?.meta?.changes || 0
    );

    const requestUpdated = Number(
      result[2]?.meta?.changes || 0
    );

    const authorizationDeleted = Number(
      result[3]?.meta?.changes || 0
    );

    if (
      authorizationCreated !== 1 ||
      markUpdated !== 1 ||
      requestUpdated !== 1 ||
      authorizationDeleted !== 1
    ) {
      return json({
        error: "La correction n'a pas pu être confirmée. Vérifiez l'état de la demande avant toute nouvelle tentative."
      }, 409);
    }

  } catch (error) {
    return json({
      error: "Impossible d'appliquer la correction."
    }, 500);
  }

  return json({
    success: true,
    message: "Correction approuvée. La note a été mise à jour."
  });
}


    // -----------------------------------------------------
    // REJET
    // -----------------------------------------------------

    const rejectionReason = body.reason.trim();

    try {
      const result = await env.DB.prepare(`
        UPDATE mark_correction_requests
        SET status = 'rejected',
            reviewed_by = ?,
            reviewed_at = ?,
            rejection_reason = ?,
            review_ip_address = ?
        WHERE id = ?
          AND status = 'pending'
          AND old_score = ?
          AND proposed_score = ?
          AND EXISTS (
            SELECT 1
            FROM marks m
            WHERE m.id = mark_correction_requests.mark_id
              AND m.score = ?
          )
      `).bind(
        userId,
        now,
        rejectionReason,
        reviewIp,
        requestId,
        oldScore,
        newScore,
        oldScore
      ).run();

      const requestUpdated = Number(
        result.meta?.changes || 0
      );

      if (requestUpdated !== 1) {
        return json({
          error: "La demande n'a pas pu être rejetée. Vérifiez son état."
        }, 409);
      }

    } catch (error) {
      return json({
        error: "Impossible d'enregistrer le rejet."
      }, 500);
    }

    return json({
      success: true,
      message: "Demande de correction rejetée."
    });
  }

  return null;
}
