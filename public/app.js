
const panels = [
  "loading",
  "setupPanel",
  "loginPanel",
  "passwordPanel",
  "dashboardPanel"
];

const message = document.getElementById("message");

const adminViews = {
  adminOverview: {
    title: "Vue d'ensemble",
    endpoint: "/api/admin/progress",
    target: "adminSummary"
  },
  sessionsView: {
    title: "Sessions académiques",
    endpoint: "/api/admin/sessions",
    target: "sessionsContent"
  },
  teachersView: {
    title: "Enseignants",
    endpoint: "/api/admin/teachers",
    target: "teachersContent"
  },
  academicsView: {
    title: "Examens, classes et matières",
    endpoint: "/api/admin/academics",
    target: "academicsContent"
  },
  candidatesView: {
    title: "Candidats",
    endpoint: "/api/admin/candidates",
    target: "candidatesContent"
  },
  deadlinesView: {
    title: "Délais de saisie",
    endpoint: "/api/admin/deadlines",
    target: "deadlinesContent"
  },
  progressView: {
    title: "Suivi de la saisie",
    endpoint: "/api/admin/progress",
    target: "progressContent"
  },
  correctionsView: {
    title: "Demandes de correction",
    endpoint: "/api/admin/correction-requests",
    target: "correctionsContent"
  },
  resultsView: {
    title: "Résultats",
    endpoint: "/api/admin/results",
    target: "resultsContent"
  }
};

const teacherViews = {
  teacherOverview: {
    title: "Mes attributions",
    target: "teacherAssignmentsContent"
  },
  teacherMarksView: {
    title: "Saisie des notes",
    target: "teacherMarksContent"
  },
  teacherCorrectionsView: {
    title: "Mes demandes de correction",
    target: "teacherCorrectionsContent"
  }
};

const fieldLabels = {
  id: "ID",
  fullName: "Nom complet",
  full_name: "Nom complet",
  username: "Identifiant",
  role: "Rôle",
  isActive: "Actif",
  is_active: "Actif",
  active: "Actif",
  name: "Nom",
  code: "Code",
  title: "Intitulé",
  sessionName: "Session",
  session_name: "Session",
  examName: "Examen",
  exam_name: "Examen",
  className: "Classe",
  class_name: "Classe",
  subjectName: "Matière",
  subject_name: "Matière",
  teacherName: "Enseignant",
  teacher_name: "Enseignant",
  coefficient: "Coefficient",
  candidateCount: "Candidats",
  candidate_count: "Candidats",
  tableNumber: "Numéro de table",
  table_number: "Numéro de table",
  score: "Note",
  entered: "Saisie effectuée",
  locked: "Verrouillée",
  status: "Statut",
  percentage: "Progression",
  expected: "Notes attendues",
  enteredCount: "Notes saisies",
  entered_count: "Notes saisies",
  missing: "Notes manquantes",
  closingAt: "Date de clôture",
  closing_at: "Date de clôture",
  dueAt: "Date limite",
  due_at: "Date limite",
  average: "Moyenne",
  decision: "Décision",
  rank: "Rang",
  sex: "Sexe",
  createdAt: "Date de création",
  created_at: "Date de création",
  isActive: "Actif",
  is_active: "Actif",
  mustChangePassword: "Changement de mot de passe requis"
};

const hiddenFields = new Set([
  "password",
  "passwordHash",
  "password_hash",
  "passwordSalt",
  "password_salt",
  "token",
  "sessionToken",
  "session_token"
]);

let currentUser = null;
let currentTeacherAssignments = [];

class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

function showPanel(id) {
  for (const panel of panels) {
    const element = document.getElementById(panel);

    if (element) {
      element.classList.toggle("hidden", panel !== id);
    }
  }
}

function showMessage(text, isError = false) {
  if (!message) return;

  message.textContent = text;
  message.classList.remove("hidden", "error");

  if (isError) {
    message.classList.add("error");
  }
}

function clearMessage() {
  if (!message) return;

  message.textContent = "";
  message.classList.add("hidden");
  message.classList.remove("error");
}

