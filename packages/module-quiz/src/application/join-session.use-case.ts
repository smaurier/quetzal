import { Injectable } from '@nestjs/common';
import {
  ParticipantIndexTakenError,
  ParticipantNotFoundError,
  RosterSessionNeedsClaimError,
  SessionClosedToJoinError,
  SessionNotFoundError,
} from '../domain/errors.js';
import { placerArrivant } from '../domain/repartition.js';
import { peutRejoindre } from '../domain/session-status.js';
import type { Session, SessionRepository } from '../domain/ports/session.repository.js';

/**
 * ⛔ Issue #82, mesuré le 10/12 : à 40 téléphones lancés d'un coup, dix essais
 * fixes laissaient 28 élèves dehors. Ce qui se dispute l'index, ce sont les
 * CRÉATIONS de participants, au plus `maxParticipants` : un élève peut perdre
 * contre chacune. La marge couvre la dernière place partie pendant qu'il
 * relit, qui le fait basculer sur « rejoindre une équipe ». Même remède que
 * le loto (#32).
 */
const MARGE_ESSAIS = 3;
const essaisMaximum = (maxParticipants: number): number => maxParticipants + MARGE_ESSAIS;

export interface PlaceAttribuee {
  participantId: string;
  participantIndex: number;
  /** Vrai quand l'invité retrouve une place qu'il avait déjà. */
  retour: boolean;
}

/** Spec L6: in a session linked to a roster, a device that holds no name yet waits to claim one. */
export type Entry = { readonly kind: 'placed'; readonly place: PlaceAttribuee } | { readonly kind: 'awaiting-claim' };

@Injectable()
export class JoinSessionUseCase {
  constructor(private readonly sessions: SessionRepository) {}

  async enter(input: { sessionId: string; guestId: string; displayName: string }): Promise<Entry> {
    const session = await this.sessions.findById(input.sessionId);
    if (session === null) throw new SessionNotFoundError(input.sessionId);
    if (session.rosterId === null) return { kind: 'placed', place: await this.execute(input) };

    // Before the status, like `entrer`: a finished session's end screen needs the student's identity.
    const seat = session.seats.find((candidate) => candidate.holderGuestId === input.guestId);
    if (seat !== undefined) {
      const participant = session.participants.find((p) => p.id === seat.participantId);
      if (participant === undefined) throw new ParticipantNotFoundError(seat.participantId);
      return {
        kind: 'placed',
        place: { participantId: participant.id, participantIndex: participant.participantIndex, retour: true },
      };
    }
    if (!peutRejoindre(session.status)) throw new SessionClosedToJoinError(session.status);
    return { kind: 'awaiting-claim' };
  }

  async execute(input: {
    sessionId: string;
    guestId: string;
    displayName: string;
  }): Promise<PlaceAttribuee> {
    // Tout est relu à chaque essai : une entrée concurrente au même index peut
    // venir du MÊME invité (deux reconnexions simultanées), et retenter à
    // l'aveugle lui donnerait un second participant.
    for (let essai = 1; ; essai += 1) {
      const session = await this.sessions.findById(input.sessionId);
      if (session === null) throw new SessionNotFoundError(input.sessionId);
      try {
        return await this.entrer(session, input);
      } catch (erreur) {
        if (!(erreur instanceof ParticipantIndexTakenError) || essai >= essaisMaximum(session.maxParticipants)) throw erreur;
      }
    }
  }

  private async entrer(session: Session, input: {
    sessionId: string;
    guestId: string;
    displayName: string;
  }): Promise<PlaceAttribuee> {
    // ⛔ La reconnexion est cherchée AVANT le plafond : un élève qui a déjà sa
    // place doit la retrouver même sur une séance pleine. L'ordre inverse
    // l'exclurait pour une coupure réseau, sur un wifi d'établissement peu
    // fiable, le scénario de référence. Et AVANT le statut : l'écran de fin d'une
    // séance terminée a besoin de l'identité de l'élève pour son résultat.
    const deja = await this.sessions.findParticipantByGuest({
      sessionId: session.id,
      guestId: input.guestId,
    });
    if (deja !== null) {
      return { participantId: deja.id, participantIndex: deja.participantIndex, retour: true };
    }

    if (!peutRejoindre(session.status)) throw new SessionClosedToJoinError(session.status);
    if (session.rosterId !== null) throw new RosterSessionNeedsClaimError(session.id);

    // Spec D4 (#83) : au-delà du plafond, l'arrivant n'est plus refusé, il
    // rejoint le participant le moins rempli. La première réponse de l'équipe
    // compte (décision du 10/12, et la contrainte unique l'impose déjà).
    const place = placerArrivant(
      session.participants.map((p) => ({ id: p.id, participantIndex: p.participantIndex, memberCount: p.memberNames.length })),
      session.maxParticipants);
    if (place.kind === 'existant') {
      const equipe = await this.sessions.ajouterMembre({
        participantId: place.participantId,
        guestId: input.guestId,
        displayName: input.displayName,
      });
      return { participantId: equipe.id, participantIndex: equipe.participantIndex, retour: false };
    }

    // Le rang le plus haut plus un, et non le nombre de participants : les rangs
    // ont des trous après un retrait, et `@@unique([sessionId, participantIndex,
    // tenantId])` refuserait un doublon.
    const rang =
      session.participants.reduce((haut, p) => Math.max(haut, p.participantIndex), 0) + 1;

    const participant = await this.sessions.ajouterParticipant({
      sessionId: session.id,
      participantIndex: rang,
      guestId: input.guestId,
      displayName: input.displayName,
    });

    return { participantId: participant.id, participantIndex: rang, retour: false };
  }
}
