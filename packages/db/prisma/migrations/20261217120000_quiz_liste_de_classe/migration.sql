-- La liste de classe du quiz (#146, étape 1 ; spec 2026-12-17, L1 à L10).
-- Uniquement des AJOUTS : des tables neuves et des colonnes facultatives. Rien
-- ne casse pendant que l'ancienne instance sert encore (#52).
--
-- Deux choses ÉCRITES À LA MAIN après `prisma migrate diff`, que Prisma ne sait
-- pas exprimer : la liste de colonnes du SET NULL de "rosterId", et les CHECK de
-- l'aménagement de temps (CLAUDE.md § 9 : String + CHECK + Zod).

-- AlterTable
ALTER TABLE "Quiz_Participant" ADD COLUMN     "holderGuestId" TEXT,
ADD COLUMN     "studentId" TEXT;

-- AlterTable
ALTER TABLE "Quiz_Session" ADD COLUMN     "rosterId" TEXT;

-- CreateTable
CREATE TABLE "Quiz_Roster" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Quiz_Roster_pkey" PRIMARY KEY ("id","tenantId")
);

-- CreateTable
CREATE TABLE "Quiz_Student" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "rosterId" TEXT NOT NULL,
    "firstName" VARCHAR(32) NOT NULL,
    "lastName" VARCHAR(32),
    "nameKey" VARCHAR(64) NOT NULL,
    "extraTimeKind" VARCHAR(10) NOT NULL DEFAULT 'none',
    "extraTimePercent" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Quiz_Student_pkey" PRIMARY KEY ("id","tenantId")
);

-- CreateIndex
CREATE INDEX "Quiz_Roster_tenantId_idx" ON "Quiz_Roster"("tenantId");

-- CreateIndex
CREATE INDEX "Quiz_Student_tenantId_rosterId_idx" ON "Quiz_Student"("tenantId", "rosterId");

-- CreateIndex
CREATE UNIQUE INDEX "Quiz_Student_rosterId_nameKey_tenantId_key" ON "Quiz_Student"("rosterId", "nameKey", "tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "Quiz_Participant_sessionId_studentId_tenantId_key" ON "Quiz_Participant"("sessionId", "studentId", "tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "Quiz_Participant_sessionId_holderGuestId_tenantId_key" ON "Quiz_Participant"("sessionId", "holderGuestId", "tenantId");

-- AddForeignKey
-- ⛔ SET NULL ("rosterId") et non SET NULL tout court : sur les deux colonnes de
-- la clé, la base viderait aussi "tenantId", NOT NULL, et supprimer une classe
-- qui a des séances échouerait. Même raison et même piège que "deckId"
-- (migration 20261113150000, à relire avant toute migration qui recréerait
-- cette clé : `migrate diff` ne voit pas la liste de colonnes).
ALTER TABLE "Quiz_Session" ADD CONSTRAINT "Quiz_Session_rosterId_tenantId_fkey" FOREIGN KEY ("rosterId", "tenantId") REFERENCES "Quiz_Roster"("id", "tenantId") ON DELETE SET NULL ("rosterId") ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Quiz_Participant" ADD CONSTRAINT "Quiz_Participant_studentId_tenantId_fkey" FOREIGN KEY ("studentId", "tenantId") REFERENCES "Quiz_Student"("id", "tenantId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Quiz_Student" ADD CONSTRAINT "Quiz_Student_rosterId_tenantId_fkey" FOREIGN KEY ("rosterId", "tenantId") REFERENCES "Quiz_Roster"("id", "tenantId") ON DELETE CASCADE ON UPDATE CASCADE;

-- Spec L4 : aucun, tiers-temps exact, ou un pourcentage. La CHECK est le
-- dernier rempart, le domaine et Zod refusent avant.
ALTER TABLE "Quiz_Student" ADD CONSTRAINT "Quiz_Student_extraTimeKind_check"
  CHECK ("extraTimeKind" IN ('none', 'one_third', 'custom'));

-- Le pourcentage existe si et seulement si l'aménagement est `custom`, et il va
-- de 1 à 900 (dix fois le délai, l'ampleur de WCAG 2.2.1).
ALTER TABLE "Quiz_Student" ADD CONSTRAINT "Quiz_Student_extraTimePercent_check"
  CHECK (
    ("extraTimeKind" = 'custom') = ("extraTimePercent" IS NOT NULL)
    AND ("extraTimePercent" IS NULL OR ("extraTimePercent" >= 1 AND "extraTimePercent" <= 900))
  );
