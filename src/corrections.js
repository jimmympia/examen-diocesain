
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
  return Number.isSafeInteger(Number(value)) && Number(value) > 0;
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
  return request.headers.get("CF-Connecting-IP") || "unknown";
}

function nowISO() {
  return new Date().toISOString();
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
  const userId = Number(user.id ?? user.user_id);

  if (
    !Number.isSafeInteger(userId) ||
    userId <= 0
  ) {
    return json({ error: "Session utilisateur invalide." }, 401);
  }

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

    const markId = Number(body.markId);
    const proposedScore = Number(body.proposedScore);
    const reason = body.reason.trim();
    const timestamp = nowISO();

    // Vérifier la note, son enseignant, la matière,
    // la session active et le verrouillage de la note.
    const mark = await env.DB.prepare(`
      SELECT
        m.id,
        m.score,
        m.assignment_id,
        m.is_locked,
        a.teacher_id,
        a.session_id,
        a.class_id,
        a.subject_id,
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
        error: "Cette note n'est pas verrouillée et ne nécessite pas de demande de correction."
      }, 409);
    }

    const oldScore = Number(mark.score);

    if (oldScore === proposedScore) {
      return json({
        error: "La nouvelle note est identique à l'ancienne."
      }, 400);
    }

    try {
      const result = await env.DB.batch([
        // Création de la demande avec conservation
        // de l'ancienne note.
        env.DB.prepare(`
          INSERT INTO mark_correction_requests (
            mark_id,
            requested_by,
            old_score,
            proposed_score,
            reason,
            status,
            created_at
          )
          SELECT
            ?,
            ?,
            ?,
            ?,
            ?,
            'pending',
            ?
          WHERE EXISTS (
            SELECT 1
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
              AND u.is_active = 1
          )
        `).bind(
          markId,
          userId,
          oldScore,
          proposedScore,
          reason,
          timestamp,
          markId,
          oldScore,
          userId
        ),

        // Audit lié à la demande précise créée.
        env.DB.prepare(`
          INSERT INTO audit_logs (
            user_id,
            action,
            entity_type,
            entity_id,
            details,
            ip_address,
            created_at
          )
          SELECT
            ?,
            'MARK_CORRECTION_REQUESTED',
            'correction_request',
            cr.id,
            json_object(
              'mark_id', cr.mark_id,
              'old_score', cr.old_score,
              'proposed_score', cr.proposed_score,
              'reason', cr.reason
            ),
            ?,
            ?
          FROM mark_correction_requests cr
          WHERE cr.mark_id = ?
            AND cr.requested_by = ?
            AND cr.status = 'pending'
            AND cr.created_at = ?
            AND cr.old_score = ?
            AND cr.proposed_score = ?
        `).bind(
          userId,
          getIp(request),
          timestamp,
          markId,
          userId,
          timestamp,
          oldScore,
          proposedScore
        )
      ]);

      const inserted = Number(result[0]?.meta?.changes || 0);
      const audited = Number(result[1]?.meta?.changes || 0);

      if (inserted !== 1 || audited !== 1) {
        return json({
          error: "La demande n'a pas pu être enregistrée intégralement. Vérifiez son état avant de recommencer."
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
    const requestId = Number(reviewMatch[1]);
    const body = await readBody(request);

    if (
      !validId(requestId) ||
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
      INNER JOIN marks m
        ON m.id = cr.mark_id
      INNER JOIN assignments a
        ON a.id = m.assignment_id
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
          // La migration 0008 autorise cette modification
          // uniquement si une demande correspondante est pending.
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

          // La migration 0007 vérifie que la note a bien
          // été modifiée avant le passage à approved.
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
            userId,
            now,
            requestId,
            oldScore,
            newScore,
            newScore,
            now
          ),

          // Audit de l'approbation.
          env.DB.prepare(`
            INSERT INTO audit_logs (
              user_id,
              action,
              entity_type,
              entity_id,
              details,
              ip_address,
              created_at
            )
            SELECT
              ?,
              'MARK_CORRECTION_APPROVED',
              'mark',
              ?,
              json_object(
                'request_id', cr.id,
                'old_score', cr.old_score,
                'new_score', cr.proposed_score,
                'teacher_id', a.teacher_id,
                'request_reason', cr.reason
              ),
              ?,
              ?
            FROM mark_correction_requests cr
            INNER JOIN marks m
              ON m.id = cr.mark_id
            INNER JOIN assignments a
              ON a.id = m.assignment_id
            WHERE cr.id = ?
              AND cr.status = 'approved'
              AND cr.reviewed_by = ?
              AND cr.reviewed_at = ?
              AND m.score = ?
              AND m.updated_at = ?
          `).bind(
            userId,
            correction.mark_id,
            getIp(request),
            now,
            requestId,
            userId,
            now,
            newScore,
            now
          )
        ]);

        const markUpdated = Number(result[0]?.meta?.changes || 0);
        const requestUpdated = Number(result[1]?.meta?.changes || 0);
        const audited = Number(result[2]?.meta?.changes || 0);

        if (
          markUpdated !== 1 ||
          requestUpdated !== 1 ||
          audited !== 1
        ) {
          return json({
            error: "La correction n'a pas pu être confirmée intégralement. Vérifiez l'état de la demande avant toute nouvelle tentative."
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
            AND EXISTS (
              SELECT 1
              FROM marks m
              WHERE m.id = mark_correction_requests.mark_id
                AND m.score = ?
            )
        `).bind(
          userId,
          now,
          requestId,
          oldScore,
          newScore,
          oldScore
        ),

        env.DB.prepare(`
          INSERT INTO audit_logs (
            user_id,
            action,
            entity_type,
            entity_id,
            details,
            ip_address,
            created_at
          )
          SELECT
            ?,
            'MARK_CORRECTION_REJECTED',
            'mark',
            ?,
            json_object(
              'request_id', cr.id,
              'old_score', cr.old_score,
              'proposed_score', cr.proposed_score,
              'teacher_id', a.teacher_id,
              'request_reason', cr.reason,
              'rejection_reason', ?
            ),
            ?,
            ?
          FROM mark_correction_requests cr
          INNER JOIN marks m
            ON m.id = cr.mark_id
          INNER JOIN assignments a
            ON a.id = m.assignment_id
          WHERE cr.id = ?
            AND cr.status = 'rejected'
            AND cr.reviewed_by = ?
            AND cr.reviewed_at = ?
            AND m.score = ?
        `).bind(
          userId,
          correction.mark_id,
          rejectionReason,
          getIp(request),
          now,
          requestId,
          userId,
          now,
          oldScore
        )
      ]);

      const requestUpdated = Number(result[0]?.meta?.changes || 0);
      const audited = Number(result[1]?.meta?.changes || 0);

      if (requestUpdated !== 1 || audited !== 1) {
        return json({
          error: "La demande n'a pas été traitée intégralement. Vérifiez son état avant toute nouvelle tentative."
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
