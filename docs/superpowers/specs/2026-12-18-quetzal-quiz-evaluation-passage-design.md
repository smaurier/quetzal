# Quetzal : mode évaluation, étape 2, le passage

> Spec de conception, écrite le 18/12/2026 pour l'issue #146 (étape 2). Décisions
> tranchées par Sylvain le même jour. Elle amende la spec du quiz
> (`2026-11-08-quetzal-module-quiz-design.md` : D6, § 3.2, § 3.3) et celle de
> l'étape 1 (`2026-12-17-quetzal-quiz-liste-de-classe-design.md`, § 3.2 : la
> reprise passe par une clé de place, pas par un amendement de `CLAUDE.md` § 14).

## 1. Objectif

Elda lance une évaluation liée à une classe. Chaque élève appuie sur
« Commencer » et avance à son rythme, avec son temps à lui, aménagement compris,
compté par le serveur. Ses réponses s'enregistrent à mesure, il reprend après un
rechargement, et il ne voit pas ses résultats.

## 2. Ce qui a été fixé (17 et 18/12)

Par Elda, puis par Sylvain sur les recommandations de la session du 18/12 :

- **Le temps** : sans limite, par question, ou global. Jamais les deux à la
  fois : on aurait épuisé ses temps par question en gardant du temps global.
- **Le chrono de chaque élève part quand il appuie sur « Commencer »**. Un
  retardataire suit la même logique : il a tout son temps.
- **Revenir sur une question** : jamais en temps par question ; une option à
  cocher en temps global ou sans limite. Une frise montre tout de suite ce qui
  reste sans réponse, et l'élève marque une question « à revoir ».
- **Les durées sont configurables** : 20 s par défaut par question, réglables une
  à une.
- **L'ordre des questions est celui de l'enseignante.**
- **Un incident** (appareil en panne, bug) : une alarme côté élève et la décision
  de l'enseignante au cas par cas. C'est l'étape 3a (§ 3.2).
