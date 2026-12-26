const panels = [
  "loading",
  "setupPanel",
  "loginPanel",
  "passwordPanel",
  "dashboardPanel"
];

const adminViews = {
  adminOverview: {
    title: "Vue générale",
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
    title: "Matières et attributions",
    endpoint: "/api/admin/academics",
    target: "academicsContent"
  },
  candidatesView: {
    title: "Candidats",
    endpoint: "/api/admin/candidates",
    target: "candidatesContent"
  },
  deadlinesView: {
    title: "Délais",
    endpoint: "/api/admin/deadlines",
    target: "deadlinesContent"
  },
  progressView: {
    title: "Progression",
    endpoint: "/api/admin/progress",
    target: "progressContent"
  },
  correctionsView: {
    title: "Corrections",
    endpoint: "/api/admin/correction-requests",
    target: "correctionsContent"
  },
  resultsView: {
    title: "Résultats",
    endpoint: "/api/admin/results",
    target: "resultsContent"
  },
  statisticsView: {
    title: "Statistiques",
    endpoint: "/api/admin/statistics",
    target: "statisticsContent"
  },
  roomsView: {
    title: "Tirage des salles",
    endpoint: "/api/admin/rooms/draws",
    target: "roomsContent"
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
    title: "Corrections",
    target: "teacherCorrectionsContent"
  }
};


const fieldLabels = {
  id: "Identifiant",
  name: "Nom",
  code: "Code",
  is_active: "Actif",
  session_name: "Session académique",
  exam_name: "Examen",
  class_name: "Classe",
  subject_name: "Matière",
  teacher_name: "Enseignant",
  teacher_username: "Identifiant enseignant",
  coefficient: "Coefficient",
  table_number: "Numéro de table",
  last_name: "Nom",
  first_name: "Prénom",
  sex: "Sexe",
  opens_at: "Date d'ouverture",
  closes_at: "Date de fermeture",
  updated_at: "Dernière modification",

  totalCandidates: "Nombre de candidats",
  classified: "Classés",
  notClassified: "Non classés",
  admitted: "Admis",
  failed: "Non admis",
  totalSubjects: "Nombre de matières",
  totalCoefficient: "Total des coefficients",
  average: "Moyenne",
  rank: "Rang",
  decision: "Décision",
  missingCount: "Notes manquantes",
  publicationNumber: "Numéro de publication",
  publishedAt: "Date de publication",
  published_by_name: "Publié par",
  reason: "Motif",
  status: "Statut",
  proposed_score: "Note proposée",
  old_score: "Ancienne note",
  score: "Note",
  percentage: "Pourcentage",

  assignments: "Nombre d'attributions",
  expected_marks: "Notes attendues",
  entered_marks: "Notes saisies",
  missing_marks: "Notes manquantes",
  progress_percentage: "Pourcentage de progression",
  deadline_status: "État du délai",
  effective_closing_at: "Date effective de clôture"
};


const hiddenFields = new Set([
  "marks",
  "marks_json",
  "password_hash",
  "password_salt",
  "ip_address",
  "request_ip_address",
  "review_ip_address"
]);

let currentUser = null;
let currentTeacherAssignments = [];
let currentAcademicData = null;
let currentResults = null;
let currentResultFilters = null;
let currentPublicationHistory = [];
let currentCandidates = [];
let currentSubjects = [];
let currentAssignments = [];
let currentTeachers = [];
let currentSessions = [];
let currentDeadlines = [];
let currentStatistics = null;
let selectedTeacherAssignment = null;
let selectedHistoryPublication = null;
let currentRoomDraws = [];
let currentRoomDraw = null;

const $ = id => document.getElementById(id);

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[char]);
}

function showPanel(panelId) {
  panels.forEach(id => {
    const element = $(id);

    if (element) {
      element.classList.toggle("hidden", id !== panelId);
    }
  });
}

function showMessage(message, type = "info") {
  const element = $("message");
  if (!element) return;

  element.textContent = message;
  element.className = `message ${type}`;
  element.classList.remove("hidden");
}

function clearMessage() {
  const element = $("message");
  if (!element) return;

  element.textContent = "";
  element.className = "message hidden";
}

