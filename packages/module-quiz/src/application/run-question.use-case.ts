import { Injectable } from '@nestjs/common';
import type { EventBus } from '@quetzal/core';
import { emitQuiz } from '@quetzal/core/events/quiz';
import { instantDeFermeture } from '../domain/deadline.js';
import {
  GestureNotAllowedError,
  InvalidSessionTransitionError,
  NoQuestionLeftError,
  NoQuestionOpenError,
  SessionNotFoundError,
} from '../domain/errors.js';
import type {
  AnswerRow,
  FrozenQuestion,
  Session,
  SessionRepository,
} from '../domain/ports/session.repository.js';

export type Horloge = () => number;

export interface FermetureResultat {
  sessionQuestionId: string;
  answerCount: number;
  correctCount: number;
}

export interface OuvertureResultat {
  ouverte: FrozenQuestion;
  /** La question que cette ouverture a fermée au passage, `null` si rien n'était ouvert. */
  fermeturePrecedente: FermetureResultat | null;
}

export function comptesDeFermeture(
  sessionQuestionId: string,
  reponses: readonly AnswerRow[]): FermetureResultat {
  return {
    sessionQuestionId,
    answerCount: reponses.length,
    correctCount: reponses.filter((r) => r.isCorrect).length,
  };
}

@Injectable()
export class RunQuestionUseCase {
  constructor(
    private readonly sessions: SessionRepository,
    private readonly maintenant: Horloge,
    private readonly eventBus?: EventBus) {}

  async current(input: { sessionId: string }): Promise<FrozenQuestion | null> {
    const session = await this.require(input.sessionId);
    return this.ouverteDe(session);
  }

  /**
   * Une DUREE et jamais l'echeance : l'ecran qui la recoit n'a pas a comparer
   * l'horloge du serveur a la sienne. `null` en mode controle.
   */
  restantMs(question: FrozenQuestion): number | null {
    if (question.deadlineAt === null) return null;
    return Math.max(0, question.deadlineAt.getTime() - this.maintenant());
  }

  async openNext(input: { sessionId: string }): Promise<OuvertureResultat> {
    const session = await this.require(input.sessionId);
    // Spec de l'étape 2, E13 : en évaluation, chaque élève avance seul.
    if (session.mode === 'evaluation') throw new GestureNotAllowedError('open-next');
    if (session.status !== 'en-cours') {
      throw new InvalidSessionTransitionError(session.status, 'en-cours');
    }

    const suivante = session.questions.find((q) => q.openedAt === null);
    if (suivante === undefined) {
      throw new NoQuestionLeftError(session.id);
    }

    // Deux écritures du port, non atomiques : fermer N puis ouvrir N+1. Un échec
    // entre les deux laisse N fermée et rien d'ouvert, état que ce même appel
    // relancé répare sans rien écraser.
    const precedente = this.ouverteDe(session);
    const fermeturePrecedente = precedente === null ? null : await this.fermer(session, precedente);

    const openedAt = new Date(this.maintenant());
    const deadlineAt =
      suivante.timeLimitResolved === null
        ? null
        : new Date(openedAt.getTime() + suivante.timeLimitResolved * 1000);

    await this.sessions.openQuestion({
      sessionQuestionId: suivante.id,
      openedAt,
      deadlineAt,
    });

    if (this.eventBus !== undefined) {
      await emitQuiz(this.eventBus, 'quiz.question.opened', {
        sessionId: session.id,
        sessionQuestionId: suivante.id,
        rank: suivante.rank,
        timeLimitResolved: suivante.timeLimitResolved,
      });
    }

    return { ouverte: { ...suivante, openedAt, deadlineAt }, fermeturePrecedente };
  }

  async close(input: { sessionId: string }): Promise<FermetureResultat> {
    const session = await this.require(input.sessionId);
    const ouverte = this.ouverteDe(session);
    if (ouverte === null) throw new NoQuestionOpenError(session.id);
    return this.fermer(session, ouverte);
  }

  private async fermer(session: Session, ouverte: FrozenQuestion): Promise<FermetureResultat> {
    const maintenant = this.maintenant();
    // La grace s'ajoute a la fin effective dans `accueilDeLaReponse` : la
    // compter ici aussi l'accorderait deux fois.
    const closedAt = new Date(instantDeFermeture(ouverte.deadlineAt?.getTime() ?? null, maintenant));
    await this.sessions.closeQuestion({ sessionQuestionId: ouverte.id, closedAt });

    const resultat = comptesDeFermeture(ouverte.id, await this.sessions.answersFor(ouverte.id));

    if (this.eventBus !== undefined) {
      await emitQuiz(this.eventBus, 'quiz.question.closed', {
        sessionId: session.id,
        ...resultat,
      });
    }

    return resultat;
  }

  private ouverteDe(session: Session): FrozenQuestion | null {
    return session.questions.find((q) => q.openedAt !== null && q.closedAt === null) ?? null;
  }

  private async require(sessionId: string): Promise<Session> {
    const session = await this.sessions.findById(sessionId);
    if (session === null) throw new SessionNotFoundError(sessionId);
    return session;
  }
}
