import localFont from 'next/font/local';

// The same open-licensed faces bannerlordcoop.com self-hosts (see the *-OFL.txt files here),
// so the top bar and headings match the main site exactly.
export const inter = localFont({
  src: './inter-latin.woff2',
  variable: '--font-inter',
  weight: '100 900',
  display: 'swap',
  declarations: [{ prop: 'font-family', value: 'Inter' }],
});

export const cormorantGaramond = localFont({
  src: [
    { path: './cormorant-garamond-latin.woff2', weight: '500' },
    { path: './cormorant-garamond-latin.woff2', weight: '600' },
    { path: './cormorant-garamond-latin.woff2', weight: '700' },
  ],
  variable: '--font-cormorant',
  display: 'swap',
  declarations: [{ prop: 'font-family', value: 'Cormorant Garamond' }],
});

export const barlowCondensed = localFont({
  src: [
    { path: './barlow-condensed-latin-500.woff2', weight: '500' },
    { path: './barlow-condensed-latin-600.woff2', weight: '600' },
    { path: './barlow-condensed-latin-700.woff2', weight: '700' },
  ],
  variable: '--font-barlow',
  display: 'swap',
  declarations: [{ prop: 'font-family', value: 'Barlow Condensed' }],
});
