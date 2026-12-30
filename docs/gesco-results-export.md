# Transfert des résultats publiés d'Examens Diocésains vers GESCO

GESCO demeure la source officielle des bulletins et des inscriptions. Ce transfert transmet une publication finale d'Examens Diocésains vers une séquence GESCO choisie explicitement par l'administration (séquence 4 ou 5).

## Parcours

1. L'administrateur choisit la session, l'examen et la classe locale.
2. Il renseigne l'identifiant de l'année GESCO, charge les classes autorisées et choisit la classe cible.
3. Il choisit explicitement la séquence 4 ou 5 et saisit la date réelle de l'examen. GESCO vérifie que cette date appartient bien à la séquence choisie dans son calendrier officiel ; aucune règle de correspondance n'est inventée.
4. L'aperçu lit uniquement la dernière publication finale d'Examens Diocésains.
5. Chaque candidat doit déjà être lié à un identifiant GESCO pour l'année choisie. Chaque matière doit correspondre à une seule attribution locale et chaque note de la publication doit être présente et comprise entre 0 et 20.
6. L'administrateur vérifie l'aperçu et confirme. Le serveur reconstruit le plan, compare le jeton d'aperçu, puis envoie les résultats à GESCO avec la clé de service conservée côté serveur.

## Routes

- `POST /api/admin/gesco/exam-results/preview`
- `POST /api/admin/gesco/exam-results/import`

L'accès est réservé à un administrateur connecté. Les appels vers GESCO sont exécutés côté serveur avec `GESCO_API_URL` et `GESCO_EXAMENS_SHARED_SECRET`. La clé n'est jamais exposée au navigateur.

## Intégrité

- Seules les publications finales (`is_finalized = 1`) sont exportées.
- Les identifiants élèves sont rapprochés par liaison GESCO et année scolaire, jamais par nom.
- Les candidats non liés, les notes absentes, les matières ambiguës ou les publications incomplètes bloquent tout l'envoi.
- Les résultats sont envoyés vers la table dédiée de remplacements GESCO ; les évaluations et notes scolaires originales ne sont pas modifiées.
- Une même publication ne peut être importée deux fois dans la même classe et séquence. Si la réponse réseau est perdue après un import réussi, une nouvelle tentative est reconnue comme déjà importée.
- GESCO remet la période en brouillon. Son bulletin doit être recalculé et publié dans GESCO après réception.

L'envoi ne déploie pas une modification de données à lui seul : il s'effectue uniquement après confirmation explicite dans l'interface.
