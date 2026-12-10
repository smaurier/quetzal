export interface Charge {
  id: string;
  participantIndex: number;
  memberCount: number;
}

export type Place = { kind: 'nouveau' } | { kind: 'existant'; participantId: string };

/**
 * Spec D4 (#83) : tant qu'il reste de la place, chaque arrivant est son propre
 * participant ; au-delà, il rejoint le moins rempli, à charge égale le premier
 * arrivé. Les équipes finissent souvent inégales, sans effet sur le jeu.
 */
export function placerArrivant(participants: readonly Charge[], plafond: number): Place {
  if (participants.length < plafond) return { kind: 'nouveau' };
  const moinsRempli = [...participants].sort(
    (a, b) => a.memberCount - b.memberCount || a.participantIndex - b.participantIndex)[0];
  return moinsRempli === undefined ? { kind: 'nouveau' } : { kind: 'existant', participantId: moinsRempli.id };
}
