-- Issue #107 : masquer le nom des cartes, par partie.
-- Additive et avec défaut : l'ancienne instance, qui sert encore pendant que
-- Render migre, n'écrit pas cette colonne et ses parties gardent les noms.
ALTER TABLE "Loto_Game" ADD COLUMN "showCardNames" BOOLEAN NOT NULL DEFAULT true;
