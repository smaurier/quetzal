import { Inject } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { DomainError, logger, rooms } from '@quetzal/core';
import { AttemptClosedError, AttemptNotFoundError, SeatNotHeldError } from '../domain/errors.js';
import type { Server, Socket } from 'socket.io';
import { AnswerQuestionUseCase } from '../application/answer-question.use-case.js';
import { ClaimStudentUseCase } from '../application/claim-student.use-case.js';
import { JoinSessionUseCase } from '../application/join-session.use-case.js';
import { ManageSessionUseCase } from '../application/manage-session.use-case.js';
import type { AttemptView } from '../application/attempt-navigation.use-case.js';
import { RunQuestionUseCase } from '../application/run-question.use-case.js';
import {
  answerMessageSchema,
  claimMessageSchema,
  flagMessageSchema,
  guestDisplayNameSchema,
  nextMessageSchema,
  resumeMessageSchema,
  showQuestionMessageSchema,
} from './dto/quiz.dto.js';
import { copiePourEleve, EvaluationMessages, type CopyHolder } from './evaluation-messages.js';
import { etatPourLaSalle, QuizBroadcaster, questionPourLaSalle } from './quiz.broadcaster.js';

interface SocketData {
  role?: string;
  guestId?: string;
  displayName?: string;
  sessionId?: string;
  participantId?: string;
  /** Read at the connection: an evaluation answer goes to the copy, not to the room's question. */
  mode?: string;
  /** The copy messages of this socket, chained in the order they arrived. */
  copyChain?: Promise<void>;
}

/**
 * Second independent review of 18/12: socket.io delivers one device's messages in order, but the
 * handlers ran concurrently, and a slow save could land after the next one. Chained per socket, a
 * device's saves and gestures apply in the order it sent them. One API instance: enough here.
 */
function inOrder(data: SocketData, work: () => Promise<void>): Promise<void> {
  const done = (data.copyChain ?? Promise.resolve()).then(work, work);
  data.copyChain = done.catch(() => undefined);
  return done;
}

/** Spec of step 2: the gestures of a copy take the socket's whole identity, never the message's. */
function holderOf(data: SocketData): CopyHolder | null {
  const { sessionId, participantId, guestId } = data;
  if (sessionId === undefined || participantId === undefined || guestId === undefined) return null;
  return { sessionId, participantId, guestId };
}

const NOM_INVALIDE = 'InvalidDisplayName';
const REPONSE_INVALIDE = 'InvalidAnswerError';
const INVALID_CLAIM = 'InvalidClaim';
const INVALID_GESTURE = 'InvalidGesture';
const INVALID_RESUME = 'InvalidResume';

/**
 * Le NOM de la classe d'erreur, que l'écran traduit. Jamais le message, et
 * jamais le nom d'une erreur technique : ils finiraient sur le téléphone d'un
 * élève de collège.
 */
function raisonDe(err: unknown): string {
  return err instanceof DomainError ? err.name : 'InternalError';
}

// CORS et authentification du handshake appartiennent à l'adaptateur de la
// plateforme, jamais au module (CLAUDE.md §3).
@WebSocketGateway({ namespace: 'ws/quiz' })
export class QuizGateway implements OnGatewayInit, OnGatewayConnection {
  @WebSocketServer() server!: Server;

  // Jetons explicites : le transform esbuild de Vitest n'émet pas la métadonnée
  // de type que Nest utiliserait sinon (même piège que chez le loto).
  constructor(
    @Inject(JoinSessionUseCase) private readonly join: JoinSessionUseCase,
    @Inject(AnswerQuestionUseCase) private readonly answer: AnswerQuestionUseCase,
    @Inject(RunQuestionUseCase) private readonly questions: RunQuestionUseCase,
    @Inject(ManageSessionUseCase) private readonly sessions: ManageSessionUseCase,
    @Inject(QuizBroadcaster) private readonly broadcaster: QuizBroadcaster,
    @Inject(ClaimStudentUseCase) private readonly claim: ClaimStudentUseCase,
    @Inject(EvaluationMessages) private readonly copies: EvaluationMessages) {}

  // `afterInit` et non `handleConnection` : issue #34 du loto, toute diffusion
  // antérieure à la première connexion partait sinon dans le vide, sans erreur.
  afterInit(server: Server): void {
    this.broadcaster.attach(server);
  }