- **Le découpage de la suite** : l'étape 3 se scinde en 3a, pendant l'épreuve
  (suivi en direct, alarme, décisions de l'enseignante), et 3b, après l'épreuve
  (grille, note sur 20, correction à la main, impression, export).

## 3. Périmètre

### 3.1 Dans le périmètre

- Créer une séance en mode évaluation, liée à une classe, avec son réglage de
  temps et l'option de retour.
- « Commencer », puis le passage selon les trois réglages de temps.
- La frise, « à revoir », « Passer », « Rendre ma copie ».
- L'enregistrement des réponses à mesure.
- La reprise après rechargement, par une clé de place.
- Les résultats cachés aux élèves.
- Terminer l'évaluation, côté enseignante.
- La limite connue de l'étape 1 (L7), fermée.

### 3.2 Hors périmètre

- **Étape 3a** : le suivi en direct (qui a commencé, qui a fini, le temps
  restant de chacun), l'alarme, la suspension d'un élève, l'ajout de temps, la
  relance à zéro.
- **Étape 3b** : la grille question × élève, la note sur 20, la correction à la
  main des saisies, l'impression, l'export, et le geste « montrer les résultats ».
- Le mélange des questions par élève : Elda ne l'a pas demandé. Il pourra venir
  sans toucher aux épreuves passées, puisque chaque élève a sa ligne de passage
  (§ 5).
- Une note libre sur une question « à revoir » : un marqueur suffit en examen.
- Les comptes `learner`.
- Modifier un délai pendant l'épreuve (spec du quiz, § 3.2, inchangé).

## 4. Décisions

### E1. Un troisième mode, `evaluation`

À l'écran : « Évaluation » (« contrôle » est déjà pris). Le mode décide déjà du
score et de ce que l'écran montre (D3) ; celui-ci décide aussi du rythme. Le
score est celui du contrôle : juste vaut un point, faux zéro, sans aucun bonus
de vitesse.

Le prix : le mode porte désormais deux choses. Ça tient parce qu'aucune autre
combinaison n'a de sens : un défi à son rythme n'en est pas un, le bonus de
vitesse supposant une même question ouverte pour tous.

### E2. Une évaluation est toujours liée à une classe

L'aménagement de temps se lit sur l'élève, le carnet de l'étape 5 en a besoin,
et l'entrée par son nom tient l'identité (L7). Une évaluation sans `rosterId`
est refusée à la création.

Le prix : pour essayer, il faut créer une classe. Une classe fictive suffit.

### E3. Trois réglages de temps, exclusifs, et leurs bornes

`none` (sans limite), `per_question`, `global`. Jamais deux à la fois (§ 2).

| Réglage | Bornes | Défaut | Où vit la valeur qui fait foi |
|---|---|---|---|
| `per_question` | 5 s à 30 min | 20 s | `Quiz_SessionQuestion.timeLimitResolved`, résolu au figement comme D10 |
| `global` | 1 min à 4 h | aucun, à saisir | la ligne de passage de l'élève, écrite à son « Commencer » (E4) |

**Amendements à la spec du quiz** :

- **D6** : le minuteur n'existait qu'en défi. Il existe aussi en évaluation.
- **§ 3.2** : la « minuterie globale de session visible aux élèves » était hors
  périmètre. Elle y entre, pour l'évaluation seulement.
- **§ 3.3** : les bornes dépendent du mode. Défi : 3 à 120 s, inchangé.
  Évaluation : celles du tableau. Aujourd'hui, le délai d'une question est borné
  de 3 à 120 s en dur (`quiz.dto.ts:46`), et le défaut d'une séance par
  `TIME_LIMIT_MIN` et `TIME_LIMIT_MAX` (`quiz.dto.ts:75`). L'éditeur de banque
  acceptera de 3 s à 30 min, le défaut de séance suivra les bornes de son mode,
  et la résolution au figement vérifiera les bornes du mode de la séance. Une
  question à 300 s lancée en défi est alors refusée au démarrage, avec le
  message qui existe déjà (`TimeLimitUnresolvableError`).

### E4. Le chrono de chaque élève part sur « Commencer », et il est figé

« Commencer » ne s'active que quand Elda a lancé l'évaluation (statut
`en-cours`, banque figée) : aucun élève ne part avant qu'elle soit prête. Un
élève qui entre plus tard choisit son nom, commence, et a tout son temps.

À « Commencer », le serveur écrit la ligne de passage de l'élève :

- **l'aménagement, copié** depuis sa fiche. Modifier la fiche pendant l'épreuve
  ne change plus rien, comme la banque figée de D10 ;
- **en temps global, son échéance** : début + durée × facteur.

Le facteur : `none` vaut 1, `one_third` vaut exactement 4/3, `custom` vaut
1 + p/100. Le résultat est arrondi **à la milliseconde supérieure** : un élève
ne perd jamais de temps à un arrondi.

**En temps par question**, une question s'ouvre pour l'élève quand son écran la
demande, la précédente étant close (répondue, passée ou échue). Son échéance :
ouverture + délai × facteur.

Comme D8 : **aucun minuteur serveur**. Une échéance est écrite en base, et
évaluée à chaque lecture et à chaque écriture. Le serveur envoie à l'écran une
**durée** restante, jamais un instant : l'écran n'a pas à comparer son horloge à
celle du serveur (`RunQuestionUseCase.restantMs`). Chaque échéance garde la
marge de grâce de la spec du quiz (§ 5.3 et § 8 point 1, `GRACE_MS`).

**Recharger ne rend jamais de temps** : l'échéance d'une question déjà vue, ou
celle de l'épreuve, est déjà écrite.

Le prix, en temps par question : un élève hors ligne **entre** deux questions
souffle sans que le chrono tourne. Il ne gagne rien sur une question qu'il a vue.

### E5. Revenir sur les questions

- **Temps par question : jamais.** Revenir sur une question échue ne donnerait
  rien, ou du temps gratuit.
- **Temps global ou sans limite : l'option `allowGoBack`**, décochée par défaut
  (première réponse d'Elda : « pas de retour pour l'instant »).

**Avec retour** : la frise est navigable, une réponse reste modifiable jusqu'à
la remise ou à l'échéance, et l'élève marque une question « à revoir ».

**Sans retour** : le passage est linéaire. « Suivante » est définitif. « Passer »
aussi, après une confirmation « tu ne pourras pas y revenir » : sans lui, l'élève
qui ne sait pas attendrait la fin du chrono sans rien faire.

La frise est toujours visible, pour montrer où on en est ; elle n'est
navigable qu'avec le retour. « À revoir » n'existe qu'avec le retour : sans lui,
on ne reviendrait jamais sur la question marquée.

Le prix du marqueur sans note : on ne sait pas *pourquoi* l'élève hésitait. Une
note pourra s'ajouter sans rien casser.

**Complété après la relecture indépendante du 18/12** :

- **« Suivante » nomme la question que l'écran quitte.** Un double appui, ou un
  message rejoué à la reconnexion, nomme une question déjà quittée et ne fait
  rien. Sans ce nom, le second appui fermait la question d'après sans réponse,
  et la confirmation de « Passer » ne protégeait rien.
- **Une reconnexion rattrape la copie.** En passage linéaire, une question
  expirée pendant l'absence de l'élève laissait l'écran sans question, sans
  minuteur et sans bouton : à la reconnexion, la suivante s'ouvre.
- **Un geste sur une copie close rend la copie close**, et non un refus seul :
  au zéro de la dernière question, l'écran restait dessus.
- **Les messages d'un appareil s'appliquent dans l'ordre où il les envoie** :
  la passerelle traitait en parallèle les messages d'un même appareil, et une
  écriture lente laissait l'ancienne réponse en base. Ils s'enchaînent désormais
  par appareil, réponses et gestes compris. Une file côté navigateur, essayée
  d'abord, perdait la dernière valeur d'une question quand l'élève passait à la
  suivante (seconde relecture du 18/12) : retirée.
- **Chaque geste reçoit une réponse** : une copie close qui ne se relisait plus,
  nom libéré entre-temps, laissait les boutons en attente pour toujours ;
  l'appareil est désormais coupé.

### E6. Rendre sa copie, et la fin de l'épreuve

La dernière question mène à « Rendre ma copie ». Avec le retour, un récapitulatif
liste d'abord ce qui reste sans réponse ou « à revoir », avec un lien vers
chaque question. La remise est définitive.

Sans remise, la copie se clôt d'elle-même à l'échéance globale, ou à l'échéance
de la dernière question : les réponses enregistrées comptent, comme une copie
ramassée.

Elda termine l'évaluation quand elle veut. La confirmation dit combien d'élèves
composent encore. Toutes les copies se closent. Un élève qui n'a jamais commencé
n'a pas de copie ; l'étape 3b le montrera absent.

### E7. Les réponses s'enregistrent à mesure

- **Choix** : à chaque sélection.
- **Saisie** : à la validation du champ, et après une pause de frappe (délai fixé
  au plan). Le texte en cours part aussi à l'échéance, et la grâce le reçoit.

La réponse reste une ligne `Quiz_Answer` par question et par élève (unicité
inchangée), **réécrite** tant que la question est ouverte pour lui. Une écriture
après la clôture de la question ou de la copie, grâce passée, est refusée.

Ses points sont calculés et stockés à chaque écriture (spec du quiz, § 6).
`elapsedMs` va de la première ouverture de la question par l'élève à la dernière
écriture.

### E8. Les résultats restent cachés

En évaluation, un élève ne reçoit jamais `isCorrect`, ses points, son score, un
classement, ni quelle réponse était juste : ni après une réponse, ni dans l'état
de la salle. Il lit « Réponse enregistrée ». C'est tenu par une liste blanche
testée, comme l'aménagement à l'étape 1.

Il ne reçoit que les questions qu'il a le droit de voir maintenant : sans retour,
la question courante seulement ; avec retour, celles qu'il demande. Jamais une
proposition marquée juste, jamais une réponse acceptée.

Aujourd'hui, l'élève voit juste ou faux et son score : rien de cela en
évaluation. « Montrer les résultats » viendra à l'étape 3b.

### E9. Reprendre après un rechargement : la clé de place

Aujourd'hui, un rechargement crée un nouvel invité, le nom est « déjà pris », et
Elda doit le libérer (L7).

**À la prise d'un nom** (création ou reprise d'une place), le serveur tire une
clé aléatoire d'au moins 128 bits. Il n'en garde que l'empreinte SHA-256 sur le
participant (`seatKeyHash`) et ne la remet qu'à cet appareil. L'appareil la garde
en `sessionStorage`, par séance.

