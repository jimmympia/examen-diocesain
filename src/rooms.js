
const ROOM_COUNT = 5;
const BENCHES_PER_ROOM = 20;
const SEATS_PER_BENCH = 2;
const TOTAL_CAPACITY =
  ROOM_COUNT * BENCHES_PER_ROOM * SEATS_PER_BENCH;

const MAX_JSON_BODY_SIZE = 16 * 1024;


// ============================================================
// RÉPONSES JSON
// ============================================================

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}


// ============================================================
// VALIDATION DES IDENTIFIANTS
// ============================================================

function validId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}


// ============================================================
// LECTURE SÉCURISÉE DU JSON
// ============================================================

async function readBody(request) {
  const contentLength = Number(
    request.headers.get("Content-Length") || 0
  );

  if (
    contentLength > MAX_JSON_BODY_SIZE
  ) {
    return null;
  }

  if (!request.body) {
    return null;
  }

  try {
    const reader = request.body.getReader();
    const chunks = [];
    let totalSize = 0;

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

    const bytes = new Uint8Array(totalSize);
    let offset = 0;

    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }

    const text = new TextDecoder(
      "utf-8",
      { fatal: true }
    ).decode(bytes);

    const data = JSON.parse(text);

    if (
      !data ||
      typeof data !== "object" ||
      Array.isArray(data)
    ) {
      return null;
    }

    return data;

  } catch {
    return null;
  }
}


// ============================================================
// MÉLANGE ALÉATOIRE
// ============================================================

function shuffle(items) {
  const result = [...items];

  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));

    [result[i], result[j]] = [
      result[j],
      result[i]
    ];
  }

  return result;
}


// ============================================================
// CONSTITUTION DES GROUPES DE CANDIDATS
// ============================================================

function createPairs(candidates) {
  const groupsMap = new Map();

  for (const candidate of candidates) {
    const classId = candidate.class_id;

    if (!groupsMap.has(classId)) {
      groupsMap.set(classId, []);
    }

    groupsMap.get(classId).push(candidate);
  }

  const activeGroups = [...groupsMap.values()]
    .map(group => shuffle(group))
    .filter(group => group.length > 0);

  const pairs = [];

  while (activeGroups.length > 0) {

    activeGroups.sort(
      (a, b) => b.length - a.length
    );

    // S'il ne reste qu'une classe,
    // chaque candidat occupe un banc individuel.
    if (activeGroups.length === 1) {
      while (activeGroups[0].length > 0) {
        pairs.push([
          activeGroups[0].pop()
        ]);
      }

      break;
    }

    const firstGroup = activeGroups[0];
    const secondGroup = activeGroups[1];

    const firstCandidate = firstGroup.pop();
    const secondCandidate = secondGroup.pop();

    // Les deux candidats proviennent de classes différentes.
    pairs.push([
      firstCandidate,
      secondCandidate
    ]);

    if (firstGroup.length === 0) {
      activeGroups.shift();
    }

    if (
      activeGroups.length > 0 &&
      activeGroups[0].length === 0
    ) {
      activeGroups.shift();
    }

  }

  return pairs;
}


// ============================================================
// VÉRIFICATION DE LA POSSIBILITÉ DE RÉPARTITION
// ============================================================

function validateClassCapacity(candidates) {
  const classCounts = new Map();

  for (const candidate of candidates) {
    const classId = candidate.class_id;

    classCounts.set(
      classId,
      (classCounts.get(classId) || 0) + 1
    );
  }

  for (const count of classCounts.values()) {
    if (count > ROOM_COUNT * BENCHES_PER_ROOM) {
      return false;
    }
  }

  return true;
}


// ============================================================
// RÉPARTITION DES BANCS DANS LES SALLES
// ============================================================

function createRoomAssignments(pairs) {
  const assignments = [];

  for (let i = 0; i < pairs.length; i++) {
    const roomNumber =
      (i % ROOM_COUNT) + 1;

    const benchNumber =
      Math.floor(i / ROOM_COUNT) + 1;

    const pair = pairs[i];

    for (let seatIndex = 0; seatIndex < pair.length; seatIndex++) {
      assignments.push({
        candidate_id: pair[seatIndex].id,
        room_number: roomNumber,
        bench_number: benchNumber,
        seat_number: seatIndex + 1
      });
    }
  }

  return assignments;
}


// ============================================================
// VALIDATION COMPLÈTE DU PLAN DE SALLE
// ============================================================

