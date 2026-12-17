# Quetzal : mode évaluation, étape 1, la liste de classe

> Spec de conception, écrite le 17/12/2026 pour l'issue #146 (étape 1 sur 5).
> Validée par Sylvain le même jour. Elle complète la spec du quiz
> (`2026-11-08-quetzal-module-quiz-design.md`) sans en rouvrir aucune décision.

## 1. Objectif

Elda crée ses classes une fois. Elle lance une séance du quiz actuel, en défi ou
en contrôle, liée à une classe. Chaque élève entre en choisissant son nom dans la
liste, et un nom ne peut pas être pris deux fois.

C'est la base des étapes suivantes de #146 : le temps personnalisé de l'étape 2
lit l'aménagement de l'élève, le récapitulatif de l'étape 3 et le carnet de
l'étape 5 ont besoin d'un élève qui existe d'une séance à l'autre.

## 2. Ce que les réponses d'Elda ont fixé (17/12)

- Aucun logiciel de notes : elle vise le privé et un public d'étudiants, avec des
  plateformes maison. L'export (étape 3) sera générique.
- Pas de contrat en cours : aucune liste à importer. On développe sur des listes
  fictives.
- Les homonymes existent : on les distingue par le nom.
- Aménagement de temps : aucun par défaut, le tiers-temps, ou un temps en plus
  réglable.
- Chaque élève a son propre appareil.

## 3. Périmètre

### 3.1 Dans le périmètre

- Créer, renommer et supprimer une classe ; ajouter, modifier et supprimer un
  élève, avec son aménagement de temps.
- Lier une séance à une classe à sa création.
- Entrer dans une séance liée en choisissant son nom.
- Voir, sur l'écran d'animation, qui est entré, et libérer un nom.

### 3.2 Hors périmètre

- **Importer une liste** : aucune n'existe, et son format est inconnu.
- **Reprendre après un rechargement de page** : étape 2. Le jeton invité ne vit
  que dans l'état React (`CLAUDE.md` § 14) ; un rechargement oblige donc à
  rechoisir son nom, et l'enseignante doit le libérer. L'étape 2 amendera § 14
  pour le seul jeton invité, dans une PR à part.
- **Appliquer l'aménagement de temps** : étape 2. Il est enregistré ici, lu là-bas.
- **Le récapitulatif par élève et l'export** : étape 3.
- Les comptes `learner`, et toute liste partagée avec un autre module.
- Le journal d'audit des invités : issue #147.

## 4. Décisions

### L1. La liste, plus l'entrée par son nom dans le quiz actuel

L'étape livre quelque chose qu'Elda utilise dès qu'elle a une classe, et le retour
de séance montre de vrais noms. Le prix : on touche le parcours d'entrée d'un
module en production. Une séance sans classe garde exactement le parcours
d'aujourd'hui.

### L2. La liste vit dans le module quiz, pas au noyau

La séance qui utilise une classe est une donnée du quiz : le noyau ne pourrait
jamais vérifier qu'un élève a le droit d'entrer dans une séance, et le module
devrait le faire de toute façon. Reste la règle de D12 et de #28 : pas de
capacité au noyau avant un vrai second utilisateur.

Le prix, nommé : le jour où un autre module en aura besoin, les tables
monteront au noyau en *expand / contract*, comme les images (#81, quatre
déploiements).

### L3. Prénom obligatoire, nom facultatif, affichés tels quels

Le nom affiché est le prénom, suivi du nom s'il y en a un. Il tient en
**32 caractères**, la limite déjà en vigueur pour le nom d'un invité
(`Quiz_Member.displayName`, jeton invité).

Deux élèves d'une même classe ne peuvent pas avoir le même nom affiché, à la
casse, aux accents et aux espaces près : sur l'écran de l'élève, « Léa M. » et
« lea m. » ne se distinguent pas. La comparaison réutilise la normalisation de
D2 (accents et casse insensibles, `ñ` intact).

Le formulaire guide sans verrouiller : « l'initiale suffit, davantage seulement
pour départager ». C'est le mot d'Elda, « distinguer par le nom ». Rien
n'empêche de saisir des noms complets, et c'est assumé.

### L4. L'aménagement de temps : aucun, tiers-temps, ou un pourcentage

Trois formes : `none` (par défaut), `one_third` (exactement un tiers, pas 33 %),
`custom` avec un pourcentage entier de **1 à 900**.

- Un pourcentage et non des minutes : des minutes n'ont pas de sens sur une
  question de trente secondes, et l'étape 2 offrira un délai par question ou
  global. Un pourcentage vaut pour les deux.
- Le tiers-temps à part, et exact : 33 % ferait perdre onze secondes sur une
  épreuve de cinquante-cinq minutes.
- 900 % : un délai multiplié par dix, l'ampleur que WCAG 2.2.1 demande pour un
  délai réglable. L'étape 2 pourra s'y appuyer.

### L5. Une séance liée à une classe se joue en solo

