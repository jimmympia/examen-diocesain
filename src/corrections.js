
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
  const id = Number(value);
  return Number.isInteger(id) && id > 0;
}

function validScore(value) {
  const score = Number(value);

  return Number.isFinite(score) &&
    score >= 0 &&
    score <= 20 &&
    Math.round(score * 100) === score * 100;
}

function getIp(request) {
  return request.headers.get("CF-Connecting-IP") || "unknown";
}

async function readBody(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export async function handleCorrections(request, env, user) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  // =====================================================
  // DEMANDE DE CORRECTION PAR UN ENSEIGNANT
  // =====================================================

  if (
    user.role === "teacher" &&
    method === "POST" &&
    path === "/api/teacher/correction-requests"
  ) {
    const body = await readBody(request);

    if (
      !body ||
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

    const proposedScore = Number(body.proposedScore);
    const reason = body.reason.trim();

    const mark = await env.DB.prepare(`
      SELECT
        m.id,
        m.score,
        m.assignment_id,
        a.teacher_id,
        a.session_id,
        a.class_id,
        a.subject_id,
        s.is_active AS subject_active,
        u.is_active AS teacher_active
      FROM marks m
      JOIN assignments a ON a.id = m.assignment_id
      JOIN subjects s ON s.id = a.subject_id
      JOIN users u ON u.id = a.teacher_id
      WHERE m.id = ?
    `).bind(Number(body.markId)).first();

    if (!mark || mark.teacher_id !== user.id) {
      return json({
        error: "Note introuvable ou accès interdit."
      }, 404);
    }

    if (mark.teacher_active !== 1) {
      return json({
        error: "Votre compte enseignant est désactivé."
      }, 403);
    }

    if (mark.subject_active !== 1) {
      return json({
        error: "Cette matière est inactive."
      }, 403);
    }

    const oldScore = Number(mark.score);

    if (oldScore === proposedScore) {
      return json({
        error: "La nouvelle note est identique à l'ancienne."
      }, 400);
    }

    try {
      const result = await env.DB.batch([
        env.DB.prepare(`
          INSERT INTO mark_correction_requests
            (
              mark_id,
              requested_by,
              old_score,
              proposed_score,
              reason,
              status
            )
          SELECT ?, ?, ?, ?, ?, 'pending'
          WHERE EXISTS (
            SELECT 1
            FROM marks m
            JOIN assignments a ON a.id = m.assignment_id
            JOIN subjects s ON s.id = a.subject_id
            JOIN users u ON u.id = a.teacher_id
            WHERE m.id = ?
              AND m.score = ?
              AND a.teacher_id = ?
              AND s.is_active = 1
              AND u.is_active = 1
          )
        `).bind(
          mark.id,
          user.id,
          oldScore,
          proposedScore,
          reason,
          mark.id,
          oldScore,
          user.id
        ),

        env.DB.prepare(`
          INSERT INTO audit_logs
            (
              user_id,
              action,
              entity_type,
              entity_id,
              details,
              ip_address
            )
          SELECT ?, ?, ?, ?, ?, ?
          WHERE EXISTS (
            SELECT 1
            FROM mark_correction_requests
            WHERE id = last_insert_rowid()
              AND mark_id = ?
              AND requested_by = ?
              AND status = 'pending'
          )
        `).bind(
          user.id,
          "MARK_CORRECTION_REQUESTED",
          "mark",
          String(mark.id),
          JSON.stringify({
            oldScore,
            proposedScore,
            reason
          }),
          getIp(request),
          mark.id,
          user.id
        )
      ]);

      if (!result[0].meta.changes) {
        return json({
          error: "La demande n'a pas pu être enregistrée. Vérifiez que la note est toujours accessible."
        }, 409);
      }

      return json({
        success: true,
        message: "Demande de correction envoyée à l'administration.",
        requestId: result[0].meta.last_row_id
      }, 201);

    } catch (error) {
      const message = String(error?.message || "").toLowerCase();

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
        cr.old_score,
        cr.proposed_score,
        cr.reason,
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
      JOIN marks m ON m.id = cr.mark_id
      JOIN assignments a ON a.id = m.assignment_id
      JOIN academic_sessions ac ON ac.id = a.session_id
      JOIN exams e ON e.id = a.exam_id
      JOIN school_classes c ON c.id = a.class_id
      JOIN subjects s ON s.id = a.subject_id
      JOIN users teacher ON teacher.id = cr.requested_by
      JOIN candidates ca ON ca.id = m.candidate_id
      LEFT JOIN users reviewer ON reviewer.id = cr.reviewed_by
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
    const requestId = Number(reviewMatch[1]);
    const body = await readBody(request);

    if (
      !body ||
      !["approved", "rejected"].includes(body.decision)
    ) {
      return json({
        error: "Décision invalide."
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
        cr.old_score,
        cr.proposed_score,
        cr.reason,
        cr.status,
        m.score AS current_score,
        m.assignment_id,
        a.teacher_id,
        a.session_id,
        a.class_id,
        a.exam_id
      FROM mark_correction_requests cr
      JOIN marks m ON m.id = cr.mark_id
      JOIN assignments a ON a.id = m.assignment_id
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
    const now = new Date().toISOString();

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
          env.DB.prepare(`
            UPDATE marks
            SET score = ?,
                updated_at = ?
            WHERE id = ?
              AND score = ?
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

          env.DB.prepare(`
            UPDATE mark_correction_requests
            SET status = 'approved',
                reviewed_by = ?,
                reviewed_at = ?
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
            user.id,
            now,
            requestId,
            oldScore,
            newScore,
            newScore,
            now
          ),

          env.DB.prepare(`
            INSERT INTO audit_logs
              (
                user_id,
                action,
                entity_type,
                entity_id,
                details,
                ip_address
              )
            SELECT ?, ?, ?, ?, ?, ?
            WHERE EXISTS (
              SELECT 1
              FROM mark_correction_requests cr
              JOIN marks m ON m.id = cr.mark_id
              WHERE cr.id = ?
                AND cr.status = 'approved'
                AND cr.reviewed_by = ?
                AND cr.reviewed_at = ?
                AND m.score = ?
                AND m.updated_at = ?
            )
          `).bind(
            user.id,
            "MARK_CORRECTION_APPROVED",
            "mark",
            String(correction.mark_id),
            JSON.stringify({
              requestId,
              oldScore,
              newScore,
              teacherId: correction.teacher_id,
              requestReason: correction.reason
            }),
            getIp(request),
            requestId,
            user.id,
            now,
            newScore,
            now
          )
        ]);

        if (
          !result[0].meta.changes ||
          !result[1].meta.changes ||
          !result[2].meta.changes
        ) {
          return json({
            error: "La correction n'a pas pu être appliquée intégralement. Actualisez la page et vérifiez son état."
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
      const result = await env.DB.batch([
        env.DB.prepare(`
          UPDATE mark_correction_requests
          SET status = 'rejected',
              reviewed_by = ?,
              reviewed_at = ?
          WHERE id = ?
            AND status = 'pending'
            AND old_score = ?
            AND proposed_score = ?
        `).bind(
          user.id,
          now,
          requestId,
          oldScore,
          newScore
        ),

        env.DB.prepare(`
          INSERT INTO audit_logs
            (
              user_id,
              action,
              entity_type,
              entity_id,
              details,
              ip_address
            )
          SELECT ?, ?, ?, ?, ?, ?
          WHERE EXISTS (
            SELECT 1
            FROM mark_correction_requests
            WHERE id = ?
              AND status = 'rejected'
              AND reviewed_by = ?
              AND reviewed_at = ?
          )
        `).bind(
          user.id,
          "MARK_CORRECTION_REJECTED",
          "mark",
          String(correction.mark_id),
          JSON.stringify({
            requestId,
            oldScore,
            proposedScore: newScore,
            teacherId: correction.teacher_id,
            requestReason: correction.reason,
            rejectionReason
          }),
          getIp(request),
          requestId,
          user.id,
          now
        )
      ]);

      if (
        !result[0].meta.changes ||
        !result[1].meta.changes
      ) {
        return json({
          error: "La demande n'a pas été traitée intégralement. Actualisez la page et vérifiez son état."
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