function validateAssignments(candidates, assignments) {

  if (!Array.isArray(candidates) ||
      !Array.isArray(assignments)) {
    return false;
  }

  if (candidates.length !== assignments.length) {
    return false;
  }

  if (candidates.length > TOTAL_CAPACITY) {
    return false;
  }

  if (!validateClassCapacity(candidates)) {
    return false;
  }

  const candidateMap = new Map(
    candidates.map(candidate => [
      candidate.id,
      candidate
    ])
  );

  const assignedCandidates = new Set();
  const occupiedSeats = new Set();
  const benchClasses = new Map();
  const roomBenches = new Map();

  for (const assignment of assignments) {

    const candidate = candidateMap.get(
      Number(assignment.candidate_id)
    );

    if (!candidate) {
      return false;
    }

    const room = Number(assignment.room_number);
    const bench = Number(assignment.bench_number);
    const seat = Number(assignment.seat_number);

    if (
      room < 1 ||
      room > ROOM_COUNT ||
      bench < 1 ||
      bench > BENCHES_PER_ROOM ||
      seat < 1 ||
      seat > SEATS_PER_BENCH
    ) {
      return false;
    }

    // Un candidat ne peut être placé qu'une seule fois.
    if (assignedCandidates.has(candidate.id)) {
      return false;
    }

    assignedCandidates.add(candidate.id);

    // Une place ne peut être occupée deux fois.
    const seatKey = `${room}-${bench}-${seat}`;

    if (occupiedSeats.has(seatKey)) {
      return false;
    }

    occupiedSeats.add(seatKey);

    // Vérifier les classes présentes sur chaque banc.
    const benchKey = `${room}-${bench}`;

    if (!benchClasses.has(benchKey)) {
      benchClasses.set(benchKey, new Set());
    }

    const classes = benchClasses.get(benchKey);

    if (classes.has(candidate.class_id)) {
      return false;
    }

    classes.add(candidate.class_id);

    // Compter les bancs utilisés dans chaque salle.
    if (!roomBenches.has(room)) {
      roomBenches.set(room, new Set());
    }

    roomBenches.get(room).add(bench);
  }

  if (assignedCandidates.size !== candidates.length) {
    return false;
  }

  // Vérifier la limite de 20 bancs par salle.
  for (const benches of roomBenches.values()) {
    if (benches.size > BENCHES_PER_ROOM) {
      return false;
    }
  }

  // Vérifier la limite totale de 100 bancs.
  const totalBenches = new Set(
    [...benchClasses.keys()]
  );

  if (totalBenches.size > ROOM_COUNT * BENCHES_PER_ROOM) {
    return false;
  }

  return true;
}


// ============================================================
// RÉCUPÉRATION DES CANDIDATS ACTIFS
// ============================================================

async function getActiveCandidates(
  db,
  sessionId,
  examId
) {
  const result = await db.prepare(`
    SELECT
      c.id,
      c.session_id,
      c.class_id,
      c.table_number,
      c.last_name,
      c.first_name,
      c.sex,
      sc.code AS class_code,
      sc.name AS class_name

    FROM candidates c

    INNER JOIN school_classes sc
      ON sc.id = c.class_id

    WHERE c.session_id = ?
      AND sc.exam_id = ?
      AND c.is_active = 1

    ORDER BY
      sc.code ASC,
      c.last_name ASC,
      c.first_name ASC
  `)
    .bind(sessionId, examId)
    .all();

  return result.results || [];
}


// ============================================================
// INFORMATIONS SUR LE NOMBRE DE CANDIDATS PAR SALLE
// ============================================================

function getRoomStatistics(assignments) {
  const rooms = [];

  for (let roomNumber = 1;
       roomNumber <= ROOM_COUNT;
       roomNumber++) {

    const roomAssignments = assignments.filter(
      item => Number(item.room_number) === roomNumber
    );

    const benches = new Set(
      roomAssignments.map(
        item => Number(item.bench_number)
      )
    );

    rooms.push({
      room_number: roomNumber,
      candidate_count: roomAssignments.length,
      bench_count: benches.size,
      empty_seats:
        BENCHES_PER_ROOM * SEATS_PER_BENCH -
        roomAssignments.length
    });
  }

  return rooms;
}


// ============================================================
// JOURNALISATION
// ============================================================

function createAuditStatement(
  db,
  userId,
  action,
  entityId,
  details,
  ipAddress
) {
  return db.prepare(`
    INSERT INTO audit_logs (
      user_id,
      action,
      entity_type,
      entity_id,
      details,
      ip_address
    )
    VALUES (?, ?, 'room_draw', ?, ?, ?)
  `).bind(
    userId,
    action,
    entityId,
    JSON.stringify(details),
    ipAddress
  );
}


