// Issue #112. `cp -r prisma dist/prisma` copie DANS `dist/prisma` quand il
// existe déjà : dès le second build, la copie fraîche atterrissait dans
// `dist/prisma/prisma/` et `dist/prisma/migrations` restait figé à la première.
// Vider puis copier, en Node pour tenir sous Windows comme sous Linux.
import { cpSync, rmSync } from 'node:fs';

rmSync('dist/prisma', { recursive: true, force: true });
cpSync('prisma', 'dist/prisma', { recursive: true });
