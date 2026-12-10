-- #81, étape 1 (expand) : la table des images du noyau, sous son vrai nom.
-- L'ancienne "Loto_CardImage" reste lue et écrite : l'instance qui sert
-- encore pendant que Render migre n'en sait rien (#52).

-- CreateTable
CREATE TABLE "ModuleImage" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "contentHash" VARCHAR(64) NOT NULL,
    "mimeType" VARCHAR(40) NOT NULL,
    "bytes" BYTEA NOT NULL,
    "moduleSlug" VARCHAR(40) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ModuleImage_pkey" PRIMARY KEY ("id","tenantId")
);

-- CreateIndex
CREATE INDEX "ModuleImage_tenantId_moduleSlug_idx" ON "ModuleImage"("tenantId", "moduleSlug");

-- CreateIndex
CREATE UNIQUE INDEX "ModuleImage_contentHash_tenantId_key" ON "ModuleImage"("contentHash", "tenantId");


-- Recopie de l'existant, avec le module de chaque image (#84) : « loto » si
-- une carte de loto la référence (vivante ou figée), « quiz » sinon (seuls
-- ces deux modules portent des images). Une image partagée prend « loto » :
-- le ramassage compte les références de TOUS les modules présents, le module
-- ne fait que délimiter ce qu'il peut ramasser, donc rien n'est perdu.
-- `ON CONFLICT DO NOTHING` : rejouable, et l'étape 2 la rejoue pour rattraper
-- les images écrites par l'ancienne instance pendant ce déploiement.
INSERT INTO "ModuleImage" ("id", "tenantId", "contentHash", "mimeType", "bytes", "moduleSlug", "createdAt", "updatedAt")
SELECT ci."id", ci."tenantId", ci."contentHash", ci."mimeType", ci."bytes",
       CASE WHEN EXISTS (SELECT 1 FROM "Loto_Card" c WHERE c."tenantId" = ci."tenantId" AND c."imageId" = ci."contentHash")
              OR EXISTS (SELECT 1 FROM "Loto_GameCard" g WHERE g."tenantId" = ci."tenantId" AND g."imageId" = ci."contentHash")
            THEN 'loto' ELSE 'quiz' END,
       ci."createdAt", CURRENT_TIMESTAMP
FROM "Loto_CardImage" ci
ON CONFLICT ("contentHash", "tenantId") DO NOTHING;
