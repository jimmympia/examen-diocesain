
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
    user.id,
    action,
    entityType,
    String(entityId),
    JSON.stringify(details)
  ).run();
}

function validId(value) {
  return Number.isInteger(Number(value)) && Number(value) > 0;
}

function validScore(value) {
  const score = Number(value);
  return Number.isFinite(score) &&
    score >= 0 &&
    score <= 20 &&
    Math.round(score * 100) === score * 100;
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

  // DEMANDE DE CORRECTION PAR UN ENSEIGNANT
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
      body.reason.trim().length < 5
    ) {
      return json({ error: "Informations de correction invalides." }, 400);
    }

    const mark = await env.DB.prepare(`
      SELECT
        m.id,
        m.score,
        m.assignment_id,
        a.teacher_id,
        a.session_id,
        a.class_id,
        a.subject_id,
        s.is_active AS subject_active
      FROM marks m
      JOIN assignments a ON a.id = m.assignment_id
      JOIN subjects s ON s.id = a.subject_id
      WHERE m.id = ?
    `).bind(Number(body.markId)).first();

    if (!mark || mark.teacher_id !== user.id) {
      return json({ error: "Note introuvable ou accès interdit." }, 404);
    }

    if (mark.subject_active !== 1) {
      return json({ error: "Cette matière est inactive." }, 403);
    }

    if (Number(mark.score) === Number(body.proposedScore)) {
      return json({ error: "La nouvelle note est identique à l'ancienne." }, 400);
    }

    const pending = await env.DB.prepare(`
      SELECT id
      FROM mark_correction_requests
      WHERE mark_id = ? AND status = 'pending'
    `).bind(mark.id).first();

    if (pending) {
      return json({
        error: "Une demande de correction est déjà en attente pour cette note."
      }, 409);
    }

    const result = await env.DB.prepare(`
      INSERT INTO mark_correction_requests
        (mark_id, requested_by, proposed_score, reason, status)
      VALUES (?, ?, ?, ?, 'pending')
    `).bind(
      mark.id,
      user.id,
      Number(body.proposedScore),
      body.reason.trim()
    ).run();

    await audit(
      env,
      user,
      "MARK_CORRECTION_REQUESTED",
      "mark",
      mark.id,
      {
        oldScore: mark.score,
        proposedScore: Number(body.proposedScore),
        reason: body.reason.trim()
      }
    );

    return json({
      success: true,
      message: "Demande de correction envoyée à l'administration.",
      requestId: result.meta.last_row_id
    }, 201);
  }

  // LISTE DES DEMANDES POUR L'ADMINISTRATEUR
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
      return json({ error: "Statut invalide." }, 400);
    }

    let query = `
      SELECT
        cr.id,
        cr.mark_id,
        cr.proposed_score,
        cr.reason,
        cr.status,
        cr.created_at,
        cr.reviewed_at,
        cr.reviewed_by,
        m.score AS old_score,
        a.session_id,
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

    query += " ORDER BY cr.created_at DESC";

    const result = await env.DB.prepare(query)
      .bind(...bindings)
      .all();

    return json({
      requests: result.results || []
    });
  }

  // APPROBATION OU REJET PAR L'ADMINISTRATEUR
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
      return json({ error: "Décision invalide." }, 400);
    }

    if (
      body.decision === "rejected" &&
      (typeof body.reason !== "string" || body.reason.trim().length < 5)
    ) {
      return json({
        error: "Le motif du rejet doit comporter au moins 5 caractères."
      }, 400);
    }

    const correction = await env.DB.prepare(`
      SELECT
        cr.id,
        cr.mark_id,
        cr.proposed_score,
        cr.reason,
        cr.status,
        m.score AS old_score,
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
      return json({ error: "Demande introuvable." }, 404);
    }

    if (correction.status !== "pending") {
      return json({
        error: "Cette demande a déjà été traitée."
      }, 409);
    }

    const now = new Date().toISOString();

    if (body.decision === "approved") {
      const result = await env.DB.batch([
        env.DB.prepare(`
          UPDATE marks
          SET score = ?, updated_at = ?
          WHERE id = ?
            AND score = ?
        `).bind(
          correction.proposed_score,
          now,
          correction.mark_id,
          correction.old_score
        ),

        env.DB.prepare(`
          UPDATE mark_correction_requests
          SET status = 'approved',
              reviewed_by = ?,
              reviewed_at = ?
          WHERE id = ? AND status = 'pending'
        `).bind(user.id, now, requestId),

        env.DB.prepare(`
          INSERT INTO audit_logs
            (user_id, action, entity_type, entity_id, details)
          VALUES (?, ?, ?, ?, ?)
        `).bind(
          user.id,
          "MARK_CORRECTION_APPROVED",
          "mark",
          String(correction.mark_id),
          JSON.stringify({
            requestId,
            oldScore: correction.old_score,
            newScore: correction.proposed_score,
            teacherId: correction.teacher_id,
            reason: correction.reason
          })
        )
      ]);

      if (
        !result[0].meta.changes ||
        !result[1].meta.changes
      ) {
        return json({
          error: "La note ou la demande a été modifiée entre-temps. Actualisez la page."
        }, 409);
      }
    } else {
      await env.DB.batch([
        env.DB.prepare(`
          UPDATE mark_correction_requests
          SET status = 'rejected',
              reviewed_by = ?,
              reviewed_at = ?
          WHERE id = ? AND status = 'pending'
        `).bind(user.id, now, requestId),

        env.DB.prepare(`
          INSERT INTO audit_logs
            (user_id, action, entity_type, entity_id, details)
          VALUES (?, ?, ?, ?, ?)
        `).bind(
          user.id,
          "MARK_CORRECTION_REJECTED",
          "mark",
          String(correction.mark_id),
          JSON.stringify({
            requestId,
            oldScore: correction.old_score,
            proposedScore: correction.proposed_score,
            teacherId: correction.teacher_id,
            requestReason: correction.reason,
            rejectionReason: body.reason.trim()
          })
        )
      ]);
    }

    return json({
      success: true,
      message: body.decision === "approved"
        ? "Correction approuvée. La note a été mise à jour."
        : "Demande de correction rejetée."
    });
  }

  return null;
}