  async handleConnection(client: Socket): Promise<void> {
    const data = client.data as SocketData;

    // Un invité tient sa séance de son JETON : il ne peut pas en viser une
    // autre. Une animatrice la passe en query, et le cloisonnement par
    // locataire fait le reste. `guestId` et non `role` : le rôle d'un
    // utilisateur est un QuetzalRole, qui contient 'guest' (cf. l'adaptateur).
    const invite = 'guestId' in data && data.guestId !== undefined;
    const sessionId = invite ? data.sessionId : queryValue(client.handshake.query['sessionId']);
    if (sessionId === undefined) {
      client.disconnect(true);
      return;
    }
    data.sessionId = sessionId;

    try {
      if (invite && data.guestId !== undefined) {
        // Le jeton borne le nom à 32 sans le nettoyer : un nom fait d'espaces y passe.
        const nom = guestDisplayNameSchema.safeParse(data.displayName ?? 'Invité');
        if (!nom.success) {
          client.emit('join-failed', { reason: NOM_INVALIDE });
          client.disconnect(true);
          return;
        }
        // Spec L6 : dans une séance liée, un appareil sans nom attend, sans place ni sous-salle.
        const entry = await this.join.enter({ sessionId, guestId: data.guestId, displayName: nom.data });
        if (entry.kind === 'placed') data.participantId = entry.place.participantId;
      }

      // ⛔ La lecture cloisonnée AVANT toute salle : les salles ne portent pas
      // le locataire, un `sessionId` d'ailleurs écouterait jusqu'à l'échec.
      const state = await this.stateFor(sessionId, data.participantId);
      data.mode = state.session.mode;

      if (data.participantId !== undefined) {
        await client.join(rooms.subgroup('quiz', sessionId, data.participantId));
        if (state.session.roster !== null && !(await this.stillHolds(sessionId, data))) {
          this.cutReleasedDevice(client, data);
          return;
        }
      }
      await client.join(rooms.session('quiz', sessionId));

      client.emit('state', state);
      // Spec de l'étape 2, E9 : une reconnexion retrouve sa copie là où elle était.
      if (data.participantId !== undefined && data.mode === 'evaluation') await this.sendCopy(client, data);

      if (data.participantId !== undefined) await this.broadcaster.sessionChanged(sessionId);
    } catch (err) {
      logger.warn({ err, sessionId }, 'quiz: connexion refusée');
      client.emit('join-failed', { reason: raisonDe(err) });
      client.disconnect(true);
    }
  }

  /**
   * Spec L6 and L7: the student names themself from the session's roster. A refusal goes to this
   * socket only; the room only hears of a name once it is taken.
   */
  @SubscribeMessage('claim')
  async handleClaim(@MessageBody() body: unknown, @ConnectedSocket() client: Socket): Promise<void> {
    const data = client.data as SocketData;
    const { sessionId, guestId } = data;
    if (sessionId === undefined || guestId === undefined) return;

    const message = claimMessageSchema.safeParse(body);
    if (!message.success) {
      client.emit('claim-refused', { reason: INVALID_CLAIM });
      return;
    }

    try {
      const place = await this.claim.execute({ sessionId, guestId, studentId: message.data.studentId });
      data.participantId = place.participantId;
      await client.join(rooms.subgroup('quiz', sessionId, place.participantId));
      if (!(await this.stillHolds(sessionId, data))) {
        this.cutReleasedDevice(client, data);
        return;
      }
      client.emit('state', await this.stateFor(sessionId, place.participantId));
      // Spec de l'étape 2, E9 : la clé de place, pour reprendre ce nom après un rechargement.
      const seatKey = await this.copies.issueSeatKey({ participantId: place.participantId, guestId });
      if (seatKey !== null) client.emit('seat-key', { seatKey });
      if (data.mode === 'evaluation') await this.sendCopy(client, data);
    } catch (err) {
      if (!(err instanceof DomainError)) logger.error({ err, sessionId }, 'quiz: choix du nom en échec');
      client.emit('claim-refused', { reason: raisonDe(err) });
      return;
    }
    await this.broadcaster.sessionChanged(sessionId);
  }

  /**
   * Spec of step 2, E9: a reloaded device takes its name back with the key it kept. The device it
   * leaves is told why, then cut, before this one joins the subgroup.
   */
  @SubscribeMessage('resume')
  async handleResume(@MessageBody() body: unknown, @ConnectedSocket() client: Socket): Promise<void> {
    const data = client.data as SocketData;
    const { sessionId, guestId } = data;
    if (sessionId === undefined || guestId === undefined) return;

    const message = resumeMessageSchema.safeParse(body);
    if (!message.success) {
      client.emit('resume-refused', { reason: INVALID_RESUME });
      return;
    }

    try {
      const resumed = await this.copies.resume({ sessionId, guestId, seatKey: message.data.seatKey });
      if (resumed.formerHolderGuestId !== null && resumed.formerHolderGuestId !== guestId) {
        await this.broadcaster.seatMoved(sessionId, resumed.participantId, resumed.formerHolderGuestId);
      }
      data.participantId = resumed.participantId;
      await client.join(rooms.subgroup('quiz', sessionId, resumed.participantId));
      if (!(await this.stillHolds(sessionId, data))) {
        this.cutReleasedDevice(client, data);
        return;
      }
      client.emit('seat-key', { seatKey: resumed.seatKey });
      client.emit('state', await this.stateFor(sessionId, resumed.participantId));
      if (data.mode === 'evaluation') await this.sendCopy(client, data);
    } catch (err) {
      if (!(err instanceof DomainError)) logger.error({ err, sessionId }, 'quiz: reprise du nom en échec');
      client.emit('resume-refused', { reason: raisonDe(err) });
      return;
    }
    await this.broadcaster.sessionChanged(sessionId);
  }

