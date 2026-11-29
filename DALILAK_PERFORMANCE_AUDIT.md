# Dalilak Platform — Comprehensive Website Performance Audit

**Audit Date:** 2026-11-29  
**Platform:** Dalilak (`masarik` v0.1.0) — Next.js `15.5.29` (App Router), React `19.1.0`, Tailwind CSS v4, `next-intl` `4.14.9`, Supabase (`@supabase/ssr` `0.12.7` / `@supabase/supabase-js` `2.119.0`)  
**Scope:** Strictly read-only technical investigation and empirical measurement across JavaScript bundles, React/RSC boundaries, CSS/Tailwind, rendering/providers, assets/network, database query patterns, and animation libraries. Zero project source files, dependencies, schemas, or styles were modified.

---

## 1. Executive Summary

The Dalilak platform suffers from **slow initial page loads (3.5s–6.1s LCP)**, **sluggish client-side route transitions (2.1s–4.25s)**, **heavy first-load JavaScript bundles (919 KB–1,348 KB raw / 280 KB–393 KB gzipped)**, **oversized HTML/RSC payloads (222 KB–658 KB)**, **borderline-poor interaction latency (192 ms–224 ms INP)**, and **layout instability on directory pages (0.1744 CLS)**.

Direct inspection of the codebase, production `.next` build artifacts, and live browser/HTTP profiling reveals that these symptoms stem from **five compounding root causes** rather than a single isolated bug:

1. **Uncached Dynamic SSR + Multi-Tier Sequential Supabase Waterfalls (`PERF-01`):** Every public route calls `createSupabaseServerClient()` (which reads `cookies()`), opting out of Next.js static caching and ISR (`Cache-Control: no-store, must-revalidate`, `0` uses of `unstable_cache` or `revalidate`). On every visit and navigation, pages execute **3-tier to 7-tier sequential Supabase waterfalls** taking **1.2s–4.2s** of pure server/DB wait time. Because the Homepage (`/[locale]`) has no `loading.tsx` or `<Suspense>` boundary, visitors wait **2.5s–4.8s (median 3.98s)** staring at a blank viewport before receiving the first byte of HTML.
2. **Barrel-File Bundle Contamination (`PERF-02`):** Feature barrels (`src/features/{authentication,providers,services,search,categories}/index.ts`) and `src/components/ui/index.ts` (imported by 121 files) mix server queries with heavy client components. Importing `getAuthenticatedAccountContext` or `buildSearchSuggestionChips` on the Homepage forces **all 7 auth forms (`36.9 KB`)**, **`zod` + `react-hook-form` (`101.6 KB`)**, and **all 8 search view components (`47.5 KB`)** into the Homepage JS bundle. Likewise, public `/providers` and `/providers/[slug]` pages ship the **97.3 KB** `ProviderOnboardingJourney` + profile forms (`144.2 KB` chunk `149.js`).
3. **Heavy Global Animation & UI Runtime in Root Layout and `<Button>` (`PERF-03`, `PERF-09`):** Root `[locale]/layout.tsx` loads full `motion/react` (via `ThemeProvider` and `NavigationProgress`) plus `@radix-ui/react-tooltip` (used in only 2 components), locking a **`230.8 KB` raw (`77.8 KB` gzip)** chunk onto every route—even `/forgot-password` and 404 pages. Every `<Button>` across the platform is a `"use client"` `motion.button` / `MotionSlot` with `AnimatePresence`, and Homepage scroll wrappers statically import `@/lib/gsap`, eagerly shipping **`137.4 KB` raw (`53.4 KB` gzip)** of GSAP + ScrollTrigger on all devices.
4. **Unfiltered Serialization of All 26 i18n Namespaces on Every Request (`PERF-04`):** `src/app/[locale]/layout.tsx` passes the entire `messages/ar.json` (`166.6 KB` compact JSON) or `messages/en.json` (`121.7 KB`) to `<NextIntlClientProvider>` globally. On `/ar/forgot-password`, **88.7% (`197.0 KB` of `222.1 KB`)** of the prerendered production HTML is RSC flight data carrying `AdminCategories`, `AdminUsers`, `Payments`, `ProviderProfile`, and `DesignSystem` translations to unauthenticated visitors.
5. **SSR `opacity: 0` Hydration Gating + Streaming Skeleton Footer CLS + GPU Blur/Layer Saturation (`PERF-05`, `PERF-06`, `PERF-09`, `PERF-10`):** Every directory, search, and detail page wraps above-the-fold LCP content in `<FadeIn>` / `<StaggerContainer>` without `initial={false}`, emitting inline `opacity: 0` in SSR HTML and delaying LCP by **`+764 ms` to `+2,200 ms`** past FCP. Simultaneously, short `loading.tsx` skeletons paint `PublicFooter` above the fold and then shove it downward when streamed content arrives (**`CLS = 0.1744`**), while **86 active `backdrop-filter` nodes**, **20–26 permanent `will-change` layers**, **7 `blur-3xl` orbs**, and a continuous **60fps 3D carousel loop** saturate GPU compositing and push click INP to **192–224 ms**.

Across the investigation, **22 distinct, evidence-backed performance issues** were identified (**5 Critical**, **7 High**, **7 Medium**, **3 Low**), alongside **11 already-efficient patterns** that should be preserved as-is. Addressing the Critical and High issues in phases is estimated to reduce public TTFB/navigation latency by **70–85%**, cut First Load JS on public routes by **40–55%**, reduce HTML/RSC transfer by **65–80%**, bring CLS from **0.1744** to **< 0.02**, and cut LCP on public pages below **1.8s** without altering visuals, authentication, or Supabase RLS.

---

## 2. Actual Measured Performance Results

> **Measurement Methodology & Transparency Note:**
> Measurements below are strictly separated into two verified categories so no estimate is confused with measured data:
> 1. **Production Build Measurements (Ground Truth):** Extracted directly from the repository's existing production `next build` output in `.next/static/chunks/`, `.next/static/css/`, `.next/server/app/**/page_client-reference-manifest.js`, `.next/prerender-manifest.json`, and prerendered production HTML (`.next/server/app/{ar,en}/forgot-password.html`), built on `2026-11-28 23:02`.
> 2. **Live Runtime & Network Measurements:** Captured via headless Chrome (Playwright) and Node `fetch` against the already-running local Next.js server (`http://localhost:3000`, running `next dev` on PID `37144`) connected to the live Supabase instance.
>    - **Environment-Independent Metrics (Accurate to Real Production Architecture):** Supabase DB query waterfalls, `TTFB` vs. `FullStream` completion gaps, `/api/search` response latency, `Cache-Control: no-store`, SSR inline `opacity: 0` counts, `CLS` layout shift sources, DOM node / `backdrop-filter` / `will-change` / `blur-3xl` counts, and duplicate brand image downloads.
>    - **Dev-Server-Inflated Metrics (Explicitly Flagged):** Live JS script download size (`28–56 MB` unminified dev chunks with sourcemaps), JS parse/hydration Long Tasks (`306–370 ms`), and `LCP - FCP` hydration deltas are higher in `next dev` than in production; production equivalents are quantified using the verified production chunk sizes in Section 2.1.

### 2.1 Production Build Bundle & Payload Measurements (Measured from `.next` Production Build)

#### Global & Shared Baseline Assets
| Asset Group | Raw Size | Gzip Size | Brotli Size | Notes |
|---|---:|---:|---:|---|
| Next.js App Router Base Runtime (4 chunks: `webpack`, `4bd1b696`, `1255`, `main-app`) | 343.6 KB | 100.2 KB | 84.9 KB | Loaded on every route (`polyfills.js` 110.0 KB raw / 38.6 KB gzip uses `noModule=""`, skipped by modern browsers) |
| Root `[locale]/layout.tsx` Client Chunks (`682.js`, `9930.js`, `8508.js`, `layout.js`) | 282.4 KB | 94.2 KB | 82.5 KB | Loaded on **every** localized route (`motion`, `next-intl`, `@radix-ui/react-tooltip`, `ThemeProvider`, `NavigationProgress`) |
| Compiled Global CSS (`.next/static/css/cd6a0e1296f5346e.css`) | 168.8 KB | 22.7 KB | 17.7 KB | Single Tailwind v4 + `globals.css` stylesheet (762 CSS var declarations, 14 `backdrop-filter` rules, 13 `@keyframes`) |
| Self-Hosted Variable Fonts (`public/fonts/cairo-{arabic,latin,latin-ext}.woff2`) | 79.5 KB | — | — | Already WOFF2 compressed (`30.2 KB` Arabic, `33.0 KB` Latin, `16.3 KB` Latin-ext); 2 subsets (`63.2 KB`) preloaded on every route |
| Production Prerendered HTML (`/ar/forgot-password.html`) | **222.1 KB** | **55.6 KB** (est.) | — | **`197.0 KB` (88.7%)** is embedded RSC flight payload (all 26 `messages/ar.json` namespaces) |
| Production Prerendered HTML (`/en/forgot-password.html`) | **176.9 KB** | **43.9 KB** | — | Embeds all 26 `messages/en.json` namespaces (`121.7 KB` compact JSON) |
| Statically Prerendered Pages (`.next/prerender-manifest.json`) | **2 route patterns** | — | — | Only `/[locale]/forgot-password` and `/[locale]/reset-password` (plus icons/404). **0 public marketplace pages** are static/ISR |

#### Production First Load JS by Route (Measured, Excluding `noModule` Polyfills)
| Route | Chunks | Raw JS | Gzip JS | Notable Unnecessary / Heavy Chunks Included |
|---|---:|---:|---:|---|
| `/[locale]` (Homepage) | **27** | **1,290.2 KB** | **393.0 KB** | `motion`+`tooltip` (`230.8 KB`), `GSAP`+`ScrollTrigger` (`137.4 KB`), `zod`+`rhf` (`101.6 KB`), all Radix (`112.9 KB`), **all Search views** (`47.5 KB`), **all 7 Auth forms** (`36.9 KB`), `HeaderSearch` (`38.3 KB`), `MobileNav` (`31.8 KB`), `Categories` (`40.3 KB`) |
| `/[locale]/(public)/providers` | **32** | **1,347.6 KB** | **387.3 KB** | **`ProviderOnboardingJourney` + forms (`144.2 KB`)**, `motion`, `zod`+`rhf`, all Auth forms, `HeaderSearch`, `MobileNav` |
| `/[locale]/(public)/providers/[slug]` | **32** | **1,347.6 KB** | **387.3 KB** | **`ProviderOnboardingJourney` + forms (`144.2 KB`)**, `motion`, `zod`+`rhf`, all Auth forms, `HeaderSearch`, `MobileNav` |
| `/[locale]/(provider)/workspace` | 32 | 1,321.5 KB | 381.6 KB | `ProviderOnboardingJourney` (`144.2 KB`), `motion`, `zod`+`rhf`, all Radix |
| `/[locale]/(public)/services` | 27 | 1,168.8 KB | 346.8 KB | **`ServiceForm` + `ProviderServicesManager` (`65.8 KB`)**, `motion`, `zod`+`rhf`, all Auth forms, `HeaderSearch` |
| `/[locale]/(public)/services/[id]` | 27 | 1,168.8 KB | 346.8 KB | **`ServiceForm` + `ProviderServicesManager` (`65.8 KB`)**, `motion`, `zod`+`rhf`, all Auth forms, `HeaderSearch` |
| `/[locale]/(public)/search` | 26 | 1,141.6 KB | 339.7 KB | `motion`, `zod`+`rhf`, all Auth forms, `HeaderSearch`, `UnifiedSearchView` (`47.5 KB`) |
| `/[locale]/customer/requests/[id]` | 26 | 1,100.0 KB | 330.4 KB | `RequestPaymentPanel` (`68.0 KB`), `motion`, `zod`+`rhf`, all Radix |
| `/[locale]/(public)/categories` | 24 | 1,077.0 KB | 323.1 KB | `motion`, `zod`+`rhf`, all Auth forms, `HeaderSearch`, `Categories` (`40.3 KB`) |
| `/[locale]/provider/dashboard` | 23 | 1,049.0 KB | 317.2 KB | `motion`, `zod`+`rhf`, all Radix, `MobileNav` |
| `/[locale]/customer/dashboard` | 22 | 1,035.0 KB | 314.0 KB | `motion`, `zod`+`rhf`, all Radix, `MobileNav` |
| `/[locale]/admin/categories` | 20 | 1,037.4 KB | 313.2 KB | `category-table` (`61.7 KB`), `motion`, `zod`+`rhf`, all Radix |
| `/[locale]/(auth)/login` & `/forgot-password` | 16 | 919.0 KB | **280.1 KB** | `motion` (`230.8 KB`), all 10 Radix primitives (`112.9 KB`), all 7 Auth forms (`36.9 KB`), `zod`+`rhf` (`101.6 KB`) |
| `/[locale]/admin/dashboard` | 18 | 858.1 KB | 268.4 KB | `motion`, `zod`+`rhf`, all Radix |
| `/[locale]/[...rest]` (404 fallback) | 8 | 626.0 KB | **194.4 KB** | Root layout baseline (`motion` + `tooltip` + `next-intl` + Next runtime) |

#### Top 14 Largest Production Client Chunks (Measured)
| Chunk File | Raw | Gzip | Brotli | Verified Primary Contents |
|---|---:|---:|---:|---|
| `chunks/682-f1fb478a535ea088.js` | **230.8 KB** | **77.8 KB** | 67.5 KB | `motion/react` runtime + `@radix-ui/react-tooltip` / `@floating-ui` (global root chunk) |
| `chunks/4048.1eb69522963335bb.js` | 192.6 KB | 54.1 KB | 46.1 KB | `@supabase/supabase-js` browser SDK (lazy-loaded on sign-out — **good**) |
| `chunks/1255-d8a1861c775d9bcc.js` | 170.6 KB | 45.2 KB | 39.2 KB | Next.js App Router client runtime |
| `chunks/4bd1b696-100b9d70ed4e49c1.js` | 169.0 KB | 53.0 KB | 44.3 KB | React 19 / `react-dom` client runtime |
| `chunks/149-e9a3c26150877797.js` | **144.2 KB** | **29.8 KB** | 24.1 KB | All 9 `features/providers/components/*` merged via barrel (incl. 97.3 KB `ProviderOnboardingJourney`) |
| `chunks/1785-1ba9a0600fb7aecb.js` | **101.6 KB** | **28.0 KB** | 25.1 KB | `zod` + `react-hook-form` + `NextIntlClientProvider` (leaked onto public pages via barrels) |
| `chunks/3249-55e6aaef6fdbcd4f.js` | **91.4 KB** | **27.8 KB** | 23.8 KB | All `@radix-ui/*` primitives (`dialog`, `dropdown-menu`, `select`, `tabs`, `avatar`, `switch`, `radio-group`) + `lucide-react` base |
| `chunks/7003-f61b19c3566500c4.js` | 68.0 KB | 15.4 KB | 13.2 KB | `RequestPaymentPanel` + `RequestDetails` |
| `chunks/919-cd4c68783cd877aa.js` | **65.8 KB** | **15.2 KB** | 13.2 KB | All 4 `features/services/components/*` merged via barrel (incl. 36.8 KB `ServiceForm`) |
| `chunks/1324-718c1ed80918b688.js` | **64.8 KB** | **25.8 KB** | 23.3 KB | `gsap` core (eager on Homepage) |
| `chunks/app/[locale]/admin/categories/page-*.js` | 61.7 KB | 13.3 KB | 11.5 KB | `CategoryTable` + `SubcategoryManager` + `CategoryForm` |
| `chunks/c15bf2b0-1aa55a72e643671c.js` | **50.8 KB** | **19.4 KB** | 17.8 KB | `gsap/ScrollTrigger` (eager on Homepage) |
| `chunks/4253-36d9ddfdaf2ab900.js` | **47.5 KB** | **10.6 KB** | 9.3 KB | All 8 `features/search/components/*` merged via barrel (leaked onto Homepage!) |
| `chunks/app/[locale]/page-*.js` | 41.2 KB | 10.7 KB | 9.3 KB | `FloatingShowcaseCarousel`, `SmoothScrollProvider`, `HomeScrollChoreography`, `HomepageScrollExperience`, `ProviderCard` |

