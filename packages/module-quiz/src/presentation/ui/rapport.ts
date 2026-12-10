import { z } from 'zod';

const rapportSchema = z.object({
  participantCount: z.number().int().min(0),
  questions: z.array(
    z.object({
      sessionQuestionId: z.string(),
      rank: z.number().int(),
      prompt: z.string(),
      answerCount: z.number().int().min(0),
      correctCount: z.number().int().min(0),
      missingCount: z.number().int().min(0),
    })),
  classement: z.array(
    z.object({
      participantId: z.string(),
      label: z.string(),
      score: z.number(),
      correctCount: z.number().int(),
      wrongCount: z.number().int(),
      missingCount: z.number().int(),
      questionCount: z.number().int().min(0),
    })),
});

export interface QuestionAffichee {
  sessionQuestionId: string;
  rank: number;
  prompt: string;
  answerCount: number;
  correctCount: number;
  /** ⛔ Distinct des réponses fausses : une absence n'est pas une erreur. */
  missingCount: number;
}

export interface RapportAffiche {
  participantCount: number;
  questions: readonly QuestionAffichee[];
  classement: z.infer<typeof rapportSchema>['classement'];
}

/** Lu, pas supposé : le corps vient du réseau (CLAUDE.md §8). */
export function lireRapport(corps: unknown): RapportAffiche | null {
  const lu = rapportSchema.safeParse(corps);
  if (!lu.success) return null;
  const { participantCount, questions, classement } = lu.data;
  return {
    participantCount,
    // ⛔ Les absences viennent de la route, qui sait qui était là (#124).
    questions: questions.map((q) => ({
      sessionQuestionId: q.sessionQuestionId,
      rank: q.rank,
      prompt: q.prompt,
      answerCount: q.answerCount,
      correctCount: q.correctCount,
      missingCount: q.missingCount,
    })),
    classement,
  };
}
