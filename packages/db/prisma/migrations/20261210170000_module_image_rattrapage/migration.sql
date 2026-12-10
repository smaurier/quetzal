-- #81, étape 2 : rejoue la recopie de l'étape 1. Pendant ce déploiement-là,
-- l'instance d'avant (sans écriture double) servait encore et a pu écrire
-- dans la seule ancienne table ; c'est ce que ce passage rattrape avant que la
-- lecture passe au noyau. Même règle de classement, même ON CONFLICT : ce qui
-- est déjà là ne bouge pas.
INSERT INTO "ModuleImage" ("id", "tenantId", "contentHash", "mimeType", "bytes", "moduleSlug", "createdAt", "updatedAt")
SELECT ci."id", ci."tenantId", ci."contentHash", ci."mimeType", ci."bytes",
       CASE WHEN EXISTS (SELECT 1 FROM "Loto_Card" c WHERE c."tenantId" = ci."tenantId" AND c."imageId" = ci."contentHash")
              OR EXISTS (SELECT 1 FROM "Loto_GameCard" g WHERE g."tenantId" = ci."tenantId" AND g."imageId" = ci."contentHash")
            THEN 'loto' ELSE 'quiz' END,
       ci."createdAt", CURRENT_TIMESTAMP
FROM "Loto_CardImage" ci
ON CONFLICT ("contentHash", "tenantId") DO NOTHING;