*(Additional notable chunks: `361.js` `40.3 KB` Categories, `9930.js` `39.0 KB` `next-intl`, `1419.js` `38.3 KB` `HeaderSearch`/`PublicHeader`, `3492.js` `36.9 KB` all 7 Auth forms, `2887.js` `31.8 KB` `MobileNavigation`, `5037.js` `21.8 KB` GSAP helper, `3274.js` `21.5 KB` `@/components/ui` wrappers.)*

---

### 2.2 Live Runtime, Server Streaming, Web Vitals & DOM Measurements (Measured on `localhost:3000` Dev Server + Live Supabase)

#### A. Server Response Time: Initial TTFB vs. Full RSC Stream Completion (Live HTTP Probe)
| Route / Endpoint | HTTP Status | Cache-Control | Initial Header TTFB | Full Stream Complete | Skeleton Wait (`StreamWait`) | 3-Run Median TTFB | Admin + DesignSystem i18n Embedded? |
|---|---:|---|---:|---:|---:|---:|:---:|
| `/ar` (Homepage) | 200 | `no-store, must-revalidate` | **4,157 ms** | **4,232 ms** | 75 ms *(no `loading.tsx`)* | **3,979 ms** (runs: 4797, 3979, 2541 ms) | **Yes** |
| `/ar/services` | 200 | `no-store, must-revalidate` | 289 ms | **3,767 ms** | **3,478 ms** | 262 ms *(shell only)* | **Yes** |
| `/ar/services/[id]` *(live service)* | 200 | `no-store, must-revalidate` | 343 ms | **4,172 ms** | **3,829 ms** | 312 ms *(shell only)* | **Yes** |
| `/ar/search?q=برمجة` | 200 | `no-store, must-revalidate` | 461 ms | **3,265 ms** | **2,804 ms** | 373 ms *(shell only)* | **Yes** |
| `/ar/providers` | 200 | `no-store, must-revalidate` | 364 ms | **2,661 ms** | **2,297 ms** | 383 ms *(shell only)* | **Yes** |
| `/ar/providers/[slug]` *(live provider)* | 200 | `no-store, must-revalidate` | 425 ms | **2,116 ms** | **1,691 ms** | 465 ms *(shell only)* | **Yes** |
| `/ar/categories` | 200 | `no-store, must-revalidate` | 278 ms | **1,163 ms** | **885 ms** | 296 ms *(shell only)* | **Yes** |
| `GET /api/search` *(empty query)* | 200 | `public, s-maxage=30, swr=120` | — | — | — | **566 ms** (runs: 526, 782, 566 ms) | N/A (JSON 3.0 KB) |
| `GET /api/search?q=برمجة` | 200 | `public, s-maxage=30, swr=120` | — | — | — | **2,708 ms** (runs: 2708, 2878, 2682 ms) | N/A (JSON 5.1 KB) |
| `/ar/login` *(no Supabase catalog query)* | 200 | `no-store, must-revalidate` | — | — | — | **192 ms** (runs: 216, 192, 191 ms) | **Yes** |

> **Key Takeaway:** `/ar/login` (which runs no Supabase catalog queries) answers in **192 ms**, whereas `GET /api/search?q=برمجة` (a pure JSON Route Handler with zero React rendering) takes **2,708 ms** and `/ar` takes **3,979 ms median**. This proves that **2.1s–4.0s of initial load and navigation delay is real Supabase query waterfall latency**, not merely Next.js dev-server overhead.

#### B. Headless Chrome Web Vitals, Rendering Layers & Asset Metrics (Live Dev Server)
| Route (Viewport) | FCP | LCP (LCP Element) | LCP − FCP Delta | CLS (Shifting Source) | SSR `opacity:0` Nodes | DOM Nodes | `backdrop-filter` Nodes | `will-change` Nodes | `blur-3xl` Nodes | Brand Logos Downloaded |
|---|---:|---|---:|---|---:|---:|---:|---:|---:|---|
| `/ar` (1440×900) | 3,924 ms | **3,924 ms** (`h1` Hero) | +0 ms | 0.0006 | 8 *(below-fold)* | 1,515 | **86** | **20** | **7** | **4** (`logo` + `logo-dark` + `mark` + `mark-dark`) |
| `/ar` (390×844 Mobile) | 3,804 ms | **3,804 ms** (`h1` Hero) | +0 ms | 0 | 8 | 1,506 | **86** | **20** | **7** | **4** (light + dark logo & mark) |
| `/en` (1440×900) | 3,532 ms | **3,532 ms** (`h1` Hero) | +0 ms | 0 | 8 | 1,513 | **86** | **20** | **7** | **4** + **downloads `cairo-arabic.woff2`** |
| `/ar/services` (1440×900) | 3,524 ms | **4,504 ms** (cover `<img>`) | **+980 ms** | **0.1745** (`footer`) | 1 *(card grid)* | 868 | 25 | 12 | 0 | **3** (`logo@128`, `logo-dark@128`, `logo@256`) |
| `/ar/services/[id]` (1440×900) | 4,684 ms | **6,100 ms** (`h1` Title) | **+1,416 ms** | 0 | **7** | — | — | — | — | — |
| `/ar/providers` (1440×900) | 2,432 ms | **2,712 ms** (`p` subtitle) | +280 ms | 0 | 1 | 693 | 5 | 7 | 0 | **3** (`logo@128`, `logo-dark@128`, `logo@256`) |
| `/ar/providers/[slug]` (1440×900) | 2,016 ms | **2,300 ms** (`p` bio) | +284 ms | 0 | **2** | — | — | — | — | — |
| `/ar/categories` (1440×900) | 1,540 ms | **3,640 ms** (`h1` Title) | **+2,100 ms** | **0.1745** (`footer`) | 1 *(entire header)* | 1,068 | **56** | **26** | 0 | **3** (`logo@128`, `logo-dark@128`, `logo@256`) |
| `/ar/search` (1440×900) | 1,468 ms | **3,668 ms** (`p` subtitle) | **+2,200 ms** | 0 | 1 *(entire header)* | 610 | **54** | 5 | 0 | **3** (`logo@128`, `logo-dark@128`, `logo@256`) |
| `/ar/login` (1440×900) | 512 ms | 512 ms (`p` subtitle) | +0 ms | 0 | 0 | 171 | 4 | 0 | 0 | **4** (`logo` + `logo-dark` at `w=128` AND `w=256`) |

#### C. Measured Interactive Responsiveness (INP & Navigation Latency on `/ar`)
| User Action (Desktop Chrome) | Measured Latency | Core Web Vitals Assessment | Observed Cause |
|---|---:|---|---|
| Click `ThemeToggle` | **192 ms** Event Timing (`481 ms` wall) | Borderline Needs Improvement (~200 ms) | Full-document CSS custom property switch + `html`/`body` transitions + recalculating `86` `backdrop-filter` nodes + `ThemeProvider` re-render |
| Click `HeaderSearch` icon | **224 ms** Event Timing (`49 ms` JS + `175 ms` presentation) | **Needs Improvement (> 200 ms)** | Mounting 76.4 KB `HeaderSearch` portal + `motion` overlay + `backdrop-blur-xl` |
| `HeaderSearch` initial suggestions (`GET /api/search`) | **2,835 ms** (cold) / **566 ms** (warm) | Slow interactive feedback | Client fetch for active categories that SSR already loaded |
| Click `<Link href="/services">` in `PublicHeader` | **4,250 ms** route commit | **Poor navigation responsiveness** | Uncached `/ar/services` 5-tier Supabase waterfall + RSC stream + hydration |

---

## 3. Identified Performance Problems (Evidence, Severity, Impact & Solutions)

### Summary by Severity
| Severity | Count | Issue IDs |
|---|---:|---|
| **Critical** | **5** | `PERF-01`, `PERF-02`, `PERF-03`, `PERF-04`, `PERF-05` |
| **High** | **7** | `PERF-06`, `PERF-07`, `PERF-08`, `PERF-09`, `PERF-10`, `PERF-11`, `PERF-12` |
| **Medium** | **7** | `PERF-13`, `PERF-14`, `PERF-15`, `PERF-16`, `PERF-17`, `PERF-18`, `PERF-19` |
| **Low** | **3** | `PERF-20`, `PERF-21`, `PERF-22` |
| **Total** | **22** | — |

---

### CRITICAL ISSUES

