import type { GameStatus } from '../game-status.js';
import type { PatternKey } from '../pattern.js';
import type { DeckCard, NewDeckCard } from './deck.repository.js';

export interface GameSettings {
  /**
   * Les figures à enchaîner, dans l ordre voulu par l animatrice. De une à
   * quatre, sans doublon. Une liste à une entrée est le cas de toutes les
   * parties créées avant cette fonctionnalité.
   */
  patterns: readonly PatternKey[];
  falseClaimPenaltyDraws: number;
  maxTeams: number;
  /**
   * Langue imposée à tous les écrans invités, résolue UNE FOIS à la création
   * depuis celle de l'animatrice. `null` quand l'option est décochée : chaque
   * appareil garde alors la sienne. Jamais relue en direct — sinon une
   * animatrice changeant sa langue ferait basculer toute la classe.
   */
  guestLocale: string | null;
  /**
   * Issue #107 : `false` masque le nom des cartes sur les tablas des élèves
   * (l'élève cherche l'image du mot annoncé). Le ruban et l'écran de
   * l'animatrice le gardent : c'est elle qui pose la question.
   */
  showCardNames: boolean;
}

export interface GameState {
  id: string;
  deckId: string;
  status: GameStatus;
  joinCode: string;
  settings: GameSettings;
  /** Rang du dernier tirage. Zéro quand rien n a encore été tiré. */
  lastDrawOrder: number;
  /** Où en est la partie dans sa liste de figures. Zéro à la création. */
  patternIndex: number;
  wonByTeamId: string | null;
}

export interface TeamState {
  id: string;
  /**
   * Rang de création, à partir de zéro. Il sert le nom DÉRIVÉ de l équipe, via
   * `teamNameFor` (spec 6.1) : une équipe d un porte le nom de son membre,
   * au-delà elle porte son numéro.
   */
  teamIndex: number;
  /**
   * Le nom CHOISI par l animatrice, ou `null` — issue #29.
   *
   * `null` est le cas normal et non un cas dégradé : l équipe porte alors son
   * nom dérivé, exactement comme avant que cette colonne existe. Les deux
   * raisons qui avaient fait refuser un nom stocké tiennent toujours, et c est
   * pour ça qu il s ajoute au dérivé au lieu de le remplacer — un nom choisi ne
   * bouge pas avec la composition de l équipe, donc le passage de un à deux
   * membres reste sans transition à gérer ; et ce n est pas un libellé traduit
   * mais un texte tapé, ce que `TeamName.kind === 'custom'` dit à l écran.
   */
  chosenName: string | null;
  memberDisplayNames: readonly string[];
  cardIds: readonly string[];
  /**
   * Décision D2 : état partagé, sans autorité. Ce tableau ne participe JAMAIS à
   * une décision de jeu. Il est voisin de cardIds et de même type : c est le
   * point exact où une inattention rouvrirait la triche fermée par D1. La seule
   * protection structurelle est le brand DrawnCardId, qui rend
   * `drawnCardIds(team.markedCardIds)` compilable mais absurde à lire, et
   * `ClaimInput.drawnCardIds = new Set(team.markedCardIds)` impossible à compiler.
   */
  markedCardIds: readonly string[];
  blockedUntilDraw: number;
}

export interface GameSummary {
  id: string;
  deckId: string;
  status: GameStatus;
  pattern: PatternKey;
  joinCode: string;
  createdAt: Date;
  wonByTeamId: string | null;
}

export interface GameRepository {
  create(input: { deckId: string; createdBy: string; joinCode: string; settings: GameSettings }): Promise<GameState>;
  findById(gameId: string): Promise<GameState | null>;
  findByJoinCode(joinCode: string): Promise<GameState | null>;
  setStatus(gameId: string, status: GameStatus, patch?: { wonByTeamId?: string }): Promise<void>;

  /** Historique du locataire, la plus récente d abord. */
  list(): Promise<GameSummary[]>;