async function api(url, options = {}) {
  const headers = {
    ...(options.body ? {
      "Content-Type": "application/json"
    } : {}),
    ...(options.headers || {})
  };

  const response = await fetch(url, {
    ...options,
    headers,
    credentials: "same-origin"
  });

  let data;

  try {
    data = await response.json();
  } catch {
        const error = new Error("Réponse du serveur invalide.");
    error.status = response.status;
    error.data = null;
    throw error;
  }

  if (!response.ok) {
    const error = new Error(
      data.error || `Erreur HTTP ${response.status}.`
    );

    error.status = response.status;
    error.data = data;

    throw error;
  }

  return data;
}

function formatDate(value) {
  if (!value) return "—";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return String(value);
  }

  return date.toLocaleString("fr-FR");
}

function formatValue(key, value) {
  if (value === null || value === undefined || value === "") {
    return "—";
  }

  if (key === "is_active") {
    return Number(value) === 1 ? "Oui" : "Non";
  }

  if (
    key.endsWith("_at") ||
    key === "publishedAt" ||
    key === "created_at"
  ) {
    return formatDate(value);
  }

  if (
    key === "average" ||
    key === "coefficient" ||
    key === "totalCoefficient" ||
    key === "score" ||
    key === "proposed_score" ||
    key === "old_score"
  ) {
    return Number(value).toFixed(2);
  }

  if (key === "sex") {
    return value === "M"
      ? "Masculin"
      : value === "F"
        ? "Féminin"
        : value;
  }

  return String(value);
}

function renderCards(items) {
  if (!Array.isArray(items) || !items.length) {
    return `<p class="help">Aucune donnée disponible.</p>`;
  }

  return `
    <div class="summary-grid">
      ${items.map(item => `
        <article class="panel summary-card">
          <strong>${escapeHtml(item.label)}</strong>
          <p>${escapeHtml(item.value ?? 0)}</p>
        </article>
      `).join("")}
    </div>
  `;
}

function findArray(data, names) {
  for (const name of names) {
    if (Array.isArray(data?.[name])) {
      return data[name];
    }
  }

  return [];
}

function selectOptions(rows, valueKey, labelFunction) {
  return rows.map(row => `
    <option value="${escapeHtml(row[valueKey])}">
      ${escapeHtml(labelFunction(row))}
    </option>
  `).join("");
}

