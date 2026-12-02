import localFont from "next/font/local";

// Load after supplemental.css so these Latin faces retain priority when ranges overlap.
const inter = localFont({
  src: "./inter-latin.woff2",
  variable: "--preload-inter",
  weight: "100 900",
  style: "normal",
  display: "swap",
  preload: true,
  adjustFontFallback: false,
  declarations: [
    { prop: "font-family", value: '"Inter"' },
    { prop: "unicode-range", value: "U+??, U+131, U+152-153, U+2BB-2BC, U+2C6, U+2DA, U+2DC, U+304, U+308, U+329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" },
  ],
});

const cormorantGaramond = localFont({
  src: [
    { path: "./cormorant-garamond-latin.woff2", weight: "500" },
    { path: "./cormorant-garamond-latin.woff2", weight: "600" },
    { path: "./cormorant-garamond-latin.woff2", weight: "700" },
  ],
  variable: "--preload-cormorant",
  style: "normal",
  display: "swap",
  preload: true,
  adjustFontFallback: false,
  declarations: [
    { prop: "font-family", value: '"Cormorant Garamond"' },
    { prop: "unicode-range", value: "U+??, U+131, U+152-153, U+2BB-2BC, U+2C6, U+2DA, U+2DC, U+304, U+308, U+329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" },
  ],
});

const barlowCondensed = localFont({
  src: [
    { path: "./barlow-condensed-latin-500.woff2", weight: "500" },
    { path: "./barlow-condensed-latin-600.woff2", weight: "600" },
    { path: "./barlow-condensed-latin-700.woff2", weight: "700" },
  ],
  variable: "--preload-barlow",
  style: "normal",
  display: "swap",
  preload: true,
  adjustFontFallback: false,
  declarations: [
    { prop: "font-family", value: '"Barlow Condensed"' },
    { prop: "unicode-range", value: "U+??, U+131, U+152-153, U+2BB-2BC, U+2C6, U+2DA, U+2DC, U+304, U+308, U+329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" },
  ],
});

export const latinFontClasses = `${inter.variable} ${cormorantGaramond.variable} ${barlowCondensed.variable}`;
