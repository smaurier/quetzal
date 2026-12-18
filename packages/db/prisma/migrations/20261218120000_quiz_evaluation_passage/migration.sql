-- Le passage d'une évaluation (#146, étape 2 ; spec 2026-12-18, E1 à E13).
-- Des tables neuves et des colonnes facultatives, plus une CHECK REMPLACÉE :
-- celle de "mode", qui admet "evaluation". L'ancienne instance, qui sert encore
-- pendant le déploiement (#52), n'écrit jamais ce mode, et aucune évaluation
-- n'existe avant que la nouvelle API soit en service.
--
-- Les CHECK sont ÉCRITES À LA MAIN après `prisma migrate diff`, qui ne les voit
-- pas (CLAUDE.md § 9 : String + CHECK + Zod). Chaque comparaison qui peut
-- rencontrer NULL passe par COALESCE : une CHECK évaluée à NULL ne refuse rien.

-- AlterTable
ALTER TABLE "Quiz_Participant" ADD COLUMN     "seatKeyHash" VARCHAR(64);

-- AlterTable
ALTER TABLE "Quiz_Session" ADD COLUMN     "allowGoBack" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "evaluationTiming" VARCHAR(12),
ADD COLUMN     "globalTimeLimit" INTEGER;

-- CreateTable
CREATE TABLE "Quiz_Attempt" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "participantId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "deadlineAt" TIMESTAMP(3),
    "extraTimeKind" VARCHAR(10) NOT NULL,
    "extraTimePercent" INTEGER,
    "submittedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Quiz_Attempt_pkey" PRIMARY KEY ("id","tenantId")
);

-- CreateTable
CREATE TABLE "Quiz_AttemptQuestion" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "attemptId" TEXT NOT NULL,
    "sessionQuestionId" TEXT NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL,
    "deadlineAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "flagged" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Quiz_AttemptQuestion_pkey" PRIMARY KEY ("id","tenantId")
);

-- CreateIndex
CREATE INDEX "Quiz_Attempt_tenantId_idx" ON "Quiz_Attempt"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "Quiz_Attempt_participantId_tenantId_key" ON "Quiz_Attempt"("participantId", "tenantId");

-- CreateIndex
CREATE INDEX "Quiz_AttemptQuestion_tenantId_attemptId_idx" ON "Quiz_AttemptQuestion"("tenantId", "attemptId");

-- CreateIndex
CREATE UNIQUE INDEX "Quiz_AttemptQuestion_attemptId_sessionQuestionId_tenantId_key" ON "Quiz_AttemptQuestion"("attemptId", "sessionQuestionId", "tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "Quiz_Participant_sessionId_seatKeyHash_tenantId_key" ON "Quiz_Participant"("sessionId", "seatKeyHash", "tenantId");

-- AddForeignKey
ALTER TABLE "Quiz_Attempt" ADD CONSTRAINT "Quiz_Attempt_participantId_tenantId_fkey" FOREIGN KEY ("participantId", "tenantId") REFERENCES "Quiz_Participant"("id", "tenantId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Quiz_AttemptQuestion" ADD CONSTRAINT "Quiz_AttemptQuestion_attemptId_tenantId_fkey" FOREIGN KEY ("attemptId", "tenantId") REFERENCES "Quiz_Attempt"("id", "tenantId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Quiz_AttemptQuestion" ADD CONSTRAINT "Quiz_AttemptQuestion_sessionQuestionId_tenantId_fkey" FOREIGN KEY ("sessionQuestionId", "tenantId") REFERENCES "Quiz_SessionQuestion"("id", "tenantId") ON DELETE CASCADE ON UPDATE CASCADE;


-- Spec E1 : le troisième mode.
ALTER TABLE "Quiz_Session" DROP CONSTRAINT "Quiz_Session_mode_check";
ALTER TABLE "Quiz_Session" ADD CONSTRAINT "Quiz_Session_mode_check"
  CHECK ("mode" IN ('defi', 'controle', 'evaluation'));

-- Spec E3 : un réglage parmi trois, rempli si et seulement si le mode est
-- "evaluation".
ALTER TABLE "Quiz_Session" ADD CONSTRAINT "Quiz_Session_evaluationTiming_check"
  CHECK (
    ("evaluationTiming" IS NULL OR "evaluationTiming" IN ('none', 'per_question', 'global'))
    AND (("mode" = 'evaluation') = ("evaluationTiming" IS NOT NULL))
  );

-- Spec E3 : la durée globale existe si et seulement si le temps est global, de
-- une minute à quatre heures.
ALTER TABLE "Quiz_Session" ADD CONSTRAINT "Quiz_Session_globalTimeLimit_check"
  CHECK (
    COALESCE("evaluationTiming" = 'global', false) = ("globalTimeLimit" IS NOT NULL)
    AND ("globalTimeLimit" IS NULL OR ("globalTimeLimit" >= 60 AND "globalTimeLimit" <= 14400))
  );

-- Spec E5 : jamais de retour en temps par question, ni hors évaluation.
ALTER TABLE "Quiz_Session" ADD CONSTRAINT "Quiz_Session_allowGoBack_check"
  CHECK (NOT "allowGoBack" OR COALESCE("evaluationTiming" IN ('none', 'global'), false));

-- Spec E4 : l'aménagement copié sur la copie tient les mêmes règles que celui
-- de la fiche de l'élève (migration 20261217120000).
ALTER TABLE "Quiz_Attempt" ADD CONSTRAINT "Quiz_Attempt_extraTimeKind_check"
  CHECK ("extraTimeKind" IN ('none', 'one_third', 'custom'));

ALTER TABLE "Quiz_Attempt" ADD CONSTRAINT "Quiz_Attempt_extraTimePercent_check"
  CHECK (
    ("extraTimeKind" = 'custom') = ("extraTimePercent" IS NOT NULL)
    AND ("extraTimePercent" IS NULL OR ("extraTimePercent" >= 1 AND "extraTimePercent" <= 900))
  );