**Au rechargement**, ou quand le jeton invité expire (2 h,
`guest-token.controller.ts:73`), la page obtient un nouveau jeton, se connecte et
envoie `resume { seatKey }`. Le serveur retrouve la place par l'empreinte, y
passe le nouvel invité **à condition que l'empreinte soit toujours celle-là**
(écriture conditionnelle, un seul gagnant), renouvelle la clé, et coupe les
appareils de l'ancien invité. Le chrono ne s'arrête pas.

- **Libérer un nom efface l'empreinte** : un appareil libéré ne reprend plus.
  L'élève reprend sur un autre appareil en rechoisissant son nom, et retrouve sa
  copie où il l'avait laissée.
- Ça vaut pour **toute séance liée à une classe**, pas seulement l'évaluation :
  le parcours d'entrée est le même.

Le prix : la clé est perdue si l'onglet se ferme, et on retombe sur « Libérer ».
Une faille XSS pourrait la lire ; elle ne donne qu'une place dans une séance.

Écartée : garder le jeton invité en `sessionStorage`. C'est un JWT, que
`CLAUDE.md` § 14 garde en mémoire, et il expire quand même au bout de 2 h. Cette
décision remplace le plan de la spec de l'étape 1 (§ 3.2) d'amender § 14.

### E10. La limite connue de l'étape 1 se ferme

