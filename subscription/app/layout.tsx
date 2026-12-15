import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { isWebsiteSessionCookie } from '@/lib/website-config';
import { barlowCondensed, cormorantGaramond, inter } from './fonts/fonts';
import { SiteHeader } from './site-header';
import './globals.css';
import './site-header.css';

export const metadata: Metadata = {
  title: 'Character Forge | Bannerlord Coop',
  description: 'Subscriber character creation for the Bannerlord Coop multiplayer mod.',
};

/** The root HTML shell: fonts, global styles and the site top bar above every page. */
export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Only decides between "Sign in" and the account menu in the top bar; pages verify the session themselves.
  const signedIn = (await cookies()).getAll().some(({ name }) => isWebsiteSessionCookie(name));
  return (
    <html lang="en" className={`${inter.variable} ${cormorantGaramond.variable} ${barlowCondensed.variable}`}>
      <body>
        <SiteHeader signedIn={signedIn} />
        {children}
      </body>
    </html>
  );
}
