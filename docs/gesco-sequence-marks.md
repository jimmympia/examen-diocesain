# Transfert des notes séquentielles GESCO vers Examens Diocésains

GESCO reste la source officielle des évaluations et des bulletins séquentiels. Examens Diocésains n'importe que les moyennes par matière provenant d'un bulletin GESCO officiellement publié.

## Parcours administratif

1. L'administrateur choisit la session Examens, l'examen et la classe locale, saisit l'identifiant de l'année GESCO puis charge la liste sécurisée des classes GESCO. Il choisit ensuite le groupe de classe GESCO et la séquence 4 ou 5, selon la règle applicable à la classe. Le choix reste explicite pour l'administrateur ; aucune correspondance automatique classe/séquence n'est inventée.
2. L'aperçu récupère les notes auprès de GESCO côté serveur. La clé d'intégration n'est jamais envoyée au navigateur.
3. Les élèves sont rapprochés uniquement par `gesco_student_id` et `gesco_school_year_id`. Une correspondance de classe et de session est également exigée.
4. Les matières sont rapprochées par libellé normalisé exact. Une matière absente ou ambiguë bloque le transfert ; aucun rapprochement approximatif n'est appliqué.
5. L'aperçu signale toute note déjà présente. Une note existante n'est jamais remplacée, même si elle est verrouillée.
6. L'import exige une confirmation explicite et le jeton de l'aperçu le plus récent. L'API relit GESCO avant d'insérer les notes.

## Routes administratives

- `GET /api/admin/gesco/classes?schoolYearId=…` (proxy sécurisé de la liste des classes)
- `POST /api/admin/gesco/sequence-marks/preview`
- `POST /api/admin/gesco/sequence-marks/import`

Les deux routes nécessitent une session administrateur valide. L'import est refusé si une seule ligne de l'aperçu présente un conflit, si le jeton ne correspond plus aux données relues ou si la confirmation explicite manque.

## Intégrité des notes

Seules les séquences 4 et 5 sont admises dans le transfert vers les examens. La correspondance exacte entre chaque classe et la séquence à retenir doit être confirmée par l'établissement. Un transfert est limité à 5 000 notes afin de garder une taille de lot D1 maîtrisée ; un périmètre plus important doit être traité séparément. Les notes importées doivent être comprises entre 0 et 20 et sont insérées verrouillées. Les moyennes absentes ne sont jamais transformées en zéro. Les lignes de notes déjà présentes restent intactes. L'insertion, le journal `integration_sync_audit` (action `marks_import`) et le journal `audit_logs` sont exécutés dans le même lot D1.

Cette première version ne crée pas automatiquement les candidats et n'effectue pas de correspondance floue des matières. Les candidats doivent déjà être liés à GESCO pour l'année concernée ; toute matière non appariée doit être résolue avant l'import.