Dans une séance liée, l'écriture d'une réponse se fait dans **une transaction
qui commence par une écriture conditionnelle sur la ligne du participant** :
« le porteur est bien cet appareil ». Une libération écrit la même ligne. Elle
attend donc la fin de la réponse, ou la réponse trouve le porteur changé et
elle est refusée.

⚠️ **À prouver avant tout code** : que le client cloisonné (une extension
Prisma, `packages/db/src/clients.ts`) accepte une transaction interactive et y
garde son cloisonnement. Aucun module n'en utilise aujourd'hui. Un test
d'intégration le montre, rouge d'abord. S'il ne l'accepte pas, cette décision
revient à Sylvain avant d'écrire le reste.

### E11. WCAG 2.2.1 et RGAA 13.1

Lu le 18/12 dans *Understanding 2.2.1* (W3C) : aucune des trois exceptions ne
nomme une épreuve chronométrée. Le texte qui s'en approche est une note :

> In cases where timing is not an intrinsic requirement but giving users control
> over timed events would invalidate the outcome, a third party can control the
> time limits for the user (for example, granting double time on a test).

**La position retenue** : c'est l'enseignante, tiers au sens de cette note, qui
règle le temps. L'aménagement va jusqu'à dix fois le délai (L4), l'ampleur que
le critère demande. Une évaluation peut être sans limite. L'étape 3a ajoute la
suspension et l'ajout de temps. Le plancher de la spec du quiz (§ 8) s'applique
en entier : grâce, minuteur annoncé, cibles larges, zoom.

Le prix : une note n'est pas une exception, et un audit strict peut lire ce
choix comme non conforme.

### E12. Tout passe par la sous-salle de l'élève

Le passage est propre à chaque élève : les messages vont à sa sous-salle, jamais
à toute la salle. La salle n'apprend qu'un « état changé », que l'écran de suivi
de l'étape 3a lira. Les commandes d'Elda restent en HTTP (D9) : créer, ouvrir,
lancer (figer), terminer.

### E13. Ce qui ne change pas pour Elda pendant l'épreuve

Son écran d'animation garde le panneau de la classe de l'étape 1 (qui est entré,
« Libérer »). Il n'a pas de commande « question suivante » en évaluation. Le
retour de séance actuel reste lisible pour une évaluation, comme pour un
contrôle ; la vraie grille arrive à l'étape 3b.

## 5. Modèle de données

