# Plan : le passage d'une évaluation (#146, étape 2)

> Exécute la spec `docs/superpowers/specs/2026-12-18-quetzal-quiz-evaluation-passage-design.md`.
> Une PR, `feat/quiz-evaluation`, rebasée sur `main` après la fusion de #148.
> Chaque cycle : un commit `test:` vu rouge, puis un commit `feat:` ou `fix:`.
> Identifiants en anglais ; le code existant du quiz garde les siens.

## Tâche 1 : fermer la limite de l'étape 1 (E10), avant tout le reste

La spec l'exige : si le client cloisonné ne tient pas une transaction, la
décision revient à Sylvain avant d'écrire le reste.

1. **Intégration** : dans `getTenantScopedPrisma().$transaction(async (tx) => …)`,
   une lecture ne voit que le locataire courant et une écriture vers un autre
   locataire est refusée. L'oracle doit pouvoir rougir : le refaire passer par
   le client racine dans la transaction le fait échouer.
2. **Intégration, le cas de L7** : une transaction de test libère le nom et tient
   la ligne du participant sans valider ; une réponse de l'ancien appareil part
   pendant ce temps ; la libération valide. Attendu : la réponse est refusée
   (`SeatNotHeldError`). Rouge sur le code actuel, qui lit puis écrit sans
   attendre le verrou.
3. `enregistrerReponse` reçoit le porteur attendu (`null` hors séance liée) et
   ouvre une transaction par une écriture conditionnelle sur le participant
   (`updateMany` sur `id` et `holderGuestId`). Zéro ligne : refus. Le port, la
   doublure et `AnswerQuestionUseCase` suivent.

## Tâche 2 : le domaine, pur

Sous `packages/module-quiz/src/domain/`.

1. `session-mode.ts` : `evaluation` rejoint les modes. `scoring.ts` : une
   évaluation se note comme un contrôle (1 ou 0, aucun bonus).
2. `evaluation-settings.ts` : `EVALUATION_TIMINGS` (`none`, `per_question`,
   `global`), les bornes (par question 5 à 1 800 s ; global 60 à 14 400 s ;
   défaut par question 20 s) et `evaluationSettings(...)`, qui refuse : un
   réglage hors évaluation, une évaluation sans réglage ou sans classe, une
   durée globale absente, en trop ou hors bornes, le retour en temps par
   question.
3. `time-limit.ts` : la résolution au figement connaît l'évaluation. Par
   question : ses bornes ; sans limite ou global : `null`. Le délai d'une
   question de banque monte à 1 800 s (`QUESTION_TIME_LIMIT_MAX`, le DTO cesse
   de le borner en dur).
4. `attempt-clock.ts` : le facteur d'aménagement (1, 4/3 exact, 1 + p/100) et
   l'échéance arrondie à la milliseconde supérieure, pour l'épreuve et pour une
   question.
5. `attempt.ts` : l'état d'une copie à un instant donné. Close ou non, et
   pourquoi (remise, échue, terminée) ; la question courante en passage
   linéaire ; les gestes permis (suivante, aller à, marquer, répondre, remettre)
   selon le réglage et l'option de retour ; la recevabilité d'une écriture,
   grâce comprise (`accueilDeLaReponse`) ; la durée restante qui fait foi.
6. Les erreurs nouvelles, ajoutées au test « chaque erreur hérite de
   `DomainError` ».

## Tâche 3 : les données

1. Schéma (`models.prisma`) et migration : colonnes de `Quiz_Session`, CHECK de
   `mode` remplacée, `Quiz_Attempt`, `Quiz_AttemptQuestion`,
   `Quiz_Participant.seatKeyHash`. CHECK écrites à la main ; `prisma migrate
   diff` ne doit voir aucune différence.
2. Port `domain/ports/attempt.repository.ts` : commencer (une seule copie par
   participant, la seconde rend la première), lire la copie et ses questions,
   ouvrir une question (une seule ligne par question), la clore, la marquer,
   remettre ; écrire une réponse **réécrite** sous la condition du porteur
   (même transaction que la tâche 1, score ajusté de l'écart de points).
   Doublure en mémoire, testée comme les autres.
3. `infrastructure/prisma-attempt.repository.ts`, en intégration : unicités,
   cascades depuis le participant, cloisonnement, deux réécritures concurrentes
   d'une même réponse qui laissent un score juste.
4. Dépôt des séances : création avec les réglages d'évaluation ; l'empreinte de
   clé de place (écrire, trouver par empreinte, passer à un nouvel invité sous
   condition, effacer à la libération).

## Tâche 4 : les cas d'usage

1. `ManageSessionUseCase.create` valide les réglages (tâche 2.2) ; `start` fige
   avec les bornes du mode.
2. `StartAttemptUseCase` : pas avant `en-cours` ; l'élève tient son nom ;
   l'aménagement copié depuis sa fiche ; l'échéance globale ; un second appel
   rend la copie déjà commencée.
3. `AttemptNavigationUseCase` : suivante (clôt et ouvre, une question sans
   réponse est passée), aller à, marquer, remettre, selon `attempt.ts`.
4. `AnswerInAttemptUseCase` : recevabilité par la copie, réponse réécrite,
   points du contrôle, `elapsedMs` depuis la première ouverture.
5. La clé de place : un port `SeatKeys` (tirer, empreinte), son adaptateur sur
   `node:crypto` ; `ClaimStudentUseCase` rend la clé ; `ResumeSeatUseCase`
   reprend par la clé (renouvelée, un seul gagnant) ; `ReleaseStudentUseCase`
   efface l'empreinte.
6. La vue d'animation d'une évaluation dit combien d'élèves composent encore,
   pour la confirmation de « Terminer ».

## Tâche 5 : présentation

1. DTO : réglages d'évaluation à la création ; messages `start-attempt`,
   `show-question`, `next`, `flag`, `submit`, `resume`. Manifeste : chaque
   message `ws:` réservé à `guest`.
2. Passerelle : les messages de la copie, tout vers la sous-salle de l'élève ;
   l'état de copie par liste blanche (ni `isCorrect`, ni points, ni score, ni
   réponse juste) ; en évaluation, l'accusé de réponse dit « enregistrée » et
   rien d'autre ; la clé ne part qu'à la socket qui a pris ou repris le nom ; la
   reprise coupe les appareils de l'ancien invité.
3. Écrans :
   - création d'une séance : mode Évaluation, classe obligatoire, réglage de
     temps, durée globale, défaut par question à 20 s, case « peut revenir sur
     les questions » absente en temps par question ; éditeur de banque jusqu'à
     30 min ;
   - page de l'élève : attente du lancement, « Commencer », la question, la
     frise, « à revoir », « Suivante » ou « Passer », « Rendre ma copie » et son
     récapitulatif, le minuteur et ses jalons, l'écran de copie close ; la clé
     en `sessionStorage` et la reprise ;
   - écran d'animation : pas de « question suivante » en évaluation, « Terminer »
     avec le nombre d'élèves qui composent encore.
4. Catalogues `fr`, `en`, `es`.

## Tâche 6 : de bout en bout

Playwright, le scénario de la spec § 8 : une classe avec un élève en
tiers-temps, une évaluation en temps global avec retour, deux élèves ; l'un
répond, marque, revient et rend sa copie ; l'autre recharge et reprend sur la
même question, chrono en marche ; Elda termine ; aucun résultat vu par un élève.

## Avant la PR

Typecheck, lint, unitaires, contrat, intégration, e2e, verts et lus par leur
code de sortie. Relecture par un agent indépendant, sans mon contexte. Sylvain
teste les écrans avec NVDA et VoiceOver.