#### `PERF-01` — Uncached Dynamic Public SSR & Multi-Tier Sequential Supabase Query Waterfalls
- **Severity:** **Critical**
- **Category:** Assets, Network & Data Fetching
- **Affected Files & Evidence:**
  - [src/lib/supabase/server.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/lib/supabase/server.ts#L16-L20): `createSupabaseServerClient()` unconditionally calls `await cookies()`, opting every caller out of Next.js Full Route Cache and ISR. Codebase scan confirmed **0** uses of `unstable_cache` and **0** `export const revalidate` directives; `.next/prerender-manifest.json` confirms **0** public marketplace routes are cached.
  - [src/features/home/actions/home-actions.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/home/actions/home-actions.ts#L123-L159), [L308-L326](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/home/actions/home-actions.ts#L308-L326), [L513-L530](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/home/actions/home-actions.ts#L513-L530) & [src/app/[locale]/page.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/app/%5Blocale%5D/page.tsx#L60-L63): Executes a **3-tier sequential waterfall** (`categories`+`subcategories`+`provider_profiles` → `public_profiles`+`reviews` → `services`+`portfolio_items`) with no `loading.tsx` or `<Suspense>` boundary. `services` and `portfolio_items` do not depend on `featuredProviders` until JS assembly, yet wait for Tiers 1–2 to complete. **Measured `/ar` TTFB: 3,979 ms median (4,157 ms stream check).**
  - [src/features/search/queries.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/search/queries.ts#L188-L337): `executeMarketplaceSearch()` executes a **5-tier sequential waterfall** (`categories` → `search_marketplace` RPC → `services` → `provider_profiles` → `public_profiles`). `categories` and `search_marketplace` are independent yet awaited sequentially. **Measured `GET /api/search?q=برمجة`: 2,708 ms median; `/ar/services` stream wait: 3,478 ms; `/ar -> /ar/services` client navigation: 4,250 ms.**
  - [src/features/services/queries.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/services/queries.ts#L278-L455): `getPublicServiceDetailById()` executes a **7-tier sequential waterfall** (`service` → `provider` → `public_profiles`+`contact` → `reviews` → `related services` → `related providers` → `related public_profiles`). `reviews` and `related services` are awaited sequentially after Tier 3 even though they can run in parallel. **Measured `/ar/services/[id]` stream wait: 3,829 ms (4,172 ms total).**
  - Duplicate per-request DB queries:
    - [src/features/providers/queries.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/providers/queries.ts#L690-L694): `getPublishedProvidersDirectory()` calls both `getActiveCategoriesWithSubcategories()` and uncached `getActiveProviderCategories()`, querying `categories` twice concurrently.
    - [src/app/[locale]/(public)/categories/[slug]/page.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/app/%5Blocale%5D/(public)/categories/%5Bslug%5D/page.tsx#L25-L26) & [L73-L76](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/app/%5Blocale%5D/(public)/categories/%5Bslug%5D/page.tsx#L73-L76): `getActiveCategoryDetailBySlug()` is **not** wrapped in `React.cache()`, so `generateMetadata` and `CategoryDetailPage` execute the `provider_profiles` + `public_profiles` queries **twice** on every visit.
    - [src/app/[locale]/(provider)/workspace/page.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/app/%5Blocale%5D/(provider)/workspace/page.tsx#L60-L71): Fetches `getActiveProviderCategories()` and `getActiveCategoriesWithSubcategories()` in parallel before checking `if (workspace.hasProviderProfile) redirect(...)`.
- **Estimated Impact:** Accounts for **75–88% of total page load time and navigation latency** on public routes (`2.1s–4.2s` saved per request).
- **Recommended Solution:**
  1. Introduce a read-only, cookie-free public Supabase client (`createClient` with anon key and `persistSession: false`) strictly for public anonymous catalog reads, wrapped with Next.js `unstable_cache` (short TTLs: `300s` for `categories`/`subcategories`, `60s` for homepage showcase/featured providers, invalidated via `revalidateTag` inside admin/provider write actions). Keep user-specific/owner-preview checks on `createSupabaseServerClient()` as-is.
  2. Flatten query waterfalls: run `services` + `portfolio_items` in parallel with `provider_profiles` in `home-actions.ts`; run `categories` in parallel with `search_marketplace` RPC in `search/queries.ts` (and return provider/avatar join columns directly from the RPC or batch hydration in 1 round-trip); run `reviews` and `relatedRows` in parallel with `public_profiles`/`contact` in `services/queries.ts`.
  3. Wrap `getActiveCategoryDetailBySlug` in `React.cache()` (or use a lightweight metadata lookup), remove the duplicate `getActiveProviderCategories()` call in `providers/queries.ts`, and check `workspace.hasProviderProfile` before querying categories.
  4. Stream below-the-fold homepage sections (`FloatingShowcaseCarousel`, `CategorySection`, `FeaturedProviders`) behind `<Suspense>` boundaries so `HeroSection` paints immediately at **< 250 ms TTFB**.
- **Expected Benefits:** Drops `/ar` TTFB from **~4,000 ms → < 250 ms** (cached) / **~800 ms** (cache miss); cuts `/ar/services`, `/ar/providers`, `/ar/search`, and detail page server wait by **60–85%**; makes client-side `<Link>` navigation feel near-instant.
- **Possible Risks:** Stale public catalog data for up to 60–300s if a write action forgets `revalidateTag(...)`; mitigate by co-locating tag invalidation helpers next to existing `revalidatePath(...)` calls and never caching authenticated or owner-preview responses.

---

#### `PERF-02` — Barrel-File Bundle Contamination Across Features and `@/components/ui`
- **Severity:** **Critical**
- **Category:** JavaScript & Bundle Analysis
- **Affected Files & Evidence:**
  - [src/features/authentication/index.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/authentication/index.ts#L1-L90): Re-exports server queries (`getAuthenticatedAccountContext`) alongside 7 `"use client"` auth forms and `zod` schemas. Imported by [src/app/[locale]/page.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/app/%5Blocale%5D/page.tsx#L6) and [src/app/[locale]/(public)/layout.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/app/%5Blocale%5D/(public)/layout.tsx#L5). **Measured effect:** Pulls chunk `3492.js` (**36.9 KB raw / 9.5 KB gzip**, all 7 auth forms) and `1785.js` (**101.6 KB raw / 28.0 KB gzip**, `zod` + `react-hook-form`) into **every public route**.
  - [src/features/providers/index.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/providers/index.ts#L1-L18): Re-exports `provider-onboarding-journey.tsx` (**97.3 KB**), `provider-profile-form.tsx` (**36.2 KB**), and `provider-qualifications-manager.tsx` (**18.9 KB**) alongside public directory/profile components. Imported by [providers/page.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/app/%5Blocale%5D/(public)/providers/page.tsx#L5-L8) and [providers/[slug]/page.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/app/%5Blocale%5D/(public)/providers/%5Bslug%5D/page.tsx#L6-L9). **Measured effect:** Forces chunk `149.js` (**144.2 KB raw / 29.8 KB gzip**) onto public `/providers` and `/providers/[slug]`, pushing both to **1,347.6 KB raw / 387.3 KB gzip**.
  - [src/features/search/index.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/search/index.ts#L1-L14): [home-actions.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/home/actions/home-actions.ts#L9) imports `buildSearchSuggestionChips` from this barrel (and the result is never used on `/ar`). **Measured effect:** Pulls chunk `4253.js` (**47.5 KB raw / 10.6 KB gzip**, all 8 search UI components) and `2881.js` (**13.4 KB raw / 4.8 KB gzip**, `ServiceCard`) onto the **Homepage**.
  - [src/features/services/index.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/services/index.ts#L1-L12): Bundles `ServiceForm` (`36.8 KB`) and `ProviderServicesManager` (`17.7 KB`) with public views into chunk `919.js` (**65.8 KB raw / 15.2 KB gzip**) on `/services` and `/services/[id]`.
  - [src/features/categories/index.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/categories/index.ts#L1-L10): Merges `CategoriesDirectory`, `CategoryDetailView`, `SubcategoryList`, and `CategoryCard` into `361.js` (**40.3 KB raw / 9.4 KB gzip**) loaded on the Homepage.
  - [src/components/ui/index.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/ui/index.ts#L1-L19): Imported by **121 files**, bundling all 10 Radix primitives (`dialog`, `dropdown-menu`, `select`, `tabs`, `switch`, `radio-group`, `avatar`, `tooltip`, `label`, `separator`) into `3249.js` + `3274.js` (**112.9 KB raw / 33.1 KB gzip**) even on `/forgot-password`.
- **Estimated Impact:** Directly wastes **250 KB–450 KB raw (75 KB–130 KB gzip)** of downloaded, parsed, and evaluated JavaScript per public route.
- **Recommended Solution:**
  1. Replace barrel imports of server queries/utils with direct module paths (e.g., `@/features/authentication/queries`, `@/features/search/utils`, `@/features/providers/queries`, `@/features/providers/components/public-providers-directory`).
  2. Split feature barrels (or remove client component re-exports from `index.ts` that also export server queries/actions) so server code never drags client module graphs into RSC manifests.
  3. Import UI primitives directly (`@/components/ui/button`, `@/components/ui/card`, etc.) instead of `@/components/ui`, or add `"sideEffects": false` audit + ESLint rule preventing barrel imports of client components.
- **Expected Benefits:** Cuts Homepage First Load JS by **~200–250 KB raw (~65–80 KB gzip)**, `/providers` and `/providers/[slug]` by **~280–340 KB raw (~85–100 KB gzip)**, and `/services` by **~200+ KB raw (~60+ KB gzip)** with **zero runtime/visual risk**.
- **Possible Risks:** Minimal—purely mechanical import-path refactoring verified cleanly by `npm run typecheck` and `npm run build`.

---

#### `PERF-03` — Full `motion/react` Runtime & `@radix-ui/react-tooltip` Loaded Globally in Root Layout and Every `<Button>`
- **Severity:** **Critical**
- **Category:** JavaScript Bundles, Rendering & Animation Libraries
- **Affected Files & Evidence:**
  - [src/app/[locale]/layout.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/app/%5Blocale%5D/layout.tsx#L10-L12), [L124-L129](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/app/%5Blocale%5D/layout.tsx#L124-L129): Globally mounts `ThemeProvider`, `NavigationProgress`, and `TooltipProvider`.
  - [src/components/shared/theme-provider.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/shared/theme-provider.tsx#L4-L7), [L151-L156](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/shared/theme-provider.tsx#L151-L156): Imports `MotionConfig` from `"motion/react"` and `MOTION_TRANSITION` from `@/lib/motion` (`17.8 KB`).
  - [src/components/shared/navigation-progress.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/shared/navigation-progress.tsx#L5): Imports `AnimatePresence, motion, useReducedMotion` from `"motion/react"` purely for a 3px progress bar and pill opacity fade.
  - [src/components/ui/button.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/ui/button.tsx#L1-L135) & [src/lib/motion.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/lib/motion.ts#L605-L641): Every `<Button>` (including `<Button asChild><Link>` static links!) is a `"use client"` `motion.button` or `motion.create(Slot)` executing `useReducedMotion()` and `<AnimatePresence>` solely to apply `{ y: -1 }` on hover and `{ scale: 0.978 }` on press with `duration: 0`.
  - [src/components/ui/tooltip.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/ui/tooltip.tsx#L1-L30): Codebase scan verified `Tooltip` is only used in **2 files** (`theme-toggle.tsx` and `header-search.tsx`), yet `TooltipProvider` wraps the entire app at root.
  - **Measured effect:** Chunk `682.js` (**230.8 KB raw / 77.8 KB gzip**) + `8508.js` (**5.2 KB raw / 1.6 KB gzip**) load on **100% of routes**, causing even a 404 page (`/[locale]/[...rest]`) to load `194.4 KB` gzip and `/forgot-password` to load `280.1 KB` gzip.
- **Estimated Impact:** Adds **~150–230 KB raw (~55–78 KB gzip)** to First Load JS on every route and multiplies hydration work across every button on every page (20–50+ buttons per view).
- **Recommended Solution:**
  1. Refactor `Button` (`src/components/ui/button.tsx`) to use pure CSS Tailwind transforms (`hover:-translate-y-px active:scale-[0.978] motion-reduce:transform-none`, matching `button-variants.ts`) and CSS opacity/width transitions for the loading spinner, allowing `<Button>` (and `<Button asChild><Link>`) to be a **zero-JS Server Component** without `motion/react`!
  2. Replace `motion` inside `NavigationProgress` with CSS transitions/animations (using existing `globals.css` patterns) and replace `ThemeToggle`'s `AnimatePresence` icon swap with CSS rotation/opacity classes.
  3. Replace global `MotionConfig` with `<LazyMotion features={() => import("motion/react").then(m => m.domAnimation)} strict>` (async feature loading) only on interactive/animated subtrees using `m.*` instead of `motion.*`, removing `motion` from the root layout critical bundle entirely.
  4. Remove global `TooltipProvider` from `[locale]/layout.tsx`; use native `title` + `aria-label` or CSS tooltip on `ThemeToggle`, and scope `TooltipProvider` locally inside lazy-loaded `HeaderSearch` if still desired.
- **Expected Benefits:** Removes **~180–235 KB raw (~60–79 KB gzip)** from the critical global root bundle on every page; cuts button hydration overhead to zero and enables dozens of Server Component pages to stay server-rendered.
- **Possible Risks:** Subtle differences in spinner enter/exit smoothness on `Button isLoading` (easily matched with a 150 ms CSS transition); verify `aria-busy` and focus rings remain identical.

---

#### `PERF-04` — Full `messages/*.json` Dictionary (`166.6 KB` AR / `121.7 KB` EN) Serialized into Every HTML/RSC Response
- **Severity:** **Critical**
- **Category:** Assets, Network & RSC Payload
- **Affected Files & Evidence:**
  - [src/app/[locale]/layout.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/app/%5Blocale%5D/layout.tsx#L94) & [L123](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/app/%5Blocale%5D/layout.tsx#L123): Loads the complete `messages` object via `await getMessages()` and serializes all **26 namespaces** into `<NextIntlClientProvider locale={locale} messages={messages}>`.
  - Measured namespace breakdown in `messages/ar.json` (**166.6 KB** compact JSON / **189.1 KB** on disk): `ProviderProfile` (`23.8 KB`), `Payments` (`15.4 KB`), `Services` (`13.9 KB`), `AdminCategories` (`13.7 KB`), `Authentication` (`12.1 KB`), `DesignSystem` (`9.4 KB`), `Requests` (`8.8 KB`), `AdminUsers` (`8.5 KB`), `Search` (`7.8 KB`), `Validation` (`6.1 KB`), `UserProfile` (`5.7 KB`), `Home` (`5.2 KB`), `ProviderDashboard` (`4.8 KB`), `Admin` (`4.7 KB`), `CustomerDashboard` (`4.0 KB`), plus 11 smaller namespaces.
  - **Measured production HTML:** `.next/server/app/ar/forgot-password.html` is **222.1 KB** (`197.0 KB` = **88.7%** embedded RSC flight payload). Live probes confirmed `AdminCategories`, `AdminUsers`, and `DesignSystem` strings are serialized on **100% of public pages** (`/ar`, `/ar/services`, `/ar/providers`, `/ar/categories`, `/ar/search`, detail pages). On `/ar`, **~125–140 KB (75–84%)** of the serialized i18n dictionary is unused by client components on that page.
- **Estimated Impact:** Bloats every initial HTML document by **~110–145 KB raw (~30–40 KB gzip)**, slows HTML streaming and main-thread JSON parsing during hydration, and exposes internal admin/design-system copy in public page HTML.
- **Recommended Solution:**
  1. Pass **only globally shared namespaces** (`Common`, `Navigation`, `Notifications` when logged in, and `Search` only if header search is mounted—or lazy-load search strings) in the root `NextIntlClientProvider` (`~5–10 KB` instead of `166.6 KB`).
  2. Wrap route-group layouts (`(auth)/layout.tsx`, `admin/layout.tsx`, `customer/layout.tsx`, `provider/layout.tsx`, and specific feature pages) with nested `<NextIntlClientProvider messages={pick(messages, [...])}>` containing strictly the namespaces required by client components in that subtree.
  3. Convert read-only components from client `useTranslations()` to server `getTranslations()` (per `PERF-08`) so those namespaces never need client serialization at all (e.g., `Home` hero/how-it-works/CTA, `DesignSystem`, `Categories`, `Services` cards).
- **Expected Benefits:** Shrinks HTML/RSC document size by **~110–150 KB raw (~30–42 KB gzip, 65–80% reduction)** across public and auth routes, accelerating document parsing and hydration—especially on slower mobile networks in Yemen.
- **Possible Risks:** A client component requesting an omitted namespace will throw a `MISSING_MESSAGE` error in `next-intl`; mitigate with automated E2E route smoke tests across all route groups (`/ar`, `/en`, `/auth`, `/customer`, `/provider`, `/admin`) before shipping.

---

#### `PERF-05` — Above-the-Fold SSR Content Rendered at `opacity: 0` via `<FadeIn>` / `<StaggerContainer>` (Blocking LCP Until Hydration)
- **Severity:** **Critical**
- **Category:** Rendering, Web Vitals & Animations
- **Affected Files & Evidence:**
  - [src/components/shared/motion-primitives.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/shared/motion-primitives.tsx#L90-L98), [L143-L150](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/shared/motion-primitives.tsx#L143-L150): `FadeIn` sets `initial="hidden"` (`opacity: 0; y: 8px`) and `StaggerContainer` sets `initial="hidden"` (`opacity: 0`) during SSR.
  - Across **40+ usages** in the codebase, only [hero-section.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/home/components/hero-section.tsx#L130-L131) passes `initial={false}`. Every other major route hides its LCP heading, cover image, or result grid at `opacity: 0` in SSR HTML:
    - [public-service-detail.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/services/components/public-service-detail.tsx#L266), [L518](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/services/components/public-service-detail.tsx#L518), [L747](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/services/components/public-service-detail.tsx#L747) (**7** SSR `opacity: 0` nodes; measured **+1,416 ms** LCP delay after FCP)
    - [public-provider-profile.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/providers/components/public-provider-profile.tsx#L295), [L1012](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/providers/components/public-provider-profile.tsx#L1012) (**2** SSR `opacity: 0` nodes)
    - [categories-directory.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/categories/components/categories-directory.tsx#L124), [L231](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/categories/components/categories-directory.tsx#L231) (measured **+1,084 to +2,100 ms** LCP delay on `<h1>`)
    - [unified-search-view.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/search/components/unified-search-view.tsx#L358), [L710-L904](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/search/components/unified-search-view.tsx#L710-L904) (measured **+2,200 ms** LCP delay on `<p>`)
    - [public-services-directory.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/services/components/public-services-directory.tsx#L139), [L243](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/services/components/public-services-directory.tsx#L243) (measured **+764 to +980 ms** LCP delay on cover `<img>`)
    - [public-providers-directory.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/providers/components/public-providers-directory.tsx#L205), [L349](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/providers/components/public-providers-directory.tsx#L349), [category-detail-view.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/categories/components/category-detail-view.tsx#L123-L294), [customer-stats.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/customer-dashboard/components/customer-stats.tsx#L72), [provider-stats.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/provider-dashboard/components/provider-stats.tsx#L72), [admin-overview.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/admin/components/admin-overview.tsx#L229), [provider-profile-form.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/providers/components/provider-profile-form.tsx#L298-L976), [service-form.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/services/components/service-form.tsx#L393-L939).
- **Estimated Impact:** Directly delays LCP by the entire JS download + parse + hydration time (**~350–900 ms in production on desktop, 1.0–2.5s on mid-tier mobile; measured +764–2,200 ms in dev**), turning fast SSR HTML into a blank content area until hydration finishes.
- **Recommended Solution:**
  1. Remove `<FadeIn>` / `<StaggerContainer>` from above-the-fold page headers, LCP hero cards, and primary content grids—or default `FadeIn` and `StaggerContainer` to `initial={false}` so SSR HTML always renders at `opacity: 1`.
  2. If a subtle entrance feel is desired for client-side filter updates, keep CSS-only or `initial={false}` transitions so initial SSR content paints immediately upon HTML arrival.
- **Expected Benefits:** Decouples LCP from JavaScript hydration on every directory, search, detail, and dashboard route (estimated **-400 ms to -1,500 ms LCP** in production, zero blank-content flash).
- **Possible Risks:** Eliminates the initial page-load fade-in animation on first paint (a deliberate performance improvement with zero layout or functional risk).

---

### HIGH ISSUES

#### `PERF-06` — Severe Cumulative Layout Shift (`CLS = 0.1744`) from Short `loading.tsx` Streaming Skeletons Shifting `PublicFooter`
- **Severity:** **High**
- **Category:** Rendering & Core Web Vitals (CLS)
- **Affected Files & Evidence:**
  - [src/components/layouts/public-layout.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/layouts/public-layout.tsx#L50-L57)
  - [src/components/shared/route-loading-skeleton.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/shared/route-loading-skeleton.tsx#L19-L115) & route `loading.tsx` files under `src/app/[locale]/(public)/**/loading.tsx`
  - **Measured live proof:** On both `/ar/categories` and `/ar/services`, Chrome's `layout-shift` PerformanceObserver recorded **`CLS = 0.1744–0.1745`** (failing Google's `< 0.10` Good threshold), attributed 100% to `footer.relative.z-10` (`PublicFooter`). Because `(public)/layout.tsx` streams `PublicHeader` + short `loading.tsx` skeleton + `PublicFooter` immediately (~280 ms), `PublicFooter` renders inside the initial viewport and then jumps downward by hundreds of pixels 1–3.5 seconds later when real content streams in.
- **Estimated Impact:** Fails Core Web Vitals CLS (`0.1744` vs `<= 0.10` target) on all streamed public discovery pages.
- **Recommended Solution:** Reserve vertical viewport space on `<main>` inside `PublicLayout` (e.g., `min-h-[calc(100dvh-4.5rem)]`) and on `RouteLoadingSkeleton` (`min-h-[85vh]`) so `PublicFooter` always starts below the fold during streaming and never shifts inside the visible viewport when Suspense resolves.
- **Expected Benefits:** Reduces CLS on `/ar/categories`, `/ar/services`, and other streamed public routes from **0.1744 → ~0.00**.
- **Possible Risks:** Very short pages (e.g., empty error pages) will keep the footer cleanly at the bottom of the viewport rather than mid-screen—which is typically preferable visually as well.

---

#### `PERF-07` — Eager Loading of Heavy Global Navigation (`HeaderSearch` 76.4 KB, `MobileNavigation` 20.9 KB) and Zero `next/dynamic` Code-Splitting
- **Severity:** **High**
- **Category:** JavaScript Bundles & Code-Splitting
- **Affected Files & Evidence:**
  - Codebase scan verified **0** usages of `next/dynamic` across the entire repository.
  - [src/components/layouts/public-header.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/layouts/public-header.tsx#L7-L20), [L122-L182](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/layouts/public-header.tsx#L122-L182): Eagerly imports and mounts:
    - [header-search.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/navigation/header-search.tsx#L1-L1873) (**76.4 KB** source, `38.3 KB` chunk `1419.js`, 36 Lucide icons, `motion`, `Tooltip`, `Avatar`), running `useEffect` (`setIsClient(true)` + `localStorage.getItem` + `JSON.parse`) and a global `keydown` listener on every page load even when never opened.
    - [mobile-navigation.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/navigation/mobile-navigation.tsx#L1-L514) (**20.9 KB** source, `31.8 KB` chunk `2887.js`), mounted on desktop (`lg+`) where it is `lg:hidden`, yet still hydrating `DrawerPresence` (`useEffect` → `setIsClient(true)`).
    - [user-menu.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/navigation/user-menu.tsx) (`10.1 KB`) and [notification-dropdown.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/notifications/components/notification-dropdown.tsx) (`6.4 KB`), imported even for unauthenticated guest visitors.
  - Heavy modal/route components loaded eagerly without `next/dynamic`: [provider-onboarding-journey.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/providers/components/provider-onboarding-journey.tsx) (`97.3 KB`), [request-payment-panel.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/payments/components/request-payment-panel.tsx) (`68.7 KB` / chunk `7003.js` `68.0 KB`), [media-lightbox.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/shared/media-lightbox.tsx) (`12.6 KB`), [category-table.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/admin/categories/components/category-table.tsx) (`50.6 KB`), [subcategory-manager.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/admin/categories/components/subcategory-manager.tsx) (`28.8 KB`).
  - **Measured click on `HeaderSearch`:** **`224 ms` INP** + **`566–2,835 ms`** `/api/search` empty-query metadata fetch.
- **Estimated Impact:** Adds **~70–90 KB raw (~18–25 KB gzip)** to every public page before any user clicks search or mobile menu, plus extra mount effects and hydration work; adds **68–97 KB** on request/workspace routes before modals or secondary panels are opened.
- **Recommended Solution:**
  1. Split `HeaderSearch` into a tiny **~1 KB** trigger button shell (with `Ctrl/Cmd+K` listener) that dynamically imports the full `HeaderSearchPanel` (`next/dynamic(..., { ssr: false })`) only on click/focus/`Cmd+K`! Pass initial categories from server/layout or cache `/api/search` via edge/in-memory cache so suggestions appear instantaneously.
  2. Split `MobileNavigation` so only the menu icon button renders initially; dynamically import the drawer body (`MobileNavigationDrawer`) only when `isOpen` becomes `true` (saving 100% of drawer JS on desktop and initial mobile load).
  3. Dynamically import `MediaLightbox` (only when `activeIndex !== null`), `RequestPaymentPanel` (or its receipt-upload/preview modals), and authenticated-only header islands (`UserMenu`, `NotificationDropdown`) so guests never download them.
- **Expected Benefits:** Cuts **~70–100 KB raw (~20–28 KB gzip)** from initial public page JS, eliminates 2 mount-time `setIsClient` re-renders per page, and removes `DrawerPresence` / `MobileNavigation` overhead on desktop.
- **Possible Risks:** First click on search/mobile menu incurs a brief (~30–80 ms) dynamic chunk load; mitigate by prefetching the chunk on `onPointerEnter` / `onFocus` of the icon button.

---

#### `PERF-08` — Excessive `"use client"` Surface (86% of `.tsx` Source, 38 Zero-Interactivity Client Components, Monolithic Full-Page Client Views)
- **Severity:** **High**
- **Category:** JavaScript Bundles & React Architecture (RSC)
- **Affected Files & Evidence:**
  - Static codebase audit: **130 `"use client"` `.tsx` files (`1,439 KB`) vs. 85 Server `.tsx` files (`235 KB`)**—over **86%** of component source code ships to and hydrates on the client.
  - **38 `"use client"` files** contain **zero** React state, effects, refs, event handlers, browser APIs, or Radix primitives—they are client components solely because they call `useTranslations()` and/or wrap JSX in `motion-primitives`:
    - High-traffic public/dashboard examples: [category-detail-view.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/categories/components/category-detail-view.tsx) (`17.7 KB`), [admin-overview.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/admin/components/admin-overview.tsx) (`15.4 KB`), [provider-contact-actions.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/providers/components/provider-contact-actions.tsx) (`12.4 KB`), [service-card.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/services/components/service-card.tsx) (`11.3 KB`), [provider-search-card.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/search/components/provider-search-card.tsx) (`10.6 KB`), [provider-card.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/providers/components/provider-card.tsx) (`10.5 KB`), [request-contact-summary.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/requests/components/request-contact-summary.tsx) (`9.2 KB`), [customer-dashboard/recent-requests.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/customer-dashboard/components/recent-requests.tsx) (`8.8 KB`), [provider-dashboard/recent-requests.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/provider-dashboard/components/recent-requests.tsx) (`8.2 KB`), [service-overview.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/provider-dashboard/components/service-overview.tsx) (`8.0 KB`), [subcategory-list.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/categories/components/subcategory-list.tsx) (`7.1 KB`), [request-card.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/requests/components/request-card.tsx) (`7.0 KB`), [skip-to-content.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/shared/skip-to-content.tsx) (`0.9 KB`), [pagination.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/ui/pagination.tsx) (`3.8 KB`), [payment-status-badge.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/payments/components/payment-status-badge.tsx) (`2.8 KB`), [request-status-badge.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/requests/components/request-status-badge.tsx) (`2.4 KB`), [request-service-button.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/services/components/request-service-button.tsx) (`1.7 KB`).
  - Monolithic full-page client views that hydrate static prose, headings, badges, and cards purely because of 1–2 small interactive controls: [public-provider-profile.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/providers/components/public-provider-profile.tsx) (`46.0 KB` — only needs client state for tab switching, share button, and bio expand), [public-service-detail.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/services/components/public-service-detail.tsx) (`30.2 KB` — only needs client state for `lightboxIndex`), [public-providers-directory.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/providers/components/public-providers-directory.tsx) (`13.8 KB`), [public-services-directory.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/services/components/public-services-directory.tsx) (`9.1 KB`).
- **Estimated Impact:** Inflates route JS chunks, forces React to serialize duplicate prop payloads in RSC flight streams, increases hydration CPU time (Long Tasks), and prevents `next-intl` namespace pruning (`PERF-04`).
- **Recommended Solution:**
  1. Convert the 38 zero-interactivity components (starting with `ProviderCard`, `ServiceCard`, `CategoryCard`, `CategoryDetailView`, `SubcategoryList`, `SkipToContentLink`, `RequestCard`, `AdminOverview`) into Server Components using `getTranslations` (or accepting pre-translated labels when reused inside client lists) and pure CSS hover elevation instead of `InteractiveCardSurface`.
  2. Refactor `PublicServiceDetail` and `PublicProviderProfile` into Server Component shells with tiny client islands (`ServiceCoverLightboxTrigger`, `ProviderProfileTabs`, `ShareProfileButton`).
- **Expected Benefits:** Cuts hydration work and route-specific JS by **30–50%** on public directory and detail pages, and eliminates the need to serialize `Services`, `ProviderProfile`, `Categories`, and `ContactActions` translation namespaces to the client on read-only views.
- **Possible Risks:** Components reused inside both Server Components and Client Components (e.g., `ServiceCard` inside `UnifiedSearchView`) must either stay pure presentational (receiving `labels` or rendered as RSC `children`) or have a thin server wrapper so a client parent does not accidentally import server-only `next-intl/server`.

---

#### `PERF-09` — Homepage Multi-Engine Animation Overhead: Eager GSAP+ScrollTrigger (`137.4 KB`), Lenis Tick Loop, and Continuous 60fps `backdrop-blur` 3D Carousel
- **Severity:** **High**
- **Category:** Animation, Third-Party Libraries & GPU/CPU Consumption
- **Affected Files & Evidence:**
  - [src/features/home/components/homepage-scroll-experience.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/home/components/homepage-scroll-experience.tsx#L5-L10) & [src/features/home/components/home-scroll-choreography.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/home/components/home-scroll-choreography.tsx#L5-L12): Statically import `@/lib/gsap`, which completely defeats the lazy `import("@/lib/gsap")` inside [smooth-scroll-provider.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/shared/smooth-scroll-provider.tsx#L106-L107). **Measured production chunks:** `1324.js` (`64.8 KB` raw / `25.8 KB` gzip) + `c15bf2b0.js` (`50.8 KB` raw / `19.4 KB` gzip) + `5037.js` (`21.8 KB` raw / `8.2 KB` gzip) = **`137.4 KB` raw / `53.4 KB` gzip** eagerly downloaded on the Homepage across all devices (including mobile and reduced-motion users).
  - [src/components/shared/smooth-scroll-provider.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/shared/smooth-scroll-provider.tsx#L130-L134): Registers an always-running `gsap.ticker.add(updateLenis)` callback (`lagSmoothing(0)`) driving `lenis.raf()` on every desktop frame even when idle.
  - [src/features/home/components/floating-showcase-carousel.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/home/components/floating-showcase-carousel.tsx#L272-L382), [L640-L648](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/home/components/floating-showcase-carousel.tsx#L640-L648), [L808](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/home/components/floating-showcase-carousel.tsx#L808), [L857-L1087](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/home/components/floating-showcase-carousel.tsx#L857-L1087): Runs a continuous 60fps `requestAnimationFrame` loop mutating `transform`, `opacity`, `zIndex`, `visibility`, and `pointerEvents` on **9 `will-change: transform, opacity` cards** where **every card shell** AND **its nested badges** apply `backdrop-blur-md` (`8` `backdrop-blur-md` declarations in this file alone!), layered over a `blur-3xl` glow orb and a CSS `mask-image`.
  - [hero-section.tsx:81](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/home/components/hero-section.tsx#L81), [floating-showcase-carousel.tsx:594](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/home/components/floating-showcase-carousel.tsx#L594), [category-section.tsx:62](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/home/components/category-section.tsx#L62), [featured-providers.tsx:61](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/home/components/featured-providers.tsx#L61), [how-it-works.tsx:76](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/home/components/how-it-works.tsx#L76), [call-to-action.tsx:80,89](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/home/components/call-to-action.tsx#L80-L89): **7** large `blur-3xl` (`filter: blur(64px)`) atmospheric divs on `/ar`, 6 of which are scroll-scrubbed via GSAP.
  - **Measured live on `/ar`:** **86 active `backdrop-filter` nodes**, **20 `will-change` promoted layers**, and **7 `blur-3xl` nodes** simultaneously present on the Homepage.
- **Estimated Impact:** Adds **137.4 KB raw (53.4 KB gzip)** to Homepage JS, causes continuous GPU/battery drain during idle viewing of the hero/carousel, and severely degrades frame rate and thermal performance on integrated GPUs and mobile browsers.
- **Recommended Solution:**
  1. Remove `backdrop-blur-md` from the moving `<article>` shells and nested badges inside `FloatingShowcaseCarousel` (use opaque/high-opacity `bg-card` surfaces—visually nearly identical at `bg-card/96`–`bg-card/97` while avoiding 60fps real-time backdrop re-sampling across overlapping 3D layers!).
  2. Replace the `7` `blur-3xl` CSS filter divs with pure soft-edge CSS `radial-gradient(..., transparent 70%)` (already present in their `style.backgroundImage`—adding `blur-3xl` on top of a smooth radial gradient is redundant and massively more expensive!).
  3. Stop the `FloatingShowcaseCarousel` rAF loop completely when settled (on mobile dwell, hover, reduced motion, or off-screen) instead of keeping an empty 60fps `requestAnimationFrame` callback spinning continuously (`lines 282-290` re-schedules rAF even when hidden or off-screen!).
  4. Defer GSAP+ScrollTrigger loading (`import("@/lib/gsap")` inside an idle/IntersectionObserver `useEffect` on desktop fine-pointer only) or replace the simple homepage reveals (`opacity: 0.92 -> 1, y: 18 -> 0`) with lightweight `IntersectionObserver` + CSS transitions, eliminating the `137.4 KB` GSAP bundle and `lenis` runtime entirely.
- **Expected Benefits:** Saves **~145–160 KB raw (~58–62 KB gzip)** on the Homepage if GSAP+Lenis are deferred/replaced, dramatically lowers idle GPU/CPU consumption, and keeps scroll/hover animations at a locked 60fps.
- **Possible Risks:** Replacing GSAP scrubbed parallax/Lenis changes the subtle desktop scroll inertia feel; if preserving exact scroll choreography is a product requirement, lazy-loading GSAP via dynamic `import()` after first paint (desktop-only) preserves the exact visual experience while removing it from the critical path and mobile devices.

---

#### `PERF-10` — `InteractiveCardSurface` & `CategoryCard` Per-Card JS/Layer Explosion (`will-change-transform`, Forced Layout Reads, Nested `backdrop-blur`)
- **Severity:** **High**
- **Category:** Rendering, CSS & Animations
- **Affected Files & Evidence:**
  - [src/components/shared/motion-primitives.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/shared/motion-primitives.tsx#L433-L540): `InteractiveCardSurface` wraps every card across 7 discovery components (`CategoryCard`, `ProviderCard`, `ServiceCard`, `ProviderSearchCard`, `CategoryDetailView`, `SubcategoryList`, `PublicProviderProfile`). Each card instance:
    - Registers its own `window.matchMedia("(hover: hover) and (pointer: fine)")` listener + `useReducedMotion()` listener.
    - Instantiates 2 `useMotionValue` + 2 `useSpring` physics controllers.
    - Permanently sets `will-change-transform` (line 532), promoting every card to its own GPU compositor texture (**20 promoted layers on `/ar`, 26 on `/ar/categories`**).
    - Calls `el.getBoundingClientRect()` and mutates `--card-spot-x` / `--card-spot-y` inline CSS properties on every `pointermove` event (lines 490, 501–502), triggering style recalculation on the card's entire DOM subtree on every mouse movement!
  - [src/features/categories/components/category-card.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/categories/components/category-card.tsx#L61-L62), [L126-L229](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/categories/components/category-card.tsx#L126-L229), [L309](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/categories/components/category-card.tsx#L309), [L339](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/categories/components/category-card.tsx#L339):
    - Uses `useState(isHovered)` to re-render the entire card on mouse enter/leave.
    - Mounts **5 additional `motion.div` / `motion.span` nodes per card** solely for simple CSS hover transforms (`scale`, `rotate`, `translateY`).
    - Applies `backdrop-blur-xs` / `backdrop-blur-sm` to **up to 9 child elements inside every single card** (icon backplate, icon tile, count badge, order stamp, and every subcategory pill). **Measured live:** **56 `backdrop-filter` nodes and 26 `will-change` nodes** on `/ar/categories` alone!
- **Estimated Impact:** High GPU memory footprint (20–26 compositor surfaces), sluggish hover/scroll painting on `/ar` and `/ar/categories`, and heavy per-card hydration cost across grids of 8–24 cards.
- **Recommended Solution:**
  1. Replace the 5 `motion.*` elements and `useState(isHovered)` inside `CategoryCard` with pure Tailwind `group-hover/card:*` CSS transitions (`group-hover/card:scale-105 group-hover/card:-translate-y-0.5`, etc.)—removing 100% of JS hover overhead and enabling `CategoryCard` to become a Server Component!
  2. Remove `backdrop-blur-xs`/`backdrop-blur-sm` from small static pills/badges inside `CategoryCard` (use semi-opaque `bg-card/90` or `bg-surface/90` instead), cutting active `backdrop-filter` nodes on `/ar` from **86 → < 5** and on `/ar/categories` from **56 → 2**.
  3. Remove permanent `will-change-transform` from `InteractiveCardSurface`; replace per-card JS 3D tilt on discovery grids with pure CSS `hover:-translate-y-0.5 active:scale-[0.995] transition-transform` (or apply tilt lazily via a single delegated pointer listener only while hovered).
- **Expected Benefits:** Eliminates ~50–80 `backdrop-filter` passes per frame, frees 20+ permanent GPU layers, removes 40–60 Motion instances per page, and lowers INP and paint latency significantly.
- **Possible Risks:** Subtle pointer-tracking tilt/sheen on desktop hover is simplified to clean CSS elevation unless preserved with a lightweight single-card hover handler.

---

#### `PERF-11` — Duplicate Auth (`getUser()`) & Profile Queries Across Middleware, Admin Proxy, and RSC Layouts on Authenticated Requests
- **Severity:** **High**
- **Category:** Network, Supabase & Navigation Responsiveness
- **Affected Files & Evidence:**
  - [src/middleware.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/middleware.ts#L16-L24) → [src/lib/supabase/middleware.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/lib/supabase/middleware.ts#L184-L198): On **every non-static route** (including public pages and client-side `<Link>` navigations/prefetches), signed-in users trigger: (1) remote `supabase.auth.getUser()` HTTP call to Supabase Auth + (2) remote `profiles` query to Supabase PostgREST.
  - [src/proxy.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/proxy.ts#L93-L123): On `/admin/*` routes, `handleAdminProxy()` creates a **second** Supabase server client and executes `supabase.auth.getUser()` **a second time** plus `profiles` and `admin_roles` queries **a second time**—inside the exact same middleware invocation!
  - [src/features/authentication/queries.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/authentication/queries.ts#L64-L91) & [src/features/admin/lib/admin-permissions.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/admin/lib/admin-permissions.ts#L40-L61): Immediately after middleware finishes, the Server Component layout calls `getAuthenticatedAccountContext()` or `resolveCurrentAdminState()`, running `supabase.auth.getUser()` and `profiles`/`admin_roles` **yet again** (because `React.cache()` does not span the Middleware → RSC boundary).
  - **Net result for signed-in users:** **2x Auth API + 2x `profiles` DB queries** on every public/customer/provider navigation; **3x Auth API + 3x `profiles` + 2x `admin_roles` queries** on every `/admin/*` navigation!
  - *(Note: Direct inspection of `node_modules/@supabase/auth-js/dist/main/GoTrueClient.js` confirmed that unauthenticated guests with no session cookies short-circuit locally without an Auth HTTP request—so this specifically impacts authenticated users.)*
- **Estimated Impact:** Adds **~250–600 ms** to every authenticated navigation (and **~500–1,000 ms** on `/admin/*`), while doubling/tripling Supabase Auth API quota usage.
- **Recommended Solution:**
  1. **Immediate zero-risk win:** Pass the already-verified `user` and `profile` (and Supabase client) from `updateSessionAndEnforceAuth()` directly into `handleAdminProxy()` in `src/middleware.ts` instead of creating a second client and calling `getUser()` + `profiles` twice in the same middleware request.
  2. For public routes (`(public)`, `/`), consider skipping the middleware `profiles` active-status query when no protected route is targeted (since `PublicLayout` already calls `getAuthenticatedAccountContext()` and enforces `isAccountActive`!), or use `supabase.auth.getClaims()` (local JWKS verification supported in `@supabase/supabase-js` v2.119) inside middleware for non-mutation navigation checks while keeping full server-side verification in layouts/actions.
  3. Guard middleware `getUser()` with a fast cookie-prefix check (`request.cookies.getAll().some(c => c.name.startsWith("sb-"))`) to avoid even instantiating `@supabase/ssr` for unauthenticated visitors.
- **Expected Benefits:** Eliminates 1–2 redundant remote Auth/DB round-trips on every authenticated page load and admin transition (**-250 to -600 ms** TTFB for signed-in users).
- **Possible Risks:** Any auth-flow adjustment must strictly preserve Fail-Closed deactivation (`is_active === true && account_status !== "suspended"`) and admin role enforcement; keep full checks in `requireAuthenticatedUser`/`requireAdminUser`/`requireActiveActionUser` and verify with `tests/e2e/auth.spec.ts` and `tests/e2e/admin-access.spec.ts`.

---

#### `PERF-12` — Redundant Client-Side Notification Fetching on Mount (5 Layouts) & Sequential Layout-Blocking Notification Fetch (`(public)/layout.tsx`)
- **Severity:** **High**
- **Category:** Network, Supabase & Rendering
- **Affected Files & Evidence:**
  - [src/features/notifications/components/notification-dropdown.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/notifications/components/notification-dropdown.tsx#L76-L80): Automatically triggers `getUserNotificationsAction(25, locale)` (a Server Action `POST` hitting Middleware + Auth + 2 Postgres queries) on mount whenever `initialNotifications` is `undefined`.
  - Five layouts/pages omit `initialNotifications`, forcing a redundant post-hydration `POST` on every navigation for signed-in users:
    - [src/app/[locale]/page.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/app/%5Blocale%5D/page.tsx#L91-L95)
    - [src/app/[locale]/customer/layout.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/app/%5Blocale%5D/customer/layout.tsx#L53-L57)
    - [src/app/[locale]/(customer)/layout.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/app/%5Blocale%5D/(customer)/layout.tsx#L54-L58)
    - [src/app/[locale]/provider/layout.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/app/%5Blocale%5D/provider/layout.tsx#L53-L57)
    - [src/app/[locale]/(provider)/layout.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/app/%5Blocale%5D/(provider)/layout.tsx#L54-L58)
  - Meanwhile, [src/app/[locale]/(public)/layout.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/app/%5Blocale%5D/(public)/layout.tsx#L30-L45) awaits `getUserNotificationsAction(10, resolvedLocale)` **sequentially after** `getAuthenticatedAccountContext()`, blocking the entire `(public)` layout shell from streaming to signed-in users!
- **Estimated Impact:** Triggers an extra Server Action round-trip (`~400–800 ms` + duplicate Auth/DB queries) on every homepage and dashboard load, or adds `~200–400 ms` blocking TTFB to `(public)` pages for authenticated users.
- **Recommended Solution:**
  1. Render `NotificationDropdown` inside a lightweight `<Suspense fallback={<NotificationBellSkeleton />}>` Server Component slot (`notificationsSlot` prop—which `PublicLayout` and `DashboardHeader` **already support**!) that fetches only the unread count (`head: true`) on initial load and defers fetching the 25 notification rows until the user actually clicks the bell!
  2. This eliminates both the blocking await in `(public)/layout.tsx` AND the redundant client-side Server Action POST on mount across the other 5 layouts.
- **Expected Benefits:** Zero layout blocking for notifications, eliminates 1 Server Action POST + 2 DB queries per authenticated page view, and fetches notification list items strictly on demand.
- **Possible Risks:** Very minor—opening the notification bell for the first time shows the existing loading state for ~200–300 ms while fetching the list (already implemented in `NotificationDropdown` line 113).

---

### MEDIUM ISSUES

#### `PERF-13` — `BrandLogo` Dual-Image `priority` Preloads Downloading Hidden Light/Dark Logos Simultaneously (Up to 4 Requests Per Page)
- **Severity:** **Medium**
- **Category:** Assets & Network
- **Affected Files & Evidence:**
  - [src/components/shared/brand-logo.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/shared/brand-logo.tsx#L86-L107): Renders two `<Image>` tags (`block dark:hidden` and `hidden dark:block`) and passes `priority={priority}` to **both**.
  - [src/features/authentication/components/auth-shell.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/authentication/components/auth-shell.tsx#L34), [L66](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/authentication/components/auth-shell.tsx#L66) passes `priority` twice (`size="md"` and `size="lg"`). [public-header.tsx:134](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/layouts/public-header.tsx#L134) + [hero-section.tsx:138](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/home/components/hero-section.tsx#L138) also both pass `priority`.
  - **Measured proof:**
    - Production `ar/forgot-password.html` injects **4 `<link rel="preload" as="image">`** tags (both `dalilak-logo.png` and `dalilak-logo-dark.png` at two `imageSizes`), causing `/ar/login` to download **4 logo files** (`16.1 KB` across 4 HTTP requests).
    - Live `/ar` downloads **4 brand images** (`logo`, `logo-dark`, `mark`, `mark-dark`), half of which are `display: none`.
    - Source assets in `public/brand/` are large raster PNGs (`dalilak-logo.png`: `967×309`, `176.1 KB`; `dalilak-mark.png`: `512×512`, `110.5 KB`; `dalilak-logo-dark.png`: `100.3 KB`; `dalilak-mark-dark.png`: `71.7 KB`).
- **Estimated Impact:** Wastes 2–3 high-priority preload network slots per page load, competing directly with fonts and LCP media on HTTP/1.1 or constrained mobile connections.
- **Recommended Solution:**
  1. Remove `priority` from the decorative hero badge mark (`hero-section.tsx:138`) and the second logo in `AuthShell` (`auth-shell.tsx:66`).
  2. Convert the brand logo/mark to crisp vector SVG (with CSS `currentColor`/token fills so a single 2–4 KB inline SVG adapts instantly to Light/Dark mode with **0 network requests**!), or if raster PNGs must stay, use `<picture><source media="(prefers-color-scheme: dark)" ...>` or remove `priority` from `BrandLogo` so hidden CSS `display: none` images are never preloaded.
- **Expected Benefits:** Eliminates 2–4 high-priority image requests per page load and reduces `<head>` preload bloat (~4 KB of redundant `imageSrcSet` markup removed from HTML!).
- **Possible Risks:** Switching to inline SVG requires exporting clean brand SVG paths matching the existing PNG mark/wordmark identically.

---

#### `PERF-14` — Unoptimized Avatars (`33` Radix `<AvatarImage>` Raw `<img>` Tags) & Remaining Raw Remote `<img>`
- **Severity:** **Medium**
- **Category:** Assets & Network (Images)
- **Affected Files & Evidence:**
  - [src/components/ui/avatar.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/ui/avatar.tsx#L39-L48): Wraps `@radix-ui/react-avatar`'s `AvatarPrimitive.Image`, which outputs a raw `<img>` bypassing `next/image` (no AVIF/WebP transcoding, no width resizing to 32px–64px, no `loading="lazy"`). Used **33 times across 27 files** (`floating-showcase-carousel.tsx`, `provider-card.tsx`, `service-card.tsx`, `public-provider-profile.tsx`, `header-search.tsx`, `user-menu.tsx`, etc.).
  - [src/features/providers/components/provider-onboarding-journey.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/providers/components/provider-onboarding-journey.tsx#L2124): Renders published `item.image_url` via raw `<img>` instead of `next/image`. *(The other 5 raw `<img>` tags in `request-payment-panel.tsx:1252,1443`, `portfolio-form.tsx:282`, `provider-qualifications-manager.tsx:414`, and `service-form.tsx:879` render local `blob:` or private signed URLs and are appropriately unoptimized.)*
- **Estimated Impact:** Every provider/user avatar uploaded at e.g. `1000×1000` (200 KB–1 MB JPEG/PNG) is downloaded at full resolution for a `28×28` or `48×48` avatar slot, bloating image transfer by 5×–20× as real users upload photos.
- **Recommended Solution:** Upgrade `AvatarImage` (or create an `OptimizedAvatarImage` helper) to render `<Image>` with `width`/`height` (e.g., `64×64` or `96×96`), `sizes="48px"`, `unoptimized={shouldBypassImageOptimization(src)}`, and fallback state on error; convert `provider-onboarding-journey.tsx:2124` to `next/image`.
- **Expected Benefits:** 70–95% reduction in avatar image bytes via automatic AVIF/WebP + resizing, plus native `loading="lazy"`.
- **Possible Risks:** Ensure Radix `AvatarFallback` still appears cleanly when an avatar fails to load (manage `onError` state or pass `asChild` to `AvatarPrimitive.Image`).

---

#### `PERF-15` — Expensive Global CSS Selectors, Typography Shaping Rules & Redundant Custom Properties in `src/styles/globals.css`
- **Severity:** **Medium**
- **Category:** CSS & Tailwind Analysis
- **Affected Files & Evidence:**
  - [src/styles/globals.css](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/styles/globals.css#L1-L1046) (`33.1 KB`, compiled to `168.8 KB` raw / `22.7 KB` gzip):
    - [L741-L745](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/styles/globals.css#L741-L745): `html[dir="rtl"] *, html[dir="rtl"] *::before, html[dir="rtl"] *::after { letter-spacing: 0 !important; }` — matches every element and pseudo-element across the entire DOM on Arabic pages.
    - [L647](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/styles/globals.css#L647): `html { text-rendering: optimizeLegibility; }` — forces slower HarfBuzz kerning/ligature shaping on every text node across all pages.
    - [L705-L709](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/styles/globals.css#L705-L709): `p, li, dd { text-wrap: pretty; }` — runs multi-line optimal line-breaking on every paragraph and list item in long tables/directories.
    - [L658](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/styles/globals.css#L658): `body { background-image: var(--gradient-emerald-canvas); }` — multi-stop radial+linear gradient covering full scroll height (up to 6,000+ px).
    - [L101-L520](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/styles/globals.css#L101-L520): `:root` declares **138** CSS variables (**69** pure `var()` aliases) and `.dark` declares **115** (**62** pure `var()` aliases), plus **7 unused non-theme variables** (`--palette-primary-petrol`, `--palette-secondary-petrol`, `--secondary-brand`, `--motion-duration-slow`, `--motion-duration-cinematic`, `--motion-ease-in-out`, `--glow-turquoise-lg`).
    - **11 occurrences of `transition-all`** across 10 files (`tabs.tsx`, `floating-showcase-carousel.tsx:707`, `subcategory-list.tsx`, `provider-completion-card.tsx`, `provider-portfolio-gallery.tsx`, `request-form.tsx`, `review-card.tsx`, `review-summary.tsx`, `public-service-detail.tsx`, `profile-completion-card.tsx`).
  - **Custom CSS vs. Tailwind Assessment:** `globals.css` is primarily design-system tokens (`:root`/`.dark`/`@theme inline`), `@font-face`, Lenis hooks, and 6 small keyframe animations—nearly all styling is already Tailwind v4 utilities. Only `.glow-turquoise-sm`/`.glow-turquoise-md` (`19` refs) and `.bg-emerald-*-gradient` (`96` refs) are custom utilities, and they can remain clean Tailwind `@utility` / `@theme` tokens (no need to replace Tailwind or break tokens).
- **Estimated Impact:** Increases style recalculation time during theme switches (`ThemeToggle` measured **192 ms INP**) and initial layout on DOM-heavy pages (1,000–1,500+ nodes).
- **Recommended Solution:**
  1. Remove global `text-rendering: optimizeLegibility` (default `auto` already handles Arabic script shaping properly in modern Chromium/WebKit/Gecko without the layout penalty!) and scope `text-wrap: pretty` only to hero/marketing paragraphs instead of every `p, li, dd`.
  2. Replace `html[dir="rtl"] *, *::before, *::after { letter-spacing: 0 !important; }` with `html[dir="rtl"] { letter-spacing: 0; }` (inherited automatically!) and use `ltr:tracking-*` on the few components that explicitly apply `tracking-wider`/`tracking-tight`!
  3. Replace all 11 `transition-all` usages with explicit property transitions (`transition-[transform,opacity,background-color,border-color,width]`).
  4. Prune the 7 unused CSS variables and gradually consolidate redundant legacy aliases (`--glow-turquoise-*`, `--gradient-emerald-*`, `--information-*`, `--error-*`) to slim `:root`/`.dark` style recalculation.
- **Expected Benefits:** Faster style recalc and layout on Arabic pages and snappier dark/light theme toggles; cleaner, smaller `globals.css`.
- **Possible Risks:** Verify `tracking-*` classes in Arabic RTL headings/labels after changing the RTL universal rule so Arabic letters never disconnect (use `ltr:tracking-wider` explicitly).

---

#### `PERF-16` — Unconditional Dual-Subset Font Preloading on Both Locales
- **Severity:** **Medium**
- **Category:** Assets & Network (Fonts)
- **Affected Files & Evidence:**
  - [src/app/[locale]/layout.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/app/%5Blocale%5D/layout.tsx#L105-L118): Hardcodes `<link rel="preload">` for **both** `/fonts/cairo-arabic.woff2` (`30.9 KB`) and `/fonts/cairo-latin.woff2` (`33.8 KB`) regardless of `locale`.
  - **Measured live on `/en`:** Browser eagerly downloads `cairo-arabic.woff2` (`30.9 KB`) even on English pages; `/ar` eagerly preloads `cairo-latin.woff2` (`33.8 KB`) at high priority alongside Arabic glyphs.
- **Estimated Impact:** Wastes `~31–34 KB` of high-priority critical-path bandwidth on initial load (especially noticeable on 3G/4G mobile).
- **Recommended Solution:** Preload only the active locale's primary subset (`locale === "ar"` → preload `cairo-arabic.woff2`; `locale === "en"` → preload `cairo-latin.woff2`). The secondary subset remains declared in `@font-face` with `unicode-range` and `font-display: swap`, so the browser fetches it automatically only when a character from the other script actually appears!
- **Expected Benefits:** Cuts critical-path font preload payload in half (`~31–34 KB` saved on initial load) without breaking bilingual rendering.
- **Possible Risks:** Brief fallback swap for rare cross-script glyphs (e.g., an English brand badge on an Arabic page)—minimal and acceptable with `font-display: swap`.

---

#### `PERF-17` — Database Over-Fetching (`73` `.select("*")`), In-Memory Scanning, and PostgreSQL View Optimization Fence
- **Severity:** **Medium**
- **Category:** Network, API & Supabase Queries
- **Affected Files & Evidence:**
  - Codebase scan verified **`73` `.select("*")` calls** across 18 files (`providers/queries.ts` 12, `admin/categories/actions/category-actions.ts` 9, `categories/queries.ts` 8, `services/queries.ts` 7, `requests/actions/request-actions.ts` 6, etc.).
  - [src/features/providers/queries.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/providers/queries.ts#L796-L822): Querying `/providers?q=...` fetches up to **150 full rows** (`select("*")`) from `provider_profiles` + `public_profiles` and scores them in JS memory instead of reusing the indexed `search_marketplace` RPC.
  - [src/features/admin/categories/actions/category-actions.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/admin/categories/actions/category-actions.ts#L290-L352): `fetchPagedServiceLinks()` and `fetchPagedProviderCategories()` scan entire `services` and `provider_profiles` tables in 1,000-row JS loops to compute category dependency counts instead of SQL `GROUP BY`.
  - [supabase/migrations/20261128000032_security_hardening_otp_rls_views.sql](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/supabase/migrations/20261128000032_security_hardening_otp_rls_views.sql#L153-L270): `public.public_profiles` and `public.public_qualifications` wrap table-returning `SECURITY DEFINER` functions (`app_private.list_public_profiles()` / `list_public_qualifications()`), creating a PostgreSQL planner optimization fence (`Function Scan` over all active rows before applying `.in("id", ...)` filters).
  - [supabase/migrations/20261128000035_performance_fk_indexes_and_rls_initplan.sql](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/supabase/migrations/20261128000035_performance_fk_indexes_and_rls_initplan.sql#L1-L243) (and `DALILAK_PROJECT_AUDIT.md:337`): Adds 2 missing FK indexes and `(select auth.uid())` InitPlan RLS rewrites; verify deployment on the live database.
- **Estimated Impact:** Moderate today while row counts are small, scaling to **Severe** as providers/services/users grow into the thousands (linear `O(N)` full-table scans on every public profile lookup and admin category page).
- **Recommended Solution:**
  1. Route `/providers?q=...` through `executeMarketplaceSearch({ scope: "providers", ... })` to use the indexed PostgreSQL `pg_trgm` RPC.
  2. Replace `.select("*")` in high-traffic queries (`authentication/queries.ts`, `categories/queries.ts`, `providers/queries.ts`, `services/queries.ts`, `home-actions.ts:321`) with explicit column projections.
  3. Replace the JS counting loops in `admin/categories` with a SQL aggregation RPC, and plan parameterized lookup RPCs (e.g., `get_public_profiles_by_ids(uuid[])`) as user counts grow past a few hundred rows (strictly preserving RLS/column privacy).
- **Expected Benefits:** Keeps DB CPU, memory, and network egress flat as Dalilak scales; reduces JSON payload sizes between Postgres and Next.js.
- **Possible Risks:** Column projection refactors must match TypeScript row mappers cleanly; DB RPC/view changes require migration testing (out of scope for frontend-only optimization phases).

---

#### `PERF-18` — Unnecessary Post-Hydration Re-Renders & Provider/Header Overhead
- **Severity:** **Medium**
- **Category:** Rendering & React Analysis
- **Affected Files & Evidence:**
  - [src/components/shared/theme-provider.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/shared/theme-provider.tsx#L59-L83): Initializes `theme = "dark"` and `mounted = false`, then runs `setMounted(true)` + `setThemeState(...)` in `useEffect`, causing a guaranteed post-hydration re-render (and visible label flip in `ThemeToggle` for light-mode OS visitors).
  - [src/components/layouts/public-header.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/layouts/public-header.tsx#L92-L100): Wraps the header in `<motion.div initial={false} animate={{ opacity: 1, y: 0 }}>`—a static no-op animation that still instantiates a Motion projection node and `useReducedMotion()` hook on every public page.
  - [src/features/home/components/floating-showcase-carousel.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/home/components/floating-showcase-carousel.tsx#L224-L228), [L612-L669](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/home/components/floating-showcase-carousel.tsx#L612-L669): `setActiveIndex(nearest)` triggers a React re-render of all 9 unmemoized `<ShowcaseCardSurface>` children every ~7.4 seconds during passive idle browsing.
  - [header-search.tsx:313-316](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/navigation/header-search.tsx#L313-L316), [motion-primitives.tsx:270-272](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/shared/motion-primitives.tsx#L270-L272), [media-lightbox.tsx:71-73](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/shared/media-lightbox.tsx#L71-L73): All run `useEffect(() => setIsClient(true), [])` unconditionally on mount even when their overlays are closed.
- **Estimated Impact:** Extra React commit cycles during initial hydration and idle browsing; amplifies INP during theme toggles (`192 ms` measured).
- **Recommended Solution:** Replace `PublicHeader`'s no-op `<motion.div>` with a plain `<div>`; wrap `ShowcaseCardSurface` in `React.memo`; avoid `setIsClient(true)` on closed portals by rendering portal wrappers only when `isOpen` is true; render `ThemeToggle` icon visibility via CSS `dark:hidden` / `hidden dark:block` instead of waiting for `mounted` state!
- **Expected Benefits:** Eliminates 3–5 unnecessary post-hydration commits per page load and prevents idle carousel reconciliation churn.
- **Possible Risks:** Minimal; CSS-based light/dark icon display in `ThemeToggle` also eliminates the dark-to-light icon flash on light-mode OS devices.

---

#### `PERF-19` — `NavigationProgress` Global Capture Listener, Root Motion Dependency & Interval Re-Renders
- **Severity:** **Medium**
- **Category:** Rendering & Navigation Responsiveness
- **Affected Files & Evidence:**
  - [src/components/shared/navigation-progress.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/shared/navigation-progress.tsx#L5), [L72](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/shared/navigation-progress.tsx#L72), [L157-L163](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/shared/navigation-progress.tsx#L157-L163), [L213](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/shared/navigation-progress.tsx#L213): Mounted globally in `[locale]/layout.tsx`, pulls `motion/react` into the root bundle, listens to every click on `document` in capture phase, and fires `setProgress` in a `260 ms` `setInterval` (triggering 8–16 React re-renders per 2–4s navigation).
- **Estimated Impact:** Forces `motion/react` into root layout (`PERF-03`) and adds unnecessary React state updates during slow navigations.
- **Recommended Solution:** Implement the progress rail and floating pill using pure CSS transitions/keyframes (updating `barRef.current.style.transform = scaleX(...)` via ref instead of `setState` every 260 ms) and remove all `motion/react` imports from `NavigationProgress`.
- **Expected Benefits:** Zero React re-renders during navigation trickle and removes a major root-layout blocker to eliminating global `motion/react`.
- **Possible Risks:** None; accessibility attributes (`role="progressbar"`, `aria-live="polite"`) remain identical.

---

### LOW ISSUES

#### `PERF-20` — Dead Code, Duplicate Components & Unused Computations
- **Severity:** **Low**
- **Category:** JavaScript Bundles & Maintainability
- **Affected Files & Evidence:**
  - Duplicate `LanguageSwitcher`: [src/components/shared/language-switcher.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/shared/language-switcher.tsx) vs. [src/components/navigation/language-switcher.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/navigation/language-switcher.tsx) (near-identical implementations).
  - Duplicate 23-icon `CATEGORY_ICON_MAP`: [header-search.tsx:81-105](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/navigation/header-search.tsx#L81-L105) vs. [category-icon.tsx:31-55](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/categories/components/category-icon.tsx#L31-L55).
  - Unused exports in [motion-primitives.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/components/shared/motion-primitives.tsx): `PageTransition` (0 refs), `LayoutTransition` (0 refs), `ModalPresence` (0 refs), `DirectionalReveal` (0 refs); no-op `<FadeIn initial={false}>` wrapper in [hero-section.tsx:130](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/home/components/hero-section.tsx#L130).
  - Unused server computation: [home-actions.ts:520](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/home/actions/home-actions.ts#L520) computes and returns `searchSuggestions` on every Homepage request even though [src/app/[locale]/page.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/app/%5Blocale%5D/page.tsx) never uses `landingData.searchSuggestions`.
  - Unused review components (`src/features/reviews/components/{review-card,review-list,review-summary}.tsx`) and unused query `getAllCategoriesForAdmin` (`src/features/categories/queries.ts:313`).
- **Estimated Impact:** ~10–15 KB raw bundle/codebase bloat and minor wasted CPU per Homepage load.
- **Recommended Solution:** Consolidate `LanguageSwitcher` and `CATEGORY_ICON_MAP`, remove unused `motion-primitives` exports and dead `HeroSection` `<FadeIn initial={false}>` wrapper, and omit unused `searchSuggestions` from `getHomeLandingDataAction()`.
- **Expected Benefits:** Cleaner chunks, reduced maintenance surface, and slightly leaner Homepage payload.
- **Possible Risks:** None once verified via `npm run typecheck`.

---

#### `PERF-21` — Overlapping Animation/Scroll Dependencies & Minor Lockfile Multi-Version Packages
- **Severity:** **Low**
- **Category:** Dependencies & Third-Party Libraries
- **Affected Files & Evidence:**
  - [package.json](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/package.json#L20-L51): Ships three overlapping animation/scroll packages (`motion` `14.11.1`, `gsap` `3.15.1` + `@gsap/react` `2.1.2`, and `lenis` `1.3.27`). `gsap` + `@gsap/react` + `lenis` are used **exclusively** on `/[locale]` (`4` files total), while `motion` is used across 22 files.
  - `package-lock.json` contains **13** multi-version transitive packages (11 dev/build-only like `eslint-visitor-keys`, `minimatch`, `postcss`, `semver`; 2 runtime-adjacent: `@formatjs/icu-messageformat-parser` `3.5.18`/`3.5.23` and `tslib` `2.8.1`/`2.9.1`).
- **Estimated Impact:** Keeping 3 separate motion engines forces redundant library payloads on the Homepage (`137.4 KB` GSAP + Lenis alongside `230.8 KB` Motion); lockfile transitive duplicates have negligible runtime impact (< 5 KB).
- **Recommended Solution:** Standardize on CSS animations for simple reveals/hovers + lazy-loaded `motion` (`LazyMotion` + `domAnimation`) for complex interactive UI transitions, and evaluate retiring `gsap`/`@gsap/react`/`lenis` after migrating Homepage scroll choreography (note: do not remove dependencies without product sign-off on scroll feel).
- **Expected Benefits:** Single animation mental model and permanent removal of ~150 KB raw JS from the Homepage.
- **Possible Risks:** Desktop wheel-smoothing feel changes back to native OS smooth scrolling if `lenis` is retired (which many desktop/trackpad users actually find more responsive).

---

#### `PERF-22` — Missing Immutable Cache Headers for Self-Hosted Fonts/Brand Assets & Partial `optimizePackageImports`
- **Severity:** **Low**
- **Category:** Next.js Config & Asset Caching
- **Affected Files & Evidence:**
  - [next.config.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/next.config.ts#L107-L115): Sets `optimizePackageImports: ["lucide-react", "motion"]` (good), and sets security headers on `/:path*`, but configures no `Cache-Control: public, max-age=31536000, immutable` headers for `/fonts/:path*` (`public/fonts/cairo-*.woff2`). Because Next.js serves `public/` assets with `public, max-age=0, must-revalidate` by default on Vercel/Node, returning visitors revalidate font files with conditional requests on repeat visits.
- **Estimated Impact:** Unnecessary 304 revalidation round-trips on repeat visits for `cairo-*.woff2`.
- **Recommended Solution:** Add a `headers()` entry for `/fonts/:path*` with `Cache-Control: public, max-age=31536000, immutable` (and version filenames if fonts are ever updated), and evaluate adding `@radix-ui/*` packages to `optimizePackageImports` once barrel imports are cleaned up.
- **Expected Benefits:** Instant zero-network font loading from browser disk cache on repeat visits.
- **Possible Risks:** Immutable caching requires renaming font files (e.g., `cairo-arabic-v2.woff2`) if font binaries ever change.

---

## 4. Prioritized Implementation Plan

| Phase | Target Issues | Concrete Actions | Estimated Effort | Expected Measurable Gains | Risk Level |
|---|---|---|---|---|---|
| **Phase 1: Server Latency, Caching & Core Web Vitals Quick Wins** *(Do First)* | `PERF-01`, `PERF-05`, `PERF-06` | 1. Introduce cookie-free public Supabase client + `unstable_cache` (`60–300s` TTL + `revalidateTag`) for categories and public catalog reads.<br>2. Flatten DB waterfalls in `home-actions.ts`, `search/queries.ts`, and `services/queries.ts`; add `React.cache()` to `getActiveCategoryDetailBySlug` and remove duplicate `getActiveProviderCategories` call.<br>3. Stream below-the-fold Homepage sections with `<Suspense>`.<br>4. Set `initial={false}` (or remove `FadeIn`/`StaggerContainer`) on all above-the-fold LCP content.<br>5. Add `min-h-[calc(100dvh-4.5rem)]` to `PublicLayout` `<main>` and `min-h-[85vh]` to `RouteLoadingSkeleton`. | 1–2 days | • `/ar` TTFB: **~4.0s → < 300 ms** (cached) / **~800 ms** (miss)<br>• `/ar/services` & detail stream wait: **-65% to -85%**<br>• Client nav `/ar → /ar/services`: **4.25s → < 600 ms**<br>• LCP hydration delay: **-400 to -1,500 ms**<br>• CLS on `/categories` & `/services`: **0.1744 → ~0.00** | **Low** (zero visual/auth/RLS changes; verify tag invalidation on writes) |
| **Phase 2: JS Bundle & HTML/RSC Payload Diet** | `PERF-02`, `PERF-04`, `PERF-07`, `PERF-13`, `PERF-16` | 1. Eliminate cross-layer barrel imports (`@/features/{authentication,providers,services,search,categories}` & `@/components/ui`).<br>2. Scope `NextIntlClientProvider` namespaces per route layout (stop sending Admin/Payments/DesignSystem to guests).<br>3. Dynamically import `HeaderSearch` panel, `MobileNavigation` drawer, `MediaLightbox`, and `RequestPaymentPanel` via `next/dynamic`.<br>4. Fix `BrandLogo` dual-priority preloads (remove hidden variant preload / switch to SVG) and preload only active locale's Cairo font subset. | 2–3 days | • Homepage JS: **393 KB → ~220 KB gzip (-44%)**<br>• `/providers` JS: **387 KB → ~200 KB gzip (-48%)**<br>• HTML/RSC size: **-110 to -150 KB raw (-70%)**<br>• Brand/font preloads: **-3 to -5 requests** | **Low–Medium** (run full E2E suite to confirm zero `MISSING_MESSAGE` errors) |
| **Phase 3: Global Motion/Button Refactor, RSC Conversion & GPU/CSS Polish** | `PERF-03`, `PERF-08`, `PERF-09`, `PERF-10`, `PERF-15`, `PERF-18`, `PERF-19` | 1. Convert `Button`, `NavigationProgress`, `ThemeToggle`, and `CategoryCard` hover interactions to pure CSS (remove `motion/react` and `TooltipProvider` from root `[locale]/layout.tsx`).<br>2. Convert the 38 zero-interactivity client components (starting with `CategoryCard`, `ProviderCard`, `ServiceCard`) to Server Components.<br>3. Remove `backdrop-blur-md` from moving carousel cards/pills and replace `blur-3xl` divs with pure radial gradients; pause `FloatingShowcaseCarousel` rAF when settled; defer/lazy-load GSAP.<br>4. Remove global `text-rendering: optimizeLegibility`, narrow `text-wrap: pretty`, fix `html[dir="rtl"] *`, and replace `transition-all`. | 3–4 days | • Root baseline JS: **-60 to -78 KB gzip** on every route<br>• Homepage JS: **→ ~130–160 KB gzip total (-60% vs baseline)**<br>• Active `backdrop-filter` nodes on `/ar`: **86 → < 5**<br>• Permanent `will-change` layers: **20–26 → < 3**<br>• Click INP: **192–224 ms → < 60 ms** | **Medium** (requires visual regression spot-check in RTL/LTR & Light/Dark modes) |
| **Phase 4: Authenticated Latency, Image Pipeline & DB Scalability** | `PERF-11`, `PERF-12`, `PERF-14`, `PERF-17`, `PERF-20`, `PERF-21`, `PERF-22` | 1. Share verified auth/profile result between `updateSessionAndEnforceAuth` and `handleAdminProxy`; add cookie-presence short-circuit for guests.<br>2. Move `NotificationDropdown` into a streamed `<Suspense>` server slot fetching only unread count on load and list items on click.<br>3. Optimize `AvatarImage` via `next/image` (64–96px WebP/AVIF) and convert `provider-onboarding-journey.tsx:2124` to `next/image`.<br>4. Route `/providers?q=...` through `search_marketplace` RPC, trim `.select("*")`, add SQL count RPC for admin categories, verify migration `035` in prod, add `/fonts/*` immutable cache headers, and remove dead code. | 2–3 days | • Auth/Admin navigation TTFB: **-250 to -600 ms**<br>• Eliminates redundant mount POST on 5 authenticated layouts<br>• Avatar image bandwidth: **-70% to -95%**<br>• Scalable O(1)/indexed DB queries at 10k+ users | **Medium** (preserve Fail-Closed auth & RLS invariants; run security + auth E2E tests) |

---

## 5. Areas That Should NOT Be Changed (Already Efficient)

The audit verified several parts of Dalilak that are already well-engineered and should be preserved rather than rewritten:

1. **Tailwind CSS v4 CSS-First Pipeline (`@tailwindcss/postcss`):** Compiles the entire application's utility stylesheet plus design system into a single **`22.7 KB` gzipped (`17.7 KB` brotli)** CSS file (`cd6a0e1296f5346e.css`) with zero data URIs and clean CSS-variable theming. Do **not** replace Tailwind.
2. **Self-Hosted Variable `Cairo` WOFF2 Fonts with `unicode-range` & `font-display: swap`:** (`public/fonts/cairo-{arabic,latin,latin-ext}.woff2`, total `79.5 KB` across weights `300–800`). Eliminates external Google Fonts DNS/TLS handshakes and CLS from unstyled fallback text. (Only the preload strategy in `PERF-16` and cache headers in `PERF-22` need minor tuning.)
3. **Pure SSR SVG Hero Backdrop (`HeroVisualBackdrop`):** [src/features/home/components/hero-visual-backdrop.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/home/components/hero-visual-backdrop.tsx) renders crisp vector artwork in SSR HTML with zero client JS, zero WebGL, and zero raster image weight.
4. **Homepage `HeroSection` `initial={false}`:** [hero-section.tsx:131](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/features/home/components/hero-section.tsx#L131) already prevents SSR `opacity: 0` on the Homepage `<h1>` (measured `LCP - FCP = +0 ms` on `/ar` and `/en`!).
5. **Lazy Dynamic Import of `@supabase/supabase-js` Browser SDK (`258.6 KB` raw / `68.1 KB` gzip):** `UserMenu`, `MobileNavigation`, `DashboardSidebar`, and `AdminSidebar` all use `await import("@/lib/supabase/browser")` strictly inside `handleSignOut()`, keeping chunks `4048.js` (`192.6 KB`) and `44530001.js` (`66.0 KB`) completely off initial page loads.
6. **Zero-FOUC Inline Theme Initialization Script:** `THEME_INIT_SCRIPT` in [src/app/[locale]/layout.tsx:27](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/app/%5Blocale%5D/layout.tsx#L27) is tiny (~310 bytes), synchronous before first paint, and prevents light/dark flashes cleanly.
7. **`GoTrueClient.getUser()` Local Short-Circuit for Guests:** Verified in `@supabase/auth-js`: when no Supabase session cookies are present, `supabase.auth.getUser()` returns immediately in memory without an external Auth HTTP round-trip (only authenticated users pay the redundant middleware round-trips documented in `PERF-11`).
8. **Per-Request `React.cache()` Deduplication (Where Already Applied):** `getCurrentAuthUser`, `getAuthenticatedAccountContext`, `resolveCurrentAdminState`, `getActiveCategoriesWithSubcategories`, `getPublicProviderProfileBySlug`, and `getPublicServiceDetailById` already avoid duplicate queries between `generateMetadata` and their pages within the same request.
9. **`next/image` AVIF/WebP Config & Safe Bypass Helper:** [next.config.ts:103-106](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/next.config.ts#L103-L106) and [src/lib/utils/image.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/MASARIK/src/lib/utils/image.ts) properly enable `image/avif` + `image/webp` and allowlist Supabase Storage while safely bypassing `blob:`/`data:` previews (leaving the 5 local/signed-URL preview `<img>` tags as-is).
10. **Indexed PostgreSQL Full-Text / Trigram Search RPC (`search_marketplace`) & Migration `035`:** Server-side filtering, ranking, rating aggregation, and true pagination in PostgreSQL (`20261128000033`) plus FK indexes and `(select auth.uid())` InitPlan RLS rewrites (`20261128000035`) are strong foundations; the remaining bottleneck is sequential JS hydration around the RPC (`PERF-01`).
11. **`SmoothScrollProvider` Isolation to Homepage & Fine-Pointer Gating:** Already removed from non-homepage layouts and gated behind `(any-pointer: fine)` and `(prefers-reduced-motion: reduce)` so touch/mobile devices never initialize Lenis.


---

## 6. T-061 Implementation Status & Verified Before-and-After Results

**Implementation Date:** 2026-11-29  
**Scope:** Evidence-based implementation of T-060 findings across JavaScript bundles, RSC boundaries, server caching & query flattening, streaming, CSS/Tailwind, images, fonts, and animations—strictly preserving visual design, Cairo typography, RTL/LTR symmetry, Light/Dark modes, accessibility, mobile responsiveness, Supabase schema/RLS, authentication middleware/actions, and payment logic. All original T-060 audit sections above are preserved untouched for historical traceability.

### 6.1 Issue-by-Issue Implementation Status (All 22 Audit Findings)

| ID | Severity | Status | Summary of What Was Done / Why Deferred |
|---|---|---|---|
| `PERF-01` | **Critical** | **Fixed** | Added cookie-free public Supabase client (`createSupabasePublicClient()`), `unstable_cache` with tag invalidation (`src/lib/cache/public-cache.ts`, `revalidatePublicCatalogTags` co-located in all 7 catalog/review/profile mutation action files), flattened waterfalls in `home-actions.ts`, `search/queries.ts`, and `services/queries.ts`, wrapped `getActiveCategoryDetailBySlug` in `React.cache()`, eliminated duplicate category fetches in `providers/queries.ts` & `workspace/page.tsx`, and streamed below-the-fold Homepage sections inside `<Suspense>`. |
| `PERF-02` | **Critical** | **Fixed** | Replaced **145** cross-layer barrel imports across **135** files (`@/components/ui`, `@/features/{authentication,providers,services,categories,search}`) with direct subpath imports; eliminated auth forms, `zod`, `ProviderOnboardingJourney`, `ServiceForm`, and search views from unrelated public routes. |
| `PERF-03` | **Critical** | **Fixed** | Removed `MotionConfig` from `ThemeProvider`, removed global `TooltipProvider` from `[locale]/layout.tsx`, converted `Button`, `ThemeToggle`, `NavigationProgress`, `NotificationBell`, and `ActionLoadingBanner` to pure CSS (zero `motion/react`), and code-split `NotificationDropdown` via `NotificationBellLazy`. Root `[locale]/layout` JS overhead dropped **-75.4% gzip** (`94.2 KB → 23.2 KB`). |
| `PERF-04` | **Critical** | **Fixed** | Created `src/lib/i18n/messages.ts` (`pickMessages`) and `ScopedIntlProvider`; root `[locale]/layout.tsx` now sends only `BASE_CLIENT_NAMESPACES` (`Common`, `Navigation`, `Errors`, `Pagination`) while each route group/page supplies strictly its own required namespaces. Confirmed `AdminCategories`, `Payments`, `ProviderProfile`, etc. are completely absent from guest HTML. |
| `PERF-05` | **Critical** | **Fixed** | Updated `FadeIn` and `StaggerContainer` in `motion-primitives.tsx` to default to `initial={false}` when `!inView` (eliminating above-the-fold SSR `opacity: 0` across 40+ call sites) and removed dead `<FadeIn initial={false}>` in `HeroSection`. Verified `LCP − FCP = +0 ms` on every text-LCP public route. |
| `PERF-06` | **High** | **Fixed** | Added `min-h-[calc(100dvh-4.5rem)]` to `PublicLayout` `<main>` and `min-h-[75dvh]` to `RouteLoadingSkeleton`. CLS dropped from **`0.1745`** to **`0.0000`** on `/ar`, `/en`, `/ar/services`, `/ar/providers`, `/ar/categories`, and `/ar/login` (`≤ 0.002` across all tested detail/search routes). |
| `PERF-07` | **High** | **Fixed** | Split and dynamically imported (`next/dynamic` with `{ ssr: false }` + hover/focus prefetch) `HeaderSearchPanel`, `MobileNavigationDrawer`, `UserMenu`, `NotificationDropdown` (via `NotificationBellLazy`), and `MediaLightbox` (in `public-service-detail.tsx` & `provider-portfolio-gallery.tsx`). |
| `PERF-08` | **High** | **Partially Fixed** | Converted **12** high-impact zero-interactivity client components (every public card & core badge/link) to server-compatible components: `Button`, `CategoryCard`, `ProviderCard`, `ServiceCard`, `ProviderSearchCard`, `CategoryDetailView`, `SubcategoryList`, `SkipToContent`, `RequestCard`, `RequestStatusBadge`, `PaymentStatusBadge`, and `RequestServiceButton`, plus created pure-CSS `CardHoverSurface`. Remaining low-traffic dashboard/empty-state components are tracked under Remaining Bottlenecks. |
| `PERF-09` | **High** | **Fixed** | Dynamically imported `@/lib/gsap` inside `useEffect` in `HomepageScrollExperience` and `HomeScrollChoreography` (skipping under `prefers-reduced-motion`); converted `FloatingShowcaseCarousel` to an on-demand rAF loop (stops when hidden, offscreen, settled, or dwelling on mobile) with `usePrefersReducedMotion` (zero `motion/react`) and `React.memo(ShowcaseCardSurface)`. |
| `PERF-10` | **High** | **Fixed** | Removed all `blur-3xl` utility orbs across Homepage sections (`B3: 7 → 0`), removed stacked `backdrop-blur-md` on moving carousel cards/badges and `CategoryCard` pills (`BF` on `/ar`: `86 → 11`; `/ar/categories`: `56 → 15`), removed permanent `will-change-transform` from `InteractiveCardSurface`, and gated `willChange` dynamically on visible showcase cards (`WC` on `/ar`: `20 → 3–4`; `/ar/categories`: `26 → 0`). |
| `PERF-11` | **High** | **Intentionally Deferred** | Requires modifying `src/middleware.ts`, `src/proxy.ts`, and `src/lib/supabase/middleware.ts` authentication/session flow, which is explicitly out of scope under T-061 restrictions ("No changes to Supabase schema, RLS, authentication, or payment logic"). |
| `PERF-12` | **High** | **Fixed** | Created streamed `<Suspense>` `NotificationBellSlot` fetching only `getUnreadNotificationCountAction()` (`head: true`) + `NotificationBellLazy` + `deferInitialFetch` in `NotificationDropdown` across Homepage, `(public)`, `(customer)`, `customer`, `(provider)`, and `provider` layouts—eliminating the unconditional mount-time `POST` Server Action on every authenticated navigation. |
| `PERF-13` | **Medium** | **Fixed** | Removed dual `priority` preloads from `BrandLogo` (light/dark `<img>` tags now default to `loading="lazy"` and removed redundant `priority` calls in `HeroSection`, `AuthShell`, and `DashboardHeader`). Prerendered `<link rel="preload">` tags dropped from `6` to `2`; active brand requests dropped from `4` to `1–2`. |
| `PERF-14` | **Medium** | **Fixed** | Rewrote `src/components/ui/avatar.tsx` to optimize all 33 avatar usages via `next/image` (`fill`, `sizes="64px"`, `shouldBypassImageOptimization` for local `blob:`/`data:` previews) with context-managed fallback; replaced raw `<img>` at `provider-onboarding-journey.tsx:2124` with `next/image`. |
| `PERF-15` | **Medium** | **Partially Fixed** | Removed global `text-rendering: optimizeLegibility`, removed global `p, li, dd { text-wrap: pretty }`, removed 7 verified unused CSS variables, and replaced all **11** `transition-all` occurrences across 10 files with explicit property transition lists. Intentionally retained `html[dir="rtl"] * { letter-spacing: 0 !important; }` to guarantee Arabic glyph joining across 41 existing `tracking-*` utilities without visual regressions. |
| `PERF-16` | **Medium** | **Fixed** | Updated `src/app/[locale]/layout.tsx` to emit `<link rel="preload">` exclusively for the active locale's Cairo subset (`cairo-arabic.woff2` on `/ar`, `cairo-latin.woff2` on `/en`). Secondary script subset remains lazily loaded via `@font-face` `unicode-range` when cross-script glyphs render. |
| `PERF-17` | **Medium** | **Partially Fixed** | Replaced `.select("*")` with explicit column projections in high-traffic public query paths (`categories/queries.ts`, `services/queries.ts`, `providers/queries.ts`, `home-actions.ts`). Database view/RPC changes (`public_profiles` optimization fence, admin category SQL aggregation RPC, migration `035` deployment) are intentionally deferred per T-061's no-Supabase-schema/RLS restriction. |
| `PERF-18` | **Medium** | **Fixed** | Removed no-op `<motion.div>` in `PublicHeader`, memoized `ShowcaseCardSurface`, switched `ThemeToggle` icon visibility to CSS `dark:hidden`/`hidden dark:inline-flex` (eliminating mount icon flash & Tooltip overhead), and gated `DrawerPresence` / `MediaLightbox` portals so closed overlays never trigger unconditional mount `setIsClient(true)` commits. |
| `PERF-19` | **Medium** | **Fixed** | Rewrote `NavigationProgress` with pure CSS transitions and direct DOM ref (`barRef.current.style.transform`), eliminating `motion/react` from root layout and eliminating `260 ms` interval React state re-renders during navigation. |
| `PERF-20` | **Low** | **Partially Fixed** | Removed dead `<FadeIn initial={false}>` in `HeroSection` and unused `searchSuggestions` computation from `getHomeLandingDataAction()` (kept backward-compatible empty array type). Left unused review components and legacy `shared/language-switcher.tsx` untouched to avoid risking external imports or feature removal. |
| `PERF-21` | **Low** | **Partially Fixed** | Kept `motion`, `gsap`, `@gsap/react`, and `lenis` per T-061's "No blanket removal of animation libraries" rule, but isolated GSAP behind async `import("@/lib/gsap")` strictly on Homepage and decoupled `motion/react` from root layout, Homepage, Auth routes, and `/categories/[slug]`. |
| `PERF-22` | **Low** | **Fixed** | Added immutable `Cache-Control: public, max-age=31536000, immutable` headers for `/fonts/:path*` and `/brand/:path*` and expanded `experimental.optimizePackageImports` to cover all installed `@radix-ui/*` packages in `next.config.ts`. |

---

### 6.2 Verified Before-and-After Measurements

#### A. Production Build Assets & Global Baseline (100% Apples-to-Apples `.next` Build Comparison)

| Metric | Before (T-060) | After (T-061) | Delta |
|---|---:|---:|---:|
| Root `[locale]/layout.tsx` JS overhead (above base Next/React) | **282.4 KB** raw / **94.2 KB** gz (`82.5 KB` br) | **73.8 KB** raw / **23.2 KB** gz (`20.5 KB` br) | **−73.9% raw / −75.4% gz** |
| `/[locale]/[...rest]` total JS (Layout + Page manifest) | **626.0 KB** raw / **194.4 KB** gz | **418.3 KB** raw / **124.3 KB** gz | **−33.2% raw / −36.1% gz** |
| Prerendered HTML `/ar/forgot-password.html` | **222.1 KB** raw / ~55.6 KB gz | **69.5 KB** raw / **15.1 KB** gz | **−68.7% raw / −72.8% gz** |
| Prerendered HTML `/en/forgot-password.html` | **176.9 KB** raw / **43.9 KB** gz | **61.8 KB** raw / **13.3 KB** gz | **−65.1% raw / −69.7% gz** |
| `<link rel="preload">` tags in prerendered HTML | **6** (4 logos + 2 fonts) | **2** (1 script + 1 locale font) | **−66.7%** |
| Top-level i18n namespaces serialized in `/ar/forgot-password.html` | **26** (all namespaces) | **6** (`Common`, `Navigation`, `Authentication`, `Errors`, `Validation`, `Pagination`) | **−76.9%** |
| Compiled Global CSS (`.next/static/css/*.css`) | 168.8 KB raw / 22.7 KB gz (`17.7 KB` br) | 175.1 KB raw / 23.5 KB gz (`18.0 KB` br) | +0.8 KB gz *(intentional trade-off: CSS hover/transform utilities replacing ~146–231 KB JS)* |

#### B. Production First Load JS by Route (100% Apples-to-Apples `.next/app-build-manifest.json` Layout + Page Sum)

| Route | Before Raw / Gzip | After Raw / Gzip | Raw / Gzip Reduction | Next.js `First Load JS` |
|---|---:|---:|---:|---:|
| `/[locale]` (Homepage) | 1,290.2 KB / **393.0 KB** | 618.9 KB / **193.8 KB** | **−52.0% / −50.7%** | **195 kB** |
| `/[locale]/(public)/providers/[slug]` | 1,347.6 KB / **387.3 KB** | 826.6 KB / **264.5 KB** | **−38.7% / −31.7%** | **221 kB** |
| `/[locale]/(public)/providers` | 1,347.6 KB / **387.3 KB** | 865.5 KB / **272.9 KB** | **−35.8% / −29.5%** | **230 kB** |
| `/[locale]/(public)/services` | 1,168.8 KB / **346.8 KB** | 801.7 KB / **258.1 KB** | **−31.4% / −25.6%** | **215 kB** |
| `/[locale]/(public)/services/[id]` | 1,168.8 KB / **346.8 KB** | 839.8 KB / **268.2 KB** | **−28.1% / −22.7%** | **225 kB** |
| `/[locale]/(public)/categories` | 1,077.0 KB / **323.1 KB** | 801.2 KB / **255.6 KB** | **−25.6% / −20.9%** | **207 kB** |
| `/[locale]/(public)/categories/[slug]` | *(included `motion` + barrels)* | 590.4 KB / **187.0 KB** | *(zero `motion/react`)* | **139 kB** |
| `/[locale]/(public)/search` | 1,141.6 KB / **339.7 KB** | 946.9 KB / **294.4 KB** | **−17.1% / −13.3%** | **279 kB** |
| `/[locale]/(auth)/login` | 919.0 KB / **280.1 KB** | 701.4 KB / **217.5 KB** | **−23.7% / −22.3%** | **174 kB** |
| `/[locale]/(auth)/forgot-password` | 919.0 KB / **280.1 KB** | 694.9 KB / **215.4 KB** | **−24.4% / −23.1%** | **172 kB** |
| `/[locale]/provider/dashboard` | 1,049.0 KB / **317.2 KB** | 852.8 KB / **270.8 KB** | **−18.7% / −14.6%** | **221 kB** |
| `/[locale]/customer/dashboard` | 1,035.0 KB / **314.0 KB** | 834.0 KB / **265.6 KB** | **−19.4% / −15.4%** | **212 kB** |
| `/[locale]/(provider)/workspace` | 1,321.5 KB / **381.6 KB** | 980.9 KB / **303.7 KB** | **−25.8% / −20.4%** | **264 kB** |
| `/[locale]/[...rest]` (404 baseline) | 626.0 KB / **194.4 KB** | 418.3 KB / **124.3 KB** | **−33.2% / −36.1%** | **103 kB** |

#### C. Live Server Timing Comparison (Cold & Warm Cache on Production `next start` vs. T-060 Baseline)

> **Environment Transparency Note:** T-060 live timings were captured against `next dev` + live Supabase; T-061 live timings below were captured against a production `next start -p 3001` server + the same live Supabase instance. Both HTTP database-wait reductions (flattened waterfalls + `unstable_cache`) and production build efficiency contribute to the improvements below.

| Route / Endpoint | T-060 Baseline (Full Stream / Median) | T-061 Cold Miss (TTFB / Full) | T-061 Warm Cache Median (TTFB / Full) | Notes |
|---|---:|---:|---:|---|
| `/ar` (Homepage) | 4,157 / **4,232 ms** (3,979 ms med) | **44 / 170 ms** | **72 / 117 ms** *(50 / 89 ms on 127.0.0.1)* | `<Suspense>` + `unstable_cache` (60s) + flattened 2-tier query |
| `/en` (Homepage) | ~3,532 ms | **78 / 108 ms** | **69 / 96 ms** | Same-cache warm hit |
| `/ar/services` | 289 / **3,767 ms** (3,478 ms wait) | **51 / 98 ms** | **30 / 49 ms** (14 ms wait) | Cached browse query (60s) |
| `/ar/services/[id]` | 343 / **4,172 ms** (3,829 ms wait) | **34 / 2,019 ms** *(7-tier → 3-tier waterfall: −52%)* | **26 / 39 ms** (13 ms wait) | Flattened cold miss & 60s public cache hit (owner previews bypass cache) |
| `/ar/providers` | 364 / **2,661 ms** (2,297 ms wait) | **26 / 43 ms** | **31 / 53 ms** (22 ms wait) | Eliminated duplicate category query + 60s browse cache |
| `/ar/providers/[slug]` | 425 / **2,116 ms** (1,691 ms wait) | **20 / 1,410 ms** *(cold)* | **26 / 44 ms** (18 ms wait) | 60s public profile cache (owner previews bypass cache) |
| `/ar/categories` | 278 / **1,163 ms** (885 ms wait) | **34 / 43 ms** | **26 / 33 ms** (9 ms wait) | 300s category cache |
| `/ar/categories/programming-tech` | *(2x uncached DB calls)* | **20 / 26 ms** | **14 / 20 ms** (7 ms wait) | `React.cache()` + 60s category detail cache; HTML `75.5 KB` |
| `/ar/search` *(browse)* | *(multi-tier uncached)* | **21 / 489 ms** | **27 / 55 ms** (30 ms wait) | Flattened parallel RPC + categories + 60s empty-query browse cache |
| `/ar/search?q=برمجة` | 461 / **3,265 ms** (2,804 ms wait) | 18 / 2,344 ms | **17 / 1,534 ms** *(−53%)* | Uncached free-text query; waterfall flattened from 5 tiers to parallel RPC + hydration |
| `GET /api/search` *(empty)* | **566 ms** median | **12–18 ms** | **3–5 ms** *(−99%)* | Instant `unstable_cache` hit for quick-search metadata |
| `GET /api/search?q=برمجة` | **2,708 ms** median | 1,476–1,501 ms | **1,445 ms** *(−47%)* | Uncached live Postgres RPC across WAN; parallelized category + RPC fetch |
| `/ar/login` | **192 ms** median | **20 / 25 ms** | **13 / 27 ms** | HTML `73.7 KB` (down from ~222 KB) |

#### D. Live Headless Chrome Web Vitals, Compositing Layers & Interactive INP (`http://localhost:3001`, Production `next start`)

| Route (Viewport) | FCP | LCP | LCP − FCP | CLS (Before → After) | `backdrop-filter` (Before → After) | `will-change` (Before → After) | `blur-3xl` (Before → After) | Logos Downloaded | Console / Page Errors |
|---|---:|---:|---:|---|---|---|---|---:|---:|
| `/ar` (1440×900) | 1,704 ms *(cold Chrome start)* | 1,704 ms | **+0 ms** | 0.0006 → **0** | 86 → **11** (−87%) | 20 → **3** (−85%) | 7 → **0** | 2 *(was 4)* | **0** |
| `/ar` (390×844 Mobile) | **536 ms** | **536 ms** | **+0 ms** | 0 → **0** | 86 → **11** (−87%) | 20 → **3** (−85%) | 7 → **0** | 2 *(was 4)* | **0** |
| `/en` (1440×900) | **556 ms** | **556 ms** | **+0 ms** | 0 → **0** | 86 → **11** (−87%) | 20 → **4** (−80%) | 7 → **0** | 2 *(was 4)* | **0** |
| `/ar/services` (1440×900) | **392 ms** | 1,924 ms *(remote cover img)* | +1,532 ms *(WAN image)* | **0.1745 → 0** | 25 → 25 | 12 → **0** | 0 → 0 | 1 *(was 3)* | **0** |
| `/ar/services/[id]` (1440×900) | **356 ms** | **356 ms** | **+0 ms** *(was +1,416 ms)* | 0 → **0.002** | — → **9** | — → **0** | 0 → 0 | 2 | **0** |
| `/ar/providers` (1440×900) | **316 ms** | **316 ms** | **+0 ms** *(was +280 ms)* | 0 → **0** | 5 → 5 | 7 → **0** | 0 → 0 | 2 *(was 3)* | **0** |
| `/ar/providers/[slug]` (1440×900) | **316 ms** | **316 ms** | **+0 ms** *(was +284 ms)* | 0 → **0.0001** | — → **8** | — → **0** | 0 → 0 | 2 | **0** |
| `/ar/categories` (1440×900) | **400 ms** | **400 ms** | **+0 ms** *(was +2,100 ms)* | **0.1745 → 0** | 56 → **15** (−73%) | 26 → **0** (−100%) | 0 → 0 | 1 *(was 3)* | **0** |
| `/ar/search` (1440×900) | **324 ms** | **324 ms** | **+0 ms** *(was +2,200 ms)* | 0 → **0.0006** | 54 → **13** (−76%) | 5 → **0** (−100%) | 0 → 0 | 2 *(was 3)* | **0** |
| `/ar/login` (1440×900) | **216 ms** | **216 ms** | **+0 ms** | 0 → **0** | 4 → 4 | 0 → 0 | 0 → 0 | 2 *(was 4)* | **0** |

#### E. Interactive Responsiveness (Before vs. After)

| User Action | Before (T-060) | After (T-061 Production) | Assessment |
|---|---:|---:|---|
| `ThemeToggle` click (Event Timing / Wall) | 192 ms / 481 ms | **128 ms** / 301 ms | **Good (< 200 ms INP)** |
| `HeaderSearch` click (Event Timing) | 224 ms *(Needs Improvement)* | **88 ms** *(dynamic chunk loads in 466 ms total)* | **Good (< 200 ms INP)** |
| `HeaderSearch` `Escape` close (Event Timing) | — | **56 ms** | **Good** |
| Client Navigation `/ar` → `/ar/services` (Click INP / Commit) | 4,250 ms commit | **80 ms INP** / **351 ms** full commit | **−91.7% commit latency** |
| `MobileNavigation` dynamic drawer open (390×844) | — | **417 ms** *(0 errors)* | Smooth lazy-loaded drawer |

---

### 6.3 Dependencies Removed vs. Retained

- **Removed (2 genuinely unused packages after audit & refactor):**
  - `@radix-ui/react-avatar` — Replaced by `next/image`-backed `Avatar` with lightweight React context fallback (`PERF-14`); 0 remaining imports.
  - `@radix-ui/react-slot` — Replaced by hook-free `cloneElement` prop/ref merging inside server-compatible `Button` (`PERF-03`/`PERF-08`); 0 remaining imports.
- **Retained (and why):**
  - `motion` (`14.11.1`) — Actively used for rich interactive UI transitions (search panel, mobile drawer, lightbox, notification dropdown, onboarding stepper, dashboard state transitions); preserved per T-061's no-blanket-removal rule, while decoupled from root layout, Homepage, Auth routes, and `/categories/[slug]`.
  - `gsap` (`3.15.1`) & `@gsap/react` (`2.1.2`) — Actively powers Homepage scroll choreography; preserved per T-061's no-blanket-removal rule and converted to lazy async `import("@/lib/gsap")` inside `useEffect` (skipped under `prefers-reduced-motion`).
  - `lenis` (`1.3.27`) — Actively powers desktop fine-pointer Homepage smooth scrolling (`SmoothScrollProvider`); already isolated to Homepage and skipped on touch & reduced-motion devices.
  - `@radix-ui/react-tooltip` — Still used by `tooltip.tsx` for dashboard/component tooltips, removed from global root layout (`[locale]/layout.tsx`) and `HeaderSearch`/`ThemeToggle`.

---

### 6.4 Verification Results

- `npm run verify` (`tsc --noEmit` → `eslint` → `next build`): **PASSED** (exit code `0`, `0` TypeScript errors, `0` ESLint errors/warnings, `63/63` static pages built in `10.8s`).
- **Playwright E2E Suite against Production `next start` (`http://localhost:3001`, Chrome):**
  - `desktop-chromium` (`accessibility-responsive.spec.ts`, `provider-discovery.spec.ts`, `service-details.spec.ts`, `security.spec.ts`): **40 passed, 0 failed**.
  - `mobile-chromium` (`accessibility-responsive.spec.ts` on Pixel 5 viewport): **19 passed, 1 skipped** *(desktop-only keyboard Tab test)*, **0 failed**.
  - Verified zero horizontal overflow in Arabic RTL & English LTR, accessible names, image `alt` text, reduced-motion visibility, dynamic navbar search expansion + Enter navigation with query parameters, privacy-safe contact links, and zero service-role secret leakage.
- **Live Browser Console & Runtime Error Audit:** **0 console errors and 0 uncaught page errors** across all 10 tested public/auth desktop & mobile routes and interactive checks.

---

### 6.5 Remaining Bottlenecks (Tracked for Future Iterations)

1. **Authenticated Middleware & Admin Proxy Redundant Round-Trips (`PERF-11`):** Deferred per T-061's auth-modification restriction. Sharing the verified user/profile result between `updateSessionAndEnforceAuth` and `handleAdminProxy` in a dedicated security-reviewed task will save `250–600 ms` on authenticated/admin navigations.
2. **PostgreSQL View Optimization Fence & Admin Category Aggregation (`PERF-17` DB Tier):** Deferred per T-061's Supabase-schema/RLS restriction. Replacing `public_profiles` full-table function scans with parameterized `uuid[]` lookup RPCs, routing `/providers?q=...` through `search_marketplace`, and replacing JS table scans in `admin/categories` with SQL `GROUP BY` will ensure O(1)/indexed scalability at thousands of rows.
3. **Uncached Free-Text Search Latency (`/ar/search?q=...` & `/api/search?q=...`):** Flattened from `2,708 ms → 1,445 ms` (`-47%`), with remaining latency dominated by remote WAN RTT to the hosted Supabase Postgres instance plus sequential `public_profiles` hydration. Returning provider avatar/display columns directly from the `search_marketplace` SQL RPC (future DB migration) will cut another ~1–2 WAN round-trips (`~400–700 ms`).
4. **Remaining Directory Route `motion/react` Usage (`/providers`, `/services`, `/categories`, `/search`):** While Homepage (`195 kB`), Auth (`169–174 kB`), and `/categories/[slug]` (`139 kB`) are completely free of `motion/react`, the four directory views still import `FadeIn`/`StaggerContainer`/`StateTransition` (`146 KB raw / 49.5 KB gzip`). Migrating those static list wrappers to CSS transitions or `LazyMotion` (`domAnimation`) would cut another ~30–49 KB gzip on directory pages.
5. **Remaining Secondary Zero-Interactivity Client Components (`PERF-08` tail) & Minor Dead Code (`PERF-20`):** Low-traffic dashboard/empty-state components and duplicate `shared/language-switcher.tsx` can be cleaned up incrementally with minimal user-facing impact.