Préfixe `Quiz_`, `tenantId` sur toute table, clé `@@id([id, tenantId])`,
identifiants par `newId()`, `String` + CHECK + Zod (`CLAUDE.md` § 7 et § 9).

| Table | Changement | Points à ne pas laisser au hasard |
|---|---|---|
| `Quiz_Session` | CHECK de `mode` : + `'evaluation'` · + `evaluationTiming` nullable · + `globalTimeLimit` nullable (secondes) · + `allowGoBack` (faux par défaut) | `evaluationTiming` CHECK `('none','per_question','global')`, rempli si et seulement si le mode est `evaluation` · `globalTimeLimit` rempli si et seulement si `global`, de 60 à 14 400 · `allowGoBack` toujours faux en `per_question` · une évaluation a un `rosterId` (E2, tenu par le cas d'usage : la base le vide si la classe part, L10) |
| `Quiz_Attempt` | **nouvelle** : la copie d'un élève | `participantId`, une seule copie par participant (`@@unique`), supprimée avec lui · `startedAt` · `deadlineAt` nullable (temps global seulement, aménagement compris) · `extraTimeKind` et `extraTimePercent` **copiés** au départ, mêmes CHECK que `Quiz_Student` · `submittedAt` nullable |
| `Quiz_AttemptQuestion` | **nouvelle** : une question telle que l'élève l'a vue | `attemptId`, `sessionQuestionId`, `@@unique([attemptId, sessionQuestionId, tenantId])` · `openedAt` (première ouverture) · `deadlineAt` nullable (temps par question seulement, aménagement compris) · `closedAt` nullable (suivante, passée, échue) · `flagged` (« à revoir », faux par défaut) |
| `Quiz_Participant` | + `seatKeyHash` nullable | empreinte SHA-256 de la clé de place (E9), jamais la clé ; effacée à la libération |

`Quiz_Answer` ne change pas de forme : en évaluation, sa ligne est réécrite
(E7).

La migration **ajoute** des tables et des colonnes facultatives, et **remplace**
la contrainte CHECK de `mode`. L'ancienne instance, qui sert encore pendant le
déploiement (#52), n'écrit jamais `evaluation`, et aucune évaluation n'existe
avant que la nouvelle API soit en service.

## 6. Contrat

**HTTP**, réservé à `owner` et `creator` :

- `POST /api/modules/quiz/sessions` accepte `mode: 'evaluation'`,
  `evaluationTiming`, `globalTimeLimit`, `allowGoBack`. Une évaluation sans
  `rosterId` est refusée.
- `open`, `start` (figer) et `finish` restent les commandes existantes.

**WebSocket**, réservé à `guest`, chaque message déclaré au manifeste
(`ws:<event>`, refus par défaut) :

- `start-attempt` : « Commencer ».
- `show-question { sessionQuestionId }` : aller à une question, avec retour
  seulement.
- `answer` : le message existant, réécrit en évaluation (E7).
- `next` : clore la question courante et ouvrir la suivante, en passage
  linéaire ; une question sans réponse est passée.
- `flag { sessionQuestionId, flagged }` : « à revoir », avec retour seulement.
- `submit` : « Rendre ma copie ».
- `resume { seatKey }` : la reprise (E9), pour toute séance liée.

Vers l'élève, et lui seul : l'état de sa copie (la frise : chaque question
répondue, sans réponse ou « à revoir » ; la question courante sans ses
réponses ; la durée restante qui fait foi), « Réponse enregistrée », la clôture
de sa copie avec sa raison (remise, échue, terminée par l'enseignante), et sa
clé de place après une prise de nom ou une reprise.

**Événements** : le contrat du quiz vit dans le noyau
(`packages/core/src/events/quiz.ts`, D7 de la spec du quiz). `quiz.session.started`
y admet désormais le mode `evaluation`. Aucun événement nouveau : aucun abonné
n'en a besoin. Une réponse d'évaluation, réécrite à chaque changement, n'émet
pas `quiz.answer.recorded` : personne ne l'écoute, et elle le noierait.

Catalogues `fr`, `en`, `es`, parité obligatoire.

## 7. Accessibilité

- **La frise** : une navigation nommée, une liste dont chaque entrée dit son
  numéro et son état en texte (« Question 3, sans réponse, à revoir »), jamais
  par la seule couleur (RGAA 3.1). La question courante porte
  `aria-current="step"`. Des boutons avec le retour, une simple liste sans lui.
- **« À revoir »** est un bouton bascule (`aria-pressed`).
- **Changer de question** : le focus va au titre de la nouvelle question, que le
  geste vienne de l'élève ou de l'échéance. Après une échéance, un `role="status"`
  dit pourquoi la question a changé : l'ancien contenu a disparu, le focus ne
  peut pas y rester.
- **Le minuteur** est annoncé à des jalons par `role="status"`, sans voler le
  focus, comme `countdown.tsx` en défi. En temps global, les jalons sont fixés au
  plan (de l'ordre de 10, 5 et 1 min).
- **Les confirmations** (« Passer », « Rendre ma copie ») n'utilisent pas
  `autoFocus`, et leurs boutons disent ce qu'ils font.
- Cibles larges, survie au zoom (spec du quiz, § 8).
- Sylvain teste chaque composant avec NVDA et VoiceOver.

## 8. Tests

TDD strict, commits `test:` avant `feat:` (`CLAUDE.md` § 5). En rouge d'abord :

- **Domaine** : le facteur d'aménagement et son arrondi (tiers exact, milliseconde
  supérieure) ; les bornes par mode ; les échéances de chaque réglage ; les gestes
  permis selon le réglage, l'option de retour et l'état de la copie ; la
  recevabilité d'une écriture, grâce comprise ; la clôture d'une copie (remise,
  échue, terminée).
- **Cas d'usage**, contre des doublures : commencer (aménagement copié, pas avant
  `en-cours`, un retardataire a tout son temps) ; réécrire une réponse tant que
  la question est ouverte, refus après ; suivante et passer ; aller à une
  question et la marquer ; remettre ; reprendre par la clé (renouvelée, effacée
  par une libération) ; terminer clôt toutes les copies.
- **Intégration** contre un vrai Postgres : les CHECK (mode, réglage, durée
  globale, retour jamais en temps par question) ; une copie par participant, une
  ligne par question vue ; deux appareils qui reprennent avec la même clé, un
  seul gagne ; **une libération concurrente d'une réponse ne laisse jamais une
  réponse d'un appareil qui ne tient plus le nom** (E10, vu rouge) ; le
  cloisonnement dans une transaction.
- **Passerelle** : rien ne part à toute la salle ; la liste blanche de ce que
  reçoit l'élève (E8) ; la clé ne part qu'à sa socket.
- **De bout en bout** : Elda crée une classe avec un élève en tiers-temps, puis
  une évaluation en temps global avec retour. Deux élèves commencent. L'un
  répond, marque une question, y revient et rend sa copie. L'autre recharge en
  cours de route et reprend sur la même question, chrono toujours en marche.
  Elda termine. Aucun élève n'a vu un résultat.

## 9. Limites connues et points laissés au plan

- En temps par question, souffler hors ligne entre deux questions (E4).
- La clé perdue à la fermeture de l'onglet (E9).
- Une réponse envoyée pendant une coupure du réseau peut se perdre, comme dans
  le quiz actuel : l'écran ne dit « Réponse enregistrée » qu'à l'accusé du
  serveur, et l'élève voit donc qu'elle n'est pas partie.
- L'enchaînement des messages tient sur une seule instance de l'API, ce qui est
  le cas aujourd'hui (Render, une instance).
- Les gestes de navigation (suivante, aller à, marquer, remettre) relisent le
  porteur du nom sans le verrouiller, au contraire des réponses (E10). Un
  appareil libéré dans les millisecondes d'un geste pourrait encore ouvrir ou
  marquer une question de la copie ; il ne peut écrire aucune réponse ni
  toucher au score (relecture du 18/12).
- La transaction du client cloisonné, à prouver d'abord (E10).
- Fixés au plan : le délai de la pause de frappe (E7) et les jalons du minuteur
  global (§ 7).