  /** Décision D5 : la partie copie les cartes dont elle a besoin au lancement. */
  freezeCards(gameId: string, cards: NewDeckCard[]): Promise<void>;
  frozenCards(gameId: string): Promise<DeckCard[]>;

  /** Triées par teamIndex croissant, pour que la répartition soit déterministe. */
  teams(gameId: string): Promise<TeamState[]>;
  /**
   * Lève TeamIndexCollisionError si une équipe existe déjà à ce teamIndex
   * pour cette partie — signal distinct d une vraie panne, posé sur la
   * contrainte d unicité `[gameId, teamIndex, tenantId]`. À charge de
   * l appelant (JoinGameUseCase) de relire les équipes et de rejouer
   * l affectation : deux entrées concurrentes lisent la même liste avant que
   * l une ou l autre n ait créé sa ligne, et visent donc le même index.
   */
  createTeam(gameId: string, input: { teamIndex: number; cardIds: readonly string[] }): Promise<TeamState>;
  setMarks(teamId: string, markedCardIds: readonly string[]): Promise<void>;
  blockTeam(teamId: string, untilDraw: number): Promise<void>;
  /**
   * Issue #29. `null` efface le nom choisi et rend l équipe à son nom dérivé :
   * c est ainsi qu on annule un renommage, sans second geste à prévoir.
   */
  renameTeam(teamId: string, name: string | null): Promise<void>;

  findMember(gameId: string, guestId: string): Promise<{ teamId: string } | null>;
  addMember(input: { gameId: string; teamId: string; guestId: string; displayName: string }): Promise<void>;

  /**
   * Insère le tirage suivant. Rend faux si le rang ou la carte existe déjà,
   * ce qui rend un double appui sans effet plutôt qu erroné.
   */
  appendDraw(gameId: string, order: number, cardId: string): Promise<boolean>;
  /**
   * Registre des tirages du serveur, source de vérité de toute réclamation.
   * Nommé `drawnCards` et non `drawnCardIds` : ce dernier nom appartient à la
   * fabrique brandée du domaine (`domain/drawn-cards.ts`), et deux symboles
   * homonymes dont l un seul porte la garantie de provenance seraient un piège.
   */
  drawnCards(gameId: string): Promise<string[]>;

  recordClaim(input: {
    gameId: string;
    teamId: string;
    atDraw: number;
    valid: boolean;
    pattern: PatternKey;
  }): Promise<void>;

  /**
   * Avance d une figure, et seulement si l index vaut encore `depuisIndex`.
   * Rend `false` pour deux causes, et seulement ces deux : l index a déjà
   * avancé (quelqu un a été plus rapide), ou la partie n existe pas. Lever
   * sur partie absente est interdit ici : contrairement aux autres méthodes
   * du port, celle-ci ne distingue pas les deux causes pour l appelant,
   * qui a déjà vérifié l existence de la partie avant d appeler ce geste.
   *
   * ⭐ Compare-and-set et NON incrémentation : deux téléphones réclamant au
   * même tirage lisent tous deux le même index, sont tous deux valides, et
   * appelleraient tous deux cette méthode. Un `++` ferait sauter une figure.
   * La condition vit dans le `WHERE`, donc Postgres arbitre, pas nous.
   */
  advancePattern(gameId: string, depuisIndex: number): Promise<boolean>;

  /**
   * Vrai si une réclamation valide est déjà enregistrée à ce tirage. Sert le
   * garde-fou D5 : au tirage où une figure vient d être gagnée, une
   * réclamation ratée ne bloque personne : elle avait raison une seconde trop
   * tard, et la punir mécaniquement serait injuste.
   */
  hasValidClaimAt(gameId: string, atDraw: number): Promise<boolean>;

  /**
   * Écrit la gagnante sans toucher au statut. `setStatus` ne peut pas servir
   * ici : `ALLOWED.running` vaut `['finished']`, donc la transition
   * `running → running` est refusée, et à raison : le statut ne change pas,
   * il n a donc rien à faire dans ce geste.
   */
  setWinner(gameId: string, teamId: string): Promise<void>;
}