// ============================================================
// GESTION PRINCIPALE DES TIRAGES
// ============================================================

export async function handleRooms(
  request,
  env,
  user
) {
  const db = env.DB;
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  const userId = validId(
    user?.id ?? user?.user_id
  );

  // ----------------------------------------------------------
  // 1. CONTRÔLE ADMINISTRATEUR
  // ----------------------------------------------------------

  if (
    !user ||
    user.role !== "admin" ||
    !userId
  ) {
    return jsonResponse({
      error: "Accès réservé à l'administrateur."
    }, 403);
  }

  const ipAddress =
    request.headers.get("CF-Connecting-IP") ||
    "unavailable";


  // ----------------------------------------------------------
  // 2. LISTE DES TIRAGES
  // GET /api/admin/rooms/draws
  // ----------------------------------------------------------

  if (
    method === "GET" &&
    path === "/api/admin/rooms/draws"
  ) {
    try {
      const result = await db.prepare(`
        SELECT
          d.*,
          u.full_name AS created_by_name,
          fu.full_name AS frozen_by_name,
          COUNT(ra.id) AS candidate_count

        FROM room_draws d

        LEFT JOIN users u
          ON u.id = d.created_by

        LEFT JOIN users fu
          ON fu.id = d.frozen_by

        LEFT JOIN room_assignments ra
          ON ra.draw_id = d.id

        GROUP BY d.id

        ORDER BY d.created_at DESC, d.id DESC
      `).all();

      return jsonResponse({
        draws: result.results || []
      });

    } catch (error) {
      console.error("Erreur liste des tirages :", error);

      return jsonResponse({
        error: "Impossible de récupérer les tirages."
      }, 500);
    }
  }


  // ----------------------------------------------------------
  // 3. CRÉATION D'UN NOUVEAU TIRAGE
  // POST /api/admin/rooms/draws
  // ----------------------------------------------------------

  if (
    method === "POST" &&
    path === "/api/admin/rooms/draws"
  ) {
    let drawId = null;

    try {
      const body = await readBody(request);

      if (!body) {
        return jsonResponse({
          error: "Données JSON invalides ou trop volumineuses."
        }, 400);
      }

      const sessionId = validId(body.sessionId);
      const examId = validId(body.examId);

      if (!sessionId || !examId) {
        return jsonResponse({
          error: "Session ou examen invalide."
        }, 400);
      }

      // Récupérer les candidats actifs.
      const candidates = await getActiveCandidates(
        db,
        sessionId,
        examId
      );

      if (candidates.length === 0) {
        return jsonResponse({
          error: "Aucun candidat actif pour cette session et cet examen."
        }, 400);
      }

      // Capacité maximale : 200 candidats.
      if (candidates.length > TOTAL_CAPACITY) {
        return jsonResponse({
          error: "Le nombre de candidats dépasse la capacité des 5 salles (200 places)."
        }, 400);
      }

      // Vérifier le maximum de candidats par classe.
      if (!validateClassCapacity(candidates)) {
        return jsonResponse({
          error: "Une classe compte plus de 100 candidats. La répartition est impossible avec 100 bancs."
        }, 400);
      }

      // Constituer les paires et les candidats seuls.
      const pairs = createPairs(candidates);

      // Maximum de 100 bancs.
      if (pairs.length > ROOM_COUNT * BENCHES_PER_ROOM) {
        return jsonResponse({
          error: "La capacité des 5 salles est dépassée."
        }, 400);
      }

      const assignments = createRoomAssignments(pairs);

      // Vérification avant toute insertion.
      if (!validateAssignments(candidates, assignments)) {
        return jsonResponse({
          error: "La répartition générée n'est pas valide. Aucun tirage n'a été enregistré."
        }, 400);
      }

      // Créer le tirage.
      const drawResult = await db.prepare(`
        INSERT INTO room_draws (
          session_id,
          exam_id,
          status,
          created_by
        )
        VALUES (?, ?, 'draft', ?)
      `)
        .bind(sessionId, examId, userId)
        .run();

      drawId = Number(drawResult.meta?.last_row_id);

      if (!validId(drawId)) {
        throw new Error(
          "Impossible de récupérer l'identifiant du tirage."
        );
      }

      // Préparer les insertions.
      const statements = assignments.map(assignment => {
        return db.prepare(`
          INSERT INTO room_assignments (
            draw_id,
            candidate_id,
            room_number,
            bench_number,
            seat_number
          )
          VALUES (?, ?, ?, ?, ?)
        `).bind(
          drawId,
          assignment.candidate_id,
          assignment.room_number,
          assignment.bench_number,
          assignment.seat_number
        );
      });

      // Ajouter l'audit à la même transaction.
      statements.push(
        createAuditStatement(
          db,
          userId,
          "ROOM_DRAW_CREATED",
          drawId,
          {
            sessionId,
            examId,
            candidateCount: candidates.length,
            benchCount: pairs.length,
            roomCount: ROOM_COUNT
          },
          ipAddress
        )
      );

      await db.batch(statements);

      return jsonResponse({
        success: true,
        message: "Le tirage au sort a été généré avec succès.",
        draw: {
          id: drawId,
          session_id: sessionId,
          exam_id: examId,
          status: "draft",
          candidate_count: candidates.length,
          bench_count: pairs.length,
          empty_seats: TOTAL_CAPACITY - candidates.length,
          rooms: getRoomStatistics(assignments)
        }
      }, 201);

    } catch (error) {
      console.error("Erreur création du tirage :", error);

      // Supprimer le tirage incomplet en cas d'échec.
      if (drawId) {
        try {
          await db.prepare(`
            DELETE FROM room_draws
            WHERE id = ?
              AND status = 'draft'
          `).bind(drawId).run();

        } catch (cleanupError) {
          console.error(
            "Erreur nettoyage du tirage :",
            cleanupError
          );
        }
      }

      return jsonResponse({
        error: "Une erreur est survenue pendant la génération du tirage."
      }, 500);
    }
  }


  // ----------------------------------------------------------
  // 4. DÉTAIL D'UN TIRAGE
  // GET /api/admin/rooms/:id
  // ----------------------------------------------------------

  const detailMatch = path.match(
    /^\/api\/admin\/rooms\/(\d+)$/
  );

  if (
    method === "GET" &&
    detailMatch
  ) {
    try {
      const drawId = validId(detailMatch[1]);

      if (!drawId) {
        return jsonResponse({
          error: "Identifiant du tirage invalide."
        }, 400);
      }

      const draw = await db.prepare(`
        SELECT
          d.*,
          u.full_name AS created_by_name,
          fu.full_name AS frozen_by_name

        FROM room_draws d

        LEFT JOIN users u
          ON u.id = d.created_by

        LEFT JOIN users fu
          ON fu.id = d.frozen_by

        WHERE d.id = ?
      `).bind(drawId).first();

      if (!draw) {
        return jsonResponse({
          error: "Tirage introuvable."
        }, 404);
      }

      const result = await db.prepare(`
        SELECT
          ra.id AS assignment_id,
          ra.candidate_id,
          ra.room_number,
          ra.bench_number,
          ra.seat_number,

          c.table_number,
          c.last_name,
          c.first_name,
          c.sex,
          c.class_id,

          sc.code AS class_code,
          sc.name AS class_name

        FROM room_assignments ra

        INNER JOIN candidates c
          ON c.id = ra.candidate_id

        INNER JOIN school_classes sc
          ON sc.id = c.class_id

        WHERE ra.draw_id = ?

        ORDER BY
          ra.room_number,
          ra.bench_number,
          ra.seat_number
      `).bind(drawId).all();

      const assignments = result.results || [];

      const rooms = [];

      for (
        let roomNumber = 1;
        roomNumber <= ROOM_COUNT;
        roomNumber++
      ) {
        const roomAssignments = assignments.filter(
          item => Number(item.room_number) === roomNumber
        );

        const benchesMap = new Map();

        for (const assignment of roomAssignments) {
          const benchNumber = Number(
            assignment.bench_number
          );

          if (!benchesMap.has(benchNumber)) {
            benchesMap.set(benchNumber, {
              bench_number: benchNumber,
              seats: []
            });
          }

          benchesMap.get(benchNumber).seats.push({
            seat_number: Number(assignment.seat_number),
            candidate_id: assignment.candidate_id,
            table_number: assignment.table_number,
            last_name: assignment.last_name,
            first_name: assignment.first_name,
            sex: assignment.sex,
            class_id: assignment.class_id,
            class_code: assignment.class_code,
            class_name: assignment.class_name
          });
        }

        const benches = [...benchesMap.values()]
          .sort((a, b) => a.bench_number - b.bench_number);

        rooms.push({
          room_number: roomNumber,
          candidate_count: roomAssignments.length,
          bench_count: benches.length,
          benches
        });
      }

      return jsonResponse({
        draw,
        candidate_count: assignments.length,
        empty_seats: TOTAL_CAPACITY - assignments.length,
        rooms
      });

    } catch (error) {
      console.error("Erreur détail du tirage :", error);

      return jsonResponse({
        error: "Impossible de récupérer le détail du tirage."
      }, 500);
    }
  }


  // ----------------------------------------------------------
  // 5. VALIDATION DÉFINITIVE DU TIRAGE
  // POST /api/admin/rooms/:id/freeze
  // ----------------------------------------------------------

  const freezeMatch = path.match(
    /^\/api\/admin\/rooms\/(\d+)\/freeze$/
  );

  if (
    method === "POST" &&
    freezeMatch
  ) {
    try {
      const drawId = validId(freezeMatch[1]);

      if (!drawId) {
        return jsonResponse({
          error: "Identifiant du tirage invalide."
        }, 400);
      }

      const draw = await db.prepare(`
        SELECT *
        FROM room_draws
        WHERE id = ?
      `).bind(drawId).first();

      if (!draw) {
        return jsonResponse({
          error: "Tirage introuvable."
        }, 404);
      }

      if (draw.status === "frozen") {
        return jsonResponse({
          error: "Ce tirage est déjà validé."
        }, 409);
      }

      // Recharger les candidats actifs.
      const candidates = await getActiveCandidates(
        db,
        draw.session_id,
        draw.exam_id
      );

      if (
        candidates.length === 0 ||
        candidates.length > TOTAL_CAPACITY
      ) {
        return jsonResponse({
          error: "Le nombre de candidats ne permet pas de valider ce tirage."
        }, 400);
      }

      if (!validateClassCapacity(candidates)) {
        return jsonResponse({
          error: "Une classe dépasse la capacité maximale de 100 bancs."
        }, 400);
      }

      // Recharger les placements enregistrés.
      const result = await db.prepare(`
        SELECT
          ra.candidate_id,
          ra.room_number,
          ra.bench_number,
          ra.seat_number

        FROM room_assignments ra

        WHERE ra.draw_id = ?

        ORDER BY
          ra.room_number,
          ra.bench_number,
          ra.seat_number
      `).bind(drawId).all();

      const assignments = result.results || [];

      // Vérifier l'intégralité et la cohérence du plan.
      if (
        !validateAssignments(candidates, assignments)
      ) {
        return jsonResponse({
          error: "Le plan de salle est incomplet ou contient une répartition incorrecte. Il ne peut pas être validé."
        }, 400);
      }

      // Validation définitive et journalisation.
      await db.batch([
        db.prepare(`
          UPDATE room_draws

          SET
            status = 'frozen',
            frozen_by = ?,
            frozen_at = CURRENT_TIMESTAMP

          WHERE id = ?
            AND status = 'draft'
        `).bind(userId, drawId),

        createAuditStatement(
          db,
          userId,
          "ROOM_DRAW_FROZEN",
          drawId,
          {
            sessionId: draw.session_id,
            examId: draw.exam_id,
            candidateCount: candidates.length,
            benchCount: new Set(
              assignments.map(item =>
                `${item.room_number}-${item.bench_number}`
              )
            ).size
          },
          ipAddress
        )
      ]);

      // Vérifier que le tirage est effectivement validé.
      const updatedDraw = await db.prepare(`
        SELECT
          id,
          status,
          frozen_by,
          frozen_at

        FROM room_draws

        WHERE id = ?
      `).bind(drawId).first();

      if (
        !updatedDraw ||
        updatedDraw.status !== "frozen"
      ) {
        return jsonResponse({
          error: "La validation du tirage a échoué."
        }, 409);
      }

      return jsonResponse({
        success: true,
        message: "Le plan de salle a été validé définitivement.",
        draw: updatedDraw,
        candidate_count: candidates.length,
        empty_seats: TOTAL_CAPACITY - candidates.length,
        rooms: getRoomStatistics(assignments)
      });

    } catch (error) {
      console.error("Erreur validation du tirage :", error);

      return jsonResponse({
        error: "Une erreur est survenue pendant la validation du tirage."
      }, 500);
    }
  }


  // ----------------------------------------------------------
  // 6. ROUTE INCONNUE
  // ----------------------------------------------------------

  return jsonResponse({
    error: "Route de gestion des salles introuvable."
  }, 404);
}
