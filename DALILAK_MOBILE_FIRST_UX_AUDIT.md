# Dalilak (دليلك) — Comprehensive Mobile-First UI/UX & Responsive Design Audit

> **Document ID:** `T-070`  
> **Audit Type:** Read-Only UI/UX, Mobile-First Ergonomics, Visual Consistency & Responsive Architecture Audit  
> **Target Platform:** Dalilak (`MASARIK`) — Local Skills & Services Marketplace (`https://dalilak-ye.vercel.app`)  
> **Audited Repository Baseline:** `main` @ commit `6d4036b` (Production Deployment `dpl_GX7yVK5Mm94U8oX8FAJnRbhTpmp3`)  
> **Audit Date:** 2026-11-30  
> **Execution Mode:** Strict read-only inspection — **zero** modifications made to source code, styles, database schema, authentication, payments, or Git state.

---

## Audit Methodology & Epistemic Transparency

To guarantee engineering accuracy and zero guesswork, every finding in this report explicitly distinguishes between two verification levels:

| Verification Method | Scope Covered | Tooling & Evidence |
| :--- | :--- | :--- |
| **Visually + DOM Tested (Live Chromium)** | **13 unique public/auth/error routes** (`15` locale/theme scenarios: AR Light, AR Dark, EN LTR) across all **5 mandatory viewports** (`320×640`, `375×812`, `430×932`, `768×1024`, `1440×900`) plus **3 live mobile interactive flows** (Mobile Navigation Drawer, Header Search Panel, Search Filter Drawer). | Headless Chrome via Playwright against live production `https://dalilak-ye.vercel.app`, collecting quantitative DOM measurements (overflow, scroll depth, header height %, computed font sizes, input font sizes, touch target dimensions, broken images, JS errors, drawer open latency) + **21 visual screenshots** inspected directly. |
| **Source-Code Audited Only** | **21 authenticated pages** (`6` Customer, `10` Provider, `5` Admin) + `2` redirect routes + `1` disabled route (`/design-system`) + all shared layouts, UI primitives, forms, modals, and CSS tokens. | Direct file-by-file inspection of `src/app/`, `src/components/`, `src/features/`, and `src/styles/globals.css`, plus static responsive pattern scanning across all `.tsx` files. **Why not visually tested:** No customer/provider/admin test credentials exist in `.env.local`; authenticated pages were never falsely claimed as visually rendered. |

---

## 1. Executive Summary

Dalilak has a strong engineering foundation: across all **13 live-tested public/auth/404 routes × 5 viewports** (`65+` rendered viewport checks), the production build achieved **`0px` horizontal document overflow**, **`0` runtime JavaScript page errors**, **`0` broken images**, authentic **Arabic RTL / English LTR** directionality, self-hosted **Cairo** variable typography, and a cohesive **Petrol Blue & Silver** palette (`#102A36`, `#17485A`, `#34798A`, `#C5D4D9`, `#F4F7F8`) across Light and Dark modes. Recent geometric additions—particularly the mobile `HoneycombCategoryGrid` on `/categories`, the 2-column hexagonal subcategory cards on `/categories/[slug]`, and the connected `HowItWorks` step journey—prove that Dalilak's visual identity shines when intentionally crafted for narrow screens.

However, **the audit confirms the core hypothesis: Dalilak is structurally desktop-first with mobile retrofitted afterward.** Five systemic patterns dominate the smartphone experience:

1. **Systemic Touch-Target & iOS Input Ergonomics Failures (Platform-Wide):** Every core interactive UI primitive defaults below the `44×44px` mobile minimum (`Button` `sm = 36px`, `default = 40px`, `icon = 40px`; `Input` `h-10 = 40px`; `SelectTrigger` `h-10 = 40px`), and **33 component files** shrink controls even further (`28–32px`). Live DOM measurements confirm **72.9% to 97.3%** of interactive controls on mobile pages fall below `44px`, including **11/11 (100%)** controls inside the Mobile Navigation Drawer and **`8×8px`** carousel dots on the Homepage. Furthermore, **`100%` of text `<input>` fields** compute to `12px` or `14px` (`< 16px`), triggering involuntary **iOS Safari auto-zoom** on every form and search box across the platform.
2. **Broken Small-Mobile Auth Header & P0 Provider Onboarding Dead-End:** On `320×640` phones, the `AuthShell` top bar crushes the Dalilak Brand Logo link to **`7px` wide**, causing `"العودة للتصفح"` and the brand logo to **physically overlap and collide** (visually verified in `t070_login_small-mobile-320.png`). Meanwhile, in the authenticated Provider Onboarding flow, `src/app/[locale]/(provider)/workspace/page.tsx:63-68` still redirects **any** user with `hasProviderProfile === true` (including unpublished drafts after Step 1!) to `/provider/dashboard`, severing the 5-step onboarding wizard.
3. **Excessive Mobile Vertical Scroll Depth & Desktop-First Card Stacking:** On `375×812` phones, the Homepage stretches to **`5,737px` (`7.1` screens; `9.3` screens on `320px`)**, with `FeaturedProviders` alone consuming **`2,296px` (`2.8` screens — 40% of the page!)** by stacking 6 tall rectangular cards vertically. `/ar/services` spans **`5,675px` (`7.0` screens)**, `/ar/services/[id]` spans **`4,462px` (`5.5` screens)**, and `/ar/providers/[slug]` spans **`4,171px` (`5.1` screens)**. Across **39 files**, KPI/stat and metadata grids use `sm:grid-cols-2` without a mobile `grid-cols-2`, collapsing dashboards and profiles into tedious 1-column stacks. Default `Card` padding (`p-6` = `24px`) is unadjusted on mobile across **27 files**, consuming **25% of horizontal width** on `320px` screens.
4. **Navigation Friction & Missing Mobile Thumb-Zone Architecture:** Public mobile headers (`< 640px`) hide **both** Sign In / Sign Up CTAs and the Language Switcher inside the hamburger menu, while tapping the hamburger menu incurs a **`926ms` (~1s) first-tap freeze** while lazy-loading `MobileNavigationDrawer`. Neither the Public marketplace nor Customer/Provider dashboards have a persistent **mobile bottom navigation bar**, forcing authenticated users into a top-corner drawer containing up to **17 stacked `36px` links**.
5. **Monolithic Client Components, Semantic Status Color Collision & Visual Inconsistencies:** Fifteen Client Components exceed `740–2,508` lines (`provider-onboarding-journey.tsx` = `2,508`, `header-search-panel.tsx` = `1,998`, `request-payment-panel.tsx` = `1,922`), GSAP (`~137 KB`) still initializes scrubbed scroll animations on mobile alongside `motion/react` and a 60fps `rAF` showcase carousel, **`299` sub-12px text classes** span `79` files, **13 raw `<select>` elements** clash with Radix `<Select>`, and `globals.css` maps `--success`, `--warning`, `--error`/`--destructive`, and `--info` to **nearly indistinguishable monochrome Petrol Blue shades** (`#17485A`, `#29434D`, `#102A36`, `#34798A`), weakening error/alert scannability on mobile screens.

### Summary of Identified Issues by Priority

| Priority | Count | Definition |
| :--- | :---: | :--- |
| **P0 — Critical (Launch Blockers)** | **6** | Visual collisions (`320px` AuthShell logo overlap), broken core journeys (draft provider redirect), iOS auto-zoom on all inputs, `44px` touch-target deficit across core primitives, `926ms` mobile nav first-tap freeze, unscrollable/clipped mobile `Dialog` primitive. |
| **P1 — Major (High Mobile UX Impact)** | **14** | Missing mobile bottom nav, hidden `<640px` header auth/language CTAs, 1-col KPI/card scroll bloat (`5,737px` homepage, `2,296px` providers section), buried mobile request actions on `/requests/[id]`, missing sticky mobile CTA bar on `/services/[id]`, `p-6` desktop card padding on mobile, semantic monochrome status color collision, centered filter modal instead of bottom sheet (`عرض 0 نتيجة`), clipped horizontal strips without fade masks, uncollapsed English fields in mobile forms, raw `<select>` inconsistency, `platform-settings-panel` table missing mobile view, `404` page lacking header/footer chrome, mixed AR/EN showcase copy on `/en`. |
| **P2 — Moderate (Consistency & Performance)** | **12** | Monolithic client components (`740–2,508` lines), GSAP + `rAF` physics overhead on mobile, `299` sub-12px text classes, missing semantic `<h1>` on Auth pages, double BrandLogo on Auth pages, header icon shape mismatch (circle vs rounded-square), duplicate `LanguageSwitcher` & dual pagination libraries, `DashboardHeader` eager imports & `CustomerLayout`/`ProviderLayout` duplication, Service Detail fallback artwork mismatch, `HeaderSearchPanel` non-autofocus & 10-box skeleton flash, tablet `768px` unused header whitespace, raw `#1` sort-order badge & provider-biased CTA on Category Detail. |
| **P3 — Polish & Optional Enhancements** | **6** | Geometric refinements (hex icon medallions inside honeycomb tiles, hex avatars on Provider Profile), collapsible category breakdowns on `/categories`, mobile-optimized empty `/search` discovery hub, footer 2-column mobile grid & removal of debug `RTL/LTR` badges, subtle haptic-style active press states & bottom-sheet drag handles. |
| **Total Distinct Issues Catalogued** | **38** | Fully mapped to `24` sequenced implementation tasks across all 7 roadmap categories in Section 13. |

---

## 2. Overall Mobile-First Design Assessment

### Current Maturity Verdict: **Desktop-First with Selective Mobile Patches (Grade: C+ / 6.2 out of 10 for Mobile; B+ / 8.3 out of 10 for Desktop)**

| Evaluation Dimension | Mobile (`320–430px`) | Tablet (`768px`) | Desktop (`1440px`) | Assessment Summary |
| :--- | :---: | :---: | :---: | :--- |
| **Horizontal Stability (No Overflow)** | Strong (`0px`) | Strong (`0px`) | Strong (`0px`) | Zero horizontal document overflow on all 13 tested routes. However, `320px` AuthShell collides visually *within* the viewport without triggering `scrollWidth > innerWidth`. |
| **Thumb-Zone Ergonomics & Navigation** | Weak | Fair | Strong | Top-corner hamburger + `926ms` open lag + zero bottom navigation bar + hidden guest CTAs `<640px`. Desktop header is balanced and effortless. |
| **Touch Target Compliance (`>=44px`)** | Critical Fail | Weak | N/A (Pointer) | `72.9%–97.3%` of mobile interactive controls are `<44px` (`36px` header icons, `36px` drawer links, `32px` CTAs, `8×8px` carousel dots). |
| **Vertical Space Efficiency** | Weak | Good | Strong | `5.1x–9.7x` screen heights on core mobile pages due to 1-column tall cards, `p-6` desktop card padding, and uncollapsed vertical metadata/stat stacks. |
| **Form & Keyboard Usability** | Weak | Fair | Good | Every `<input>` computes to `12–14px` (iOS Safari zoom trigger), `Dialog` lacks default scroll overflow when mobile keyboard opens, 13 raw `<select>` tags, uncollapsed optional English fields. |
| **Visual & Geometric Cohesion** | Fair | Good | Strong | Brand palette & Cairo font are strong, and `HoneycombCategoryGrid` / `CategoryDetailView` excel on mobile, but circles, squares, and hexagons mix inconsistently across Hero, Showcase, Services, and Profiles, and semantic status hues lack visual distinction. |
| **Mobile Runtime Performance** | Fair | Good | Good | Fast SSR first paint (`0` broken images, self-hosted woff2 Cairo), but heavy client hydration bundles (`1,998–2,508`-line components) and GSAP + 60fps `rAF` carousel run on mobile CPUs unnecessarily. |

### Why It Feels Desktop-First
Compare the live captures of `home-ar` at `1440×900` (`t070_home-ar_desktop-1440.png`) vs `375×812` (`t070_home-ar_std-mobile-375.png`) and `320×640` (`t070_home-ar_small-mobile-320.png`):
- On **Desktop (`1440px`)**, the floating pill navbar holds Brand + 4 Nav Links + Search + Language + Theme + Login + Register comfortably in a single `76px` bar; the Hero's two buttons sit side-by-side; all 3 trust pillars sit in one centered row; cards arrange in balanced 3-column grids; and `ServiceDetail` / `RequestDetails` display sticky sidebars alongside content.
- On **Mobile (`320–430px`)**, those exact desktop structures are simply collapsed vertically: the navbar drops 6 of its 10 items into a delayed drawer; `FeaturedProviders` stacks 6 full-size cards into `2,296px`; `RequestDetails` drops `RequestActions` and `RequestStatusTimeline` underneath 1,922 lines of payment UI; `ProviderProfile` stacks 4 metadata tiles vertically; `Card` retains `p-6` (`24px`) desktop margins; and `SearchFilterDrawer` opens a floating centered desktop dialog instead of a bottom sheet.

---

## 3. Complete Page Inventory

The codebase (`src/app/`) contains **37 `page.tsx` route files** representing **33 distinct rendered UI pages**, **2 redirect routes**, **1 intentionally disabled route**, and **1 catch-all 404 page**.

> [!IMPORTANT]
> **Explicit Inventory Fact-Check (Absent & Unimplemented Features):**  
> - **About Us page (`/about`) DOES NOT EXIST** anywhere in `src/app/`.  
> - **Favorites / Saved items page DOES NOT EXIST** (`src/features/favorites/` contains only `.gitkeep`).  
> - **Dedicated Notifications page (`/notifications`) DOES NOT EXIST** — notifications are rendered exclusively inside the header `NotificationDropdown` popover.  
> - **`src/features/locations` & `src/features/moderation`** are empty `.gitkeep` directories.  
> - **Four Admin Sidebar Modules** (`/admin/providers`, `/admin/services`, `/admin/requests`, `/admin/reviews`) are `isComingSoon: true` disabled placeholders, not live routes.

### A. Public Pages (`10` route files: `8` live pages + `1` disabled + `1` catch-all 404)

| # | Route | Source File | Verification Status | Primary Audience |
| :-: | :--- | :--- | :--- | :--- |
| 1 | `/{locale}` | `src/app/[locale]/page.tsx` | **Visually + DOM Tested** (5 viewports, AR Light/Dark + EN LTR) | Guests, Customers, Providers |
| 2 | `/{locale}/services` | `src/app/[locale]/(public)/services/page.tsx` | **Visually + DOM Tested** (5 viewports) | Guests, Customers |
| 3 | `/{locale}/services/[id]` | `src/app/[locale]/(public)/services/[id]/page.tsx` | **Visually + DOM Tested** (5 viewports; real UUID) | Guests, Customers, Owner Preview |
| 4 | `/{locale}/providers` | `src/app/[locale]/(public)/providers/page.tsx` | **Visually + DOM Tested** (5 viewports) | Guests, Customers |
| 5 | `/{locale}/providers/[slug]` | `src/app/[locale]/(public)/providers/[slug]/page.tsx` | **Visually + DOM Tested** (5 viewports; real slug) | Guests, Customers, Owner Preview |
| 6 | `/{locale}/categories` | `src/app/[locale]/(public)/categories/page.tsx` | **Visually + DOM Tested** (5 viewports) | Guests, Customers |
| 7 | `/{locale}/categories/[slug]` | `src/app/[locale]/(public)/categories/[slug]/page.tsx` | **Visually + DOM Tested** (5 viewports; real slug) | Guests, Customers |
| 8 | `/{locale}/search` | `src/app/[locale]/(public)/search/page.tsx` | **Visually + DOM Tested** (5 viewports + Filter Drawer) | Guests, Customers |
| 9 | `/{locale}/design-system` | `src/app/[locale]/(public)/design-system/page.tsx` | Source-Code Audited (calls `notFound()`) | Disabled internal route |
| 10 | `/{locale}/[...rest]` (404) | `src/app/[locale]/[...rest]/page.tsx` + `not-found.tsx` | **Visually + DOM Tested** (5 viewports) | All users |

### B. Authentication Pages (`4` route files — ALL Visually + DOM Tested)

| # | Route | Source File | Verification Status | Primary Audience |
| :-: | :--- | :--- | :--- | :--- |
| 11 | `/{locale}/login` | `src/app/[locale]/(auth)/login/page.tsx` | **Visually + DOM Tested** (5 viewports) | Unauthenticated users |
| 12 | `/{locale}/register` | `src/app/[locale]/(auth)/register/page.tsx` | **Visually + DOM Tested** (5 viewports) | New users |
| 13 | `/{locale}/forgot-password` | `src/app/[locale]/(auth)/forgot-password/page.tsx` | **Visually + DOM Tested** (5 viewports) | Locked-out users |
| 14 | `/{locale}/reset-password` | `src/app/[locale]/(auth)/reset-password/page.tsx` | **Visually + DOM Tested** (5 viewports) | Password-reset users |

### C. Customer Workspace Pages (`7` route files: `6` live pages + `1` redirect)

| # | Route | Source File | Verification Status | Primary Audience |
| :-: | :--- | :--- | :--- | :--- |
| 15 | `/{locale}/account` | `src/app/[locale]/(customer)/account/page.tsx` | Source-Code Audited (redirects → `/customer/dashboard`) | Authenticated users |
| 16 | `/{locale}/customer/dashboard` | `src/app/[locale]/customer/dashboard/page.tsx` | Source-Code Audited Only | Authenticated Customers |
| 17 | `/{locale}/customer/requests` | `src/app/[locale]/customer/requests/page.tsx` | Source-Code Audited Only | Authenticated Customers |
| 18 | `/{locale}/customer/requests/new` | `src/app/[locale]/customer/requests/new/page.tsx` | Source-Code Audited Only | Authenticated Customers |
| 19 | `/{locale}/customer/requests/[id]` | `src/app/[locale]/customer/requests/[id]/page.tsx` | Source-Code Audited Only | Authenticated Customers |
| 20 | `/{locale}/profile` | `src/app/[locale]/(customer)/profile/page.tsx` | Source-Code Audited Only | Authenticated Users |
| 21 | `/{locale}/profile/edit` | `src/app/[locale]/(customer)/profile/edit/page.tsx` | Source-Code Audited Only | Authenticated Users |

### D. Provider Workspace Pages (`10` route files — ALL Source-Code Audited Only)

| # | Route | Source File | Verification Status | Primary Audience |
| :-: | :--- | :--- | :--- | :--- |
| 22 | `/{locale}/workspace` | `src/app/[locale]/(provider)/workspace/page.tsx` | Source-Code Audited Only | Prospective / Draft Providers |
| 23 | `/{locale}/workspace/profile` | `src/app/[locale]/(provider)/workspace/profile/page.tsx` | Source-Code Audited Only | Providers (Onboarding & Profile Edit) |
| 24 | `/{locale}/provider/dashboard` | `src/app/[locale]/provider/dashboard/page.tsx` | Source-Code Audited Only | Providers |
| 25 | `/{locale}/provider/services` | `src/app/[locale]/(provider)/provider/services/page.tsx` | Source-Code Audited Only | Providers |
| 26 | `/{locale}/provider/services/new` | `src/app/[locale]/(provider)/provider/services/new/page.tsx` | Source-Code Audited Only | Providers |
| 27 | `/{locale}/provider/services/[id]/edit` | `src/app/[locale]/(provider)/provider/services/[id]/edit/page.tsx` | Source-Code Audited Only | Providers |
| 28 | `/{locale}/provider/portfolio` | `src/app/[locale]/provider/portfolio/page.tsx` | Source-Code Audited Only | Providers |
| 29 | `/{locale}/provider/requests` | `src/app/[locale]/provider/requests/page.tsx` | Source-Code Audited Only | Providers |
| 30 | `/{locale}/provider/requests/[id]` | `src/app/[locale]/provider/requests/[id]/page.tsx` | Source-Code Audited Only | Providers |
| 31 | `/{locale}/provider/payment-methods` | `src/app/[locale]/provider/payment-methods/page.tsx` | Source-Code Audited Only | Providers |

### E. Admin Console Pages (`6` route files: `5` live pages + `1` redirect — ALL Source-Code Audited Only)

| # | Route | Source File | Verification Status | Primary Audience |
| :-: | :--- | :--- | :--- | :--- |
| 32 | `/{locale}/admin` | `src/app/[locale]/admin/page.tsx` | Source-Code Audited (redirects → `/admin/dashboard`) | Admins |
| 33 | `/{locale}/admin/dashboard` | `src/app/[locale]/admin/dashboard/page.tsx` | Source-Code Audited Only | Admins |
| 34 | `/{locale}/admin/users` | `src/app/[locale]/admin/users/page.tsx` | Source-Code Audited Only | Admins |
| 35 | `/{locale}/admin/users/[id]` | `src/app/[locale]/admin/users/[id]/page.tsx` | Source-Code Audited Only | Admins |
| 36 | `/{locale}/admin/categories` | `src/app/[locale]/admin/categories/page.tsx` | Source-Code Audited Only | Admins |
| 37 | `/{locale}/admin/settings` | `src/app/[locale]/admin/settings/page.tsx` | Source-Code Audited Only | Admins |

---

## 4. Page-by-Page Audit

Every active rendered page across the platform is audited below across all **12 required dimensions**. Pages sharing identical shells or list structures are explicitly evaluated for their own distinct mobile UX risks.

---

### 4.1 Homepage (`/{locale}`) — *Visually + DOM Tested*

1. **Page Name & Route:** Homepage (`/[locale]`, tested `/ar` Light, `/ar` Dark, `/en` Light; `src/app/[locale]/page.tsx`)
2. **User Type:** Guests, Customers, Prospective Providers
3. **Main Purpose:** Communicate Dalilak's value proposition, enable instant discovery of services/categories/specialists, and convert visitors into service requests or provider sign-ups.
4. **Current Layout Structure:** `PublicHeader` floating pill → `HomepageScrollExperience` wrapping 6 vertical bands: `HeroSection` (`476px` on `375px`), `FloatingShowcaseCarousel`, `CategorySection` (`HoneycombCategoryGrid` on mobile, `673px`), `FeaturedProviders` (6 stacked `ProviderCard`s, `2,296px`), `HowItWorks` (4 connected geometric steps, `742px`), `CallToAction` (`336px`) → `PublicFooter`.
5. **Mobile Design Quality:** **Fair-to-Weak.** Total page height reaches **`5,939px` (`9.3` screens on `320px`)** and **`5,737px` (`7.1` screens on `375px`; `6,200px` / `9.7` screens on `/en` `320px`)**. Hero (`476px`), Categories Honeycomb (`673px`), HowItWorks (`742px`), and CTA (`336px`) are well-proportioned, but **`FeaturedProviders` explodes to `2,296px` (`2.8` screens)** by stacking 6 tall full-width cards vertically. No inline search trigger exists in the Hero, forcing mobile visitors to notice the top-left `36×36px` magnifying glass icon.
6. **Desktop Design Quality:** **Strong.** On `1440×900`, the floating header, centered Hero with side-by-side CTAs, 3-pill trust strip, 3-column grids, and 2×2 connected `HowItWorks` S-curve pathway feel well-composed (`4,539px`, `5.0` screens). Minor flaw: inactive side cards in `FloatingShowcaseCarousel` peek awkwardly behind the centered card's footer.
7. **Visual Consistency Issues:**
   - **Mixed AR/EN copy on `/en` Homepage** (`t070_home-en_std-mobile-375.png`): English UI chrome (`Technical Services`, `Available`, `Verified`, `6 yrs exp`) displays alongside raw Arabic provider name (`م. طارق باوزير`), city (`عدن — خور مكسر`), and Arabic skill badges (`تطوير المواقع`, `تطبيقات الجوال`).
   - Header mixes a **circular** Search icon (`rounded-full`) next to a **rounded-square** Theme toggle (`rounded-xl`).
   - `FloatingShowcaseCarousel` places icons inside rounded squares, whereas `ServiceCard` uses `HexIconBadge` and `HoneycombCategoryGrid` puts icons inside circles inside hexagons.
   - **`107` visible sub-12px text nodes** on `375px` (`66` on desktop).