Un élève est un participant, jamais réparti dans une équipe (D4 ne s'applique
pas). Chaque élève a son appareil (§ 2). Une classe compte **60 élèves au plus** :
le plafond d'invités du quiz, mesuré (#82) et appliqué à l'entrée (#75). Une
séance liée prend ce plafond quel que soit le `maxParticipants` reçu.

### L6. Les noms passent par le WebSocket, jamais par une route publique

Une requête HTTP sans compte n'a pas de locataire (`tenant.middleware.ts` ne lit
que le jeton de connexion) : une route publique de module ne peut rien lire de
cloisonné. Le parcours est donc :

1. L'élève appuie sur « Entrer ». Sa page demande un jeton invité, comme
   aujourd'hui.
2. À la connexion, le serveur voit que la séance est liée à une classe : il ne
   place pas l'élève, il lui envoie la liste des noms.
3. L'élève choisit son nom et confirme. Sa page envoie le message `claim`.
4. Le serveur vérifie que l'élève est dans la classe de la séance et que son
   nom est libre, puis le place.

Les noms ne partent qu'aux porteurs d'un jeton invité de cette séance, et
seulement tant qu'on peut la rejoindre (ouverte ou en cours). Le QR d'une
séance liée porte `roster=1`, qui épargne à l'élève un champ « ton nom » inutile.
Ce n'est qu'un confort : sans lui, la page affiche quand même la liste dès que
le serveur l'envoie.

### L7. Un nom déjà pris est refusé, et l'enseignante le libère

L'élève lit « Ce nom est déjà pris. Préviens ton enseignante. » L'enseignante voit
sur son écran qui est entré, et libère un nom d'un geste (téléphone éteint,
changement d'appareil, rechargement). L'élève qui le reprend retrouve sa place et
ses réponses.

L'autre voie, « le nouvel appareil prend la place », laisserait un élève répondre
à la place d'un autre pendant une évaluation : écartée.

⛔ **Libérer déconnecte l'appareil qui tenait le nom.** Une réponse n'est pas
revérifiée contre l'appartenance (`answer-question.use-case.ts` lit le
participant posé sur la socket à l'entrée) : sans cette déconnexion, l'ancien
appareil continuerait de répondre.

Deux appareils qui choisissent en même temps un nom libéré : un seul l'obtient,
par une écriture conditionnelle (§ 5, `holderGuestId`).

**Complété après la relecture indépendante du 17/12**, qui a trouvé trois trous :

- ⛔ **Dans une séance liée, une réponse revérifie qui tient le nom.** La
  déconnexion seule ne suffit pas : une libération qui tombe entre l'écriture du
  siège et l'entrée de la socket dans sa sous-salle la manque. La passerelle
  relit aussi le porteur une fois la socket dans sa sous-salle, et coupe un
  appareil qui ne le tient plus, en ne le disant qu'à lui.
- **Un appareil, un nom, tenu par la base** (`@@unique([sessionId,
  holderGuestId, tenantId])`) : deux `claim` simultanés du même appareil lui
  donnaient deux noms, la règle ne vivant que dans une lecture.
- **La libération est conditionnelle au porteur lu**, et ne retire que son
  membre : un double clic sur « Libérer » évinçait l'appareil qui venait de
  reprendre le nom. Seuls les appareils du porteur libéré sont prévenus et
  coupés, jamais un appareil qui aurait repris le nom entre-temps.

**Limite connue, assumée pour l'étape 1** (seconde relecture du 17/12) : la
vérification du porteur et l'écriture de la réponse ne sont pas une seule
écriture. Si l'enseignante libère le nom ET qu'un autre appareil le reprend
dans les millisecondes où une réponse de l'ancien appareil est en vol, cette
réponse est enregistrée sur la place de l'élève. L'étape 2 réécrit le passage
(chacun à son rythme) et avec lui l'écriture des réponses : la condition sur le
porteur y entrera.

### L8. Aucun changement au noyau : le jeton porte un nom neutre

Pour une séance liée, la page demande son jeton avec le nom neutre « Invité »,
celui que l'entrée WS du quiz prend déjà quand le jeton n'en porte pas. Le vrai
nom vient de la classe, au `claim`. Le jeton et le journal d'audit ne portent
donc aucun nom d'élève pour ces séances (voir #147).

Le prix : pour ces séances, le `displayName` du jeton ne veut rien dire. C'est
écrit là où il est posé.

### L9. La classe n'est pas figée par la séance

Au contraire de la banque (D10) : modifier un élève ne change le sens d'aucune
réponse. Un élève ajouté pendant une séance peut y entrer.

Limite connue : le nom d'un élève est copié sur son participant à son entrée
(`Quiz_Member.displayName`). Renommer l'élève après coup ne renomme pas sa
participation à une séance passée.

### L10. Supprimer un élève supprime ses résultats

Supprimer un élève supprime ses participations et leurs réponses. Supprimer une
classe supprime ses élèves. Une séance garde son historique : seul son lien vers
la classe est vidé, comme pour `deckId`. La confirmation dit combien de
participations partent.