  @SubscribeMessage('start-attempt')
  async handleStartAttempt(@MessageBody() _body: unknown, @ConnectedSocket() client: Socket): Promise<void> {
    await this.copyGesture(client, (holder) => this.copies.begin(holder));
  }

  @SubscribeMessage('next')
  async handleNext(@MessageBody() body: unknown, @ConnectedSocket() client: Socket): Promise<void> {
    const message = nextMessageSchema.safeParse(body);
    if (!message.success) {
      client.emit('attempt-refused', { reason: INVALID_GESTURE });
      return;
    }
    await this.copyGesture(client, (holder) => this.copies.next(holder, message.data.fromQuestionId));
  }

  @SubscribeMessage('show-question')
  async handleShowQuestion(@MessageBody() body: unknown, @ConnectedSocket() client: Socket): Promise<void> {
    const message = showQuestionMessageSchema.safeParse(body);
    if (!message.success) {
      client.emit('attempt-refused', { reason: INVALID_GESTURE });
      return;
    }
    await this.copyGesture(client, (holder) => this.copies.show(holder, message.data.sessionQuestionId));
  }

  @SubscribeMessage('flag')
  async handleFlag(@MessageBody() body: unknown, @ConnectedSocket() client: Socket): Promise<void> {
    const message = flagMessageSchema.safeParse(body);
    if (!message.success) {
      client.emit('attempt-refused', { reason: INVALID_GESTURE });
      return;
    }
    await this.copyGesture(client, (holder) => this.copies.flag(holder, message.data.sessionQuestionId, message.data.flagged));
  }

  @SubscribeMessage('submit')
  async handleSubmit(@MessageBody() _body: unknown, @ConnectedSocket() client: Socket): Promise<void> {
    await this.copyGesture(client, (holder) => this.copies.submit(holder));
  }

  /** A refusal goes to this socket only; the copy, to the student's subgroup (spec of step 2, E12). */
  private copyGesture(client: Socket, run: (holder: CopyHolder) => Promise<AttemptView>): Promise<void> {
    const data = client.data as SocketData;
    return inOrder(data, () => this.runGesture(client, data, run));
  }

  private async runGesture(client: Socket, data: SocketData, run: (holder: CopyHolder) => Promise<AttemptView>): Promise<void> {
    const holder = holderOf(data);
    if (holder === null) return;
    let view: AttemptView;
    try {
      view = await run(holder);
    } catch (err) {
      if (err instanceof SeatNotHeldError) {
        this.cutReleasedDevice(client, data);
        return;
      }
      // Relecture du 18/12 : un refus nu laissait l'écran sur la question ; la copie close, elle, se lit.
      if (err instanceof AttemptClosedError) {
        await this.pushCopy(client, data, holder);
        return;
      }
      if (!(err instanceof DomainError)) logger.error({ err, sessionId: holder.sessionId }, 'quiz: geste de copie en échec');
      client.emit('attempt-refused', { reason: raisonDe(err) });
      return;
    }
    this.broadcaster.attemptChanged(holder.sessionId, holder.participantId, copiePourEleve(view));
  }

  /** Every gesture gets an answer: a screen left without one keeps its buttons waiting forever. */
  private async pushCopy(client: Socket, data: SocketData, holder: CopyHolder): Promise<void> {
    try {
      this.broadcaster.attemptChanged(holder.sessionId, holder.participantId, copiePourEleve(await this.copies.view(holder)));
    } catch (err) {
      if (err instanceof SeatNotHeldError) {
        this.cutReleasedDevice(client, data);
        return;
      }
      if (!(err instanceof DomainError)) logger.error({ err, sessionId: holder.sessionId }, 'quiz: copie illisible');
      client.emit('attempt-refused', { reason: raisonDe(err) });
    }
  }

  /** The copy, to this socket: a reconnection, a name taken back. A student who never started has none. */
  private async sendCopy(client: Socket, data: SocketData): Promise<void> {
    const holder = holderOf(data);
    if (holder === null) return;
    try {
      // Relecture du 18/12 : une question expirée pendant l'absence laissait l'écran sans issue.
      client.emit('attempt', copiePourEleve(await this.copies.catchUp(holder)));
    } catch (err) {
      if (err instanceof AttemptNotFoundError) return;
      if (!(err instanceof DomainError)) logger.error({ err, sessionId: holder.sessionId }, 'quiz: copie illisible');
    }
  }