8. **Responsive Issues:**
   - Hero trust pillars strip (`hero-section.tsx:175`) hard-clips `"خدمات حضورية..."` mid-word at the viewport edge on `320px`, `375px`, and `430px` with no scroll-fade mask.
   - Scrolling to `#categories` on `320px` (`t070_home-ar_categories_320.png`) allows the sticky floating header (`68px`) to overlap and clip the top of the section heading (`scroll-mt` deficit).
   - `FloatingShowcaseCarousel` on `430px` (`t070_home-ar_large-mobile-430.png`) leaves a large empty bottom void inside tall fixed-height cards and slices adjacent cards mid-word.
9. **Interaction Problems:**
   - **`44/52` (`84.6%`)** interactive elements on `375px` are `<44px` (`35` outside footer): Header Menu/Search/Theme buttons (`36×36px`), Showcase CTA buttons (`30–32px`), Prev/Next buttons (`32×32px`), and **`8×8px` pagination dots** (`w: 8, h: 8`).
   - Mobile menu button has **`926ms` first-tap lag** (`dynamic()` chunk download).
   - Guest Sign In / Sign Up & Language Switcher are completely hidden on `<640px`.
10. **Performance Concerns:** Runs **3 motion engines/loops simultaneously on mobile**: `motion/react` + lazy-loaded **GSAP + ScrollTrigger (`~137 KB`)** running scrubbed `isCompact` triggers + `FloatingShowcaseCarousel` (`1,279` lines) running a continuous `requestAnimationFrame` physics loop right below Hero.
11. **Recommended Improvements:**
    - Convert `FeaturedProviders` on mobile (`<640px`) into a snap-scrolling compact horizontal carousel (`scroll-snap-x`, `w-[82vw]`, 3–4 visible featured specialists + "View All" hex card) — cutting homepage mobile height by **~1,650px (~2.0 screens)**.
    - Add a compact inline search pill directly in the mobile Hero (triggering `HeaderSearchPanel` or `/search`).
    - Disable GSAP scrubbed ScrollTrigger on `<1024px` (`pointer: coarse`) and replace the `rAF` physics carousel on mobile with lightweight native CSS scroll-snap (`snap-x snap-mandatory`).
    - Add RTL/LTR-aware horizontal fade masks to the trust pillar strip, raise carousel dots to `44×44px` hit areas (visually `8–10px` dot inside `p-4` tap target), and add `scroll-mt-24` to all homepage sections.
12. **Priority Level:** **P1** (P0 for touch targets & `926ms` drawer latency).

---

### 4.2 Services Directory (`/{locale}/services`) — *Visually + DOM Tested*

