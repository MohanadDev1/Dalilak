# Tech Stack — Dalilak

Accurate inventory of technologies, versions, and architectural configurations currently used in **Dalilak (دليلك)**.

## Core Application Stack

| Technology | Version (`package.json`) | Purpose |
|---|---|---|
| **Next.js (App Router)** | `15.5.29` | Full-stack React framework with RSC, Server Actions, Route Handlers, middleware, and `next/image` optimization for Supabase Storage assets. |
| **React / React DOM** | `19.1.0` | UI rendering library with `React.cache()` per-request deduplication across `generateMetadata`, layouts, and pages. |
| **TypeScript** | `^5` (`strict`) | Static typing across UI, Server Actions, and live-generated Supabase schema contracts (`src/types/database.ts`). |
| **next-intl** | `^4.14.9` | Bilingual locale routing (`/ar` RTL default, `/en` LTR), localized formatting, and full message parity (`messages/ar.json`, `messages/en.json`). |
| **@supabase/supabase-js & @supabase/ssr** | `^2.119.0` / `^0.12.7` | Supabase Auth, cookie-backed SSR sessions, typed PostgreSQL RLS queries/RPCs, Supabase Storage, and server-only admin client (`src/lib/supabase/admin.ts`). |
| **Tailwind CSS** | `^4` (`@tailwindcss/postcss`) | Utility-first styling, Petrol Blue & Silver CSS custom properties (`src/styles/globals.css`), and logical RTL/LTR properties. |
| **Radix UI Primitives** | 11 packages | Accessible, unstyled primitives customized to Dalilak tokens (`avatar`, `dialog`, `dropdown-menu`, `label`, `radio-group`, `select`, `separator`, `slot`, `switch`, `tabs`, `tooltip`). |
| **class-variance-authority, clsx, tailwind-merge** | `^0.7.1` / `^2.1.1` / `^3.7.0` | Component variant styling and conflict-free Tailwind class merging (`cn()`). |
| **Lucide Icons (`lucide-react`)** | `^1.70.0` | Consistent, lightweight SVG iconography. |
| **React Hook Form + Zod + @hookform/resolvers** | `^7.91.0` / `^3.25.76` / `^7.0.5` | Shared client/server form validation with localized error messages. |
| **Motion (`motion/react`)** | `^14.11.1` | GPU-composited, reduced-motion-aware UI micro-interactions, modals, drawers, and transitions (`src/lib/motion.ts`). |
| **GSAP + @gsap/react + Lenis** | `^3.15.1` / `^2.1.2` / `^1.3.27` | Scroll-driven choreography and smooth scrolling **scoped exclusively to the Home Page** (`src/app/[locale]/page.tsx`) via `SmoothScrollProvider` and `home-scroll-choreography.tsx` — never shipped to auth, dashboard, or admin routes. |
| **Nodemailer** (+ Resend REST API option) | `^10.6.1` | Server-side transactional delivery for 4-digit Email OTP verification and recovery codes (`src/lib/email/otp-mailer.ts`). |
| **server-only** | `^0.0.1` | Compile-time guard preventing server-only modules from entering client bundles. |
| **Cairo (self-hosted variable font)** | `@font-face` (`300–800`) | Unified Arabic (RTL) and English/Latin (LTR) variable font served from `public/fonts/cairo-{arabic,latin-ext,latin}.woff2` with zero external CDN runtime dependency. |

## Quality, Testing & Tooling

| Technology | Version | Purpose |
|---|---|---|
| **ESLint + eslint-config-next** | `^9` / `15.5.29` | Flat-config linting including Core Web Vitals, TypeScript rules, and architectural checks. |
| **Playwright (`@playwright/test`)** | `^1.65.1` | Automated end-to-end, security, accessibility, responsive, auth, and marketplace flow testing (`tests/e2e/`). |
| **npm** | `11.x` (Node.js `>= 20`) | Package management (`package-lock.json` is the lockfile source of truth). |

## Key Configuration Decisions

- **TypeScript**: `strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `forceConsistentCasingInFileNames`, path alias `@/*` → `src/*`.
- **Database Types**: Generated from the live Supabase PostgreSQL schema (`src/types/database.ts`) covering all 18 base tables, 2 public views, 9 enums, and all RPC functions.
- **Styles & Theme**: Centralized **Petrol Blue & Silver** semantic CSS tokens in `src/styles/globals.css` supporting Light Mode (`:root`) and Dark Mode (`.dark`).
- **Fonts**: Self-hosted **Cairo** variable font declared in `src/styles/globals.css` and preloaded in `src/app/[locale]/layout.tsx`; font metadata in `src/lib/fonts.ts`.
- **Environment Variables**: Template in `.env.example`; real values in git-ignored `.env.local` (or Vercel Environment Variables). Centralized validation and security guards live in `src/lib/env.ts`.
- **Supabase Clients**:
  - Browser: `src/lib/supabase/browser.ts`
  - Server (RSC / Server Actions / Route Handlers): `src/lib/supabase/server.ts`
  - Middleware: `src/lib/supabase/middleware.ts` composed with `next-intl` and `src/proxy.ts` in `src/middleware.ts`
  - Server-Only Admin (OTP & Session Revocation): `src/lib/supabase/admin.ts`
- **Image Optimization**: `next.config.ts` configures `images.remotePatterns` for Supabase Storage public buckets (`*.supabase.co/storage/v1/object/public/**`), enabling responsive `next/image` optimization across cards, avatars, services, and portfolios.
- **Scripts (`package.json`)**:
  - `dev`, `build`, `start`, `lint`, `typecheck`
  - `verify` (`npm run typecheck && npm run lint && npm run build`)
  - `test:e2e`, `test:e2e:ui`, `test:e2e:headed`, `test:e2e:report`, `test:e2e:install`
  - `seed:demo`, `seed:demo:clean`

## Explicitly Not Adopted

To keep bundle size, operational surface, and maintenance low, the following are **not** installed or used:
- State managers (Zustand, Redux) — Server Components, Server Actions, and URL search params handle application state.
- Client caching libraries (TanStack Query) — SSR + `React.cache()` + `revalidatePath` handle data freshness.
- 3D WebGL libraries (Three.js / React Three Fiber).
- Unused Radix checkbox primitive (`@radix-ui/react-checkbox` was removed).