  /** Spec of step 2, E7 and E8: an evaluation answer is saved, and the student hears only that. */
  private async answerInCopy(
    client: Socket,
    data: SocketData,
    answer: { sessionQuestionId: string; optionId?: string; value?: string }): Promise<void> {
    const holder = holderOf(data);
    if (holder === null) return;
    try {
      client.emit('answer-saved', await this.copies.answer(holder, answer));
    } catch (err) {
      if (err instanceof SeatNotHeldError) {
        this.cutReleasedDevice(client, data);
        return;
      }
      if (!(err instanceof DomainError)) logger.error({ err, sessionId: holder.sessionId }, 'quiz: réponse de copie en échec');
      client.emit('answer-refused', { reason: raisonDe(err) });
    }
  }

  /**
   * Spec L7, relecture du 17/12 : une libération qui tombe entre l'écriture du siège et l'entrée
   * dans la sous-salle ne coupe pas la socket, qui n'y était pas encore. Relu une fois dedans.
   */
  private async stillHolds(sessionId: string, data: SocketData): Promise<boolean> {
    const session = await this.sessions.findOne({ sessionId });
    const seat = session.seats.find((candidate) => candidate.participantId === data.participantId);
    return seat?.holderGuestId === data.guestId;
  }

  /** Dit à ce seul appareil qu'il a perdu son nom : la sous-salle, elle, est désormais au nouvel appareil. */
  private cutReleasedDevice(client: Socket, data: SocketData): void {
    delete data.participantId;
    client.emit('seat-released', {});
    client.disconnect(true);
  }

  /** ⛔ La lecture cloisonnée vient AVANT toute salle : une séance d'un autre locataire lève ici. */
  private async stateFor(sessionId: string, participantId: string | undefined) {
    const vue = await this.sessions.vueDeSalle({ sessionId });
    const courante = await this.questions.current({ sessionId });
    return {
      session: etatPourLaSalle(vue),
      participantId: participantId ?? null,
      question: courante === null ? null : questionPourLaSalle(courante),
      restantMs: courante === null ? null : this.questions.restantMs(courante),
    };
  }

  @SubscribeMessage('answer')
  async handleAnswer(@MessageBody() body: unknown, @ConnectedSocket() client: Socket): Promise<void> {
    const data = client.data as SocketData;
    const { sessionId, participantId, guestId } = data;
    if (sessionId === undefined || participantId === undefined || guestId === undefined) return;

    const message = answerMessageSchema.safeParse(body);
    if (!message.success) {
      this.broadcaster.answerRefused(sessionId, participantId, REPONSE_INVALIDE);
      return;
    }
    if (data.mode === 'evaluation') {
      const answer = {
        sessionQuestionId: message.data.sessionQuestionId,
        ...(message.data.optionId === undefined ? {} : { optionId: message.data.optionId }),
        ...(message.data.value === undefined ? {} : { value: message.data.value }),
      };
      await inOrder(data, () => this.answerInCopy(client, data, answer));
      return;
    }

    let r: Awaited<ReturnType<AnswerQuestionUseCase['execute']>>;
    try {
      r = await this.answer.execute({
        sessionId,
        sessionQuestionId: message.data.sessionQuestionId,
        participantId,
        guestId,
        ...(message.data.optionId === undefined ? {} : { optionId: message.data.optionId }),
        ...(message.data.value === undefined ? {} : { value: message.data.value }),
      });
    } catch (err) {
      if (err instanceof SeatNotHeldError) {
        this.cutReleasedDevice(client, data);
        return;
      }
      if (!(err instanceof DomainError)) logger.error({ err, sessionId }, 'quiz: réponse en échec');
      // Un refus d'échéance ou un double appui n'est PAS une panne : l'élève
      // doit le lire, pas voir sa page casser.
      this.broadcaster.answerRefused(sessionId, participantId, raisonDe(err));
      return;
    }

    // Hors du `try` : la réponse est acquise, rien de ce qui suit ne doit
    // envoyer un refus derrière le résultat. Diffusé vers le seul participant,
    // jamais retourné : Nest ferait d'un retour {event, data} un événement.
    this.broadcaster.answerAcknowledged(sessionId, participantId, {
      isCorrect: r.isCorrect,
      points: r.points,
      dansLaGrace: r.dansLaGrace,
    });
    if (r.fermetureMiseAJour !== null) {
      await this.broadcaster.questionClosed(sessionId, r.fermetureMiseAJour);
    }
  }
}

function queryValue(value: string | string[] | undefined): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value[0];
  return undefined;
}