1. **Page Name & Route:** Services Directory (`/[locale]/services`; `src/app/[locale]/(public)/services/page.tsx`, `PublicServicesDirectory`)
2. **User Type:** Guests, Customers, Providers
3. **Main Purpose:** Browse, search, and filter all published marketplace services by query, category, and subcategory.
4. **Current Layout Structure:** Page header + `+ Add New Service` CTA → `SearchBar` (Input + Submit + Category Dropdown) → Active filter chips → 1-col mobile / 2-col `sm` / 3-col `lg` grid of `ServiceCard`s → `PaginationNav`.
5. **Mobile Design Quality:** **Weak-to-Fair.** Total height hits **`5,695px` (`8.9` screens on `320px`)** and **`5,675px` (`7.0` screens on `375px`)**. Each `ServiceCard` consumes ~`420px` vertically on mobile (cover + title + description + avatar + city + price footer), letting users view barely 1 card per screen. The `+ إضافة خدمة جديدة` button sits awkwardly as a small `h-8` (`32px`) pill at top even for non-provider guests.
6. **Desktop Design Quality:** **Good.** 3-column grid (`2,943px`, `3.3` screens) with inline search bar and category dropdown scans cleanly.
7. **Visual Consistency Issues:**
   - On cards without uploaded cover photos (`t070_services_std-mobile-375.png`), the category label (`الخدمات التقنية`) is **printed twice** inside the same `128px` cover area (top-start badge AND directly underneath the central hexagon icon).
   - Uses `PaginationNav` (different component & style from `/providers`'s shadcn `Pagination`).
   - **`77–79` sub-12px text nodes** on mobile.
8. **Responsive Issues:**
   - Search input (`h-9.5`, `12px`/`14px` font-size) triggers **iOS Safari auto-zoom** and truncates the Arabic placeholder after 3–4 words because the `بحث` button shares the row.
   - No quick sort or price/delivery filter directly on `/services` (users must discover `/search` for filters).
9. **Interaction Problems:**
   - **`51/70` (`72.9%`)** interactive elements on `375px` are `<44px` (`42` outside footer): `+ إضافة خدمة جديدة` (`32px`), search input (`38px`), `بحث` button (`38px`), category dropdown trigger (`38px`), service title links (`26px`).
   - Category dropdown opens inside `SearchBar` without full-height mobile sheet ergonomics on `320px`.
10. **Performance Concerns:** `CategoryNavigationDropdown` (`987` lines) hydrates on the directory header; `StaggerContainer` animates every card on filter navigation.
11. **Recommended Improvements:**
    - Introduce a **compact horizontal mobile `ServiceListCard`** (`<640px`: `88×88px` cover/hex thumbnail beside title, provider + city, and bold price row) — doubling scannable services per mobile screen and reducing page height by ~45%.
    - Remove duplicate center category label when the top-start badge is present.
    - Raise search input to `16px` (`text-base`) & `h-11` (`44px`), and move "+ Add New Service" out of the primary customer discovery header on mobile (or show only to authenticated providers).
12. **Priority Level:** **P1**.

---

### 4.3 Service Details (`/{locale}/services/[id]`) — *Visually + DOM Tested*

1. **Page Name & Route:** Service Details (`/[locale]/services/[id]`; tested `/ar/services/5d02adae-158e-4011-a62b-6aa90de8ea76`; `PublicServiceDetail`)
2. **User Type:** Guests, Customers, Service Owner (draft/owner preview)
3. **Main Purpose:** Present full service scope, pricing, delivery mode, provider credibility, and drive conversion to **Request Service** or direct contact.
4. **Current Layout Structure:** Breadcrumb + redundant `← جميع الخدمات` back link → `lg:grid-cols-3` (`2 cols` main card with Cover, Title, `lg:hidden` inline mobile price/request card, Description, 4-tile Specs grid; `1 col` sticky desktop sidebar containing Price & Request + Direct Contact Card, Provider Summary Card, Trust Guarantee Card) → Related Services grid.
5. **Mobile Design Quality:** **Fair.** Positive: an inline `lg:hidden` mobile quick-action price + `طلب هذه الخدمة` card **does** appear above the fold (`t070_service-detail_std-mobile-375.png`). However, total height reaches **`4,545px` (`7.1` screens on `320px`)** / **`4,462px` (`5.5` screens on `375px`)**, there is **no persistent sticky bottom CTA bar** once the user scrolls into specs/provider/related services, and **Direct Contact (Phone/WhatsApp) & Provider Summary** remain buried below the entire main card (`~2,200px` down).
6. **Desktop Design Quality:** **Strong.** Sticky right/left sidebar (`2,240px`, `2.5` screens) keeps pricing, Request CTA, WhatsApp/Call, and Provider Profile continuously visible.
7. **Visual Consistency Issues:**
   - Fallback cover placeholder uses a **plain square grid + rounded-square icon (`<>`)**, clashing directly with the **honeycomb + hexagonal icon medallion** shown on the `ServiceCard` the user just tapped!
   - Breadcrumb (`الرئيسية > دليل الخدمات > الخدمات التقنية > ...`) wraps to 2 lines AND duplicates the `← جميع الخدمات` back button right underneath it (~110px wasted before cover).
8. **Responsive Issues:**
   - Long localized pricing units (`YER 10,000 / لكل خدمة على حسب`) wrap awkwardly beside the compact pill CTA button inside the mobile summary box (`t070_service-detail_std-mobile-375.png`).
   - Specifications grid (`grid-cols-1 sm:grid-cols-2`) stacks 4 metadata boxes (`Category`, `Location/Delivery`, `Pricing Model`, `Dates`) vertically on mobile instead of a compact `2×2` grid.
   - `CardHeader`/`CardContent` retain `p-6` (`24px`) desktop padding, squeezing inner content on `320px`.
9. **Interaction Problems:**
   - **`28/36` (`77.8%`)** interactive elements on `375px` are `<44px` (`19` outside footer).
   - Once scrolled past the top banner, users reading the description or provider bio must scroll all the way down to the sidebar copy (or back up) to request the service.
10. **Performance Concerns:** `PublicServiceDetail` (`804` lines) is a single Client Component; positive: `MediaLightbox` is already lazily loaded via `dynamic()`.
11. **Recommended Improvements:**
    - Add a **sticky mobile bottom conversion bar** (`fixed bottom-0 inset-x-0 lg:hidden`, safe-area padded) showing **Price + Primary `طلب هذه الخدمة` (`44px+`) + Quick WhatsApp/Call icon** (when public contact is enabled), eliminating duplicate sidebar-scroll friction.
    - Replace the duplicate mobile breadcrumb + back-link stack with a single 1-line compact back bar (`← دليل الخدمات` + Share icon).
    - Unify the fallback cover artwork with `ServiceCard`'s honeycomb + `HexIconBadge` and switch the 4 Specs tiles to `grid-cols-2` on mobile.
12. **Priority Level:** **P1**.

---

### 4.4 Providers Directory (`/{locale}/providers`) — *Visually + DOM Tested*

1. **Page Name & Route:** Providers Directory (`/[locale]/providers`; `PublicProvidersDirectory`)
2. **User Type:** Guests, Customers
3. **Main Purpose:** Discover and search verified local specialists across Yemen.
4. **Current Layout Structure:** Page header + `تفعيل وضع مقدم الخدمة` CTA (`h-8`) → `SearchBar` + hardcoded 4 suggestion chips → Result count bar → 1-col mobile / 2-col `sm` / 3-col `lg` grid of `ProviderCard`s → shadcn `Pagination`.
5. **Mobile Design Quality:** **Weak.** Reaches **`3,771px` (`5.9` screens on `320px`)** / **`3,559px` (`4.4` screens on `375px`)** for only 7 providers! Each `ProviderCard` (`t070_providers_std-mobile-375.png`) is ~`360px` tall with `p-6` padding, a nested boxed `"نبذة عن الخبرة"` callout, vertical badge rows, and footer bar—turning a 7-person list into 4.5 screens of scrolling.
6. **Desktop Design Quality:** **Good.** 3-column grid (`2,140px`, `2.4` screens) balances cards cleanly.
7. **Visual Consistency Issues:**
   - Uses shadcn `<Pagination>` instead of shared `<PaginationNav>` used by `/services` and `/search`.
   - Hardcoded 4 suggestion chips in `public-providers-directory.tsx:93-121` instead of DB-driven top categories.
   - **`88` sub-12px text nodes** on mobile (highest text density of tiny metadata on any directory).
8. **Responsive Issues:**
   - Suggestion strip hard-clips `"تطو"` mid-word on the left edge (`t070_providers_std-mobile-375.png`).
   - Search input (`<16px`) triggers iOS auto-zoom.
9. **Interaction Problems:**
   - **`36/37` (`97.3%`)** of interactive controls on `375px` are `<44px`! Nearly every button, chip, input, and card link fails mobile tap ergonomics (`تفعيل وضع مقدم الخدمة` is `32px`, `عرض الملف العام` is ~`32px`).
   - No city/category/availability filter drawer directly on `/providers` (unlike `/search`).
10. **Performance Concerns:** Moderate; renders client `StaggerContainer` + `CardHoverSurface` pointer-tracking listeners on mobile touch cards (unnecessary on coarse pointers).
11. **Recommended Improvements:**
    - Redesign mobile `ProviderCard` into a **compact `160–190px` horizontal-top summary card** (HexAvatar + Name/Verified + Specialization + City/Rating inline + 2 skills + full-card tap target), cutting directory scroll height by ~45%.
    - Standardize on `PaginationNav` and add a quick filter chip row (City / Available Now / Verified).
12. **Priority Level:** **P1**.

---

### 4.5 Provider Public Profile (`/{locale}/providers/[slug]`) — *Visually + DOM Tested*

1. **Page Name & Route:** Provider Public Profile (`/[locale]/providers/[slug]`; tested `/ar/providers/engineer-44aaea`; `PublicProviderProfile`)
2. **User Type:** Guests, Customers, Provider (Owner Preview)
3. **Main Purpose:** Evaluate a specialist's identity, credentials, portfolio, published services, and reviews before requesting a service or contacting them.
4. **Current Layout Structure:** Top bar (Back link + Category pill + Share button) → Hero Profile Card (Cover banner + circular `size-24` Avatar + Name/Badges/Headline + `طلب خدمة` CTA + 4 Metadata boxes) → `lg:grid-cols-3` (`2 cols`: 5 section filter tabs + Bio + Services + Portfolio + Credentials + Reviews; `1 col`: Contact Card + Quick Stats).
5. **Mobile Design Quality:** **Weak-to-Fair.** Total height hits **`4,386px` (`6.9` screens on `320px`)** / **`4,171px` (`5.1` screens on `375px`)**. The top back/category/share stack + cover banner + giant circular avatar + non-full-width `طلب خدمة` CTA + **4 vertically stacked full-width metadata boxes** (`grid-cols-1 sm:grid-cols-2`) consume nearly **2 full screens** before the user reaches the Overview/Services tabs!
6. **Desktop Design Quality:** **Strong.** (`2,301px`, `2.6` screens) — hero card and sticky contact sidebar align well.
7. **Visual Consistency Issues:**
   - Uses a **circular `Avatar`** (`size-24`) over a **square-grid cover banner**, completely contradicting the **Hexagonal Avatar (`HexAvatarFrame`)** used for the exact same provider on `/providers`!
   - Non-verified providers display a muted `"غير موثّق بعد"` badge prominently beside their name, visually cluttering the top title line alongside `"متاح لاستقبال الطلبات"` and Rating badge.
8. **Responsive Issues:**
   - `طلب خدمة` button (`public-provider-profile.tsx:418-430`) is NOT full-width on mobile (`shrink-0`), sitting awkwardly off to the start edge.
   - 4 metadata boxes (`الموقع`, `طريقة تقديم الخدمة`, `الخبرة`, `عضو منذ`) stack as 4 tall `1-col` rectangles on phones instead of a compact `2×2` grid.
   - `role="tablist"` (`flex-wrap`) wraps 5 tabs across 2 uneven rows on `320–375px` instead of a clean single-row horizontal scrollable tab strip with active underline/pill.
   - Contact sidebar card (`ProviderContactActions`) is pushed to the very bottom on mobile (`~3,500px` down!).
9. **Interaction Problems:**
   - **`25/27` (`92.6%`)** interactive targets on `375px` are `<44px` (`16` outside footer).
   - No sticky mobile action bar (`طلب خدمة` + `واتساب/اتصال`), forcing users scrolling through Services or Portfolio to hunt for contact/request CTAs.
10. **Performance Concerns:** `PublicProviderProfile` is **`1,114` lines** in a single Client Component importing Motion `layoutId`, gallery, and contact logic eagerly.
11. **Recommended Improvements:**
    - Compact the mobile hero: `h-24` honeycomb cover + `HexAvatarFrame` (`size-18`) + full-width `طلب خدمة` + direct WhatsApp/Call button pair + **`grid-cols-2` compact 4-tile metadata bar**.
    - Convert the 5 profile tabs to a sticky single-row horizontally scrollable tab bar (`min-h-11`), and split `PublicProviderProfile` into modular sub-components.
12. **Priority Level:** **P1**.

---

### 4.6 Categories Directory (`/{locale}/categories`) — *Visually + DOM Tested*

1. **Page Name & Route:** Categories Directory (`/[locale]/categories`; `CategoriesDirectory`)
2. **User Type:** Guests, Customers
3. **Main Purpose:** Explore all primary categories and their nested subcategories.
4. **Current Layout Structure:** Page header → Search card (`Input` only on mobile; desktop also shows category filter pills) → Mobile `HoneycombCategoryGrid` (`sm:hidden`) → Below it: **all categories expanded** with full `SubcategoryList` sections stacked vertically.
5. **Mobile Design Quality:** **Fair-to-Good (Visual) / Weak (Scroll Length).** The `HoneycombCategoryGrid` (`t070_categories_std-mobile-375.png`) is visually distinctive and fits `320px`, `375px`, and `430px` cleanly with `0px` overflow. However, total height reaches **`3,830px` (`6.0` screens on `320px`)** / **`3,766px` (`4.6` screens on `375px`)** because default `"all"` renders every category's complete subcategory list stacked below the honeycomb!
6. **Desktop Design Quality:** **Good.** Bento grid (`sm:grid-cols-2 lg:grid-cols-12`) + structured sections (`3,010px`, `3.3` screens).
7. **Visual Consistency Issues:**
   - Honeycomb tiles place **circular** icon containers inside **hexagonal** cards; `55` sub-12px text nodes on mobile.
8. **Responsive Issues:**
   - Tapping a hexagon in `HoneycombCategoryGrid` updates `selectedSlug` below the fold with **no auto-scroll** to the filtered subcategories, making mobile users think the tap did nothing!
   - Search input computes `<16px` (`text-xs sm:text-sm`, i.e., `12px` on mobile!!), causing aggressive iOS Safari zoom.
9. **Interaction Problems:**
   - **`20/48` (`41.7%`)** targets `<44px` (better than other pages thanks to large hexagon tiles, though search input `h-9 = 36px` and subcategory links fail `44px`).
10. **Performance Concerns:** Light client filtering; `StaggerContainer` animates large lists on filter toggle.
11. **Recommended Improvements:**
    - When a user taps a mobile honeycomb category tile, smoothly scroll to the filtered subcategory panel (or open a slide-in subcategory sheet/accordion) rather than silently filtering below the fold.
    - Collapse `"all"` subcategories into expandable accordions on mobile (`<640px`), cutting mobile height from `3,766px` to ~`1,300px`.
    - Upgrade search input to `16px` (`h-11`).
12. **Priority Level:** **P2**.

---

### 4.7 Category Detail (`/{locale}/categories/[slug]`) — *Visually + DOM Tested*

1. **Page Name & Route:** Category Detail (`/[locale]/categories/[slug]`; tested `/ar/categories/educational-services`; `CategoryDetailView`)
2. **User Type:** Guests, Customers
3. **Main Purpose:** Browse subcategories, services, and providers within a specific discipline.
4. **Current Layout Structure:** Back link → Horizontal category switcher pills → Hero Category Card (Hex icon + `تصنيف #1` + count badge + description + Provider Join CTA) → **2-column Subcategories Grid** (`01..04` with `HexIconBadge` + `HexNumberStamp`) → Providers in this category.
5. **Mobile Design Quality:** **Good (Best Mobile Page Currently Live!).** Total height is **`1,743px` (`2.7` screens on `320px`)** / **`1,687px` (`2.1` screens on `375px`)**! The 2-column geometric subcategory grid (`t070_category-detail_std-mobile-375.png`) is compact, scannable, and exemplifies what mobile-first Dalilak should feel like.
6. **Desktop Design Quality:** **Strong.** (`1,327px`, `1.5` screens).
7. **Visual Consistency Issues:**
   - Displays raw internal sort-order badge `تصنيف #1` in the hero card—looks like database metadata rather than consumer copy.
   - Hero primary CTA is `"انضم كمقدم خدمة في هذا التصنيف"` (provider recruitment) instead of customer-focused `"استعرض خدمات هذا التصنيف"`.
   - `h1` shrinks to `18px` on mobile (`text-lg`), barely larger than body text (`16px`).
8. **Responsive Issues:**
   - Top horizontal category switcher (`t070_category-detail_std-mobile-375.png`) hard-clips `"الخدمات"` at the left edge with no fade hint; pill height is `32px`.
9. **Interaction Problems:**
   - **`23/28` (`82.1%`)** interactive elements are `<44px` (`14` outside footer — mainly `32px` category switcher pills and back link).
10. **Performance Concerns:** Minimal; clean SSR-fed view.
11. **Recommended Improvements:**
    - Raise `h1` to `22px` (`text-[1.375rem]`), increase category switcher pill height to `40–44px` with horizontal fade masks, remove raw `#1` sortOrder badge, and make primary CTA customer-facing (`استعرض الخدمات`) with provider join as a subtle secondary link.
12. **Priority Level:** **P2**.

---

### 4.8 Unified Search (`/{locale}/search`) — *Visually + DOM Tested*

1. **Page Name & Route:** Unified Marketplace Search (`/[locale]/search`; `UnifiedSearchView` + `SearchBar` + `SearchFilterDrawer`)
2. **User Type:** Guests, Customers
3. **Main Purpose:** Cross-entity search & multi-facet filtering (Category, Subcategory, City, Area, Delivery Type, Price, Experience, Rating) across both Services and Providers.
4. **Current Layout Structure:** Header badge + Title + Subtitle → `SearchBar` (Input + Submit + Category Dropdown + Mobile `الفلاتر` button) → Popular chips strip → On desktop: persistent left/right `SearchFilterPanel` sidebar + Results; On mobile: empty dashed `"ابدأ البحث..."` prompt box (`~380px`) → 1-col Category cards below.
5. **Mobile Design Quality:** **Weak.** On initial visit (`t070_search_small-mobile-320.png`, `t070_search_std-mobile-375.png`), a **massive empty dashed box** fills the screen above large 1-column category cards (`2,895px` / `4.5` screens on `320px`). Opening the Filter Drawer (`t070_interaction_search_filters_375.png`) displays a **floating centered desktop dialog** (`width: 343px`) whose footer says **`عرض 0 نتيجة`** even before any filter is applied!
6. **Desktop Design Quality:** **Good.** Sticky filter sidebar + tabbed results (`1,912px`, `2.1` screens).
7. **Visual Consistency Issues:** **`52` sub-12px text nodes** on mobile; search input placeholder truncates severely at `320px` (`ابحث باسم الخدمة، م`).
8. **Responsive Issues:**
   - Popular suggestion chips hard-clip mid-word (`تطوير تطبيقات ال`) at `320px` and `375px`.
   - Search input computes `<16px` (triggers iOS Safari auto-zoom).
   - Filter modal floats centered rather than docking as a thumb-friendly bottom sheet.
9. **Interaction Problems:**
   - **`33/34` (`97.1%`)** targets on `375px` are `<44px` (`24` outside footer): Filter button (`h-9 = 36px`), Category trigger (`38px`), Search input (`38px`), suggestion badges (`~24px`).
   - Filter drawer footer displays misleading `عرض 0 نتيجة` on empty query state because no default browse query is active.
10. **Performance Concerns:** `UnifiedSearchView` (`904` lines) + `CategoryNavigationDropdown` (`987` lines) ship heavy client JS on search entry.
11. **Recommended Improvements:**
    - Convert `SearchFilterDrawer` to a true **mobile bottom sheet** (`fixed inset-x-0 bottom-0 rounded-t-2xl max-h-[88dvh]`), fix empty-state button copy (`تطبيق الفلاتر` when no query is active instead of `عرض 0 نتيجة`), and replace the giant empty dashed prompt box on `/search` with immediate 2-column quick-category tiles + trending services!
12. **Priority Level:** **P1**.

---

### 4.9 Authentication Pages (`/{locale}/login`, `/register`, `/forgot-password`, `/reset-password`) — *Visually + DOM Tested*

1. **Page Name & Route:** Login (`/[locale]/login`), Register (`/[locale]/register`), Forgot Password (`/[locale]/forgot-password`), Reset Password (`/[locale]/reset-password`); wrapped in `AuthShell` (`src/features/authentication/components/auth-shell.tsx`).
2. **User Type:** Unauthenticated Guests, Returning Users
3. **Main Purpose:** Frictionless account sign-in, unified account registration (+ 4-digit Email OTP verification), and password recovery.
4. **Current Layout Structure:** `AuthShell` header (BrandLogo + `"العودة للتصفح"` + `LanguageSwitcher` + `ThemeToggle`) → **Second centered `BrandLogo`** → Auth `Card` (Title + Subtitle + Form + Primary CTA + `"المتابعة كزائر"` + Footer link) → Unified Account info box.
5. **Mobile Design Quality:** **CRITICAL DEFECT ON `320px` (P0).**
   - **`t070_login_small-mobile-320.png` proves a live visual collision:** on `320×640`, all 4 header items sit uncollapsed in one row, crushing the BrandLogo `<a>` box to **`7px` wide** (`w: 7, h: 32`) so the Dalilak SVG logo and `"العودة للتصفح"` **physically draw on top of each other**! Even on `375px` (`t070_register_std-mobile-375.png`), only ~`6px` separates them.
   - Double `BrandLogo` stacked within `40px` wastes ~`85px` above the fold on every mobile auth screen.
6. **Desktop Design Quality:** **Good.** Centered single-column `max-w-md` card fits cleanly within 1 screen (`900–1,096px`).
7. **Visual Consistency Issues:**
   - **Missing semantic `<h1>` on ALL 4 Auth pages** (`h1=none` in DOM audit — `CardTitle` renders a non-`<h1>` heading, breaking accessibility landmarks and heading scale).
   - `AuthShell` imports duplicate `src/components/shared/language-switcher.tsx` instead of `src/components/navigation/language-switcher.tsx`, and omits `SkipToContentLink`.
   - `RegisterForm` repeats password complexity instructions verbatim in both placeholder and helper text (`t070_register_std-mobile-375.png`).
8. **Responsive Issues:**
   - **Every auth `<input>` (`2` on Login, `4` on Register, `1` on Forgot, `2` on Reset) computes to `14px` (`<16px`)**, guaranteeing iOS Safari auto-zoom on focus!
   - `Card` uses `p-6` (`24px`) desktop padding, squeezing `320px` form inputs to `238px` width.
9. **Interaction Problems:**
   - **91.7%–92.9% of interactive controls** on Login (`11/12`) & Register (`13/14`) are `<44px`: inputs (`40px`), submit buttons (`40px`), `"هل نسيت كلمة المرور؟"` (`16px` tall!), `"إنشاء حساب جديد"` (`20px` tall!).
   - `RegisterForm` requires `"Confirm Password"` on mobile despite `PasswordInput` having an explicit show/hide eye toggle (unnecessary mobile typing friction).
   - `EmailOtpVerification` uses 4 single-digit inputs (`text-lg`), which is good, though auto-submit & `autocomplete="one-time-code"` mobile SMS/email autofill UX should be verified on every digit slot.
10. **Performance Concerns:** Lightweight (`1.0x–1.7x` scroll depth, zero heavy animations).
11. **Recommended Improvements:**
    - **Immediate P0 fix:** Collapse `AuthShell` header on `<640px` to a clean 3-item bar: compact icon-only Back button (`44×44px`) + compact Brand mark (removing the duplicate second logo above the card!) + Language/Theme controls (`44×44px` icon triggers).
    - Upgrade all auth `Input`s to `text-base` (`16px`) and `h-11` (`44px`), auth buttons to `h-11`/`h-12` (`44–48px`), `"Forgot password"` / `"Create account"` links to `min-h-11` tap rows, and render `<CardTitle>` as `<h1 className="...">`.
12. **Priority Level:** **P0** (Logo collision on `320px` + iOS input zoom + touch targets).

---

### 4.10 Not-Found 404 Page (`/{locale}/[...rest]`) — *Visually + DOM Tested*

1. **Page Name & Route:** Localized 404 Page (`src/app/[locale]/not-found.tsx`, reached via `[...rest]/page.tsx`)
2. **User Type:** All users
3. **Main Purpose:** Recover gracefully from invalid or removed URLs.
4. **Current Layout Structure:** Bare `<Container as="main">` centered vertically (`min-h-[70vh]`) with `"404"` badge, `h1`, description, and 1 `"Back to Home"` button (`40px` tall). **No `PublicHeader`, no `PublicFooter`, no Search CTA.**
5. **Mobile Design Quality:** **Weak.** Renders `hdr=0px` — users lose all brand chrome, navigation, language switching, and search recovery, seeing only a sparse blank page with 1 button.
6. **Desktop Design Quality:** **Weak.** Same bare, unbranded recovery experience.
7. **Visual Consistency Issues:** Does not use Dalilak's geometric `HexIconBadge` (unlike the newly upgraded `RouteErrorBoundary` from T-071!).
8. **Responsive Issues:** Zero overflow (`0px`), fits 1 screen (`640–932px`), but wastes the entire viewport with a dead-end UI.
9. **Interaction Problems:** Single `40px` target (`<44px`), no direct "Search Services" or "Browse Categories" recovery shortcuts.
10. **Performance Concerns:** None (pure SSR).
11. **Recommended Improvements:** Wrap in `PublicHeader` + `PublicFooter` (or compact branded recovery header), align visual design with `RouteErrorBoundary` (`HexIconBadge`), and provide 2–3 recovery actions (`Home`, `Search Services`, `Back`) at `>=44px` height.
12. **Priority Level:** **P1**.

---

### 4.11 Customer Dashboard (`/{locale}/customer/dashboard`) — *Source-Code Audited Only*

1. **Page Name & Route:** Customer Dashboard (`/[locale]/customer/dashboard`; `CustomerLayout` + `CustomerDashboard` + `CustomerStats`; `/account` redirects here)
2. **User Type:** Authenticated Customers (and Dual-Role Users)
3. **Main Purpose:** Track active service requests, see status KPIs, jump to service discovery, or switch to Provider mode.
4. **Current Layout Structure:** `DashboardHeader` + desktop `DashboardSidebar` → Welcome Banner Card → `CustomerStats` (`grid gap-4 sm:grid-cols-2 lg:grid-cols-4` — 4 KPI cards) → Recent Requests list (`RequestCard`s) → Quick Action / Provider Activation Promo Card.
5. **Mobile Design Quality (Source-Code):** **Weak.** On `<640px`, `CustomerStats` collapses to **4 full-width stacked vertical cards** (`p-6` each) below a full Welcome Banner—forcing **~1.5–2 full mobile screens of scrolling** just to reach the user's active service requests!
6. **Desktop Design Quality (Source-Code):** **Good.** Sidebar + 4-col stat strip + request feed uses `1440px` well.
7. **Visual Consistency Issues:** `CustomerLayout` (`src/components/layouts/customer-layout.tsx`) is an almost line-for-line copy-paste of `ProviderLayout`. Stat cards use generic rounded rectangles rather than compact geometric KPI tiles.
8. **Responsive Issues:** `grid gap-4 sm:grid-cols-2 lg:grid-cols-4` omits `grid-cols-2` on phones; `DashboardHeader` squeezes 5 controls (Menu, Logo, Workspace Pill, Notification Bell, User Avatar) into one row on `320px`.
9. **Interaction Problems:** **No mobile bottom navigation bar** — switching between Dashboard, Requests, Search, and Profile requires opening the top-corner hamburger drawer (containing up to 17 `36px` links for dual-role users).
10. **Performance Concerns:** `DashboardHeader` uses `// eslint-disable-next-line no-restricted-imports` to eagerly bundle `NotificationDropdown` & `UserMenu` on initial load (unlike `PublicHeader`'s lazy loading).
11. **Recommended Improvements:**
    - Add a persistent **Customer Mobile Bottom Navigation Bar** (`الرئيسية / لوحتي`, `طلباتي`, `استكشاف`, `حسابي`, `48px+` touch zones).
    - Convert `CustomerStats` to **`grid-cols-2 gap-2.5 lg:grid-cols-4`** compact KPI tiles (`p-3.5`) on mobile, and place **Active Requests** immediately after the compact 2×2 KPI block!
12. **Priority Level:** **P1**.

---

### 4.12 Customer Requests List (`/{locale}/customer/requests`) & Provider Requests List (`/{locale}/provider/requests`) — *Source-Code Audited Only*

1. **Page Name & Route:** Customer Requests (`/[locale]/customer/requests`) & Provider Incoming Requests (`/[locale]/provider/requests`); shared `RequestList` + `RequestCard`.
2. **User Type:** Customers & Providers
3. **Main Purpose:** Filter, scan, and open service requests by lifecycle status (`all`, `pending`, `accepted`, `in_progress`, `completed`, `rejected`, `cancelled`).
4. **Current Layout Structure:** Page header → Horizontally scrollable 7-tab status filter bar (`flex-nowrap overflow-x-auto`) → Vertical stack of `RequestCard`s → `PaginationNav`.
5. **Mobile Design Quality (Source-Code):** **Fair.** Good mobile instinct: `RequestList` (`request-list.tsx:174`) already makes the 7 status filter tabs horizontally scrollable (`flex-nowrap overflow-x-auto`)! However, it lacks scroll-fade affordance, tab pills are `<44px`, and each `RequestCard` uses desktop `p-6` padding with stacked metadata lines.
6. **Desktop Design Quality (Source-Code):** **Good.** Wrapping status tabs + scannable request rows.
7. **Visual Consistency Issues:** Status badges inherit `globals.css`'s monochrome Petrol status palette—making `"Pending"`, `"Accepted"`, `"In Progress"`, `"Rejected"`, and `"Cancelled"` hard to differentiate at a glance on mobile!
8. **Responsive Issues:** Empty state card uses `p-10` (`40px` padding on `320px` phones = wasted vertical height).
9. **Interaction Problems:** Filter tab buttons and card action links fall below `44px`; no quick pull/refresh or instant status count badge on bottom nav.
10. **Performance Concerns:** Uses Motion `layoutId` inside scrollable tab bar; fine for small counts, keep transitions lightweight.
11. **Recommended Improvements:** Add fade mask on status tab bar, raise tab targets to `min-h-10`/`44px`, compact `RequestCard` mobile padding (`p-3.5 sm:p-5`) with stronger visual status differentiation (distinct border-start accent + clear icon per status).
12. **Priority Level:** **P1**.

---

### 4.13 New Service Request (`/{locale}/customer/requests/new`) — *Source-Code Audited Only*

1. **Page Name & Route:** New Service Request (`/[locale]/customer/requests/new`; `RequestForm`)
2. **User Type:** Authenticated Customers
3. **Main Purpose:** Submit a guided 3-stage service request (`1. Details` → `2. Review` → `3. Confirmation`) for a chosen service.
4. **Current Layout Structure:** Service/Provider summary header → 3-stage progress stepper (`grid-cols-3`) → Grouped `Card` (`Delivery Mode` radio cards + smart `Location` input + `Description` textarea with live character counter + optional `Preferred Date` / `Budget`) → Review screen → `RequestConfirmation`.
5. **Mobile Design Quality (Source-Code):** **Good Foundation, Needs Ergonomic Polish.** The 3-stage guided wizard (`Details → Review → Submitted`), auto-hiding delivery picker for single-mode services, and smart optional-location collapse for remote services (`request-form.tsx:415-524`) show thoughtful UX engineering. Weaknesses: outer `Card` uses `p-6` + inner group box adds `p-4` (**double-nested padding** = `56px` lost per side on `320px`!), inputs compute to `14px` (iOS zoom), and stepper labels use `text-[11px]`.
6. **Desktop Design Quality (Source-Code):** **Strong.**
7. **Visual Consistency Issues:** Nested card-inside-card borders add visual box clutter on small screens; stepper uses circular step numbers (`rounded-full`) instead of Dalilak's `HexNumberStamp`.
8. **Responsive Issues:** `grid-cols-3` stepper on `320px` compresses step labels tightly; submit/back buttons at bottom are not pinned/sticky on long forms.
9. **Interaction Problems:** `Input`/`Textarea` (`14px` text, `40px` height) trigger iOS zoom; `"Add optional location"` toggle button lacks `44px` height; `sm:grid-cols-2` radio cards stack tall.
10. **Performance Concerns:** `RequestForm` is `907` lines in one Client Component.
11. **Recommended Improvements:** Remove double-nested card padding on mobile (use flat section dividers inside one `p-4` surface on `<640px`), upgrade inputs to `16px` / `h-11`, add a sticky bottom mobile step CTA bar (`متابعة للمراجعة` / `تأكيد وإرسال الطلب`), and replace circular stepper dots with `HexNumberStamp`.
12. **Priority Level:** **P1**.

---

### 4.14 Request Details & Payment Tracking (`/{locale}/customer/requests/[id]` & `/{locale}/provider/requests/[id]`) — *Source-Code Audited Only*

1. **Page Name & Route:** Customer Request Detail (`/[locale]/customer/requests/[id]`) & Provider Request Detail (`/[locale]/provider/requests/[id]`); shared `RequestDetails` + `RequestPaymentPanel` + `RequestActions` + `RequestStatusTimeline` + `RequestReviewSection`.
2. **User Type:** Customers & Providers
3. **Main Purpose:** Manage full request lifecycle (Accept / Reject / Start / Complete / Cancel), coordinate off-platform bank/wallet transfer terms, upload/verify payment receipts, track status history, and submit post-completion reviews.
4. **Current Layout Structure:** Lifecycle Banner → `lg:grid-cols-12`:
   - Column 1 (`lg:col-span-7`): Request Requirements + Service & Counterparty Cards + **Entire `RequestPaymentPanel` (`1,922` lines: Terms + Bank Accounts + Receipt Upload Form + Receipt History + Provider Verification Actions)** + `RequestReviewSection`.
   - Column 2 (`lg:col-span-5`): **`RequestActions` (Accept/Reject/Start/Complete/Cancel)** + `RequestStatusTimeline`.
5. **Mobile Design Quality (Source-Code):** **CRITICAL UX BURIAL (P1).** Because `RequestActions` sits in Column 2 (`lg:col-span-5`), on mobile (`<1024px`) **primary workflow actions (Accept / Reject / Start Work / Mark Complete / Cancel) are pushed BELOW Requirements, Service Info, Counterparty Contact, the ENTIRE `RequestPaymentPanel`, AND Reviews** — potentially `2,500–3,500px` down the page!
6. **Desktop Design Quality (Source-Code):** **Good.** Two-column `7/5` split keeps Actions and Timeline visible beside details.
7. **Visual Consistency Issues:**
   - **`RequestPaymentPanel` contains 4 raw `<select>` elements** (`terms-currency`, `terms-timing`, receipt method/currency) styled inconsistently with Radix `<Select>`.
   - Beneficiary / Account copy buttons are overridden to **`size-7` (`28×28px`!!)** (`request-payment-panel.tsx:1040,1078`).
   - Edit Review button is overridden to **`h-7` (`28px`)** (`request-review-section.tsx:145`).
   - Monochrome Petrol status colors make `"Rejected Receipt"` alerts (`bg-destructive-subtle`) visually blend with normal info panels.
8. **Responsive Issues:** Nested cards inside `RequestPaymentPanel` (`Card` `p-6` → Terms box `p-3.5` → inner grid `p-2.5`) severely cramp bank IBAN/account numbers on `320px`.
9. **Interaction Problems:**
   - Buried `RequestActions` causes providers & customers to hunt for Accept/Cancel/Complete buttons on phones.
   - `28×28px` copy buttons next to bank account numbers invite mis-taps during real money transfers!
   - `14px` numeric/text inputs trigger iOS auto-zoom during payment amount & reference entry.
10. **Performance Concerns:** **`RequestPaymentPanel` is `1,922` lines in a single Client Component**, parsing payment terms editing, customer receiving methods, file upload validation, receipt lightbox, and provider confirmation/rejection all in one bundle!
11. **Recommended Improvements:**
    - Move `RequestActions` **above the fold on mobile** (either directly beneath `RequestLifecycleBanner` via responsive ordering `order-first lg:order-none` OR as a sticky mobile bottom action bar).
    - Organize `RequestDetails` on mobile into **3 clean segmented tabs**: `التفاصيل والإجراءات` (`Details & Actions`), `الدفع والإيصالات` (`Payment & Receipts`), and `السجل والتقييم` (`Timeline & Review`) — eliminating endless vertical scroll!
    - Raise all bank-copy buttons to `44×44px`, replace all 4 raw `<select>` tags with standardized `Select` (`h-11`, `16px`), and split `RequestPaymentPanel` into `PaymentTermsCard`, `ReceivingMethodsList`, `ReceiptUploadSheet`, and `ReceiptReviewCard`.
12. **Priority Level:** **P1**.

---

### 4.15 User Profile & Profile Edit (`/{locale}/profile` & `/{locale}/profile/edit`) — *Source-Code Audited Only*

1. **Page Name & Route:** Profile View (`/[locale]/profile`) & Profile Edit (`/[locale]/profile/edit`); `ProfileView`, `ProfileEditForm`.
2. **User Type:** Authenticated Users (Customers & Providers)
3. **Main Purpose:** Inspect account details, completion progress, and edit personal info, avatar, location, preferred language, and contact privacy toggles.
4. **Current Layout Structure:** Header + Back/Edit button → `ProfileCompletionCard` → Separate Avatar Upload `Card` → Personal Info / Location / Privacy form `Card`s (`p-6`).
5. **Mobile Design Quality (Source-Code):** **Fair-to-Weak.** Long single-column form with `p-6` desktop card margins, a raw `<select>` for `preferredLocale` (`profile-edit-form.tsx:314`), `14px` inputs (iOS zoom), and non-sticky Save button at the bottom of ~3 screens.
6. **Desktop Design Quality (Source-Code):** **Good.**
7. **Visual Consistency Issues:** Raw `<select>` for Preferred Language; square icon boxes (`rounded-md bg-primary/10`) instead of `HexIconBadge`.
8. **Responsive Issues:** Stacked cards with `space-y-8` + `p-6` create excessive mobile scroll depth.
9. **Interaction Problems:** `40px` inputs/buttons (`<44px`), iOS input auto-zoom, unsaved changes risk if user hits mobile back button without a sticky Save bar.
10. **Performance Concerns:** Moderate (`profile-edit-form.tsx` = `693` lines).
11. **Recommended Improvements:** Replace raw `<select>` with segmented `العربية / English` pill toggle, adopt `p-4 sm:p-6`, `h-11` / `16px` inputs, and add a sticky mobile "Save Changes" footer bar when form `isDirty === true`.
12. **Priority Level:** **P2**.

---

### 4.16 Provider Activation & Onboarding (`/{locale}/workspace` & `/{locale}/workspace/profile`) — *Source-Code Audited Only*

1. **Page Name & Route:** Provider Workspace Entry (`/[locale]/workspace`) & Provider Profile / Onboarding (`/[locale]/workspace/profile`); `ProviderOnboardingJourney` (`2,508` lines), `ProviderProfileForm` (`1,031` lines), `ProviderQualificationsManager` (`736` lines).
2. **User Type:** Prospective & Existing Providers
3. **Main Purpose:** Guide users through 5 structured onboarding steps (`1. Basic Info` → `2. Expertise` → `3. Experience & Credentials` → `4. First Service` → `5. Portfolio & Publish`) and allow ongoing profile/qualification editing.
4. **Current Layout Structure:** Top header + `"Save & Leave"` button → Progress Bar Card + **5-step interactive tab grid (`grid-cols-2 gap-2 sm:grid-cols-5`)** → Active stage form Card → Bottom Prev/Next/Publish bar.
5. **Mobile Design Quality (Source-Code):** **CRITICAL LAUNCH BLOCKER (P0) + Heavy Mobile Friction.**
   - **P0 Functional Bug (`src/app/[locale]/(provider)/workspace/page.tsx:63-68`):** `if (workspace.hasProviderProfile) return redirect({ href: ROUTES.provider.dashboard })` — **immediately boots ANY draft provider (`is_published: false`) out of `/workspace` after Step 1**! If a mobile user taps "Become a Provider" or returns to `/workspace` to resume onboarding, they are forcibly sent to `/provider/dashboard` instead of resuming their draft wizard!
   - **5-Step Grid on Mobile (`provider-onboarding-journey.tsx:886`):** `grid-cols-2` for **5 items** creates an **awkward orphan 5th card** (`2 + 2 + 1`) taking `~240px` of vertical height above EVERY step!
6. **Desktop Design Quality (Source-Code):** **Good** (`sm:grid-cols-5` aligns evenly across one row).
7. **Visual Consistency Issues:**
   - **5 raw `<select>` elements** across `provider-onboarding-journey.tsx` (×4) and `provider-profile-form.tsx` (×1) + `provider-qualifications-manager.tsx` (×1).
   - Uncollapsed English inputs (`headlineEn`, `bioEn` 5-row textarea) sit inline on mobile (`provider-profile-form.tsx:543-580`).
8. **Responsive Issues:** `2,508`-line wizard uses `p-5 sm:p-6`, `14px` inputs (iOS zoom), and mixes 5-step cards with long vertical forms.
9. **Interaction Problems:** Returning draft providers get trapped in redirect loop away from `/workspace`; switching between stages requires scrolling back up to the 5-card grid; file upload dropzones for qualifications need crisp mobile camera/file picker ergonomics.
10. **Performance Concerns:** **`provider-onboarding-journey.tsx` (`2,508` lines)** is the **single largest Client Component in the entire codebase**, loading all 5 steps + service creation + portfolio + qualifications upfront into one monolithic client bundle!
11. **Recommended Improvements:**
    - **Immediate P0 fix:** Guard redirect in `workspace/page.tsx` with `if (workspace.hasProviderProfile && workspace.providerProfile?.isPublished)` so draft providers stay in onboarding until published!
    - Replace the `2+2+1` orphan mobile step grid with a **compact horizontal progress strip** (`الخطوة 2 من 5 — التخصص والخبرة` + thin progress bar + collapsible step drawer), saving `~180px` above the fold on every step.
    - Code-split each of the 5 onboarding stages into lazy stage components, collapse optional English fields, replace all raw `<select>`s, and pin Prev/Next/Save Draft to a sticky mobile bottom footer.
12. **Priority Level:** **P0**.

---

### 4.17 Provider Dashboard (`/{locale}/provider/dashboard`) — *Source-Code Audited Only*

1. **Page Name & Route:** Provider Dashboard (`/[locale]/provider/dashboard`; `ProviderLayout` + `ProviderDashboard` + `ProviderStats`)
2. **User Type:** Service Providers
3. **Main Purpose:** Monitor incoming requests, profile readiness/visibility, published services, and jump to daily provider operations.
4. **Current Layout Structure:** `DashboardHeader` + desktop `DashboardSidebar` → Welcome Card → Profile Completion Card → Visibility/Availability Toggle Card → `ProviderStats` (`grid gap-4 sm:grid-cols-2 lg:grid-cols-4`) → Incoming Requests & Services Summary.
5. **Mobile Design Quality (Source-Code):** **Weak.** Stacks Welcome Card + Completion Card + Visibility Card + **4 full-width 1-column KPI cards** (`sm:grid-cols-2` without mobile `grid-cols-2`), forcing **~3 full mobile screens of scrolling** before a provider sees their Incoming Requests!
6. **Desktop Design Quality (Source-Code):** **Good.**
7. **Visual Consistency Issues:** Duplicate layout shell (`ProviderLayout` vs `CustomerLayout`); `p-6` desktop card padding throughout.
8. **Responsive Issues:** `DashboardHeader` cramped on `320px`; 1-column mobile KPI stack wastes vertical real estate.
9. **Interaction Problems:** **No Provider Mobile Bottom Tab Bar** (`لوحتي`, `الطلبات`, `خدماتي`, `المدفوعات`, `ملفي`), forcing providers into a top-corner drawer with up to 17 `36px` links.
10. **Performance Concerns:** Eager `NotificationDropdown` & `UserMenu` imports in `DashboardHeader`.
11. **Recommended Improvements:**
    - Add a persistent **Provider Mobile Bottom Tab Bar** with unread incoming-request badge.
    - Reorder mobile hierarchy: compact 1-line Availability Toggle + **`2×2` compact KPI tiles** → **Incoming Pending Requests FIRST** → collapsible Profile Completion strip.
12. **Priority Level:** **P1**.

---

### 4.18 Provider Services Management & Service Form (`/{locale}/provider/services`, `/new`, `/[id]/edit`) — *Source-Code Audited Only*

1. **Page Name & Route:** My Services (`/[locale]/provider/services`), Create Service (`/[locale]/provider/services/new`), Edit Service (`/[locale]/provider/services/[id]/edit`); `ProviderServicesManager` + `ServiceForm` (`1,103` lines).
2. **User Type:** Service Providers
3. **Main Purpose:** Create, edit, publish/pause, and delete marketplace services.
4. **Current Layout Structure:**
   - List: Header + 2 buttons → Status filter pills → Service cards with Publish/Pause/Edit/Delete actions + Delete confirmation `Dialog`.
   - Form: 4 stacked `Card` sections (Basic Arabic + English Title/Description, Category/Subcategory Radix `Select`, Pricing & Delivery, Cover Image Upload) → Submit button.
5. **Mobile Design Quality (Source-Code):** **Weak-to-Fair.** In `ServiceForm`, optional **English Title & 5-row English Description (`service-form.tsx:512-576`) are permanently expanded inline** right after Arabic fields—doubling mobile scroll before providers reach Category or Price! `Card`s retain `p-6` padding and `14px` inputs trigger iOS zoom. Delete `Dialog` uses default `DialogContent` without `max-h-[85dvh] overflow-y-auto`.
6. **Desktop Design Quality (Source-Code):** **Good** (`sm:grid-cols-2` pairs Arabic and English cleanly side-by-side!).
7. **Visual Consistency Issues:** Good: `ServiceForm` already uses Radix `<Select>` (unlike `ProviderProfileForm` and `RequestPaymentPanel`!). Inconsistent: empty state uses `p-10` on mobile.
8. **Responsive Issues:** Action buttons on service cards (`Edit`, `Publish/Pause`, `Preview`, `Delete`) wrap tightly on `320px` and use `size="sm"` (`36px`).
9. **Interaction Problems:** Long unchunked `1,103`-line form has no mobile step indicator or sticky bottom `"Save / Publish"` bar; accidental back navigation risks losing typed descriptions.
10. **Performance Concerns:** `ServiceForm` is `1,103` lines in one Client Component.
11. **Recommended Improvements:** Collapse optional English translations behind an interactive toggle on mobile (`+ إضافة النسخة الإنجليزية اختيارياً`), use `p-4 sm:p-6`, `h-11` / `16px` inputs, sticky mobile bottom Save/Publish bar, and group card secondary actions (`Pause/Delete`) into a clean overflow menu on `<640px`.
12. **Priority Level:** **P1**.

---

### 4.19 Provider Portfolio (`/{locale}/provider/portfolio`) & Payment Methods (`/{locale}/provider/payment-methods`) — *Source-Code Audited Only*

1. **Page Name & Route:** My Portfolio (`/[locale]/provider/portfolio`; `PortfolioManager`) & Payment Receiving Methods (`/[locale]/provider/payment-methods`; `ProviderPaymentMethodsManager`, `790` lines).
2. **User Type:** Service Providers
3. **Main Purpose:** Showcase completed projects with cover images; configure Yemeni bank / Kuraimi / mobile-wallet receiving channels for off-platform customer transfers.
4. **Current Layout Structure:** Header + Add button → Inline or Modal Add/Edit Form → Grid/List of existing portfolio projects or payment channel cards.
5. **Mobile Design Quality (Source-Code):** **Fair-to-Weak.**
   - `ProviderPaymentMethodsManager` uses **2 raw `<select>` elements** (`provider-payment-methods-manager.tsx`) and `p-6` card padding; bank identifiers & beneficiary cards stack vertically with small action buttons (`size-8`/`h-8`).
   - `PortfolioManager` stacks image upload + dual AR/EN title & description fields inline.
6. **Desktop Design Quality (Source-Code):** **Good.**
7. **Visual Consistency Issues:** Raw `<select>` elements clash with Radix `<Select>`; mixed icon sizes (`size-3.5` / `size-4`) and button heights (`32px`/`36px`).
8. **Responsive Issues:** Long IBAN / account identifiers need explicit `dir="ltr" break-all` safeguards on `320px` cards; dialogs for editing need mobile bottom-sheet scrolling.
9. **Interaction Problems:** `14px` inputs trigger iOS zoom; destructive Delete actions lack `44px` spacing away from Edit/Toggle Active controls.
10. **Performance Concerns:** `ProviderPaymentMethodsManager` (`790` lines) could be split into `PaymentMethodCard` and `PaymentMethodFormSheet`.
11. **Recommended Improvements:** Convert Add/Edit forms on mobile into clean bottom-sheet drawers, replace the 2 raw `<select>`s with Radix `Select` (`h-11`, `16px`), collapse optional English portfolio copy, and enforce `44px` tap separation between Edit and Delete buttons.
12. **Priority Level:** **P2**.

---

### 4.20 Admin Console (`/{locale}/admin/dashboard`, `/users`, `/users/[id]`, `/categories`, `/settings`) — *Source-Code Audited Only*

1. **Page Name & Route:** Admin Overview (`/[locale]/admin/dashboard`), Users (`/[locale]/admin/users`), User Detail (`/[locale]/admin/users/[id]`), Categories & Subcategories (`/[locale]/admin/categories`), Platform Settings & Audit Log (`/[locale]/admin/settings`); wrapped in `AdminLayout` + `AdminSidebar` (`/admin` redirects to `/admin/dashboard`).
2. **User Type:** Platform Administrators (`role === "admin"`)
3. **Main Purpose:** Monitor platform KPIs, suspend/reactivate users, manage taxonomy (categories + subcategories), configure global settings, and inspect audit logs.
4. **Current Layout Structure:** `AdminLayout` (desktop `AdminSidebar` with 4 live modules + 4 `isComingSoon` badges; mobile hamburger drawer) → KPI cards (`sm:grid-cols-2 lg:grid-cols-4`) → Tables (`UserTable` has `md:hidden` mobile cards; `CategoryTable` has `lg:hidden` mobile cards; **`PlatformSettingsPanel` audit `<table>` has NO mobile fallback!**).
5. **Mobile Design Quality (Source-Code):** **Mixed (P1 Defect on `/admin/settings`).**
   - Positive: `UserTable` and `CategoryTable` explicitly implement responsive mobile card views (`md:hidden` / `lg:hidden`)!
   - **Critical Mobile Gap (`platform-settings-panel.tsx:571-609`):** The Settings Audit Log renders a raw HTML `<table>` with **ZERO mobile card fallback**, forcing awkward horizontal table scrolling on smartphones!
   - `AdminOverview` KPI grid collapses to a 1-column stack on `<640px`, and `UserDetails` (`user-details.tsx:140`) prints raw full UUID strings (`{detail.id}`) beside the Back button on `320px` (wrapping/cramping the header row) plus `p-6` cards.
6. **Desktop Design Quality (Source-Code):** **Strong.** Tables, inline filters, and sidebar align cleanly for desktop ops.
7. **Visual Consistency Issues:** `4` disabled `isComingSoon` links in `AdminSidebar` clutter mobile admin navigation; `CategoryTable` (`1,414` lines) + `SubcategoryManager` (`910` lines) open large multi-field `Dialog`s (AR + EN name/description + slug + icon + sortOrder) that risk viewport clipping on `320×640` because `DialogContent` lacks default `max-h-[85dvh] overflow-y-auto`.
8. **Responsive Issues:** Unhandled `<table>` on `/admin/settings`; unscrollable long modal forms inside `CategoryTable`/`SubcategoryManager` on small screens; `14px` admin inputs trigger iOS zoom.
9. **Interaction Problems:** Small icon action buttons (`size-8` = `32px`) for Edit/Toggle/Delete inside mobile cards and subcategory rows; suspend/delete confirmations need generous touch separation.
10. **Performance Concerns:** `CategoryTable` (`1,414` lines) + `SubcategoryManager` (`910` lines) = `2,324` lines of Client Component code hydrated together on `/admin/categories`.
11. **Recommended Improvements:**
    - Add a clean `md:hidden` stacked audit-log card list to `platform-settings-panel.tsx`.
    - Make `DialogContent` scrollable by default (`max-h-[88dvh] overflow-y-auto`) so admin category/subcategory modals never clip on mobile keyboards.
    - Convert `AdminOverview` stats to `grid-cols-2` on mobile, truncate/copy-chip long user UUIDs on `UserDetails`, and split `CategoryTable` / `SubcategoryManager` dialogs into lazy-loaded modules.
12. **Priority Level:** **P1** (`/admin/settings` table & modal clipping) / **P2** (KPI density & code splitting).

---

## 5. Mobile Responsiveness Findings (5-Viewport Live Audit + Visual Evidence)

### 5.1 Quantitative 5-Viewport Live Production Matrix (`https://dalilak-ye.vercel.app`)

Every metric below was measured directly in headless Chromium across all **5 required viewports**:
- **Small Mobile:** `320×640` (`isMobile: true`, `hasTouch: true`)
- **Standard Mobile:** `375×812` (`isMobile: true`, `hasTouch: true`)
- **Large Mobile:** `430×932` (`isMobile: true`, `hasTouch: true`)
- **Tablet:** `768×1024`
- **Desktop:** `1440×900`

> **Global Live Health Baseline:** Across all **65+ viewport-route checks**, live production recorded **`0px` horizontal document overflow**, **`0` uncaught JS page errors**, **`0` broken images**, and valid `dir="rtl"` (`ar`) / `dir="ltr"` (`en`) + `.dark` theme switching. Every failure below is a **mobile ergonomics, layout density, visual collision, or interaction failure** rather than a crash.

#### Table A — Scroll Depth, Header Share & Overflow Across Viewports

| Route (Scenario) | `320×640` Height (Screens) | `375×812` Height (Screens) | `430×932` Height (Screens) | `768×1024` Height (Screens) | `1440×900` Height (Screens) | Max Overflow | Mobile Header % (`320` / `375`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `/ar` (AR Light) | `5,939px` (**`9.3×`**) | `5,737px` (**`7.1×`**) | `5,553px` (**`6.0×`**) | `4,872px` (`4.8×`) | `4,539px` (`5.0×`) | `0px` | `68px` (`10.6%` / `8.4%`) |
| `/ar` (AR Dark) | `5,939px` (**`9.3×`**) | `5,737px` (**`7.1×`**) | — | — | `4,539px` (`5.0×`) | `0px` | `68px` (`10.6%` / `8.4%`) |
| `/en` (EN LTR Light) | `6,200px` (**`9.7×`**) | `5,769px` (**`7.1×`**) | — | — | `4,591px` (`5.1×`) | `0px` | `68px` (`10.6%` / `8.4%`) |
| `/ar/services` | `5,695px` (**`8.9×`**) | `5,675px` (**`7.0×`**) | `5,523px` (**`5.9×`**) | `3,855px` (`3.8×`) | `2,943px` (`3.3×`) | `0px` | `68px` (`10.6%` / `8.4%`) |
| `/ar/services/[id]` | `4,545px` (**`7.1×`**) | `4,462px` (**`5.5×`**) | `4,309px` (`4.6×`) | `3,643px` (`3.6×`) | `2,240px` (`2.5×`) | `0px` | `68px` (`10.6%` / `8.4%`) |
| `/ar/providers` | `3,771px` (**`5.9×`**) | `3,559px` (`4.4×`) | `3,336px` (`3.6×`) | `2,594px` (`2.5×`) | `2,140px` (`2.4×`) | `0px` | `68px` (`10.6%` / `8.4%`) |
| `/ar/providers/[slug]` | `4,386px` (**`6.9×`**) | `4,171px` (**`5.1×`**) | `4,021px` (`4.3×`) | `3,236px` (`3.2×`) | `2,301px` (`2.6×`) | `0px` | `68px` (`10.6%` / `8.4%`) |
| `/ar/categories` | `3,830px` (**`6.0×`**) | `3,766px` (`4.6×`) | `3,788px` (`4.1×`) | `4,348px` (`4.2×`) | `3,010px` (`3.3×`) | `0px` | `68px` (`10.6%` / `8.4%`) |
| `/ar/categories/[slug]` | `1,743px` (`2.7×`) | `1,687px` (`2.1×`) | `1,667px` (`1.8×`) | `1,534px` (`1.5×`) | `1,327px` (`1.5×`) | `0px` | `68px` (`10.6%` / `8.4%`) |
| `/ar/search` | `2,895px` (`4.5×`) | `2,812px` (`3.5×`) | `2,749px` (`2.9×`) | `2,283px` (`2.2×`) | `1,912px` (`2.1×`) | `0px` | `68px` (`10.6%` / `8.4%`) |
| `/ar/login` | `974px` (`1.5×`) | `922px` (`1.1×`) | `932px` (`1.0×`) | `1,024px` (`1.0×`) | `934px` (`1.0×`) | `0px`* | `65px` (`10.2%` / `8.0%`) |
| `/ar/register` | `1,119px` (`1.7×`) | `1,100px` (`1.4×`) | `1,060px` (`1.1×`) | `1,096px` (`1.1×`) | `1,096px` (`1.2×`) | `0px`* | `65px` (`10.2%` / `8.0%`) |
| `/ar/forgot-password` | `793px` (`1.2×`) | `812px` (`1.0×`) | `932px` (`1.0×`) | `1,024px` (`1.0×`) | `900px` (`1.0×`) | `0px`* | `65px` (`10.2%` / `8.0%`) |
| `/ar/reset-password` | `925px` (`1.4×`) | `851px` (`1.0×`) | `932px` (`1.0×`) | `1,024px` (`1.0×`) | `900px` (`1.0×`) | `0px`* | `65px` (`10.2%` / `8.0%`) |
| `/ar/non-existent` (404) | `640px` (`1.0×`) | `812px` (`1.0×`) | `932px` (`1.0×`) | `1,024px` (`1.0×`) | `900px` (`1.0×`) | `0px` | **`0px`** (No header!) |

*\*Auth pages show `0px` document overflow ONLY because the Dalilak Brand Logo link collapses to `w: 7px` inside `AuthShell` at `320px`, causing visual overlap onto `"العودة للتصفح"` without widening `documentElement.scrollWidth`!*

#### Table B — Touch Targets (`<44px`), iOS Auto-Zoom Inputs (`<16px`), Typography (`H1` & `<12px` Text) at `375×812`

| Route | `H1` Font Size (`375` → `1440`) | Inputs `<16px` (iOS Zoom Risk) | Interactive Targets `<44px` (Non-Footer / Total) | Failure Rate `<44px` | Visible Text Nodes `<12px` (`375px`) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `/ar` (Homepage) | `26.4px` → `52px` | `0` (no inline input) | `35` / `44` of `52` | **`84.6%`** | **`107`** |
| `/en` (Homepage) | `26.4px` → `52px` | `0` | `35` / `44` of `52` | **`84.6%`** | **`103`** |
| `/ar/services` | `20px` → `30px` | **`1 / 1`** (`12px` / `38px` h) | `42` / `51` of `70` | **`72.9%`** | **`77`** |
| `/ar/services/[id]` | `24px` → `30px` | `0` | `19` / `28` of `36` | **`77.8%`** | `24` |
| `/ar/providers` | `20px` → `30px` | **`1 / 1`** (`12px` / `38px` h) | `27` / `36` of `37` | **`97.3%`** | **`88`** |
| `/ar/providers/[slug]` | `24px` → `30px` | `0` | `16` / `25` of `27` | **`92.6%`** | `6` |
| `/ar/categories` | `20px` → `30px` | **`1 / 1`** (`12px` / `36px` h) | `11` / `20` of `48` | `41.7%` | **`55`** |
| `/ar/categories/[slug]` | `18px` → `30px` | `0` | `14` / `23` of `28` | **`82.1%`** | `15` |
| `/ar/search` | `20px` → `30px` | **`1 / 1`** (`12px` / `38px` h) | `24` / `33` of `34` | **`97.1%`** | **`52`** |
| `/ar/login` | **`NONE` (missing `<h1>`!)** | **`2 / 2`** (`14px` / `40px` h) | `11` / `11` of `12` | **`91.7%`** | `1` |
| `/ar/register` | **`NONE` (missing `<h1>`!)** | **`4 / 4`** (`14px` / `40px` h) | `13` / `13` of `14` | **`92.9%`** | `1` |
| `/ar/forgot-password` | **`NONE` (missing `<h1>`!)** | **`1 / 1`** (`14px` / `40px` h) | `7` / `7` of `8` | **`87.5%`** | `1` |
| `/ar/reset-password` | **`NONE` (missing `<h1>`!)** | **`2 / 2`** (`14px` / `40px` h) | `10` / `10` of `11` | **`90.9%`** | `1` |
| `/ar/non-existent` (404) | `24px` → `30px` | `0` | `1` / `1` of `1` (`40px`) | **`100%`** | `0` |

#### Table C — Live Mobile Interactive Overlay Measurements (`320×640` & `375×812`)

| Interaction Tested | Viewport | Measured Result | Identified Mobile Issue |
| :--- | :---: | :--- | :--- |
| **Mobile Navigation Drawer** (`[data-mobile-nav-trigger]`) | `375×812` | Opened in **`926ms`** (`w: 315px`, `h: 812px`), **`11/11` (`100%`)** interactive items `<44px` (`36px` nav links, `36×36px` close button, `40px` auth buttons). | **P0/P1:** ~1s first-tap lag due to `dynamic()` lazy chunk loading; every single drawer button/link fails `44px` minimum height. |
| **Header Search Panel** (`#navbar-search-panel`) | `320×640` & `375×812` | Fits horizontally (`292px` / `349px`, `0px` doc overflow), `height: 534px` (`83.4%` of `640px` screen), **`hasInputFocused: false`**. | **P1/P2:** Does not auto-focus search input on tap (requires 2nd tap for keyboard); flashes **10 large grey skeleton boxes** while fetching suggestions (`t070_interaction_header_search_320.png`). |
| **Search Filter Drawer** (`SearchFilterDrawer`) | `320×640` & `375×812` | Fits viewport (`288×574px` on `320`, `343×605px` on `375`, `0px` overflow). | **P1:** Opens as a floating centered desktop dialog instead of a bottom sheet; footer CTA reads misleading **`"عرض 0 نتيجة"`** before any search query is entered (`t070_interaction_search_filters_375.png`). |

---

### 5.2 Per-Viewport Breakdown

- **`320×640` (Small Mobile — Stress Test):**
  - **Broken:** `AuthShell` top bar crushes the Dalilak Brand Logo to `7px` wide so it physically overlaps `"العودة للتصفح"` (`t070_login_small-mobile-320.png`).
  - **Cramped:** Default `Card` `p-6` (`24px`) + `Container` `px-4` (`16px`) eats `80px` (`25%` of screen width), leaving inputs at `238px` width and truncating search placeholders after 3 words (`ابحث باسم الخدمة، م`).
  - **Severe Scroll:** Homepage hits **`9.3×` (`5,939px`)** in AR and **`9.7×` (`6,200px`)** in EN; sticky floating header takes `10.6%` of height and overlaps `#categories` heading when scrolled (`t070_home-ar_categories_320.png`).
  - **Positive:** `HoneycombCategoryGrid` (`2-1-2`) fits `320px` cleanly with `0px` horizontal overflow!
- **`375×812` (Standard Mobile — Primary Target):**
  - Core conversion pages (`/ar`, `/ar/services`, `/ar/services/[id]`, `/ar/providers/[slug]`) average **`5.1×` to `7.1×` vertical screens**.
  - **`FeaturedProviders`** alone takes `2,296px` (`2.8` screens) of the `5,737px` homepage!
  - Horizontal pill strips (Hero trust pillars, Search suggestions, Provider suggestions, Category switcher) hard-clip mid-word at the left/right viewport edge without fade masks.
  - `ServiceCard` placeholder repeats the category label twice; `ProviderProfile` stacks 4 metadata tiles vertically; `AuthShell` barely clears logo overlap (~`6px` gap).
- **`430×932` (Large Mobile — iPhone Pro Max / Modern Android):**
  - Still treated identically to `320px` (`< 640px` `sm` breakpoint!): Sign In, Sign Up, and Language Switcher remain **completely hidden** from `PublicHeader`, and all KPI/metadata/provider grids stay locked to **1 single column** despite having `430px` of comfortable horizontal space!
  - `FloatingShowcaseCarousel` exposes oversized empty vertical voids above card footers (`t070_home-ar_large-mobile-430.png`).
- **`768×1024` (Tablet — iPad Portrait):**
  - `PublicHeader` reveals Sign In, Create Account, Language, and Theme, **yet hides the 4 primary navigation links** (`hidden lg:flex`) leaving an awkward empty white span in the middle of the pill bar (`t070_home-ar_tablet-768.png`).
  - 2-column directory grids work cleanly (`3.8×` on `/services`, `2.5×` on `/providers`).
- **`1440×900` (Desktop):**
  - Balanced, cohesive, and well-proportioned across all tested pages (`t070_home-ar_desktop-1440.png`). Main remaining issues are inactive `FloatingShowcaseCarousel` side cards clashing visually behind the centered card footer and the missing header/footer on `404`.

---

### 5.3 Visual Evidence Catalog (All 21 Captured Live Screenshots)

All screenshots are stored in the conversation artifacts directory (`C:/Users/Mohanad/.gemini/antigravity/brain/69ddf433-575d-4f0b-8a82-f025a1ffe3f5/`) and were inspected directly during this audit:

| # | Screenshot File | Page Route | Viewport | Theme | Lang | Verified Identified Issue(s) |
| :-: | :--- | :--- | :---: | :---: | :---: | :--- |
| 1 | `t070_home-ar_small-mobile-320.png` | `/ar` | `320×640` | Light | AR (RTL) | Trust pillar strip hard-clipped mid-word (`خدم`); no inline Hero search; guest auth & language CTAs hidden; mixed circular search vs rounded-square theme buttons; `9.3×` total height. |
| 2 | `t070_home-ar_categories_320.png` | `/ar` (`#categories`) | `320×640` | Light | AR (RTL) | Sticky floating pill header overlaps/hides section heading (`scroll-mt` deficit); circular icons inside hexagonal tiles; awkward spacing above `"جميع التصنيفات"`. *(Positive: 2-1-2 honeycomb fits `320px` cleanly with `0px` overflow.)* |
| 3 | `t070_home-ar_std-mobile-375.png` | `/ar` | `375×812` | Light | AR (RTL) | Clipped trust pillar strip; `FloatingShowcaseCarousel` below Hero slices adjacent side cards mid-letter and uses rounded-square icon instead of hexagon; `7.1×` total height (`FeaturedProviders` = `2,296px`). |
| 4 | `t070_home-ar-dark_std-mobile-375.png` | `/ar` | `375×812` | Dark | AR (RTL) | Dark Petrol palette contrast is strong, but identical clipped trust strip, hidden `<640px` auth/language controls, and clipped adjacent carousel card persist. |
| 5 | `t070_home-en_std-mobile-375.png` | `/en` | `375×812` | Light | EN (LTR) | **Mixed AR/EN localization issue:** English showcase chrome displays Arabic provider name (`م. طارق باوزير`), Arabic city (`عدن — خور مكسر`), and Arabic skill chips; trust strip hard-clips `"In-persor"`. |
| 6 | `t070_home-ar_large-mobile-430.png` | `/ar` | `430×932` | Light | AR (RTL) | Large phone still hides header auth/language CTAs (`<640px`); `FloatingShowcaseCarousel` card shows tall empty whitespace gap above `"عرض الملف"` and slices neighboring card mid-word. |
| 7 | `t070_home-ar_tablet-768.png` | `/ar` | `768×1024` | Light | AR (RTL) | Header hides primary nav links (`hidden lg:flex`) despite wide unused bar width; background showcase cards clash visually right behind active card's price & `"عرض الخدمة"` footer. |
| 8 | `t070_home-ar_desktop-1440.png` | `/ar` | `1440×900` | Light | AR (RTL) | Desktop composition is balanced and spacious (proving desktop-first design priority); active showcase card has overly large blank grey cover area and visual bleed from side cards behind it. |
| 9 | `t070_services_std-mobile-375.png` | `/ar/services` | `375×812` | Light | AR (RTL) | Duplicate category label (`الخدمات التقنية`) rendered twice inside cover placeholder; `32px` (`h-8`) `+ إضافة خدمة جديدة` button; tall `~420px` 1-col cards (`7.0×` height); `<16px` search input. |
| 10 | `t070_service-detail_std-mobile-375.png` | `/ar/services/[id]` | `375×812` | Light | AR (RTL) | 2-line wrapped breadcrumb + redundant back button (~`110px` top waste); fallback cover uses square grid + rounded-square icon instead of honeycomb hexagon; tight price wrap next to CTA; no sticky mobile bottom CTA bar. |
| 11 | `t070_providers_std-mobile-375.png` | `/ar/providers` | `375×812` | Light | AR (RTL) | **`97.3%` targets `<44px`**; `32px` header CTA; suggestion strip clips `"تطو"` mid-word; tall `~360px` boxed `ProviderCard`s with nested experience box (`4.4×` screens for 7 providers). |
| 12 | `t070_provider-profile_std-mobile-375.png` | `/ar/providers/[slug]` | `375×812` | Light | AR (RTL) | Generic square-grid cover + circular `size-24` avatar (clashes with `HexAvatarFrame` on `/providers`); non-full-width `"طلب خدمة"` CTA; 4 vertically stacked 1-col metadata rectangles; `5.1×` height; contact sidebar buried at bottom. |
| 13 | `t070_categories_std-mobile-375.png` | `/ar/categories` | `375×812` | Light | AR (RTL) | Visually strong honeycomb selector, but `12px` search input (`h-9` = `36px`), circular icons inside hexagons, silent below-the-fold filtering without auto-scroll, and `4.6×` height from all expanded breakdowns below. |
| 14 | `t070_category-detail_std-mobile-375.png` | `/ar/categories/[slug]` | `375×812` | Light | AR (RTL) | **Best mobile layout (`2.1×` screens, clean 2-col hex subcategories)**; minor flaws: clipped top category switcher (`32px` pills), raw `"تصنيف #1"` sort-order badge, provider-focused hero CTA instead of customer browse CTA, `18px` `H1`. |
| 15 | `t070_search_small-mobile-320.png` | `/ar/search` | `320×640` | Light | AR (RTL) | Search placeholder heavily truncated (`ابحث باسم الخدمة، م`); clipped suggestion chips; massive empty dashed box occupying lower half of viewport; `<16px` input; `97.1%` targets `<44px`. |
| 16 | `t070_search_std-mobile-375.png` | `/ar/search` | `375×812` | Light | AR (RTL) | Same oversized empty dashed prompt box pushing 1-col category cards below the fold; `97.1%` targets `<44px`. |
| 17 | `t070_login_small-mobile-320.png` | `/ar/login` | `320×640` | Light | AR (RTL) | **P0 VISUAL COLLISION:** `AuthShell` crushes Brand Logo to `7px` wide so logo & `"العودة للتصفح"` physically overlap; duplicate 2nd logo below; `14px` inputs (iOS zoom); `16px` tall `"هل نسيت كلمة المرور؟"`; missing `<h1>`. |
| 18 | `t070_register_std-mobile-375.png` | `/ar/register` | `375×812` | Light | AR (RTL) | `AuthShell` header has barely `~6px` clearance before colliding; duplicate 2nd BrandLogo wastes ~`85px`; password hint duplicated in placeholder + helper text; `4/4` inputs `<16px`; `92.9%` targets `<44px`; missing `<h1>`. |
| 19 | `t070_interaction_mobile_nav_375.png` | `/ar` (Drawer Open) | `375×812` | Light | AR (RTL) | **`926ms` first-tap freeze** before opening (`dynamic()` chunk); **`11/11` (`100%`)** interactive items inside drawer are `<44px` (`36px` links, `36×36px` close button, `40px` auth CTAs). |
| 20 | `t070_interaction_header_search_320.png` | `/ar` (Search Panel) | `320×640` | Light | AR (RTL) | **`hasInputFocused: false`** (mobile keyboard does not auto-open); flashes 10 large empty skeleton boxes (`534px` tall / `83.4%` of viewport) before suggestions resolve. |
| 21 | `t070_interaction_search_filters_375.png` | `/ar/search` (Filters) | `375×812` | Light | AR (RTL) | Opens as a floating centered desktop dialog instead of a bottom sheet; footer CTA misleadingly reads **`"عرض 0 نتيجة"`** on initial unfiltered state. |

### 5.4 Explicitly Unrendered / Source-Code-Only Areas
The **21 authenticated pages** (`Customer` ×6, `Provider` ×10, `Admin` ×5) and `NotificationDropdown` / `UserMenu` authenticated popovers could **not** be visually rendered in Chromium because no test user accounts or credentials exist in `.env.local`. Every finding for those pages is grounded strictly in direct line-by-line source inspection of their `.tsx` components and shared CSS primitives.

---

## 6. Navigation and Interaction Findings

| # | Navigation / Interactive System | Actual Implementation Audited | Key Mobile-First Problems Identified | Severity |
| :-: | :--- | :--- | :--- | :-: |
| 1 | **Main Navigation (`PublicHeader`)** | `src/components/layouts/public-header.tsx` | Floating `rounded-full` pill takes `68px` (`10.6%` of `640px`), hides Sign In / Sign Up & Language Switcher on ALL phones (`<640px` — even `430px`!), hides nav links on `768px` tablets despite wide blank space, uses `36×36px` touch targets, and mixes circular Search (`rounded-full`) with rounded-square Theme (`rounded-xl`). | **P1** |
| 2 | **Mobile Drawer (`MobileNavigationDrawer`)** | `src/components/navigation/mobile-navigation-drawer.tsx` | Lazy-loaded via `dynamic()` on first click, causing **`926ms` first-tap lag** on live production! **`11/11` (`100%`)** targets are `<44px` (`36px` links, `36×36px` close button, `40px` auth buttons). For authenticated dual-role/admin users, expands to **17 stacked links** across 3 sections requiring scroll inside the drawer. | **P0** |
| 3 | **Header Search (`HeaderSearchPanel`)** | `src/components/navigation/header-search-panel.tsx` (`1,998` lines) | Massive monolithic component; opening on mobile does NOT focus the input (`hasInputFocused: false`), forcing a 2nd tap; flashes 10 tall skeleton rectangles occupying `83%` of `320×640` screen; no inline search trigger in Homepage Hero. | **P1** |
| 4 | **Category Navigation** | `category-navigation-dropdown.tsx` (`987` lines), `honeycomb-category-grid.tsx` | Mobile honeycomb is a win visually, but tapping a hexagon on `/categories` filters silently below the fold without auto-scroll. `CategoryNavigationDropdown` trigger is `38px` tall (`<44px`) and opens a complex desktop-style popover inside narrow mobile search bars. | **P2** |
| 5 | **Dropdowns (`LanguageSwitcher`, `UserMenu`, `NotificationDropdown`)** | `navigation/language-switcher.tsx`, `shared/language-switcher.tsx`, `user-menu.tsx`, `notification-dropdown.tsx` | **Duplicate `LanguageSwitcher`** components exist in two folders (`navigation/` and `shared/`); both show raw debug `RTL`/`LTR` `10px` mono badges! `UserMenu` trigger is `size-9` (`36×36px`) and opens a 13-item vertical dropdown. `NotificationDropdown` (`w-80 max-w-[calc(100vw-2rem)]`) works safely on `320px` (`288px` wide) but `"Mark all as read"` is **`h-7` (`28px`!)** and there is no dedicated `/notifications` page. | **P1** |
| 6 | **Tabs (`Tabs`, Profile Tabs, Request Tabs)** | `components/ui/tabs.tsx`, `public-provider-profile.tsx`, `request-list.tsx` | Base `TabsList` (`inline-flex h-10`) lacks `overflow-x-auto max-w-full`, risking clipping on `320px`. `PublicProviderProfile` wraps 5 tabs onto 2 uneven rows (`flex-wrap`). `RequestList` properly uses `overflow-x-auto`, but lacks fade masks and `44px` height. | **P1** |
| 7 | **Buttons (`Button` primitive)** | `components/ui/button-variants.ts` + `33` files | `sm` (`36px`), `default` (`40px`), `icon` (`40×40px`), `icon-sm` (`36×36px`) ALL fall below `44px`; **33 files** shrink buttons even further (`size-7`/`size-8`/`h-7`/`h-8` = `28–32px`), including critical payment copy buttons (`28×28px`) and directory CTAs (`32px`). | **P0** |
| 8 | **Modals & Dialogs (`Dialog`)** | `components/ui/dialog.tsx`, `search-filter-drawer.tsx` | `DialogContent` is fixed-centered (`top-1/2 -translate-y-1/2 p-6`) with **NO default `max-h-[88dvh] overflow-y-auto`**—guaranteeing vertical clipping on `320×640` or open mobile keyboards in Admin/Payment/Delete dialogs! Close `X` button is **`size-8` (`32×32px`)**. Mobile filters/forms should slide up as **Bottom Sheets**, not centered desktop boxes. | **P0** |
| 9 | **Forms (`Input`, `Textarea`, `Select`, raw `<select>`)** | `components/ui/input.tsx`, `select.tsx`, `6` feature files | **`Input` defaults to `text-sm` (`14px`) & `h-10` (`40px`)**, triggering iOS Safari auto-zoom on EVERY input sitewide! **13 raw `<select>` tags** across 6 files clash with Radix `<Select>`. Optional English inputs are uncollapsed inline on mobile. | **P0** |
| 10 | **Back Navigation** | `public-service-detail.tsx`, `public-provider-profile.tsx`, `auth-shell.tsx`, `user-details.tsx` | Inconsistent across pages: `ServiceDetail` duplicates a 2-line breadcrumb + `"← جميع الخدمات"` link; `AuthShell` collides `"العودة للتصفح"` into the BrandLogo on `320px`; `UserDetails` jams raw UUID next to Back button. | **P1** |
| 11 | **Dashboard Navigation (`CustomerLayout`, `ProviderLayout`, `AdminLayout`)** | `dashboard-header.tsx`, `dashboard-sidebar.tsx`, `customer-layout.tsx`, `provider-layout.tsx` | **Zero persistent Mobile Bottom Tab Bar** in Customer OR Provider workspaces! Mobile users must tap a `36px` top-corner hamburger and scroll through up to 17 `36px` links. `DashboardHeader` crams 5 items in `320px` and lacks a Search shortcut; `CustomerLayout` and `ProviderLayout` are copy-pasted duplicates. | **P1** |

---

## 7. Forms and User Journey Findings

### A. Authentication Journey (`/login`, `/register`, `/forgot-password`, `/reset-password`)
- **Current Steps:** AuthShell → Form (`2` fields Login / `4` fields Register) → Optional 4-digit Email OTP (`EmailOtpVerification`) → Redirect to `/customer/dashboard` or `nextPath`.
- **Repeated / Redundant Elements:** Double `BrandLogo` stacked in `AuthShell`; password requirement copied verbatim in both placeholder & helper text on Register; `"Confirm Password"` duplicates entry on mobile despite an explicit show/hide eye toggle.
- **Validation Feedback:** Zod + React Hook Form with inline `<FormFieldError>` and auto-focus on first invalid field (solid engineering!). **Weakness:** Monochrome Petrol `--destructive` (`#102A36`) makes validation error text visually indistinguishable from regular dark-petrol labels/text at a glance!
- **Mobile-Specific Friction:** **`320px` logo collision (`w: 7px`)**, `14px` inputs triggering iOS Safari auto-zoom, `16px`-tall `"Forgot password?"` link, `40px` submit button, missing `<h1>`.
- **Abandonment Points:** Users on `320–360px` phones encountering broken overlapping header immediately lose trust; iOS zoom-in/zoom-out during email+password entry; retyping password in Confirm Password field on tiny touch keyboards.
- **Recommended Mobile-First Improvement (Zero Business-Rule Changes):** Compact single-row `AuthShell` header (Back icon + Brand mark + Lang/Theme — zero duplicate logo), `16px` / `h-11` inputs, `48px` primary CTA, `44px` tap-zone links, distinct semantic error styling, and keeping OTP 4-digit auto-advance + `autoComplete="one-time-code"` prominent above the keyboard.

### B. Provider Onboarding Journey (`/workspace` → `/workspace/profile`)
- **Current Steps:** 5-stage wizard (`provider-onboarding-journey.tsx`, `2,508` lines): `1. Basic Info` → `2. Expertise` → `3. Experience & Qualifications` → `4. First Service` → `5. Portfolio & Publish`.
- **Critical Blocker & Abandonment Point (P0):** **`src/app/[locale]/(provider)/workspace/page.tsx:63-68`** redirects ANY user with `hasProviderProfile === true` directly to `/provider/dashboard`—even when `is_published === false`! A mobile user who saves Step 1 and leaves, then taps `"قدّم خدماتك الآن"` later, is locked out of the `/workspace` wizard!
- **Repeated / Heavy Fields:** `grid-cols-2` for 5 stages creates an awkward `2+2+1` orphan grid taking `~240px` above EVERY step; **4 raw `<select>` elements** (`provider-onboarding-journey.tsx`); inline optional English `headlineEn`/`bioEn` fields inflate step scroll length.
- **Validation Feedback:** Strong field-based completion meter (`AnimatedNumber` %), clear required legend, per-stage status badges.
- **Recommended Mobile-First Improvement (Zero Business-Rule Changes):** Fix `workspace/page.tsx` redirect to check `isPublished`; replace the 5-card grid on mobile with a compact single-line step progress header (`الخطوة X من 5` + progress bar + tappable step list sheet); collapse optional English fields; replace raw `<select>`s; code-split the 5 stages; add a sticky bottom `السابق / حفظ ومتابعة` mobile footer bar.

### C. Creating / Editing a Service (`/provider/services/new`, `/[id]/edit`)
- **Current Steps:** Single long 4-Card scrollable page (`service-form.tsx`, `1,103` lines): `1. Titles & Descriptions (AR + EN)` → `2. Category & Subcategory` → `3. Pricing & Delivery` → `4. Cover Image` → Submit.
- **Repeated / Unnecessary Mobile Friction:** Optional **English Title + 5-row English Description** are fully expanded inline right beneath Arabic fields (`service-form.tsx:490-577`), forcing Arabic-first Yemeni providers to scroll past ~`380px` of blank English textareas on mobile before choosing Category or Price!
- **Validation & Mobile Issues:** Uses Radix `<Select>` cleanly (good!), but `p-6` cards, `14px` inputs (iOS zoom), `40px` controls, and no sticky mobile Save/Publish bar create high abandonment risk mid-form.
- **Recommended Mobile-First Improvement (Zero Business-Rule Changes):** Collapse optional English title & description behind a toggle chip (`+ إضافة تفاصيل بالإنجليزية — اختياري`), apply `p-4 sm:p-6`, `16px` / `h-11` inputs, optional 2-step mobile progression (`1. التفاصيل والتصنيف` → `2. التسعير والصورة`), and pin a sticky bottom `"حفظ ونشر الخدمة"` bar.

### D. Requesting a Service (`/customer/requests/new`)
- **Current Steps:** Guided 3-stage wizard (`request-form.tsx`, `907` lines): `1. Details (Delivery, Location, Description, Optional Date/Budget)` → `2. Review Summary` → `3. Submitted Confirmation`.
- **Strengths (Preserve!):** Auto-simplifying single-delivery-mode services, smart optional-location collapse for remote services, live character counter, and clean Review step before submission.
- **Mobile Issues & Friction:** Double-nested card padding (`Card` `p-6` + inner group `p-4` = `40px` per side wasted on `320px`), `14px` inputs/textareas triggering iOS Safari auto-zoom, `grid-cols-3` stepper with `11px` labels, non-sticky `"متابعة للمراجعة"` CTA at bottom of scroll, circular step dots instead of Dalilak hexagons.
- **Recommended Mobile-First Improvement (Zero Business-Rule Changes):** Flatten nested mobile borders into one clean `p-4` container with hairline dividers on `<640px`, upgrade inputs to `16px` / `h-11`, convert stepper badges to `HexNumberStamp`, and pin `"متابعة للمراجعة"` / `"إرسال الطلب"` in a sticky mobile bottom bar.

### E. Payment & Receipt Submission (`/customer/requests/[id]` & `/provider/requests/[id]`)
- **Current Steps (Off-Platform Yemeni Bank/Wallet Transfer Flow):** Provider configures receiving channels (`/provider/payment-methods`) → Provider sets/edits agreed amount, currency, & payment timing inside `RequestPaymentPanel` → Customer views beneficiary warning + bank/wallet account details → Copies beneficiary & account identifier → Transfers externally → Opens receipt upload form inside `RequestPaymentPanel` → Uploads image/PDF receipt + amount + reference → Provider reviews receipt & clicks Confirm or Reject (with reason) → Customer re-uploads if rejected.
- **Severe Mobile Friction & Abandonment Points:**
  1. **Buried Context:** `RequestPaymentPanel` (`1,922` lines) is sandwiched inside a massive single-column mobile stack ABOVE `RequestActions` (`Accept`/`Start`/`Complete`) and `RequestStatusTimeline`, forcing exhausting scrolling in both directions!
  2. **Tiny Copy Targets (`28×28px`):** Beneficiary and account-identifier copy buttons are `size-7` (`request-payment-panel.tsx:1040,1078`)—dangerously tiny when users switch back and forth between Dalilak and Kuraimi/bank apps!
  3. **4 Raw `<select>` Elements + `14px` Numeric Inputs:** Currency, timing, and payment-channel selectors use unstyled native `<select>` elements; numeric amount inputs trigger iOS zoom and lack `inputMode="decimal"`.
  4. **Monochrome Rejection Alert:** Because `--destructive` maps to Deep Petrol `#102A36`, a rejected receipt alert (`border-destructive/45 bg-destructive-subtle`) lacks unmistakable urgent contrast on bright smartphone screens.
- **Recommended Mobile-First Improvement (Zero Business-Rule Changes):** Place Payment & Receipts in its own dedicated mobile tab (`الدفع والإيصالات`) inside `RequestDetails`; render Receipt Upload inside a focused **Mobile Bottom Sheet** with explicit camera/gallery picker (`accept="image/*,application/pdf"`) and `inputMode="decimal"`; enlarge Copy Account buttons to `44×44px` with instant `"تم النسخ ✓"` pill feedback; replace all 4 raw `<select>` tags with standardized `Select`; split the `1,922`-line monolith into focused sub-components.

---

## 8. Visual Consistency Findings

Static scanning across all `.tsx` files (`src/app`, `src/components`, `src/features`), inspection of `src/styles/globals.css`, and live visual review across Light/Dark & AR/EN uncovered the following platform-wide visual consistency gaps:

| Dimension | Current Observed State | Exact Evidence / Scope | Consistency Verdict & Mobile Impact |
| :--- | :--- | :--- | :--- |
| **Typography & Font (`Cairo`)** | Self-hosted variable `Cairo` (weights 300–800, Arabic + Latin-ext + Latin woff2 subsets) loaded cleanly everywhere (`--font-cairo`). | `src/styles/globals.css:55-96`, `245-248` | **Strong base**, BUT **`299` occurrences of sub-12px text classes (`text-[8px]`–`text-[11px]`) span `79` files** (`107` visible `<12px` nodes on Homepage `375px`, `88` on `/providers`, `77` on `/services`). Arabic script at `10–11px` loses legibility rapidly on mobile screens. |
| **Heading Hierarchy** | Inconsistent `H1` sizes across public pages (`18px` on Category Detail, `20px` on Services/Providers/Categories/Search, `24px` on Service Detail/Provider Profile, `26.4px` on Homepage), and **`H1` is completely absent (`h1=none`) on all 4 Auth pages**. | Live DOM audit (`Table B`), `login-form.tsx:217`, `register-form.tsx:159` | Breaks semantic hierarchy & mobile visual anchoring. `18px` `H1` on `/categories/[slug]` is barely larger than `16px` body text. |
| **Buttons** | `button-variants.ts` sets `sm = h-9` (`36px`), `default = h-10` (`40px`), `icon = size-10` (`40px`), `icon-sm = size-9` (`36px`). Only `lg = h-12` (`48px`) passes `44px`. Furthermore, **`33` files** override buttons even smaller (`size-7`/`size-8`/`h-7`/`h-8` = `28–32px`), and directories deliberately shrink mobile CTAs (`h-8 sm:h-9`). | `src/components/ui/button-variants.ts`, `public-services-directory.tsx:147`, `request-payment-panel.tsx:1040` | **Desktop-first inverse ergonomics:** mobile buttons are *smaller* than desktop buttons, causing `73%–97%` sub-44px failure rates. |
| **Inputs & Selects** | `Input` (`input.tsx`) and `SelectTrigger` (`select.tsx`) default to `h-10` (`40px`) + `text-sm` (`14px`); `SearchBar` uses `text-xs` (`12px`!) on mobile. Meanwhile, **`13` raw HTML `<select>` elements** appear across `6` files (`request-payment-panel.tsx` ×4, `provider-onboarding-journey.tsx` ×4, `provider-payment-methods-manager.tsx` ×2, `provider-profile-form.tsx` ×1, `provider-qualifications-manager.tsx` ×1, `profile-edit-form.tsx` ×1). | Live DOM (`inp<16` on 100% of form/search routes) + static scan | Universal **iOS Safari auto-zoom** + jarring native OS `<select>` pickers mixed with custom Radix `<Select>` menus. |
| **Cards & Spacing** | `CardHeader`, `CardContent`, `CardFooter` (`card.tsx`) default to `p-6` (`24px`) on ALL viewports. **`27` files** rely on unadjusted desktop-first `p-6` (and empty states use `p-10` = `40px`!). **`39` files** use `sm:grid-cols-2` without mobile `grid-cols-2`. | `src/components/ui/card.tsx`, static scan | Wastes `25%` of horizontal width on `320px` phones (`Container px-4` + `Card p-6` = `80px` gutters) and bloats vertical page height. |
| **Icon Containers & Border Radii** | **Four competing shape languages** appear side-by-side: (1) `PublicHeader` pairs a **circular** Search button (`rounded-full`) beside a **rounded-square** Theme toggle (`rounded-xl`); (2) `HoneycombCategoryGrid` puts **circles** inside **hexagons**; (3) `ServiceCard` uses `HexIconBadge`, while `ServiceDetail` and `FloatingShowcaseCarousel` use **rounded squares**; (4) `ProviderCard` uses `HexAvatarFrame`, while `ProviderProfile` uses a **circle** (`rounded-full`)! | `t070_home-ar_std-mobile-375.png`, `t070_service-detail_std-mobile-375.png`, `t070_provider-profile_std-mobile-375.png`, `t070_home-ar_categories_320.png` | Dilutes Dalilak's signature geometric brand identity into accidental visual drift across adjacent screens. |
| **Colors & Semantic Status Contrast** | Brand Petrol & Silver palette (`#102A36`, `#17485A`, `#34798A`, `#C5D4D9`, `#F4F7F8`) is cohesive and accessible (`9.7:1` primary button contrast). **HOWEVER**, `src/styles/globals.css:125-128` maps ALL 4 semantic status hues to near-identical Petrol Blue shades: `--palette-light-success: #17485a`, `--palette-light-warning: #29434d`, `--palette-light-error: #102a36`, `--palette-light-info: #34798a`! | `src/styles/globals.css:124-210` | **Major mobile UX & accessibility hazard:** Form validation errors, rejected payment alerts, destructive `"Sign Out"` / `"Delete"` buttons, warnings, and success banners all look like generic Petrol Blue text/cards on bright outdoor mobile screens! |
| **Light & Dark Themes** | Light (`#F4F7F8` / `#FFFFFF`) and Dark (`#0A151B` / `#142B35`) themes switch cleanly with crisp readability (`t070_home-ar-dark_std-mobile-375.png`). | Verified visually on `375×812` | Strong thematic parity; ensure semantic status contrast enhancements work cleanly in both Light and Dark tokens. |
| **Arabic RTL & English LTR** | Directional mirroring (`dir="rtl"` / `dir="ltr"`, `ms-*`/`me-*`/`ps-*`/`pe-*`, `rtl:rotate-180`) is well-engineered across layouts. **Two real defects found:** (1) `/en` Homepage showcase displays mixed Arabic provider names/cities/skills inside English cards (`t070_home-en_std-mobile-375.png`); (2) PublicFooter & both `LanguageSwitcher`s expose debug-style `10px` mono `RTL`/`LTR` badges to end users. | `t070_home-en_std-mobile-375.png`, `public-footer.tsx`, `language-switcher.tsx` | Polish bilingual fallback handling (e.g., show localized/English showcase items or clean fallback badges on `/en`) and remove developer-facing `RTL`/`LTR` pills from consumer UI. |
| **Duplicate & Divergent Shared Controls** | Two near-identical `LanguageSwitcher` components (`components/navigation/language-switcher.tsx` & `components/shared/language-switcher.tsx`); two different pagination systems (`components/shared/pagination-nav.tsx` on `/services` & `/search` vs `components/ui/pagination.tsx` on `/providers`); copy-pasted `CustomerLayout` & `ProviderLayout`. | Direct file reads | Increases bundle drift and visual inconsistency across directories and auth/dashboard shells. |

---

## 9. Geometric Design Opportunities (Purposeful Brand Identity + Strict Restraint)

Dalilak already possesses a pure-CSS/SVG, zero-JS geometric primitive library (`src/components/shared/geometric/hex-surface.tsx`: `HexIconBadge`, `HexNumberStamp`, `HexAvatarFrame`, `HexSectionDivider`, `HoneycombAccentPattern`) and two proven mobile geometric successes:
- **`HoneycombCategoryGrid` on `/ar/categories` & `/ar` (`t070_home-ar_categories_320.png`):** Interlocking 2-1-2 hexagonal tiles fit even `320px` cleanly with `0px` overflow while dramatically improving space efficiency over 5 stacked rectangular cards.
- **2-Column Geometric Subcategory Cards on `/ar/categories/[slug]` (`t070_category-detail_std-mobile-375.png`):** Compact `2×2` grid pairing `HexIconBadge` + `HexNumberStamp` keeps the entire page to `2.1` mobile screens while looking unmistakably like Dalilak.

### 9.1 High-Value Geometric Opportunities on Mobile

| Area / Component | Current Rectangular / Cluttered Problem | Proposed Geometric Alternative | Concrete Mobile Usability Benefit |
| :--- | :--- | :--- | :--- |
| **1. `ServiceCard` & `ServiceDetail` Fallback Cover** | `ServiceCard` uses honeycomb + `HexIconBadge` (with duplicate category text), while `ServiceDetail` and `FloatingShowcaseCarousel` use generic square grids + rounded squares. | Standardize a compact **Layered Honeycomb Thumbnail Strip** (for mobile `88×88px` horizontal service list cards) and unified **Hexagonal Hero Medallion** on `ServiceDetail` fallback covers—removing duplicate text labels. | Cuts mobile `/services` scroll depth by ~45% while establishing instant visual continuity from list card → detail page. |
| **2. `ProviderProfile` Hero Avatar & Metadata Strip** | Generic square-grid banner + giant circular avatar + 4 vertically stacked full-width rectangular metadata boxes (`~340px` tall). | Use **`HexAvatarFrame`** (`size-18` with verified corner notch) overlapping a compact `h-24` subtle honeycomb banner, paired with a **`2×2` Asymmetric Compact Metadata Grid** with `HexIconBadge` (`size="xs"`) markers. | Saves `~220px` above the fold on mobile AND visually unifies `/providers` (`ProviderCard`) with `/providers/[slug]`. |
| **3. Dashboard KPI Stats (`CustomerStats`, `ProviderStats`, `AdminOverview`)** | `grid gap-4 sm:grid-cols-2 lg:grid-cols-4` collapses to **4 tall stacked rectangular boxes** (`p-6` each) on `<640px`, pushing primary tasks 2–3 screens down. | Build a reusable **`CompactGeometricKpiTile`** (`grid-cols-2 gap-2.5 lg:grid-cols-4`, `p-3.5`) with a subtle corner `HoneycombAccentPattern` veil, compact `HexIconBadge` (`sm`), bold numeric metric, and concise 1-line label. | Cuts dashboard KPI height on mobile by **>55%** so Customers see Active Requests and Providers see Incoming Requests immediately on screen 1! |
| **4. Multi-Step Form Progress (`RequestForm`, `ProviderOnboardingJourney`)** | `RequestForm` uses generic circular numbers; `ProviderOnboardingJourney` renders an awkward `2+2+1` 5-box grid (`~240px` tall) above every step. | Use a single compact horizontal **Connected Hex-Node Step Bar** (`HexNumberStamp` `01`–`05` joined by a thin Petrol progress track, showing active step title below on `<640px`). | Reclaims `~180px` above the fold on every onboarding step and visually connects workflows to Dalilak's `HowItWorks` language. |
| **5. `HoneycombCategoryGrid` Inner Icons** | Puts **circular** icon badges inside **hexagonal** tiles (`t070_home-ar_categories_320.png`). | Swap inner circles for soft **`HexIconBadge` (`variant="subtle"`)** so the nested geometry is concentric and crisp. | Tighter visual cohesion with zero layout or performance cost. |
| **6. Empty States & 404 Page (`not-found.tsx`, Empty Lists)** | `not-found.tsx` has zero geometric character; `RequestList` and `/search` empty states use huge `p-10` dashed boxes with circular icons. | Compact **`p-5 sm:p-8` Layered Geometric Empty State** centered around a `layered` `HexIconBadge` (`size="lg"`) + concise copy + 1–2 `>=44px` action buttons. | Eliminates oversized empty-box voids on mobile while matching T-071's `RouteErrorBoundary`. |

### 9.2 Honest Restraint: Where Conventional Rectangular Layouts MUST Remain

Geometric design must serve usability and brand recognition—**never** force awkward polygons onto functional interfaces. Keep clean, conventional, high-legibility rectangular structures in ALL of the following areas:
- **All Form Inputs, Textareas, Selects, OTP Boxes, and File Dropzones:** Standard rounded rectangles (`rounded-xl`, `h-11`/`h-12`, `16px` text) maximize horizontal typing width on `320–375px` screens and match mobile OS expectations.
- **Payment & Bank Transfer Cards (`RequestPaymentPanel`, `/provider/payment-methods`):** IBANs, Kuraimi account numbers, beneficiary names, monetary amounts, and uploaded receipt proofs require clinical clarity, scannable tabular rows, and unmistakable copy/verify controls—zero decorative distortion.
- **Request Status Timelines, Reviews & Long Text Descriptions:** Standard vertical prose and timeline rails ensure effortless Arabic RTL reading flow and clean line-wrapping.
- **Admin Data Tables, Audit Logs, and Filter Panels:** Structured lists/cards and bottom sheets prioritize rapid scanning and error-free moderation over visual flair.
- **Authentication Cards (`/login`, `/register`):** Clean focused rectangular cards preserve trust and minimize cognitive load during credential entry.

---

## 10. Mobile Performance Findings

> **Measurement Integrity Note:** No Lighthouse scores, LCP/INP/CLS timings, or synthetic throttling benchmarks were fabricated in this read-only audit. Every finding below is strictly grounded in verified bundle/source inspection and live Playwright timing/DOM telemetry.

### 10.1 Verified Strengths (Preserve)
- **Self-Hosted Subsetted Variable Font (`Cairo`):** Loaded via 3 `unicode-range` `.woff2` subsets (`cairo-arabic.woff2`, `cairo-latin-ext.woff2`, `cairo-latin.woff2`) with `font-display: swap`—zero external Google Fonts round-trips on slow Yemeni networks.
- **Zero Broken Images & Good `next/image` Usage:** `0` broken images across all 13 live routes × 5 viewports; `MediaLightbox` is already lazily loaded via `dynamic()`, and `PublicHeader` already lazy-loads `NotificationDropdown`, `UserMenu`, and `HeaderSearchPanel`.
- **Zero Client Runtime Errors:** `0` uncaught JS exceptions across all 65+ live viewport checks.

### 10.2 Verified Mobile Performance Bottlenecks

1. **15 Monolithic Client Components (`741` to `2,508` lines each):**
   Static AST/line scanning confirmed massive `"use client"` files that inflate mobile JS parse, compile, and hydration work on mid-range Android devices:
   - `provider-onboarding-journey.tsx` — **`2,508` lines** (all 5 onboarding stages + first service + portfolio + qualifications in 1 client file)
   - `header-search-panel.tsx` — **`1,998` lines**
   - `request-payment-panel.tsx` — **`1,922` lines** (provider terms + customer channels + receipt upload + lightbox + review actions)
   - `category-table.tsx` — **`1,414` lines** (+ `subcategory-manager.tsx` `910` lines = `2,324` lines hydrated together on `/admin/categories`)
   - `floating-showcase-carousel.tsx` — **`1,279` lines** (runs directly below the Hero on every Homepage visit!)
   - `public-provider-profile.tsx` — **`1,114` lines**
   - `service-form.tsx` — **`1,103` lines**
   - `provider-profile-form.tsx` — **`1,031` lines**
   - `category-navigation-dropdown.tsx` — **`987` lines**
   - `request-form.tsx` (`907`), `unified-search-view.tsx` (`904`), `public-service-detail.tsx` (`804`), `provider-payment-methods-manager.tsx` (`790`), `motion-primitives.tsx` (`741`).
2. **Three Overlapping Motion Stacks + Mobile GSAP Overhead (`~137 KB`):**
   - The project ships **`motion` (`motion/react`)**, **`gsap` + `ScrollTrigger`**, AND **`lenis`** in `package.json`.
   - Even though `HomepageScrollExperience` and `HomeSectionStage` defer importing `@/lib/gsap` until after mount (`setTimeout(..., 0)`), they **still download, parse, and attach scrubbed `ScrollTrigger` listeners on ALL mobile devices** (`isCompact: "(max-width: 1023px) and (prefers-reduced-motion: no-preference)"`) just to nudge sections by `8–14px`!
   - **Recommendation:** Gate GSAP strictly to desktop (`(min-width: 1024px) and (pointer: fine)`), letting mobile use zero-JS CSS or lightweight IntersectionObserver reveals.
3. **Continuous 60fps `requestAnimationFrame` Physics Loop Below Mobile Hero:**
   - `FloatingShowcaseCarousel` (`1,279` lines) executes continuous `rAF` transform/momentum calculations on mobile right under the Hero, competing with scroll gestures and burning smartphone battery while visually clipping adjacent cards.
   - **Recommendation:** On `<768px`, render a lightweight CSS `snap-x snap-mandatory overflow-x-auto` card strip with zero `rAF` loop.
4. **Measured `926ms` First-Tap Freeze on `MobileNavigationDrawer`:**
   - Because `PublicHeader` lazily downloads `MobileNavigationDrawer` via `dynamic()` only *after* the user taps the hamburger icon, live production measured **`926ms`** between tap and visible drawer—feeling sluggish/unresponsive on mobile.
   - **Recommendation:** Either inline the lightweight drawer shell (keeping `Motion`/icons tiny) OR prefetch the drawer chunk on idle (`requestIdleCallback` / `onTouchStart`) so opening responds in `<100ms`.
5. **`DashboardHeader` Bypasses Code-Splitting:**
   - Unlike `PublicHeader`, `src/components/layouts/dashboard-header.tsx` explicitly suppresses lint rules (`// eslint-disable-next-line no-restricted-imports`) to eagerly import `NotificationDropdown` and `UserMenu` on every Customer/Provider route load.
6. **Expensive Compositing Layers on Mobile:**
   - Stacked `backdrop-blur-xl` sticky pill header + `backdrop-blur-sm` card badges + `CardHoverSurface` pointer-tracking mousemove gradients mounted on touch devices add unnecessary GPU overdraw on budget smartphones. Gate `CardHoverSurface` pointer listeners to `(hover: hover) and (pointer: fine)` and use lighter solid/translucent surfaces (`bg-card/95`) on `<768px`.

---

## 11. Proposed Mobile-First Design Direction

### A. Core Mobile Design Principles
1. **Phone-First Hierarchy, Desktop-Expanded:** Design every screen first for **`375×812`** (stress-tested down to **`320×640`**). Only expand into multi-column grids, sticky sidebars, and hover micro-interactions at `md` (`768px`) and `lg` (`1024px`).
2. **Thumb-Zone First:** Keep primary workspace navigation in a **persistent bottom tab bar** (`<= 4–5` destinations) and keep primary conversion/form actions (`طلب الخدمة`, `حفظ ومتابعة`, `تطبيق الفلاتر`) in **sticky bottom action bars** or **bottom sheets** rather than top corners or far-bottom scroll destinations.
3. **Zero Micro-Targets, Zero Auto-Zoom:** Every tappable element meets **`>= 44×44px`** (either visually or via extended hit-area padding). Every text/number/search `<input>`, `<textarea>`, and `<select>` uses **`>= 16px` (`text-base`)** on mobile to permanently prevent iOS Safari zoom.
4. **High Information Density Without Cramping:** Replace tall 1-column mobile stacks with **2-column compact KPI tiles**, **compact horizontal mobile list-cards**, **collapsible optional sections** (e.g., optional English fields), and **segmented mobile tabs** (e.g., on `RequestDetails`), targeting **`<= 3.5–4.5` mobile screens** on core discovery pages instead of `7–9` screens.
5. **Instant Visual Feedback & Tactile Clarity:** Open drawers/sheets in `<100ms`, auto-focus search panels immediately on open, apply RTL/LTR horizontal edge-fade masks to every scrollable chip row, and make error/warning/success states unmistakably legible outdoors.

### B. Component Design Improvements
- **Cards:** Step down base padding to **`p-4 sm:p-6`** (`16px` mobile, `24px` tablet/desktop); eliminate double-nested card borders on `<640px`.
- **Lists vs Grids:** Use **horizontal list-cards** on mobile (`<640px`) for Services (`ServiceListCard`) and **compact summary cards** for Providers (`ProviderCompactCard`), expanding seamlessly to vertical 2-col (`sm`/`md`) and 3-col (`lg`) cards on larger screens.
- **Modals → Bottom Sheets on Mobile:** Upgrade `Dialog` / `Sheet` primitives so mobile filters, receipt uploads, and quick edit dialogs slide up as edge-to-edge **bottom sheets** (`rounded-t-2xl max-h-[88dvh] overflow-y-auto pb-[env(safe-area-inset-bottom)]`) with a `44×44px` close button, converting smoothly to centered dialogs on `sm+`.
- **Headers:** Make mobile `PublicHeader` compact (`56px`, flush-sticky or minimal `px-3` top bar) showing Menu + Logo + Search + **visible compact Sign-In/Account trigger** on all phones; fix `AuthShell` to a 3-item collision-free top bar with zero duplicate logo; show primary nav links starting at `md` (`768px`) tablet width.

### C. Geometric Visual Identity Rules
- Use **one unified icon-container shape**: `HexIconBadge` for feature, category, step, KPI, and empty-state emblems; `rounded-xl` uniformly for utility toolbar icons (Search, Theme, Language, Menu, Close—no random circle-next-to-square mismatches!).
- Use **`HexAvatarFrame`** consistently for provider identities on BOTH `/providers` cards AND `/providers/[slug]` hero profiles.
- Reserve **honeycomb & geometric patterns** for brand touchpoints (Hero, Category Honeycomb, `CategoryDetail`, `HowItWorks`, KPI corner veils, empty states)—never inside dense forms, bank details, or tables.

### D. Responsive Breakpoint Rules

| Tier | Breakpoint | Column Strategy | Navigation Pattern | Spacing & Typography |
| :--- | :--- | :--- | :--- | :--- |
| **Small & Standard Mobile** | `320px–430px` (`default`) | `1-col` forms/lists; **`2-col`** KPIs, metadata tiles, subcategory cards; horizontal snap-scroll for featured home cards. | Compact `56px` top bar + **Persistent Mobile Bottom Nav** (Public & Workspaces) + Bottom Sheets for filters/actions. | Container `px-3.5`/`px-4`; Card `p-4`; Inputs `16px`/`h-11`; Body `14–16px`; Min readable label `12px`; Touch `>=44px`. |
| **Tablet** | `640px–1023px` (`sm`/`md`) | `2-col` service/provider grids, `2-col` form field pairs (AR+EN side-by-side), `2-col` or `4-col` stats. | Full top header with **visible primary nav links at `768px`** (`md:flex`); side drawer or compact rail for dashboards. | Container `px-6`; Card `p-5`/`p-6`; Centered modals (`max-w-lg max-h-[85dvh]`). |
| **Desktop** | `>=1024px` (`lg`/`xl`) | `3-col` directories, `12-col` split (`7/5` or `8/4`) with sticky sidebars for `ServiceDetail`, `ProviderProfile`, `RequestDetails`, `Search`. | Floating pill `PublicHeader` (`76px`), persistent `DashboardSidebar` / `AdminSidebar`, rich desktop hover tilts & GSAP choreography. | Container `max-w-7xl px-8`; Card `p-6`; Editorial display scale (`H1` up to `52px`). |

### E. Strict Brand Identity Preservation
Every improvement preserves 100% of Dalilak's approved visual identity:
- **Core Brand Palette:** Deep Petrol `#102A36`, Primary Petrol `#17485A`, Secondary Petrol Blue `#34798A`, Silver `#C5D4D9`, Cool White `#F4F7F8` (plus Dark Petrol canvas `#0A151B` / `#142B35`).
- **Semantic Status Distinction (Brand-Harmonized):** Keep primary brand interactions strictly Petrol & Silver while introducing **restrained, high-contrast status accents** ONLY for semantic alerts/badges/errors (e.g., muted Crimson `#B42318` / `#FDA29B` for destructive/errors, deep Forest Teal `#0F6E56` for confirmed/verified success, warm Ochre/Amber `#B54708` for warnings/pending)—paired with distinct icons and left/right accent borders so errors never blend into normal Petrol text!
- **Typography:** Unified self-hosted **`Cairo`** across Arabic (RTL) and English (LTR).
- **Themes & Languages:** Full Light/Dark parity and logical CSS (`ms-*`/`me-*`/`ps-*`/`pe-*`/`start-*`/`end-*`) for seamless AR RTL & EN LTR support.

---

## 12. Recommended Reusable Design System

To stop ad-hoc per-page Tailwind drift (`33` files overriding button sizes, `27` files repeating `p-6`, `13` raw `<select>`s, `299` sub-12px overrides), standardize the following reusable mobile-first tokens and primitives in `src/styles/globals.css` and `src/components/ui/` + `src/components/shared/`:

### 12.1 Standardized Mobile-First Tokens

| Token Group | Mobile (`<640px`) Standard | Tablet / Desktop (`>=640px`) | Rule / Implementation |
| :--- | :--- | :--- | :--- |
| **Touch Target Minimum** | `min-h-11 min-w-11` (`44×44px`) | `h-10` (`40px`) acceptable for compact desktop density (`sm:h-10`) | Default `Button` `default` = `h-11 sm:h-10`; `sm` = `h-10 sm:h-9` (with `min-h-11` hit-area on coarse pointers); `icon` = `size-11 sm:size-10`. Ban `size-7`/`h-7`/`h-8` on mobile interactive buttons! |
| **Form Field Ergonomics** | `h-11` (`44px`), **`text-base` (`16px`)** | `sm:h-10 sm:text-sm` (`14px`) | Eliminates 100% of iOS Safari auto-zoom globally via `Input`, `Textarea`, and `SelectTrigger` primitives! |
| **Typography Scale Floor** | **Body:** `14–16px` (`text-sm`/`text-base`) · **Meta/Badges:** **`>=12px` (`text-xs`)** · **Page `H1`:** `22–26px` (`text-[1.375rem]`–`text-[1.65rem]`) · **Hero `H1`:** `28–32px` | **Page `H1`:** `30px` (`sm:text-3xl`) · **Hero `H1`:** `48–52px` | Ban `text-[9px]`, `text-[10px]`, and `text-[11px]` for readable Arabic sentences/metadata; allow `11px` ONLY for numeric counters/micro-stamps (`HexNumberStamp`). |
| **Card Padding Scale** | **`p-4`** (`16px`) outer, `gap-3` (`12px`) inner | **`sm:p-6`** (`24px`) outer, `sm:gap-4` inner | Bake `p-4 sm:p-6` directly into `CardHeader`, `CardContent`, and `CardFooter` in `src/components/ui/card.tsx`! |
| **Utility Icon Shape** | `rounded-xl` (`12px`) uniformly | `rounded-xl` uniformly | All utility controls (Menu, Search, Theme, Language, Close, Notifications) share identical `rounded-xl` geometry; brand/category emblems use `HexIconBadge`. |
| **Section Scroll Anchor** | `scroll-mt-20` (`80px`) | `sm:scroll-mt-24` (`96px`) | Prevents sticky `PublicHeader` from ever overlapping section headings when scrolled into view. |

### 12.2 New / Upgraded Shared Mobile-First Primitives to Build

1. **`<BottomSheet>` (or responsive `mobileVariant="sheet"` on `DialogContent`):** Edge-to-edge bottom-docked modal on `<640px` (`rounded-t-2xl max-h-[88dvh] overflow-y-auto pb-[env(safe-area-inset-bottom)]`) with subtle drag handle and `44×44px` close button; centered modal on `sm+`. Powers `SearchFilterDrawer`, Receipt Upload, Payment Method Form, and Admin Category/Subcategory Modals.
2. **`<MobileBottomNav>`:** Lightweight, safe-area-aware (`pb-[env(safe-area-inset-bottom)]`) fixed bottom tab bar (`lg:hidden`, `h-16`) with 3 role-aware presets:
   - **Public:** `الرئيسية` (Home), `الخدمات` (Services), `بحث` (Search), `مقدمو الخدمات` (Providers), `حسابي / دخول` (Account/Login).
   - **Customer:** `لوحتي` (Dashboard), `طلباتي` (Requests + badge), `استكشاف` (Services), `ملفي` (Profile).
   - **Provider:** `لوحتي` (Dashboard), `الطلبات` (Incoming + badge), `خدماتي` (Services), `المدفوعات` (Payments), `ملفي` (Profile).
3. **`<StickyMobileActionBar>`:** Fixed bottom conversion bar (`lg:hidden`, safe-area padded, `bg-card/95 border-t shadow-lg`) for primary mobile actions on `ServiceDetail` (Price + Request + WhatsApp), `ProviderProfile` (Request + Contact), `RequestDetails` (Accept/Start/Complete), and long Forms (Prev / Save / Submit).
4. **`<ScrollableChipStrip>`:** Reusable horizontal scroll strip (`flex-nowrap overflow-x-auto dalilak-no-scrollbar`) with automatic RTL/LTR edge gradient fade masks (`mask-image`) so clipped chips visually invite horizontal swiping instead of looking broken.
5. **`<CompactGeometricKpiGrid>`:** Standardized `grid-cols-2 gap-2.5 lg:grid-cols-4` stat grid with `HexIconBadge` (`sm`) + numeric metric + label, shared across `CustomerStats`, `ProviderStats`, and `AdminOverview`.
6. **`<OptionalTranslationGroup>`:** Collapsible mobile accordion (`+ إضافة المحتوى بالإنجليزية — اختياري`) that expands by default on `sm+` desktop 2-column forms while collapsing cleanly on `<640px` phones across `ServiceForm`, `ProviderProfileForm`, `ProviderOnboardingJourney`, and `PortfolioManager`.
7. **`<WorkspaceShell>`:** Unified layout component replacing the copy-pasted `CustomerLayout` & `ProviderLayout`, integrating `<MobileBottomNav>` and code-split `DashboardHeader`.

---

## 13. Prioritized Implementation Roadmap

The roadmap organizes all **38 identified issues** into **24 actionable, non-overlapping engineering tasks** grouped into the **7 required implementation categories**. Every task preserves existing database schemas, RLS policies, authentication logic, and payment business rules unless explicitly fixing a verified UI routing bug (`MF-02`).

---

### Category 1: Critical Mobile Usability Fixes

#### `MF-01` — Fix `320px` AuthShell Header Logo Collision, Duplicate Logo & Missing `<h1>`
- **Objective:** Eliminate physical text/logo overlap on small mobile auth pages and establish proper semantic heading hierarchy.
- **Affected Pages / Components:** `/login`, `/register`, `/forgot-password`, `/reset-password` (`AuthShell`, `LoginForm`, `RegisterForm`, `ForgotPasswordForm`, `ResetPasswordForm`).
- **Actual Target Files:** `src/features/authentication/components/auth-shell.tsx`, `src/features/authentication/components/login-form.tsx`, `src/features/authentication/components/register-form.tsx`, `src/features/authentication/components/forgot-password-form.tsx`, `src/features/authentication/components/reset-password-form.tsx`.
- **Problem:** At `320×640`, 4 uncollapsed controls in `AuthShell` crush the Dalilak BrandLogo link to `w: 7px`, causing `"العودة للتصفح"` to physically draw over the brand logo (`t070_login_small-mobile-320.png`). A duplicate 2nd logo wastes `~85px` below it, `SkipToContentLink` is missing, and all 4 auth pages lack an `<h1>` (`h1=none`).
- **Recommended Solution:** Replace the 4-item mobile header with a clean 3-item bar (`44×44px` Back icon button + single BrandLogo + compact Language/Theme group), remove the duplicate logo above the card, import the canonical `components/navigation/language-switcher.tsx`, add `SkipToContentLink`, and render each auth card title as an `<h1>`.
- **Dependencies:** None (can ship immediately).
- **Priority:** **P0**
- **Estimated Complexity:** **Low**

#### `MF-02` — Fix Draft Provider Onboarding Redirect Dead-End (`/workspace`)
- **Objective:** Allow draft providers (`is_published === false`) to resume their 5-step onboarding journey from `/workspace` instead of being bounced to `/provider/dashboard`.
- **Affected Pages / Components:** `/workspace` (`ProviderWorkspacePage`).
- **Actual Target Files:** `src/app/[locale]/(provider)/workspace/page.tsx`.
- **Problem:** Lines `63–68` unconditionally redirect whenever `workspace.hasProviderProfile === true`, blocking unpublished draft providers who saved Step 1 from returning to `/workspace` to complete onboarding.
- **Recommended Solution:** Guard redirect with `if (workspace.hasProviderProfile && workspace.providerProfile?.isPublished)` so only published providers redirect to `/provider/dashboard`, while draft providers resume seamlessly inside `ProviderOnboardingJourney`.
- **Dependencies:** None.
- **Priority:** **P0**
- **Estimated Complexity:** **Low**

#### `MF-03` — Upgrade Global UI Primitives (`Input`, `Textarea`, `Select`, `Button`, `Card`) for Mobile Ergonomics
- **Objective:** Permanently eliminate iOS Safari input auto-zoom (`<16px`), enforce `>=44px` mobile touch targets across default controls, and step down desktop-first `p-6` card padding on phones.
- **Affected Pages / Components:** Entire platform (`100%` of forms, directories, auth pages, dashboards, and `27` card-heavy files).
- **Actual Target Files:** `src/components/ui/input.tsx`, `src/components/ui/textarea.tsx`, `src/components/ui/select.tsx`, `src/components/ui/button-variants.ts`, `src/components/ui/card.tsx`, `src/components/ui/tabs.tsx`, `src/features/search/components/search-bar.tsx`.
- **Problem:** Every `<input>` computes to `12–14px` (triggering iOS Safari auto-zoom); `Button` `sm`/`default`/`icon` (`36–40px`) drive `73%–97%` sub-44px failure rates; `Card` hardcodes `p-6` (`24px`) stealing `25%` of width on `320px` screens; `TabsList` lacks `overflow-x-auto max-w-full`.
- **Recommended Solution:** Set `Input`/`Textarea`/`SelectTrigger` defaults to `h-11 text-base sm:h-10 sm:text-sm`; set `Button` mobile defaults to `default: h-11 sm:h-10`, `icon: size-11 sm:size-10`, `sm: h-10 sm:h-9`; update `CardHeader`/`CardContent`/`CardFooter` to `p-4 sm:p-6`; add `max-w-full overflow-x-auto` to `TabsList`; audit and raise sub-44px overrides (`size-7`/`h-7`/`h-8`) in high-traffic controls (carousel dots, header buttons, payment copy buttons, `"Forgot password?"`).
- **Dependencies:** None (foundational Wave 1 task).
- **Priority:** **P0**
- **Estimated Complexity:** **Medium**

#### `MF-04` — Upgrade `Dialog` Primitive with Mobile Scroll-Safety & Responsive Bottom Sheet Mode
- **Objective:** Prevent modals from clipping on `320×640` screens / open mobile keyboards and convert mobile filter & form dialogs into thumb-friendly bottom sheets.
- **Affected Pages / Components:** `SearchFilterDrawer`, Delete Service/Portfolio confirmations, Admin Category/Subcategory modals, Receipt Upload / Payment Method modals.
- **Actual Target Files:** `src/components/ui/dialog.tsx`, `src/features/search/components/search-filter-drawer.tsx`, `src/features/admin/categories/components/category-table.tsx`, `src/features/admin/categories/components/subcategory-manager.tsx`.
- **Problem:** `DialogContent` centers vertically with `p-6` and NO default `max-h-[88dvh] overflow-y-auto` plus a `size-8` (`32×32px`) close button; `SearchFilterDrawer` opens as a floating desktop dialog with misleading `"عرض 0 نتيجة"` on unfiltered `/search`.
- **Recommended Solution:** Add default `max-h-[88dvh] overflow-y-auto p-4 sm:p-6` and a `size-11 sm:size-9` close trigger to `DialogContent`; add a `mobileVariant="sheet"` prop rendering a bottom-docked sheet (`fixed inset-x-0 bottom-0 top-auto translate-y-0 rounded-t-2xl pb-[env(safe-area-inset-bottom)]`) on `<640px`; adopt `mobileVariant="sheet"` in `SearchFilterDrawer` and fix empty-query CTA text (`"تطبيق الفلاتر"` when no query is entered).
- **Dependencies:** `MF-03`.
- **Priority:** **P0**
- **Estimated Complexity:** **Medium**

#### `MF-05` — Eliminate `926ms` Mobile Navigation Drawer Lag & Fix `100%` Sub-44px Drawer Targets
- **Objective:** Make the mobile menu open instantaneously (`<100ms`) with comfortable `>=44px` touch rows.
- **Affected Pages / Components:** `PublicHeader`, `DashboardHeader`, `MobileNavigationDrawer`.
- **Actual Target Files:** `src/components/layouts/public-header.tsx`, `src/components/layouts/dashboard-header.tsx`, `src/components/navigation/mobile-navigation-drawer.tsx`.
- **Problem:** Lazy-loading `MobileNavigationDrawer` on first click caused a measured `926ms` freeze on live production, and `11/11` (`100%`) interactive links/buttons inside the drawer measured `36–40px` (`<44px`).
- **Recommended Solution:** Prefetch the `MobileNavigationDrawer` chunk on idle (`requestIdleCallback` / pointer hover/touchstart) or inline its lightweight drawer shell; upgrade all drawer links to `min-h-11` (`44px`), Close button to `size-11`, and Sign In / Sign Up CTAs to `h-11`/`h-12`.
- **Dependencies:** `MF-03`.
- **Priority:** **P0**
- **Estimated Complexity:** **Low**

#### `MF-06` — Add Responsive Mobile Card View to Admin Platform Settings Audit Log Table
- **Objective:** Eliminate raw horizontal HTML table overflow/scrolling on `/admin/settings` for mobile admins.
- **Affected Pages / Components:** `/admin/settings` (`PlatformSettingsPanel`).
- **Actual Target Files:** `src/features/admin/settings/components/platform-settings-panel.tsx`.
- **Problem:** Unlike `UserTable` (`md:hidden`) and `CategoryTable` (`lg:hidden`), `platform-settings-panel.tsx:571-609` renders a raw `<table>` with zero mobile card fallback.
- **Recommended Solution:** Wrap the desktop table in `hidden md:block` and render a clean `md:hidden space-y-3` stacked audit-log card list displaying Timestamp, Admin Actor, Setting Key, and Old → New value diff.
- **Dependencies:** `MF-03`.
- **Priority:** **P1**
- **Estimated Complexity:** **Low**

---

### Category 2: Major Mobile Layout Improvements

#### `MF-07` — Introduce Persistent Role-Aware `<MobileBottomNav>` & Consolidate Workspace Layouts
- **Objective:** Bring primary navigation into the smartphone thumb zone across Public, Customer, and Provider experiences and eliminate the 17-link drawer scroll problem.
- **Affected Pages / Components:** Public pages, all Customer pages, all Provider pages (`PublicLayout`, `CustomerLayout`, `ProviderLayout`, `DashboardHeader`).
- **Actual Target Files:** New `src/components/navigation/mobile-bottom-nav.tsx`, new `src/components/layouts/workspace-shell.tsx`, `src/components/layouts/public-header.tsx`, `src/components/layouts/customer-layout.tsx`, `src/components/layouts/provider-layout.tsx`, `src/components/layouts/dashboard-header.tsx`.
- **Problem:** Zero bottom navigation exists anywhere in Dalilak; `<640px` PublicHeader hides Sign In / Sign Up & Language completely; authenticated users must open a top-corner drawer with up to 17 `36px` links; `CustomerLayout` & `ProviderLayout` are copy-pasted duplicates.
- **Recommended Solution:** Build `<MobileBottomNav>` (`lg:hidden`, safe-area padded, `48px` hit targets) with Public (`Home`, `Services`, `Search`, `Providers`, `Account/Login`), Customer (`Dashboard`, `Requests`, `Explore`, `Profile`), and Provider (`Dashboard`, `Requests`, `Services`, `Payments`, `Profile`) presets; add bottom content clearance (`pb-20 lg:pb-0`); unify `CustomerLayout` & `ProviderLayout` into `<WorkspaceShell>` and simplify `DashboardHeader` on `320px`.
- **Dependencies:** `MF-03`, `MF-05`.
- **Priority:** **P1**
- **Estimated Complexity:** **High**

#### `MF-08` — Reduce Mobile Homepage Height (`5,737px` → `~3,600px`) & Add Hero Search Entry
- **Objective:** Eliminate excessive vertical scrolling on the mobile Homepage (`9.3×` on `320px` / `7.1×` on `375px`), add immediate Hero search access, and fix sticky header scroll-overlap.
- **Affected Pages / Components:** Homepage (`HeroSection`, `FloatingShowcaseCarousel`, `CategorySection`, `FeaturedProviders`).
- **Actual Target Files:** `src/features/home/components/hero-section.tsx`, `src/features/home/components/featured-providers.tsx`, `src/features/home/components/category-section.tsx`, `src/features/home/components/floating-showcase-carousel.tsx`.
- **Problem:** `FeaturedProviders` alone consumes `2,296px` (`2.8` screens — 40% of the Homepage!) by stacking 6 full-width cards vertically; Hero has no inline search pill; scrolling to `#categories` lets the floating header overlap the title (`t070_home-ar_categories_320.png`).
- **Recommended Solution:** Convert `FeaturedProviders` on `<640px` to a snap-scrolling horizontal strip (`snap-x snap-mandatory`, `w-[82vw]` compact cards + final "View All Specialists" tile), saving `~1,650px`; add a compact Hero search trigger pill on mobile; add `scroll-mt-24` to all homepage sections; replace `FloatingShowcaseCarousel` `rAF` physics on `<768px` with lightweight native CSS snap cards and `44×44px` pagination hit zones.
- **Dependencies:** `MF-03`, `MF-16`.
- **Priority:** **P1**
- **Estimated Complexity:** **Medium**

#### `MF-09` — Compact Mobile Directory Cards (`/services`, `/providers`) & Upgrade Empty `/search` Hub
- **Objective:** Double scannable results per mobile screen across directories (`5,675px` → `~3,100px` on `/services`) and eliminate the giant empty dashed box on `/search`.
- **Affected Pages / Components:** `/services`, `/providers`, `/search` (`ServiceCard`, `ProviderCard`, `PublicServicesDirectory`, `PublicProvidersDirectory`, `UnifiedSearchView`).
- **Actual Target Files:** `src/features/services/components/service-card.tsx`, `src/features/services/components/public-services-directory.tsx`, `src/features/providers/components/provider-card.tsx`, `src/features/providers/components/public-providers-directory.tsx`, `src/features/search/components/unified-search-view.tsx`.
- **Problem:** Mobile `ServiceCard` (`~420px`) & `ProviderCard` (`~360px`) show barely 1 card per screen; `ServiceCard` prints the category label twice inside fallback covers; `/search` shows a massive empty dashed box before 1-col category cards; directory header CTAs shrink to `h-8` (`32px`).
- **Recommended Solution:** Add a `<640px` horizontal `ServiceCard` layout (`88×88px` cover/hex thumb beside title, provider, city, price) and remove duplicate category label text; condense mobile `ProviderCard` (`160–190px` compact summary without nested experience boxes); replace the empty `/search` dashed box with an immediate `2-col` category explorer + popular services strip; standardize `/providers` onto shared `PaginationNav`.
- **Dependencies:** `MF-03`, `MF-04`.
- **Priority:** **P1**
- **Estimated Complexity:** **Medium**

#### `MF-10` — Add `<StickyMobileActionBar>` & Optimize Mobile Layouts on `/services/[id]` and `/providers/[slug]`
- **Objective:** Keep Request Service and Direct Contact (WhatsApp/Call) effortlessly reachable at any scroll depth on mobile detail pages and cut above-the-fold bloat.
- **Affected Pages / Components:** `/services/[id]` (`PublicServiceDetail`), `/providers/[slug]` (`PublicProviderProfile`).
- **Actual Target Files:** New `src/components/shared/sticky-mobile-action-bar.tsx`, `src/features/services/components/public-service-detail.tsx`, `src/features/providers/components/public-provider-profile.tsx`.
- **Problem:** `/services/[id]` (`4,462px`) duplicates breadcrumb + back link (`~110px`), stacks 4 specs vertically, and lacks a persistent bottom CTA once scrolled past the top banner; `/providers/[slug]` (`4,171px`) stacks 4 metadata boxes vertically, leaves `"طلب خدمة"` non-full-width, wraps 5 tabs onto 2 uneven rows, and buries Direct Contact `~3,500px` down.
- **Recommended Solution:** Add `<StickyMobileActionBar>` (`lg:hidden`) displaying Price + `"طلب هذه الخدمة"` (`44px+`) + WhatsApp/Call quick icon; replace duplicate mobile breadcrumb with a single back/share bar; convert 4 specs/metadata boxes to `grid-cols-2` on mobile; make `ProviderProfile` tabs a single-row horizontally scrollable sticky strip (`min-h-11`).
- **Dependencies:** `MF-03`, `MF-07`, `MF-16`.
- **Priority:** **P1**
- **Estimated Complexity:** **Medium**

#### `MF-11` — Convert Dashboard KPI Grids to Compact `2×2` Mobile Tiles & Reorder Provider/Customer Priorities
- **Objective:** Surface active/incoming requests on Screen 1 of mobile dashboards instead of burying them below 2–3 screens of 1-column stat rectangles.
- **Affected Pages / Components:** `/customer/dashboard`, `/provider/dashboard`, `/admin/dashboard` (`CustomerStats`, `ProviderStats`, `AdminOverview`, `ProviderDashboard`, `CustomerDashboard`).
- **Actual Target Files:** New `src/components/shared/compact-kpi-grid.tsx`, `src/features/customer-dashboard/components/customer-stats.tsx`, `src/features/customer-dashboard/components/customer-dashboard.tsx`, `src/features/provider-dashboard/components/provider-stats.tsx`, `src/features/provider-dashboard/components/provider-dashboard.tsx`, `src/features/admin/components/admin-overview.tsx`.
- **Problem:** Across `39` grid files, `sm:grid-cols-2` collapses to 1-column vertical stacks on `<640px`, making `ProviderDashboard` require ~3 screens of scrolling to reach Incoming Requests.
- **Recommended Solution:** Build `<CompactGeometricKpiGrid>` (`grid-cols-2 gap-2.5 lg:grid-cols-4`, `p-3.5`); reorder mobile `ProviderDashboard` to `[Compact Availability Bar] → [2×2 KPIs] → [Incoming Pending Requests] → [Collapsible Profile Completion]`.
- **Dependencies:** `MF-03`, `MF-07`.
- **Priority:** **P1**
- **Estimated Complexity:** **Medium**

#### `MF-12` — Re-Architect Mobile `RequestDetails` & Payment Flow into Segmented Tabs + Prominent Actions
- **Objective:** Prevent primary request actions (`Accept`/`Reject`/`Start`/`Complete`/`Cancel`) from being buried below `1,922` lines of payment UI on smartphones and fix tiny `28×28px` bank-copy targets.
- **Affected Pages / Components:** `/customer/requests/[id]`, `/provider/requests/[id]` (`RequestDetails`, `RequestPaymentPanel`, `RequestActions`, `RequestReviewSection`).
- **Actual Target Files:** `src/features/requests/components/request-details.tsx`, `src/features/payments/components/request-payment-panel.tsx`, `src/features/requests/components/request-review-section.tsx`.
- **Problem:** `lg:grid-cols-12` drops `RequestActions` & `RequestStatusTimeline` below the entire requirements + payment + review stack on mobile; beneficiary/account copy buttons are `size-7` (`28×28px`); Edit Review button is `h-7` (`28px`); 4 raw `<select>` elements break visual consistency.
- **Recommended Solution:** Surface `RequestActions` immediately below `RequestLifecycleBanner` on `<1024px` (or in `<StickyMobileActionBar>`); organize mobile `<1024px` content into 3 clean tabs (`التفاصيل`, `الدفع والإيصالات`, `السجل والتقييم`); raise all copy & review buttons to `44×44px`; open Receipt Upload in a mobile bottom sheet with `inputMode="decimal"`.
- **Dependencies:** `MF-03`, `MF-04`, `MF-10`, `MF-15`.
- **Priority:** **P1**
- **Estimated Complexity:** **High**

#### `MF-13` — Brand & Restore Navigation Chrome on Localized 404 Page (`/not-found`)
- **Objective:** Stop stranding mobile users on an empty unbranded 404 page with zero header, footer, or search recovery.
- **Affected Pages / Components:** `src/app/[locale]/not-found.tsx`.
- **Actual Target Files:** `src/app/[locale]/not-found.tsx`.
- **Problem:** Live test confirmed `hdr=0px` — zero `PublicHeader`, zero `PublicFooter`, only a single `40px` `"Back to Home"` button.
- **Recommended Solution:** Align layout with T-071's `RouteErrorBoundary` (`HexIconBadge`, concise bilingual recovery copy, `PublicHeader`/`PublicFooter` or compact branded bar) and offer `>=44px` buttons for `Home`, `Search Services`, and `Browse Categories`.
- **Dependencies:** `MF-03`.
- **Priority:** **P1**
- **Estimated Complexity:** **Low**

---

### Category 3: User Journey Improvements

#### `MF-14` — Streamline Mobile Multi-Step Forms (Collapsible English Fields, Compact Stepper, Sticky Submit Bar)
- **Objective:** Cut mobile form length by ~35% across Provider Onboarding, Service Creation, Service Requesting, and Profile Editing without altering any data schemas or validation rules.
- **Affected Pages / Components:** `/workspace/profile`, `/provider/services/new`, `/provider/services/[id]/edit`, `/customer/requests/new`, `/profile/edit`, `/provider/portfolio`.
- **Actual Target Files:** New `src/components/shared/optional-translation-group.tsx`, `src/features/providers/components/provider-onboarding-journey.tsx`, `src/features/providers/components/provider-profile-form.tsx`, `src/features/services/components/service-form.tsx`, `src/features/requests/components/request-form.tsx`, `src/features/users/components/profile-edit-form.tsx`, `src/features/portfolio/components/portfolio-manager.tsx`.
- **Problem:** Optional English Title/Headline/Bio/Description fields (including 5-row textareas) appear permanently expanded inline on mobile; `ProviderOnboardingJourney` renders a tall `2+2+1` 5-card grid above every step; `RequestForm` double-nests card borders (`p-6` + `p-4`); none of the long mobile forms pin their primary Submit/Next button.
- **Recommended Solution:** Build `<OptionalTranslationGroup>` (collapsed toggle on `<640px`, auto-expanded when English value already exists or on `sm+`); replace the 5-card mobile onboarding stepper with a single compact horizontal hex-node progress header (`الخطوة X من 5` + step sheet); flatten double-nested borders on `<640px` in `RequestForm`; pin primary Next/Save/Submit actions in `<StickyMobileActionBar>`.
- **Dependencies:** `MF-02`, `MF-03`, `MF-10`.
- **Priority:** **P1**
- **Estimated Complexity:** **High**

#### `MF-15` — Replace All 13 Raw HTML `<select>` Elements with Standardized Accessible `<Select>`
- **Objective:** Unify dropdown styling, RTL chevron mirroring, `44px` height, and `16px` mobile font-size across every form in the platform.
- **Affected Pages / Components:** Payment Terms & Receipt Forms, Provider Onboarding, Provider Profile Edit, Provider Qualifications, Provider Payment Methods, User Profile Edit.
- **Actual Target Files:** `src/features/payments/components/request-payment-panel.tsx` (×4), `src/features/providers/components/provider-onboarding-journey.tsx` (×4), `src/features/payments/components/provider-payment-methods-manager.tsx` (×2), `src/features/providers/components/provider-profile-form.tsx` (×1), `src/features/providers/components/provider-qualifications-manager.tsx` (×1), `src/features/users/components/profile-edit-form.tsx` (×1).
- **Problem:** 13 unstyled native `<select>` elements across 6 files clash visually with Radix `<Select>` used in `ServiceForm` and `SearchFilterPanel`.
- **Recommended Solution:** Replace all 13 raw `<select>` elements with the upgraded `src/components/ui/select.tsx` (`h-11 text-base sm:h-10 sm:text-sm`) — or a compact segmented pill toggle for 2-option fields (`preferredLocale` AR/EN).
- **Dependencies:** `MF-03`.
- **Priority:** **P1**
- **Estimated Complexity:** **Medium**

#### `MF-16` — Upgrade `HeaderSearchPanel` Mobile Focus & Add `<ScrollableChipStrip>` Edge-Fade Masks
- **Objective:** Ensure tapping Search opens the mobile keyboard immediately without a 10-box skeleton flash, and eliminate awkward mid-word edge clipping on horizontal chip strips.
- **Affected Pages / Components:** `HeaderSearchPanel`, Hero trust pillars, `/search` & `/providers` suggestion strips, `/categories/[slug]` switcher, `RequestList` status tabs.
- **Actual Target Files:** New `src/components/shared/scrollable-chip-strip.tsx`, `src/components/navigation/header-search-panel.tsx`, `src/features/home/components/hero-section.tsx`, `src/features/search/components/search-bar.tsx`, `src/features/categories/components/category-detail-view.tsx`, `src/features/requests/components/request-list.tsx`.
- **Problem:** `HeaderSearchPanel` returned `hasInputFocused: false` on mobile tap and flashed 10 tall skeleton rectangles (`534px` tall); horizontal pill strips hard-clip mid-word (`خدم`, `تطو`, `الخدمات`) with no visual scroll affordance.
- **Recommended Solution:** Synchronously focus the `<input>` inside the search trigger click handler (iOS Safari requires focus inside the user gesture callstack!) and show compact inline 1-row quick links while suggestions stream; wrap all horizontal strips in `<ScrollableChipStrip>` with RTL/LTR CSS gradient edge masks.
- **Dependencies:** `MF-03`.
- **Priority:** **P1**
- **Estimated Complexity:** **Medium**

---

### Category 4: Design System Standardization

#### `MF-17` — Resolve Semantic Status Color Collision (`--error`, `--warning`, `--success`) in `globals.css`
- **Objective:** Make form validation errors, payment rejection alerts, destructive actions, warnings, and verified success states unmistakably legible on mobile screens while honoring Dalilak's Petrol & Silver brand identity.
- **Affected Pages / Components:** All forms (`FormFieldError`), `Alert` variants, `Badge` variants, `RequestStatusBadge`, `RequestPaymentPanel` rejection banner, `UserMenu` Sign Out.
- **Actual Target Files:** `src/styles/globals.css` (lines `124–210` Light Mode & `.dark` equivalents).
- **Problem:** `--palette-light-success` (`#17485a`), `--warning` (`#29434d`), `--error`/`--destructive` (`#102a36`), and `--info` (`#34798a`) are all near-identical monochrome Petrol Blue shades—making error text look identical to normal `#102a36` body text!
- **Recommended Solution:** Keep primary/brand/surface tokens 100% Petrol Blue & Silver (`#102A36`/`#17485A`/`#34798A`/`#C5D4D9`/`#F4F7F8`), and assign restrained, WCAG AA-compliant semantic status hues for Light & Dark modes (deep Crimson `#B42318` / subtle `#FEF3F2` for error/destructive; deep Emerald Teal `#0F6E56` / `#ECFDF5` for success; warm Amber `#B54708` / `#FFFBEB` for warning; Secondary Petrol `#34798A` for info).
- **Dependencies:** None.
- **Priority:** **P1**
- **Estimated Complexity:** **Low**

#### `MF-18` — Enforce `12px` Mobile Typography Floor, Unify `H1` Scale & Deduplicate Shared Controls
- **Objective:** Eliminate illegible sub-12px Arabic copy (`299` occurrences across `79` files), standardize mobile `H1` sizing (`>=22px`), deduplicate `LanguageSwitcher`, unify icon-button shapes, and remove developer-facing `RTL`/`LTR` badges.
- **Affected Pages / Components:** `PublicHeader`, `PublicFooter`, `LanguageSwitcher`, `CategoryDetailView`, `ServiceCard`, `ProviderCard`, `RequestCard`, `UserDetails`.
- **Actual Target Files:** Delete duplicate `src/components/shared/language-switcher.tsx`, update `src/components/navigation/language-switcher.tsx`, `src/components/layouts/public-header.tsx`, `src/components/layouts/public-footer.tsx`, `src/features/categories/components/category-detail-view.tsx`, `src/features/admin/users/components/user-details.tsx`, plus batch typography cleanup across `src/features/`.
- **Problem:** `299` sub-12px text classes hurt mobile Arabic legibility (`107` nodes on Homepage); `PublicHeader` mixes circular Search with rounded-square Theme toggle; two duplicate `LanguageSwitcher` files exist; raw `RTL`/`LTR` and `تصنيف #1` badges leak internal metadata into consumer UI; `PublicFooter` links are `~16px` tall.
- **Recommended Solution:** Raise consumer readable text to `>=text-xs` (`12px`, keeping `11px` strictly for micro numeric stamps), raise mobile page `H1` floor to `22px`, standardize all utility icon buttons to `rounded-xl`, remove `src/components/shared/language-switcher.tsx`, strip `RTL`/`LTR` and `#1` sort-order badges, and give footer links `min-h-10`/`py-2` in a compact 2-column mobile footer grid.
- **Dependencies:** `MF-03`.
- **Priority:** **P2**
- **Estimated Complexity:** **Medium**

#### `MF-19` — Fix Mixed Arabic/English Localization in English Homepage Showcase (`/en`)
- **Objective:** Ensure English LTR visitors on `/en` do not see untranslated Arabic cities, names, and skill chips mixed inside English UI cards.
- **Affected Pages / Components:** `/en` Homepage (`FloatingShowcaseCarousel` + data fetcher).
- **Actual Target Files:** `src/features/home/components/floating-showcase-carousel.tsx`, `src/app/[locale]/page.tsx` (or home showcase query).
- **Problem:** Live capture `t070_home-en_std-mobile-375.png` verified mixed Arabic strings (`م. طارق باوزير`, `عدن — خور مكسر`, `تطوير المواقع`, `تطبيقات الجوال`) inside English showcase cards.
- **Recommended Solution:** Map Yemen city/area slugs via `YEMEN_CITIES_CATALOG` localized EN labels, prefer `headlineEn`/`titleEn`/`descriptionEn` cleanly, and render `dir="auto"` on user-authored Arabic proper nouns/skills so bidirectional punctuation never breaks on LTR.
- **Dependencies:** None.
- **Priority:** **P1**
- **Estimated Complexity:** **Low**

---

### Category 5: Geometric Visual Identity Improvements

#### `MF-20` — Unify Geometric Visual Language Across Profiles, Service Covers, Honeycomb Tiles & Step Indicators
- **Objective:** Replace clashing circular/square icon containers with Dalilak's consistent hexagonal primitives where they strengthen brand identity and save mobile vertical space.
- **Affected Pages / Components:** `ProviderProfile`, `ServiceDetail`, `HoneycombCategoryGrid`, `RequestForm`, `CategoryDetailView`.
- **Actual Target Files:** `src/features/providers/components/public-provider-profile.tsx`, `src/features/services/components/public-service-detail.tsx`, `src/features/categories/components/honeycomb-category-grid.tsx`, `src/features/requests/components/request-form.tsx`, `src/features/categories/components/category-detail-view.tsx`.
- **Problem:** `ProviderProfile` uses a circular avatar over a square grid (contradicting `ProviderCard`'s `HexAvatarFrame`); `ServiceDetail` fallback uses a square grid + rounded square (contradicting `ServiceCard`'s honeycomb + `HexIconBadge`); `HoneycombCategoryGrid` puts circles inside hexagons; `CategoryDetailView`'s hero CTA recruits providers instead of letting customers browse category services.
- **Recommended Solution:** Adopt `HexAvatarFrame` + compact `h-24` honeycomb cover on `ProviderProfile`; match `ServiceDetail`'s fallback cover to `ServiceCard`'s layered `HexIconBadge`; swap inner circles inside `HoneycombCategoryGrid` for subtle `HexIconBadge`; use `HexNumberStamp` in `RequestForm` stepper; make `CategoryDetailView`'s hero primary CTA customer-facing (`Browse Services in Category`).
- **Dependencies:** `MF-10`, `MF-14`.
- **Priority:** **P2**
- **Estimated Complexity:** **Medium**

#### `MF-21` — Add Interactive Auto-Scroll & Collapsible Category Accordions on Mobile `/categories`
- **Objective:** Make mobile honeycomb category taps immediately rewarding and cut `/categories` mobile scroll depth from `3,766px` (`4.6×`) to `~1,400px`.
- **Affected Pages / Components:** `/categories` (`CategoriesDirectory`).
- **Actual Target Files:** `src/features/categories/components/categories-directory.tsx`.
- **Problem:** Tapping a hexagon filters subcategories silently below the fold with no scroll feedback, and default `"all"` expands every category's complete subcategory list stacked vertically.
- **Recommended Solution:** Smoothly scroll to the active subcategory panel on mobile hexagon tap (`prefers-reduced-motion` aware) and collapse `"all"` category breakdowns on `<640px` into tappable geometric accordion headers showing subcategory count badges.
- **Dependencies:** `MF-03`, `MF-20`.
- **Priority:** **P3**
- **Estimated Complexity:** **Low**

---

### Category 6: Desktop & Tablet Refinements (Including Mobile Runtime Performance Splitting)

#### `MF-22` — Refactor Tablet (`768px`) Header Breakpoint & Refine Desktop `FloatingShowcaseCarousel` Card Bleed
- **Objective:** Utilize wide empty navbar space on `768px` tablets and eliminate visual card overlap behind the active showcase card on Tablet/Desktop.
- **Affected Pages / Components:** `PublicHeader` (`768px`), `FloatingShowcaseCarousel` (`768px` & `1440px`).
- **Actual Target Files:** `src/components/layouts/public-header.tsx`, `src/components/navigation/main-navigation.tsx`, `src/features/home/components/floating-showcase-carousel.tsx`.
- **Problem:** At `768px` (`t070_home-ar_tablet-768.png`), primary nav links stay hidden (`hidden lg:flex`) leaving an awkward blank stretch inside the header pill; on `768px` & `1440px`, inactive background showcase cards protrude behind the centered card's price/button footer.
- **Recommended Solution:** Reveal compact primary nav links at `md:flex` (`768px`); tighten desktop showcase z-depth/horizontal offset & mask opacity on background cards so adjacent buttons never visually bleed behind the active card.
- **Dependencies:** `MF-07`, `MF-08`.
- **Priority:** **P2**
- **Estimated Complexity:** **Low**

#### `MF-23` — Gate Mobile GSAP/Pointer-Hover Overhead & Code-Split Top Monolithic Client Components
- **Objective:** Reduce main-thread JS parse/hydration cost and scroll/battery pressure on mid-range smartphones without removing desktop animations.
- **Affected Pages / Components:** Homepage (`HomepageScrollExperience`, `HomeSectionStage`, `CardHoverSurface`), `DashboardHeader`, `ProviderOnboardingJourney` (`2,508` lines), `HeaderSearchPanel` (`1,998` lines), `RequestPaymentPanel` (`1,922` lines), `CategoryTable`/`SubcategoryManager` (`2,324` lines combined).
- **Actual Target Files:** `src/features/home/components/homepage-scroll-experience.tsx`, `src/features/home/components/home-scroll-choreography.tsx`, `src/components/shared/card-hover-surface.tsx`, `src/components/layouts/dashboard-header.tsx`, `src/features/providers/components/provider-onboarding-journey.tsx`, `src/features/payments/components/request-payment-panel.tsx`, `src/features/admin/categories/components/category-table.tsx`.
- **Problem:** GSAP (`~137 KB`) downloads and runs scrubbed ScrollTrigger on mobile (`isCompact`); `CardHoverSurface` attaches pointer tracking on touch cards; `DashboardHeader` eagerly imports `NotificationDropdown` & `UserMenu`; 5 monolithic client files exceed `1,279–2,508` lines.
- **Recommended Solution:** Restrict GSAP loading strictly to `(min-width: 1024px) and (pointer: fine)` (zero GSAP bundle download on phones!); gate `CardHoverSurface` listeners to `(hover: hover) and (pointer: fine)`; lazy-load `NotificationDropdown` & `UserMenu` inside `DashboardHeader` matching `PublicHeader`; split `ProviderOnboardingJourney` into 5 lazy step components and `RequestPaymentPanel` into modular sub-components.
- **Dependencies:** `MF-07`, `MF-08`, `MF-12`, `MF-14`.
- **Priority:** **P2**
- **Estimated Complexity:** **High**

---

### Category 7: Optional Visual Enhancements

#### `MF-24` — Polish Mobile Micro-Interactions, Notification Drawer Ergonomics & Footer Compact Grid
- **Objective:** Elevate perceived native-app polish across secondary mobile surfaces.
- **Affected Pages / Components:** `NotificationDropdown`, `NotificationList`, `PublicFooter`, `BottomSheet`, `MobileBottomNav`.
- **Actual Target Files:** `src/features/notifications/components/notification-dropdown.tsx`, `src/features/notifications/components/notification-list.tsx`, `src/components/layouts/public-footer.tsx`.
- **Problem:** `"Mark all as read"` inside `NotificationList` is `h-7` (`28px`); `PublicFooter` stacks 3 full vertical link columns instead of a compact 2-column mobile grid; bottom sheets can feel even more native with drag handles and tactile press feedback (`active:scale-[0.98]`).
- **Recommended Solution:** Raise `"Mark all as read"` to `min-h-10`/`44px`, add a mobile bottom-sheet presentation option for `NotificationDropdown` on `<640px`, convert `PublicFooter` link lists to a `grid-cols-2` mobile layout with `min-h-10` rows, and add subtle reduced-motion-safe active press feedback across bottom-nav & sheet controls.
- **Dependencies:** `MF-04`, `MF-07`, `MF-18`.
- **Priority:** **P3**
- **Estimated Complexity:** **Low**

---

## 14. Dependencies Between Tasks

### Visual Dependency Graph

```mermaid
flowchart TD
    subgraph Wave0["Wave 0: Immediate Pre-Launch Fixes (P0)"]
        MF01["MF-01: Fix 320px AuthShell & H1"]
        MF02["MF-02: Fix Draft Provider Redirect"]
        MF03["MF-03: Upgrade Core UI Primitives"]
        MF17["MF-17: Semantic Status Colors"]
    end

    subgraph Wave1["Wave 1: Mobile Ergonomics & Overlays (P0/P1)"]
        MF04["MF-04: Scrollable Dialog & Bottom Sheet"]
        MF05["MF-05: Instant Mobile Nav Drawer"]
        MF06["MF-06: Admin Settings Mobile Cards"]
        MF13["MF-13: Branded 404 Page"]
        MF15["MF-15: Replace 13 Raw Selects"]
        MF16["MF-16: Search Focus & Scroll Fade Masks"]
        MF19["MF-19: Fix EN Showcase Localization"]
    end

    subgraph Wave2["Wave 2: Mobile Navigation & High-Traffic Layouts (P1)"]
        MF07["MF-07: MobileBottomNav & WorkspaceShell"]
        MF08["MF-08: Compact Mobile Homepage"]
        MF09["MF-09: Compact Directory Cards & Search Hub"]
        MF10["MF-10: StickyMobileActionBar on Details"]
        MF11["MF-11: 2x2 Mobile Dashboard KPIs"]
        MF12["MF-12: Tabbed Mobile Request & Payment"]
        MF14["MF-14: Streamlined Mobile Forms"]
    end

    subgraph Wave3["Wave 3: Design System, Geometry & Performance (P2/P3)"]
        MF18["MF-18: 12px Floor & Deduplication"]
        MF20["MF-20: Unified Geometric Identity"]
        MF21["MF-21: Categories Mobile Accordions"]
        MF22["MF-22: Tablet Header & Desktop Showcase"]
        MF23["MF-23: Gate Mobile GSAP & Code-Split Monoliths"]
        MF24["MF-24: Footer Grid & Micro-Interaction Polish"]
    end

    MF03 --> MF04
    MF03 --> MF05
    MF03 --> MF06
    MF03 --> MF13
    MF03 --> MF15
    MF03 --> MF16
    MF03 --> MF18

    MF03 --> MF07
    MF05 --> MF07
    MF03 --> MF08
    MF16 --> MF08
    MF03 --> MF09
    MF04 --> MF09
    MF07 --> MF10
    MF16 --> MF10
    MF07 --> MF11
    MF04 --> MF12
    MF10 --> MF12
    MF15 --> MF12
    MF02 --> MF14
    MF10 --> MF14

    MF10 --> MF20
    MF14 --> MF20
    MF20 --> MF21
    MF07 --> MF22
    MF08 --> MF22
    MF07 --> MF23
    MF08 --> MF23
    MF12 --> MF23
    MF14 --> MF23
    MF04 --> MF24
    MF07 --> MF24
    MF18 --> MF24
```

### Recommended Execution Waves

| Wave | Tasks | Focus | Expected Mobile UX Impact |
| :--- | :--- | :--- | :--- |
| **Wave 0 (Launch Blockers)** | `MF-01`, `MF-02`, `MF-03`, `MF-17` | Fix `320px` auth collision, unblock draft provider onboarding, fix iOS auto-zoom & `44px` primitives, fix semantic error/status visibility. | Immediately eliminates broken visuals, iOS zoom frustration, and onboarding lockouts across all 37 routes. |
| **Wave 1 (Overlays & Inputs)** | `MF-04`, `MF-05`, `MF-06`, `MF-13`, `MF-15`, `MF-16`, `MF-19` | Instant drawer opening, bottom sheets, admin settings mobile cards, branded 404, unify selects, fix search auto-focus & chip clipping, fix `/en` showcase copy. | Fixes every broken mobile modal, table, drawer delay, and clipped horizontal bar. |
| **Wave 2 (Mobile-First Architecture)** | `MF-07`, `MF-08`, `MF-09`, `MF-10`, `MF-11`, `MF-12`, `MF-14` | Persistent Mobile Bottom Nav, `~40%` shorter Homepage/Directories, Sticky Detail CTA Bars, `2×2` KPI tiles, Tabbed Request/Payment view, Collapsible English form groups. | Transforms Dalilak from desktop-shrunk pages into a fast, thumb-first smartphone marketplace. |
| **Wave 3 (Cohesion & Speed)** | `MF-18`, `MF-20`, `MF-21`, `MF-22`, `MF-23`, `MF-24` | `12px` typography floor, unified hexagons/avatars, tablet nav, zero-GSAP mobile mode, monolith code splitting, footer & polish. | Elevates brand craftsmanship and lowers mobile JS/CPU overhead on mid-range devices. |

---

## 15. Critical Issues That Should Be Addressed Before Public Launch

The following **8 non-negotiable release gates** represent the minimum bar before opening Dalilak to broad public mobile traffic:

1. **Fix `320px` Auth Header Logo Collision (`MF-01` — P0):** On small smartphones (`320×640`), `"العودة للتصفح"` physically overlaps the Dalilak Brand Logo (`w: 7px`) right at the entry funnel (`/login`, `/register`, `/forgot-password`, `/reset-password`). Must pass clean visual inspection at `320×640` with zero overlap and valid `<h1>`.
2. **Fix Draft Provider Redirect Loop (`MF-02` — P0):** Unpublished draft providers (`hasProviderProfile: true, isPublished: false`) must NOT be redirected away from `/workspace` to `/provider/dashboard`; otherwise smartphone users who pause onboarding after Step 1 cannot easily resume activation.
3. **Eliminate Global iOS Safari Auto-Zoom & Upgrade Core Touch Targets (`MF-03` — P0):** Every visible `<input>`, `<textarea>`, and `<select>` across Auth, Search, Request, Service, and Payment flows must compute to **`>= 16px`** on mobile (`<640px`), and all primary interactive controls (`Button`, `Input`, header icons, carousel dots, bank-copy buttons) must meet **`>= 44×44px`**.
4. **Fix Unscrollable Mobile `Dialog` Clipping & Filter Drawer Copy (`MF-04` — P0):** Add default `max-h-[88dvh] overflow-y-auto` + `44px` close trigger to `DialogContent` so mobile keyboards and `320×640` screens never clip modal submit buttons, and fix the misleading `"عرض 0 نتيجة"` button label in `SearchFilterDrawer`.
5. **Eliminate `926ms` Mobile Navigation Drawer Lag (`MF-05` — P0):** Opening the primary hamburger menu must feel instant (`<100ms`), with `>=44px` tap targets on every drawer item.
6. **Restore Unmistakable Semantic Error & Status Contrast (`MF-17` — P1):** Form validation errors, rejected payment receipt banners, and destructive buttons must visually stand apart from regular Deep Petrol `#102A36` body text on bright mobile screens in both Light and Dark modes.
7. **Unbury Primary Mobile Request Actions (`MF-12` — P1):** On `/customer/requests/[id]` and `/provider/requests/[id]`, `Accept`, `Reject`, `Start Work`, `Complete`, and `Cancel` buttons must be visible near the top or pinned on mobile—never buried below `1,922` lines of payment panels.
8. **Fix Admin Settings Mobile Audit Table & Unbranded 404 Page (`MF-06`, `MF-13` — P1):** Add a `md:hidden` card view for `/admin/settings`'s audit `<table>` and restore branded navigation/recovery actions to `/[locale]/not-found.tsx`.

---

*End of Audit Report (`T-070`). Zero source files were modified during this audit.*