L'anonymisation est écartée : « Participant 3 » dans une classe de douze se
reconnaît. Le prix : c'est irréversible, et les statistiques d'une séance passée
changent.

**Pas pendant une séance** (relectures du 17/12) : supprimer une classe qu'une
séance non terminée utilise, brouillon compris, ou un élève assis dans une telle
séance, est refusé (409 `roster_in_use_error`). Sans ce refus, les appareils sans
place attendaient sur un écran sans issue, l'élève supprimé perdait sa place sans
rien lire, et un brouillon perdait sa classe sans le dire.

## 5. Modèle de données

Préfixe `Quiz_`, `tenantId` sur toute table, clé `@@id([id, tenantId])`,
identifiants par `newId()`, `String` + CHECK + Zod (`CLAUDE.md` § 7 et § 9).
La migration ne fait qu'**ajouter** des tables et des colonnes facultatives :
rien ne casse pendant que l'ancienne instance sert encore (#52).

| Table | Rôle | Points à ne pas laisser au hasard |
|---|---|---|
| `Quiz_Roster` | une classe | `name` (1 à 60 caractères) · `createdBy` |
| `Quiz_Student` | un élève | `rosterId`, supprimé avec sa classe · `firstName` · `lastName` nullable · `nameKey`, le nom affiché normalisé (L3), `@@unique([rosterId, nameKey, tenantId])` · `extraTimeKind` CHECK `('none','one_third','custom')` · `extraTimePercent` nullable, CHECK « rempli si et seulement si `custom`, entre 1 et 900 » |
| `Quiz_Session` | + `rosterId` nullable | ⛔ `ON DELETE SET NULL ("rosterId")`, SQL écrit à la main, même raison que `deckId` (migration `20261113150000`) |
| `Quiz_Participant` | + `studentId` nullable, + `holderGuestId` nullable | `studentId` supprimé avec l'élève (L10), `@@unique([sessionId, studentId, tenantId])` · `holderGuestId` : l'invité qui tient le nom ; le prendre est une écriture conditionnelle « là où il est vide » (L7) ; `@@unique([sessionId, holderGuestId, tenantId])`, un appareil un nom (les NULL restent distincts) |

## 6. Contrat

Routes HTTP, toutes réservées à `owner` et `creator` :

- `GET`, `POST /api/modules/quiz/rosters`
- `GET`, `PATCH`, `DELETE /api/modules/quiz/rosters/:id` ; le `GET` rend les élèves
  triés, avec leur nombre de participations (L10)
- `POST /api/modules/quiz/rosters/:id/students`
- `PATCH`, `DELETE /api/modules/quiz/rosters/:id/students/:studentId`
- `POST /api/modules/quiz/sessions` accepte un `rosterId` facultatif
- `POST /api/modules/quiz/sessions/:id/students/:studentId/release`

WebSocket :

- `ws:claim`, réservé à `guest` : `{ studentId }`.
- L'état de la salle porte la classe d'une séance liée : chaque élève, son nom
  affiché et s'il est pris. `null` pour une séance sans classe.
- Un refus de `claim` porte le nom de l'erreur du domaine, que l'écran traduit,
  jamais un message technique.
- Libérer un nom prévient l'appareil qui le tenait, puis le déconnecte (L7).

Catalogues `fr`, `en`, `es`, parité obligatoire. À l'écran : « Classe » et
« élève ».

## 7. Accessibilité

- Le choix du nom est un groupe de boutons radio natifs dans un `fieldset` dont
  la légende pose la question (RGAA 11.5 et 11.6), suivi d'un bouton de
  confirmation : un appui raté ne prend pas le nom d'un autre.
- Cibles larges (spec du quiz, § 8, point 3).
- Le refus d'un nom est annoncé sans déplacer le focus.
- Chaque bouton « Libérer » porte le nom de l'élève dans son nom accessible.
- Sylvain teste chaque composant avec NVDA et VoiceOver.

## 8. Tests

TDD strict, commits `test:` avant `feat:` (`CLAUDE.md` § 5). En rouge d'abord :

- **Domaine** : nom affiché et sa limite, clé normalisée (casse, accents, espaces,
  `ñ` intact), aménagement et ses bornes, ordre alphabétique selon la langue,
  règle de prise d'un nom (libre, déjà pris, retour du même invité, élève hors
  de la classe).
- **Cas d'usage**, contre des doublures : gérer les classes, créer une séance
  liée, entrer sans être placé, prendre un nom, libérer.
- **Intégration** contre un vrai Postgres : unicité du nom, cascades de
  suppression, `rosterId` vidé sans toucher `tenantId`, prise concurrente d'un
  nom libéré, cloisonnement par locataire.
- **De bout en bout** : Elda crée une classe et une séance liée ; un élève entre
  par son nom ; un second appareil est refusé sur le même nom ; Elda le libère ;
  l'élève revient et retrouve ses réponses.
