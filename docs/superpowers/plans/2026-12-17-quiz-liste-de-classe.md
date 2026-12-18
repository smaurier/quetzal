# Plan : la liste de classe du quiz (#146, étape 1)

> Exécute la spec `docs/superpowers/specs/2026-12-17-quetzal-quiz-liste-de-classe-design.md`.
> Une PR, `feat/quiz-roster`. Chaque cycle : un commit `test:` vu rouge, puis un
> commit `feat:`. Identifiants en anglais ; le code existant du quiz garde les
> siens.

## Tâche 1 : le domaine, pur

Fichiers neufs sous `packages/module-quiz/src/domain/`.

1. `student-name.ts` : `studentName(firstName, lastName)` rend le nom nettoyé
   (espaces rognés et resserrés), son affichage et sa clé, ou un refus nommé.
   Tests : prénom vide refusé ; nom vide ou d'espaces vaut « pas de nom » ;
   affichage au-delà de 32 caractères refusé ; « Léa M. » et « lea  m. » ont la
   même clé ; `ñ` garde sa clé distincte de `n`.
2. `extra-time.ts` : `extraTimeOf(kind, percent)` valide l'aménagement.
   Tests : `none` et `one_third` sans pourcentage ; `custom` exige un entier de 1
   à 900 ; un pourcentage sur `none` est refusé.
3. `roster-order.ts` : `sortStudents(students, locale)`. Tests : ordre par nom
   affiché selon la langue (« Élodie » avant « Fabien », pas après « Zoé ») ;
   le tri ne modifie pas l'entrée.
4. `claim.ts` : `decideClaim(...)` rend `create`, `take`, `already-held-by-you`,
   ou un refus `taken` / `not-in-roster`. Tests : un élève hors de la classe ;
   personne ne le tient ; tenu par le même invité ; tenu par un autre ; libéré
   (participant existant, porteur vide).
5. Erreurs : `RosterNotFoundError`, `StudentNotFoundError`,
   `InvalidStudentNameError`, `StudentNameTakenError`, `InvalidExtraTimeError`,
   `RosterFullError`, `StudentNotInRosterError`, `StudentAlreadyHeldError`,
   `NotARosterSessionError`, `RosterSessionNeedsClaimError`, ajoutées au test
   « chaque erreur hérite de `DomainError` ».

## Tâche 2 : les classes, cas d'usage et dépôt

1. Port `domain/ports/roster.repository.ts`, doublure en mémoire dans
   `application/testing/` (testée comme les autres doublures).
2. `application/manage-roster.use-case.ts` : lister, créer, renommer, supprimer
   une classe ; ajouter, modifier, supprimer un élève. Tests contre la doublure :
   nom en double refusé, 61e élève refusé, aménagement invalide refusé,
   élève d'une autre classe introuvable.
3. Schéma Prisma (`Quiz_Roster`, `Quiz_Student`, colonnes ajoutées à
   `Quiz_Session` et `Quiz_Participant`) et migration additive, CHECK et
   `SET NULL ("rosterId")` écrits à la main.
4. `infrastructure/prisma-roster.repository.ts`, en intégration contre
   Postgres : unicité de la clé, cascades, nombre de participations, cloisonnement.

## Tâche 3 : la séance liée

1. `ManageSessionUseCase.create` accepte `rosterId` (classe inconnue refusée) ;
   la vue de salle porte la classe : chaque élève, son nom, pris ou non.
2. `JoinSessionUseCase.enter` : sur une séance liée, retrouve l'invité déjà
   placé, sinon le laisse en attente de son nom. `execute` refuse une séance liée
   (`RosterSessionNeedsClaimError`) : rien ne place un invité anonyme dans une
   classe.
3. `ClaimStudentUseCase` : prend un nom (création du participant, ou reprise d'un
   nom libéré par écriture conditionnelle), réessaie sur une course perdue.
4. `ReleaseStudentUseCase` : vide le porteur et retire ses membres, rend le
   participant libéré pour que la présentation déconnecte l'appareil.
5. Dépôt des séances, en intégration : création avec `rosterId`, prise
   concurrente d'un nom libéré (un seul gagnant), libération, `rosterId` vidé à
   la suppression de la classe sans toucher `tenantId`.

## Tâche 4 : présentation

1. `RosterController` et DTO Zod ; `SessionController` : `rosterId` à la
   création, route de libération ; manifeste (`http:` et `ws:claim`).
2. Passerelle : `enter` à la connexion, message `claim`, état de salle avec la
   classe, libération qui prévient puis déconnecte la salle du participant.
3. Écrans : page des classes et de leurs élèves ; choix d'une classe à la
   création d'une séance ; panneau de la classe sur l'écran d'animation ; choix
   du nom sur la page de l'élève (`roster=1` dans le lien du QR).
4. Catalogues `fr`, `en`, `es`.

## Tâche 5 : de bout en bout

Playwright : classe créée, séance liée, un élève entre par son nom, un second
appareil est refusé, Elda libère le nom, l'élève revient et retrouve sa réponse.

## Avant la PR

Typecheck, lint, unitaires, contrat, intégration, e2e, verts et lus par leur
code de sortie. Relecture par un agent indépendant, sans mon contexte. Sylvain
teste les écrans avec NVDA et VoiceOver.
