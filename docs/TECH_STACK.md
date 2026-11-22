# Tech Stack — MASARIK

Status legend: ✅ installed · 🕒 planned (added in a later task, only when needed)

## Installed (T-001 – T-006)
| Technology | Version | Purpose |
|---|---|---|
| Next.js (App Router) | 15.5.x | Full-stack React framework; SSR/RSC for SEO and low client JS |
| next-intl | Latest | Locale routing (`/ar`, `/en`), RTL/LTR direction handling, type-safe translations |
| @supabase/supabase-js & @supabase/ssr | Latest | Supabase Auth, SSR cookie session management, and typed PostgreSQL RLS client |
| React Hook Form + Zod + @hookform/resolvers | Latest | Accessible client/server shared form validation |
| React / React DOM | 19.1.x | UI library |
| TypeScript | 5.x (strict) | Static typing |
| Tailwind CSS | 4.x (via `@tailwindcss/postcss`) | Utility-first styling, CSS variable theming, logical properties for RTL |
| shadcn/ui + Radix UI Primitives | Latest | Accessible, unstyled primitives customized to MASARIK tokens |
| class-variance-authority, clsx, tailwind-merge | Latest | Component variant management and conflict-free class merging |
| Lucide Icons (`lucide-react`) | Latest | Consistent, lightweight iconography |
| Motion (`motion/react`) | 12.x | Subtle, reduced-motion-aware UI micro-interactions |
| Lemonada (self-hosted variable font) | `@font-face` + CSS Variables | Single offline-resilient Arabic and Latin typeface |
| ESLint | 9.x + `eslint-config-next` (flat config) | Linting incl. Core Web Vitals, TS rules, and architectural boundary enforcement |
| npm | 11.x | Package manager |

## Configuration decisions
- **TypeScript**: `strict`, plus `noUncheckedIndexedAccess`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `forceConsistentCasingInFileNames`. Path alias `@/*` → `src/*`.
- **Styles & Theme**: Centralized semantic CSS variables in `src/styles/globals.css` with polished Light Mode default and Dark Mode architectural support.
- **Fonts**: `Lemonada` (Arabic + Latin), self-hosted in `public/fonts` and declared in `src/styles/globals.css`; metadata in `src/lib/fonts.ts`.
- **Environment variables**: `.env.example` documents variables; real values go in `.env.local` (git-ignored). Access is centralized in `src/lib/env.ts`.
- **Supabase SSR & Auth**: Browser client (`src/lib/supabase/browser.ts`), Server client (`src/lib/supabase/server.ts`), and Middleware session updater (`src/lib/supabase/middleware.ts`) composed with `next-intl` in `src/middleware.ts`.
- **Scripts**: `dev`, `build`, `start`, `lint`, `typecheck`.

## Planned
| Technology | Purpose |
|---|---|
| 🕒 TanStack Query | Only for interactive client lists (search, notifications) |
| 🕒 GSAP | Complex scroll-based landing animations (when justified) |
| 🕒 Leaflet + OpenStreetMap | Maps |
| 🕒 Vitest, Playwright | Unit and E2E testing |
| 🕒 GitHub, Vercel, Supabase Cloud | CI/CD and hosting |

Not adopted unless justified later: Zustand, Lenis, Three.js.
