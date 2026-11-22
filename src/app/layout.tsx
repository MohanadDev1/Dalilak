import type { ReactNode } from "react";

import "@/styles/globals.css";

/**
 * Root pass-through layout.
 * Document-level `<html lang={locale} dir={dir}>` and `<body>` are rendered
 * inside `src/app/[locale]/layout.tsx` so every locale receives accurate
 * server-rendered `lang` and `dir` attributes (`rtl` for `ar`, `ltr` for `en`).
 */
export default function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return children;
}
