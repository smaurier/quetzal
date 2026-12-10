/**
 * Issue #124. Un élève est concerné par une question s'il est arrivé avant
 * qu'elle se ferme : entré pendant, il pouvait encore y répondre. Une question
 * jamais fermée (séance interrompue) concerne tout le monde.
 */
export function etaitLa(arrivee: Date, question: { closedAt: Date | null }): boolean {
  return question.closedAt === null || arrivee.getTime() <= question.closedAt.getTime();
}