async function api(path, options = {}) {
  const headers = {};

  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const response = await fetch(path, {
    method: options.method || "GET",
    credentials: "same-origin",
    headers,
    body: options.body !== undefined
      ? JSON.stringify(options.body)
      : undefined
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new ApiError(
      data.error || `Erreur serveur (${response.status}).`,
      response.status
    );
  }

  return data;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

function formatValue(value) {
  if (value === null || value === undefined || value === "") {
    return "—";
  }

  if (typeof value === "boolean") {
    return value ? "Oui" : "Non";
  }

  if (typeof value === "object") {
    return JSON.stringify(value);
  }

  return String(value);
}

function getFieldLabel(key) {
  return fieldLabels[key] || key.replaceAll("_", " ");
}

function isSensitiveField(key) {
  return hiddenFields.has(key) ||
    /password|token|secret|salt|hash/i.test(key);
}

function findArray(data, preferredKeys = []) {
  if (Array.isArray(data)) return data;

  if (!data || typeof data !== "object") return [];

  for (const key of preferredKeys) {
    if (Array.isArray(data[key])) {
      return data[key];
    }
  }

  const arrays = Object.values(data).filter(Array.isArray);

  return arrays.length === 1 ? arrays[0] : [];
}

function extractRows(data) {
  return findArray(data, [
    "items",
    "rows",
    "results",
    "teachers",
    "sessions",
    "classes",
    "exams",
    "subjects",
    "candidates",
    "deadlines",
    "assignments",
    "requests",
    "correctionRequests",
    "correction_requests",
    "progress"
  ]);
}

function renderTable(container, rows, emptyMessage) {
  if (!container) return;

  if (!Array.isArray(rows) || rows.length === 0) {
    container.innerHTML =
      `<p class="empty-state">${escapeHtml(
        emptyMessage || "Aucune donnée disponible."
      )}</p>`;
    return;
  }

  const columns = [
    ...new Set(
      rows.flatMap(row =>
        row && typeof row === "object" && !Array.isArray(row)
          ? Object.keys(row).filter(key => !isSensitiveField(key))
          : ["information"]
      )
    )
  ];

  if (!columns.length) {
    container.innerHTML =
      `<p class="empty-state">Aucune information affichable.</p>`;
    return;
  }

  const header = columns.map(key =>
    `<th scope="col">${escapeHtml(getFieldLabel(key))}</th>`
  ).join("");

  const body = rows.map(row => {
    const cells = columns.map(key => {
      const value = row && typeof row === "object"
        ? row[key]
        : row;

      return `<td>${escapeHtml(formatValue(value))}</td>`;
    }).join("");

    return `<tr>${cells}</tr>`;
  }).join("");

  container.innerHTML = `
    <div class="table-wrap">
      <table class="data-table">
        <thead><tr>${header}</tr></thead>
        <tbody>${body}</tbody>
      </table>
    </div>
    <p class="table-count">${rows.length} élément(s)</p>
  `;
}

function renderSummary(container, data) {
  if (!container) return;

  const entries = Object.entries(data || {}).filter(([key, value]) =>
    !isSensitiveField(key) &&
    value !== null &&
    ["string", "number", "boolean"].includes(typeof value)
  );

  if (!entries.length) {
    container.innerHTML =
      '<p class="empty-state">Aucun indicateur disponible.</p>';
    return;
  }

  container.innerHTML = `
    <div class="summary-grid">
      ${entries.map(([key, value]) => `
        <div class="summary-item">
          <span>${escapeHtml(getFieldLabel(key))}</span>
          <strong>${escapeHtml(formatValue(value))}</strong>
        </div>
      `).join("")}
    </div>
  `;
}

/*
 * Affiche toutes les collections présentes dans une réponse API.
 * Exemple : sessions, exams et classes dans /api/admin/academics.
 */
function renderData(container, data, emptyMessage) {
  if (!container) return;

  if (Array.isArray(data)) {
    renderTable(container, data, emptyMessage);
    return;
  }

  if (!data || typeof data !== "object") {
    container.textContent = formatValue(data);
    return;
  }

  const sections = Object.entries(data).filter(([key, value]) =>
    Array.isArray(value) && !isSensitiveField(key)
  );

  const scalars = Object.entries(data).filter(([key, value]) =>
    !Array.isArray(value) &&
    !isSensitiveField(key) &&
    value !== null &&
    ["string", "number", "boolean"].includes(typeof value)
  );

  if (!sections.length && !scalars.length) {
    renderTable(container, extractRows(data), emptyMessage);
    return;
  }

  let html = "";

  if (scalars.length) {
    html += `
      <div class="summary-grid">
        ${scalars.map(([key, value]) => `
          <div class="summary-item">
            <span>${escapeHtml(getFieldLabel(key))}</span>
            <strong>${escapeHtml(formatValue(value))}</strong>
          </div>
        `).join("")}
      </div>
    `;
  }

  for (const [key, rows] of sections) {
    const temporaryContainer = document.createElement("div");
    renderTable(temporaryContainer, rows, `Aucun élément : ${getFieldLabel(key)}.`);

    html += `
      <section class="data-section">
        <h3>${escapeHtml(getFieldLabel(key))}</h3>
        ${temporaryContainer.innerHTML}
      </section>
    `;
  }

  if (!html) {
    html = `<p class="empty-state">${escapeHtml(emptyMessage || "Aucune donnée disponible.")}</p>`;
  }

  container.innerHTML = html;
}

function setActiveNavigation(viewId) {
  const isAdminView = Boolean(adminViews[viewId]);

  document.querySelectorAll("[data-view]").forEach(button => {
    const active = button.dataset.view === viewId;

    button.classList.toggle("active", active);

    if (active) {
      button.setAttribute("aria-current", "page");
    } else {
      button.removeAttribute("aria-current");
    }
  });

  document.querySelectorAll(".dashboard-view").forEach(view => {
    view.classList.toggle(
      "hidden",
      !isAdminView || view.id !== viewId
    );
  });

  document.querySelectorAll(".teacher-view").forEach(view => {
    view.classList.toggle(
      "hidden",
      isAdminView || view.id !== viewId
    );
  });
}


function showDashboardForRole(user) {
  const admin = user.role === "admin";

  document.getElementById("adminDashboard")
    ?.classList.toggle("hidden", !admin);

  // L'espace enseignant est accessible aux deux rôles.
  document.getElementById("teacherDashboard")
  ?.classList.remove("hidden");

  document.getElementById("adminNavigation")
    ?.classList.toggle("hidden", !admin);

  document.getElementById("teacherNavigation")
    ?.classList.remove("hidden");

  const userInfo = document.getElementById("userInfo");

  if (userInfo) {
    userInfo.textContent =
      `${user.fullName || user.full_name || "Utilisateur"} — ` +
      `${admin ? "Administrateur et enseignant" : "Enseignant"}`;
  }

  showPanel("dashboardPanel");

  if (admin) {
    openAdminView("adminOverview");
  } else {
    openTeacherView("teacherOverview");
  }
}


function displayUser(user) {
  currentUser = user;

  if (user.mustChangePassword || user.must_change_password) {
    showPanel("passwordPanel");
    return;
  }

  showDashboardForRole(user);
}

function handleExpiredSession(error) {
  if (error.status !== 401) return false;

  currentUser = null;
  currentTeacherAssignments = [];

  showPanel("loginPanel");
  showMessage("Ta session a expiré. Connecte-toi à nouveau.", true);

  return true;
}

async function openAdminView(viewId) {
  const view = adminViews[viewId];

  if (!view || currentUser?.role !== "admin") return;

  clearMessage();
  setActiveNavigation(viewId);

  const target = document.getElementById(view.target);
  if (!target) return;

  target.innerHTML =
    '<p class="loading-state">Chargement des données…</p>';

  try {
    const data = await api(view.endpoint);

    if (viewId === "adminOverview") {
      const rows = extractRows(data);

      if (rows.length) {
        renderTable(target, rows, "Aucune progression disponible.");
      } else {
        renderData(target, data, "Aucune progression disponible.");
      }

      return;
    }

    renderData(target, data);
  } catch (error) {
    if (handleExpiredSession(error)) return;

    target.textContent = error.message;
    showMessage(`Impossible de charger « ${view.title} ».`, true);
  }
}

async function loadTeacherAssignments() {
  const data = await api("/api/teacher/assignments");

  currentTeacherAssignments = findArray(data, [
    "assignments",
    "items",
    "rows"
  ]);

  return currentTeacherAssignments;
}

function getAssignmentId(assignment) {
  return assignment.id ??
    assignment.assignmentId ??
    assignment.assignment_id;
}

function getAssignmentLabel(assignment) {
  const exam = assignment.examName ?? assignment.exam_name;
  const schoolClass = assignment.className ?? assignment.class_name;
  const subject = assignment.subjectName ?? assignment.subject_name;

  return [
    exam,
    schoolClass,
    subject
  ].filter(Boolean).join(" — ");
}

async function openTeacherView(viewId) {
  const view = teacherViews[viewId];

  if (
  !view ||
  !["teacher", "admin"].includes(currentUser?.role)
) return;

  clearMessage();
  setActiveNavigation(viewId);

  const target = document.getElementById(view.target);
  if (!target) return;

  target.innerHTML =
    '<p class="loading-state">Chargement des données…</p>';

  try {
    if (viewId === "teacherOverview") {
      const assignments = await loadTeacherAssignments();

      renderTable(
        target,
        assignments,
        "Aucune attribution pour le moment."
      );

      return;
    }

    if (viewId === "teacherMarksView") {
      await renderTeacherMarksView(target);
      return;
    }

    if (viewId === "teacherCorrectionsView") {
      target.innerHTML = `
        <p class="help">
          L'affichage de l'historique des demandes de correction
          sera raccordé dans le prochain lot.
        </p>
      `;
    }
  } catch (error) {
    if (handleExpiredSession(error)) return;

    target.textContent = error.message;
    showMessage(`Impossible de charger « ${view.title} ».`, true);
  }
}

async function renderTeacherMarksView(target) {
  const assignments = await loadTeacherAssignments();

  if (!assignments.length) {
    target.innerHTML =
      '<p class="empty-state">Aucune attribution disponible.</p>';
    return;
  }

  const options = assignments.map(assignment => {
    const id = getAssignmentId(assignment);

    if (id === null || id === undefined) return "";

    const label = getAssignmentLabel(assignment) ||
      `Attribution ${id}`;

    return `
      <option value="${escapeHtml(id)}">
        ${escapeHtml(label)}
      </option>
    `;
  }).join("");

  target.innerHTML = `
    <div class="field-group">
      <label for="teacherAssignmentSelect">
        Choisir une attribution
      </label>
      <select id="teacherAssignmentSelect">
        ${options}
      </select>
    </div>
    <div id="teacherCandidateList" aria-live="polite">
      <p class="help">
        Choisis une attribution pour afficher les numéros de table.
      </p>
    </div>
  `;

  const select = document.getElementById("teacherAssignmentSelect");

  select.addEventListener("change", () => {
    loadTeacherCandidates(select.value);
  });

  if (select.value) {
    await loadTeacherCandidates(select.value);
  }
}


async function loadTeacherCandidates(assignmentId) {
  const target = document.getElementById("teacherCandidateList");

  if (!target || !assignmentId) return;

  target.innerHTML =
    '<p class="loading-state">Chargement des candidats…</p>';

  try {
    const data = await api(
      `/api/teacher/assignments/${encodeURIComponent(assignmentId)}/candidates`
    );

    const rows = findArray(data, [
      "candidates",
      "items",
      "rows"
    ]);

    const deadline = data.deadline || {};

    if (!rows.length) {
      target.innerHTML =
        '<p class="empty-state">Aucun candidat dans cette attribution.</p>';
      return;
    }

    const candidatesHtml = rows.map(row => {
      const candidateId = row.candidate_id;
      const tableNumber = row.table_number ?? "—";
      const entered = Number(row.mark_entered) === 1;
      const locked = Number(row.mark_locked) === 1;

      const score = row.score === null || row.score === undefined
        ? ""
        : row.score;

      return `
        <tr>
          <td>${escapeHtml(tableNumber)}</td>
          <td>
            ${entered
              ? escapeHtml(score)
              : `
                <form class="mark-entry-form"
                      data-candidate-id="${escapeHtml(candidateId)}">
                  <input
                    type="number"
                    name="score"
                    min="0"
                    max="20"
                    step="0.01"
                    required
                    aria-label="Note du candidat ${escapeHtml(tableNumber)}"
                    placeholder="0 à 20"
                  >
                  <button type="submit">Enregistrer</button>
                </form>
              `
            }
          </td>
          <td>
            ${entered
              ? (locked ? "Enregistrée et verrouillée" : "Déjà saisie")
              : "En attente"
            }
          </td>
        </tr>
      `;
    }).join("");

    target.innerHTML = `
      <div class="data-section">
        <h3>Liste anonyme des candidats</h3>
        <p class="help">
          Les noms et prénoms des candidats ne sont jamais affichés.
        </p>
        <p class="help">
          Ouverture : ${escapeHtml(deadline.opens_at || "Non renseignée")}
          <br>
          Clôture effective :
          ${escapeHtml(deadline.effective_closing_at || deadline.closes_at || "Non renseignée")}
        </p>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Numéro de table</th>
                <th>Note / 20</th>
                <th>État</th>
              </tr>
            </thead>
            <tbody>${candidatesHtml}</tbody>
          </table>
        </div>
      </div>
    `;

    target.onsubmit = async event => {
      const form = event.target.closest(".mark-entry-form");

      if (!form) return;

      event.preventDefault();

      const candidateId = Number(form.dataset.candidateId);
      const scoreInput = form.querySelector('[name="score"]');
      const score = scoreInput.value;

      if (
        !Number.isSafeInteger(candidateId) ||
        candidateId <= 0 ||
        score === "" ||
        !Number.isFinite(Number(score)) ||
        Number(score) < 0 ||
        Number(score) > 20
      ) {
        showMessage("Vérifie le numéro du candidat et la note.", true);
        return;
      }

      const button = form.querySelector('button[type="submit"]');
      button.disabled = true;

      try {
        const result = await api("/api/teacher/marks", {
          method: "POST",
          body: {
            assignmentId: Number(assignmentId),
            candidateId,
            score: Number(score)
          }
        });

        showMessage(
          result.message || "Note enregistrée et verrouillée."
        );

        await loadTeacherCandidates(assignmentId);

      } catch (error) {
        if (handleExpiredSession(error)) return;

        showMessage(error.message, true);
        button.disabled = false;
      }
    };

  } catch (error) {
    if (handleExpiredSession(error)) return;

    target.textContent = error.message;
  }
}

document.querySelectorAll("[data-view]").forEach(button => {
  button.addEventListener("click", () => {
    const viewId = button.dataset.view;

    if (adminViews[viewId]) {
      openAdminView(viewId);
      return;
    }

    if (teacherViews[viewId]) {
      openTeacherView(viewId);
    }
  });
});

async function initialize() {
  showPanel("loading");
  clearMessage();

  try {
    const health = await api("/api/health");

    const connectionStatus =
      document.getElementById("connectionStatus");

    if (connectionStatus) {
      connectionStatus.textContent =
        health.database === "connected"
          ? "Base de données connectée"
          : "Base de données indisponible";
    }

    const status = await api("/api/setup-status");

    if (status.setupRequired) {
      showPanel("setupPanel");
      return;
    }

    try {
      const user = await api("/api/me");
      displayUser(user);
      return;
    } catch (error) {
      if (error.status !== 401 &&
          !error.message.includes("Non connecté")) {
        throw error;
      }
    }

    showPanel("loginPanel");
  } catch (error) {
    showPanel("loginPanel");

    showMessage(
      "Impossible de joindre le serveur. Vérifie le déploiement et la base D1.",
      true
    );

    const connectionStatus =
      document.getElementById("connectionStatus");

    if (connectionStatus) {
      connectionStatus.textContent = "Serveur indisponible";
    }
  }
}

document.getElementById("setupForm").addEventListener("submit", async event => {
  event.preventDefault();
  clearMessage();

  const form = event.currentTarget;
  const button = event.submitter || form.querySelector('[type="submit"]');

  if (button) button.disabled = true;

  try {
    const result = await api("/api/setup", {
      method: "POST",
      body: {
        setupSecret: document.getElementById("setupSecret").value,
        fullName: document.getElementById("setupName").value,
        username: document.getElementById("setupUsername").value,
        password: document.getElementById("setupPassword").value
      }
    });

    form.reset();
    showPanel("loginPanel");
    showMessage(result.message || "Compte administrateur créé.");
  } catch (error) {
    showMessage(error.message, true);
  } finally {
    if (button) button.disabled = false;
  }
});

document.getElementById("loginForm").addEventListener("submit", async event => {
  event.preventDefault();
  clearMessage();

  const form = event.currentTarget;
  const button = event.submitter || form.querySelector('[type="submit"]');

  if (button) button.disabled = true;

  try {
    const result = await api("/api/login", {
      method: "POST",
      body: {
        username: document.getElementById("username").value,
        password: document.getElementById("password").value
      }
    });

    form.reset();
    displayUser(result.user);
  } catch (error) {
    showMessage(error.message, true);
  } finally {
    if (button) button.disabled = false;
  }
});

document.getElementById("passwordForm").addEventListener("submit", async event => {
  event.preventDefault();
  clearMessage();

  const form = event.currentTarget;
  const button = event.submitter || form.querySelector('[type="submit"]');

  if (button) button.disabled = true;

  try {
    const result = await api("/api/change-password", {
      method: "POST",
      body: {
        currentPassword: document.getElementById("currentPassword").value,
        newPassword: document.getElementById("newPassword").value
      }
    });

    form.reset();
    currentUser = null;

    showPanel("loginPanel");

    showMessage(
      result.message ||
      "Mot de passe modifié. Connecte-toi à nouveau."
    );
  } catch (error) {
    showMessage(error.message, true);
  } finally {
    if (button) button.disabled = false;
  }
});

document.getElementById("logoutButton").addEventListener("click", async () => {
  const button = document.getElementById("logoutButton");

  button.disabled = true;

  try {
    await api("/api/logout", { method: "POST" });

    currentUser = null;
    currentTeacherAssignments = [];

    showPanel("loginPanel");
    showMessage("Déconnexion effectuée.");
  } catch (error) {
    showMessage(error.message, true);
  } finally {
    button.disabled = false;
  }
});

initialize();