function renderTable(rows, columns = null) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return `<p class="help">Aucune donnée disponible.</p>`;
  }

  const keys = columns || Object.keys(rows[0]).filter(
    key => !hiddenFields.has(key)
  );

  const visibleKeys = keys.filter(
    key => !hiddenFields.has(key)
  );

  if (!visibleKeys.length) {
    return `<p class="help">Aucune colonne à afficher.</p>`;
  }

  return `
    <div class="table-container">
      <table>
        <thead>
          <tr>
            ${visibleKeys.map(key => `
              <th>${escapeHtml(fieldLabels[key] || key)}</th>
            `).join("")}
          </tr>
        </thead>

        <tbody>
          ${rows.map(row => `
            <tr>
              ${visibleKeys.map(key => `
                <td>${escapeHtml(formatValue(key, row[key]))}</td>
              `).join("")}
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>
  `;
}

function optionsForSessions() {
  return selectOptions(
    currentAcademicData?.sessions || [],
    "id",
    row =>
      `${row.name}${
        Number(row.is_active) === 1 ? " (active)" : ""
      }`
  );
}

function optionsForExams() {
  return selectOptions(
    currentAcademicData?.exams || [],
    "id",
    row => row.name
  );
}

function optionsForClasses(examId = "") {
  const classes = currentAcademicData?.classes || [];

  return selectOptions(
    classes.filter(
      row => !examId || String(row.exam_id) === String(examId)
    ),
    "id",
    row => row.name
  );
}

function optionsForSubjects() {
  return selectOptions(
    currentSubjects.filter(
      row => Number(row.is_active) === 1
    ),
    "id",
    row => row.name
  );
}

function optionsForTeachers() {
  return selectOptions(
    currentTeachers.filter(
      row => Number(row.is_active) === 1
    ),
    "id",
    row => `${row.full_name} (${row.username})`
  );
}

async function loadAcademicData() {
    const [
    academics,
    subjects,
    assignments,
    teachers,
    sessions
  ] = await Promise.all([
    api("/api/admin/academics"),
    api("/api/admin/subjects"),
    api("/api/admin/assignments"),
    api("/api/admin/teachers"),
    api("/api/admin/sessions")
  ]);

  currentAcademicData = academics;

  currentSubjects = findArray(subjects, ["subjects"]);
  currentAssignments = findArray(assignments, ["assignments"]);
  currentTeachers = findArray(teachers, ["teachers", "users"]);
  currentSessions = findArray(sessions, ["sessions"]);

  if (!currentAcademicData.sessions?.length) {
    currentAcademicData.sessions = currentSessions;
  }

  return currentAcademicData;
}

function setView(viewId, role) {
  const views = role === "admin"
    ? Object.keys(adminViews)
    : Object.keys(teacherViews);

  views.forEach(id => {
    const element = $(id);

    if (element) {
      element.classList.toggle("hidden", id !== viewId);
    }
  });

  document.querySelectorAll("[data-view]").forEach(button => {
    button.classList.toggle(
      "active",
      button.dataset.view === viewId
    );
  });

  if (role === "admin") {
    loadAdminView(viewId).catch(
      error => showMessage(error.message, "error")
    );
  } else {
    loadTeacherView(viewId).catch(
      error => showMessage(error.message, "error")
    );
  }
}

function showDashboardForRole() {
  showPanel("dashboardPanel");

  const isAdmin = currentUser?.role === "admin";

  $("adminDashboard")?.classList.toggle("hidden", !isAdmin);

  $("teacherDashboard")?.classList.toggle(
    "hidden",
    !isAdmin && currentUser?.role !== "teacher"
  );

  const name =
    currentUser?.full_name ||
    currentUser?.username ||
    "";

  $("userInfo").textContent =
    `${name} — ${isAdmin ? "Administrateur" : "Enseignant"}`;

  if (isAdmin) {
  setView("adminOverview", "admin");
} else {
  setView("teacherOverview", "teacher");
}
}

async function loadAdminView(viewId) {
  const view = adminViews[viewId];
  if (!view) return;

  const target = $(view.target);
  if (!target) return;

  target.innerHTML = `<p class="help">Chargement...</p>`;

  if (viewId === "sessionsView") {
    await renderSessions(target);
    return;
  }

  if (viewId === "teachersView") {
    await renderTeachers(target);
    return;
  }

  if (viewId === "academicsView") {
    await renderAcademics(target);
    return;
  }

  if (viewId === "candidatesView") {
    await renderCandidates(target);
    return;
  }

  if (viewId === "deadlinesView") {
    await renderDeadlines(target);
    return;
  }

  if (
    viewId === "progressView" ||
    viewId === "adminOverview"
  ) {
    await renderProgress(target);
    return;
  }

  if (viewId === "correctionsView") {
    await renderAdminCorrections(target);
    return;
  }

  if (viewId === "resultsView") {
    await renderResults(target);
    return;
  }

  if (viewId === "statisticsView") {
    await renderStatistics(target);
    return;
  }

  if (viewId === "roomsView") {
    await renderRooms(target);
    return;
  }
}

async function renderSessions(target) {
  const data = await api("/api/admin/sessions");

  currentSessions = findArray(data, ["sessions"]);

  target.innerHTML = `
    <h3>Créer une session académique</h3>

    <form id="sessionForm">
      <label for="sessionName">
        Session (ex. 2027-2028)
      </label>

      <input
        id="sessionName"
        name="name"
        required
        pattern="[0-9]{4}-[0-9]{4}"
        placeholder="2027-2028"
      >

      <button type="submit">Créer la session</button>

<div
  id="sessionFormMessage"
  class="message hidden"
  role="status"
  aria-live="polite">
</div>
    </form>

    <h3>Sessions enregistrées</h3>

    ${renderTable(
      currentSessions,
      ["name", "is_active", "created_at"]
    )}

    <div class="action-list">
  ${currentSessions.map(row => `
    <div class="session-action">
      <button
        type="button"
        class="secondary"
        data-action="activate-session"
        data-id="${escapeHtml(row.id)}"
        ${Number(row.is_active) === 1 ? "disabled" : ""}
      >
        Activer ${escapeHtml(row.name)}
      </button>
      
