
const CACHE_NAME = "examens-diocesains-v9";
const CACHE_PREFIX = "examens-diocesains-";

const APP_FILES = [
  "/",
  "/index.html",
  "/manifest.json",
  "/style.css",
  "/app.js",
  "/offline-marks.js",
  "/offline-sync.js",
  "/icon.svg",
  "/logo%20cosatho.png"
];

// ======================================================
// 1. INSTALLATION
// ======================================================

self.addEventListener("install", event => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);

      // Télécharger les fichiers disponibles individuellement.
      // Un fichier manquant ne bloque pas toute l'installation.
      await Promise.all(
        APP_FILES.map(async file => {
          try {
            const response = await fetch(file, {
              cache: "reload"
            });

            if (
              response.ok &&
              response.type === "basic"
            ) {
              await cache.put(file, response);
            }
          } catch (error) {
            console.warn(
              `Fichier non mis en cache : ${file}`,
              error
            );
          }
        })
      );

      await self.skipWaiting();
    })()
  );
});

// ======================================================
// 2. ACTIVATION
// ======================================================

self.addEventListener("activate", event => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();

      // Supprimer uniquement les anciennes versions
      // du cache appartenant à cette application.
      await Promise.all(
        keys
          .filter(key =>
            key.startsWith(CACHE_PREFIX) &&
            key !== CACHE_NAME
          )
          .map(key => caches.delete(key))
      );

      await self.clients.claim();
    })()
  );
});

// ======================================================
// 3. INTERCEPTION DES REQUÊTES
// ======================================================

self.addEventListener("fetch", event => {
  const request = event.request;

  let url;

  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Ne jamais intercepter :
  // - les requêtes autres que GET ;
  // - les requêtes vers un autre domaine ;
  // - les routes API ;
  // - les requêtes contenant des informations sensibles.
  if (
    request.method !== "GET" ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/api/") ||
    request.headers.has("Authorization")
  ) {
    return;
  }

  event.respondWith(
    (async () => {
      try {
        // Priorité au réseau pour obtenir les dernières versions.
        const response = await fetch(request);

        if (
          response.ok &&
          response.type === "basic" &&
          response.headers.get("Cache-Control")
            ?.toLowerCase()
            .includes("no-store") !== true &&
          response.headers.get("Vary") !== "*"
        ) {
          // Ne pas mettre en cache les réponses personnalisées.
          const cacheControl =
            response.headers.get("Cache-Control") || "";

          const isPrivate =
            /\bprivate\b/i.test(cacheControl);

          if (!isPrivate) {
            const cache = await caches.open(CACHE_NAME);

            await cache.put(
              request,
              response.clone()
            );
          }
        }

        return response;

      } catch (error) {
        // En cas d'indisponibilité réseau,
        // rechercher une version précédemment enregistrée.
        const cached = await caches.match(request);

        if (cached) {
          return cached;
        }

        // Pour une navigation, afficher la page principale.
        if (request.mode === "navigate") {
          const fallback = await caches.match("/index.html");

          if (fallback) {
            return fallback;
          }
        }

        return new Response(
          "Contenu indisponible hors connexion.",
          {
            status: 503,
            headers: {
              "Content-Type": "text/plain; charset=utf-8",
              "Cache-Control": "no-store"
            }
          }
        );
      }
    })()
  );
});
