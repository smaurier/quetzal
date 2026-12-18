'use client';
import { useEffect, useReducer, useRef, useState } from 'react';
import { connectSocket } from '@quetzal/core/client';
import type { Socket } from 'socket.io-client';
import {
  ETAT_INITIAL,
  reduireQuiz,
  type EtatQuiz,
  type EvenementQuiz,
} from './quiz-socket-state.js';
import { EMPTY_QUEUE, enqueue, settle } from './answer-queue.js';
import { forgetSeatKey, keepSeatKey, readSeatKey, type SeatKeyStore } from './seat-key-storage.js';

/** The tab's storage, or none: reading `sessionStorage` itself throws when site data is blocked. */
function tabStore(): SeatKeyStore | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export interface QuizSocketState extends EtatQuiz {
  socket: Socket | null;
  /** Envoie une réponse et efface ce qui concernait l'envoi d'avant. */
  repondre: (message: unknown) => void;
  /** Spec liste de classe, L6 : prend le nom d'un élève de la classe. */
  claim: (studentId: string) => void;
  /** Spec of step 2: the gestures of a copy. */
  commencer: () => void;
  /** Names the question the screen leaves: a double tap names one already left and does nothing. */
  suivante: (fromQuestionId: string | null) => void;
  allerA: (sessionQuestionId: string) => void;
  marquer: (sessionQuestionId: string, flagged: boolean) => void;
  rendre: () => void;
}

/**
 * Le squelette de `use-game-socket` du loto, gardé tel quel : connexion
 * annulable, déconnexion au démontage, état complet à chaque (re)connexion.
 * Les événements, eux, sont ceux du quiz, et leur effet vit dans
 * `reduireQuiz`, pur et testé.
 */
export function useQuizSocket(options: { sessionId: string; guestToken?: string }): QuizSocketState {
  const [etat, dispatch] = useReducer(reduireQuiz, ETAT_INITIAL);
  const socketRef = useRef<Socket | null>(null);
  // Relecture du 18/12 : un enregistrement à la fois, sinon deux saisies rapides arrivent dans le désordre.
  const answers = useRef(EMPTY_QUEUE);
  const [, force] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let socket: Socket | null = null;

    void (async () => {
      socket = await connectSocket('ws/quiz', {
        ...(options.guestToken === undefined
          ? { query: { sessionId: options.sessionId } }
          : { guestToken: options.guestToken }),
      });
      if (cancelled) {
        socket.disconnect();
        return;
      }
      socketRef.current = socket;
      force((n) => n + 1);

      const recu = (evenement: EvenementQuiz): void => dispatch(evenement);
      const release = (): void => {
        const { queue, send } = settle(answers.current);
        answers.current = queue;
        if (send !== null) socket?.emit('answer', send);
      };
      const store = tabStore();
      // Spec de l'étape 2, E9 : une seule tentative par connexion avec la clé gardée.
      let keyTried = false;

      // Un état complet arrive à chaque connexion ET reconnexion : c'est ce qui
      // rend une coupure wifi invisible.
      socket.on('state', (payload: Extract<EvenementQuiz, { type: 'state' }>['payload']) => {
        recu({ type: 'state', payload, recuA: Date.now() });
        // Une reconnexion a pu perdre l'enregistrement en vol : celui qui attendait part.
        release();
        // Spec de l'étape 2, E9 : revenu sans place dans une séance liée, l'appareil essaie sa clé
        // avant de faire rechoisir un nom.
        if (payload.participantId !== null || payload.session.roster === null || keyTried) return;
        const seatKey = readSeatKey(store, options.sessionId);
        if (seatKey === null) return;
        keyTried = true;
        recu({ type: 'resume-sent' });
        socket?.emit('resume', { seatKey });
      });
      socket.on('join-failed', (payload: { reason: string }) => recu({ type: 'join-failed', payload }));
      socket.on('session-changed', (payload: Extract<EvenementQuiz, { type: 'session-changed' }>['payload']) =>
        recu({ type: 'session-changed', payload }));
      socket.on('question-opened', (payload: Extract<EvenementQuiz, { type: 'question-opened' }>['payload']) =>
        recu({ type: 'question-opened', payload, recuA: Date.now() }));
      socket.on('question-closed', (payload: Extract<EvenementQuiz, { type: 'question-closed' }>['payload']) =>
        recu({ type: 'question-closed', payload }));
      socket.on('session-finished', (payload: Extract<EvenementQuiz, { type: 'session-finished' }>['payload']) =>
        recu({ type: 'session-finished', payload }));
      socket.on('answer-result', (payload: Extract<EvenementQuiz, { type: 'answer-result' }>['payload']) => {
        recu({ type: 'answer-result', payload });
        release();
      });
      socket.on('answer-refused', (payload: { reason: string }) => {
        recu({ type: 'answer-refused', payload });
        release();
      });
      socket.on('claim-refused', (payload: { reason: string }) => recu({ type: 'claim-refused', payload }));
      socket.on('seat-released', () => {
        forgetSeatKey(store, options.sessionId);
        recu({ type: 'seat-released' });
      });
      socket.on('seat-key', (payload: { seatKey: string }) => keepSeatKey(store, options.sessionId, payload.seatKey));
      socket.on('seat-moved', () => {
        forgetSeatKey(store, options.sessionId);
        recu({ type: 'seat-moved' });
      });
      socket.on('resume-refused', () => {
        forgetSeatKey(store, options.sessionId);
        recu({ type: 'resume-refused' });
      });
      socket.on('attempt', (payload: Extract<EvenementQuiz, { type: 'attempt' }>['payload']) =>
        recu({ type: 'attempt', payload, recuA: Date.now() }));
      socket.on('attempt-refused', (payload: { reason: string }) => recu({ type: 'attempt-refused', payload }));
      socket.on('answer-saved', (payload: { sessionQuestionId: string; dansLaGrace: boolean }) => {
        recu({ type: 'answer-saved', payload });
        release();
      });
    })();

    return () => {
      cancelled = true;
      socket?.disconnect();
      socketRef.current = null;
    };
  }, [options.sessionId, options.guestToken]);

  function repondre(message: unknown): void {
    dispatch({ type: 'answer-sent' });
    const { queue, send } = enqueue(answers.current, message);
    answers.current = queue;
    if (send !== null) socketRef.current?.emit('answer', send);
  }

  function claim(studentId: string): void {
    dispatch({ type: 'claim-sent' });
    socketRef.current?.emit('claim', { studentId });
  }

  function geste(event: string, payload: unknown = {}): void {
    dispatch({ type: 'attempt-sent' });
    socketRef.current?.emit(event, payload);
  }

  return {
    ...etat,
    socket: socketRef.current,
    repondre,
    claim,
    commencer: () => geste('start-attempt'),
    suivante: (fromQuestionId) => geste('next', { fromQuestionId }),
    allerA: (sessionQuestionId) => geste('show-question', { sessionQuestionId }),
    marquer: (sessionQuestionId, flagged) => geste('flag', { sessionQuestionId, flagged }),
    rendre: () => geste('submit'),
  };
}
