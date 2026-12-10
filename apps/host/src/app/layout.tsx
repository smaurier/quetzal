import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import { cookies } from 'next/headers';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getMessages } from 'next-intl/server';
import { THEME_COOKIE, colorScheme, readThemePreference, themeClassName } from '@/lib/theme';
import './globals.css';

// Polices servies depuis l'application, comme avant, ce qui tient la CSP du
// middleware (`font-src 'self'`) : un lien vers fonts.googleapis.com serait
// bloqué, sans erreur visible.
//
// ⛔ `next/font/local` et non `next/font/google` (#134) : la version Google
// TÉLÉCHARGE les fichiers au build, et quand Google Fonts répond mal le build
// échoue sur « Cannot read properties of null (reading '1') », sans rien
// nommer (3 fois le 10/12, dont 2 en CI). Les fichiers viennent désormais des
// paquets Fontsource (OFL), figés par le lockfile. Chemins en toutes lettres :
// `next/font` refuse tout ce qui n'est pas un littéral.
const display = localFont({
  src: [
    { path: '../../node_modules/@fontsource/archivo/files/archivo-latin-500-normal.woff2', weight: '500', style: 'normal' },
    { path: '../../node_modules/@fontsource/archivo/files/archivo-latin-600-normal.woff2', weight: '600', style: 'normal' },
  ],
  variable: '--font-display',
  display: 'swap',
});
const body = localFont({
  src: '../../node_modules/@fontsource-variable/source-sans-3/files/source-sans-3-latin-wght-normal.woff2',
  weight: '200 900',
  variable: '--font-body',
  display: 'swap',
});
const mono = localFont({
  src: [
    { path: '../../node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2', weight: '400', style: 'normal' },
    { path: '../../node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-500-normal.woff2', weight: '500', style: 'normal' },
  ],
  variable: '--font-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Quetzal',
  description: 'Plateforme éducative interactive',
};

// Statique, et donc adossé à la préférence système plutôt qu'à la nôtre. Lire
// le cookie ici imposerait un <Suspense> autour du <html> ou `instant = false`
// sur cette mise en page — donc un rendu de TOUTES les routes à chaque
// requête. Prix disproportionné pour la couleur d'une barre d'adresse.
export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: 'hsl(40 30% 99%)' },
    { media: '(prefers-color-scheme: dark)', color: 'hsl(165 24% 7%)' },
  ],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = await getLocale();
  const messages = await getMessages();
  const theme = readThemePreference((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <html
      lang={locale}
      className={`${display.variable} ${body.variable} ${mono.variable} ${themeClassName(theme)}`}
      style={{ colorScheme: colorScheme(theme) }}
      suppressHydrationWarning
    >
      <body className="min-h-screen bg-background font-sans text-body text-foreground antialiased">
        <NextIntlClientProvider locale={locale} messages={messages}>
          {children}
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
