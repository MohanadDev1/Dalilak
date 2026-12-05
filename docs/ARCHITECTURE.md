# Software Architecture — Dalilak

## 1. Architecture Overview

Dalilak is built on a **Feature-Based Architecture** layered atop the **Next.js App Router** (React Server Components + Server Actions) and **TypeScript (strict mode)**.

The architecture separates **routing & layout orchestration** (`src/app`), **domain business vertical slices** (`src/features`), and **domain-agnostic shared infrastructure** (`src/components`, `src/lib`, `src/hooks`, `src/config`, `src/types`, `src/styles`).

### Core Architectural Principles
1. **Server-First Execution**: All routes and components are React Server Components (RSC) by default. `"use client"` is added only at interactive leaf boundaries (stateful forms, modals, interactive filters, animations, maps).
2. **Feature Encapsulation**: Business logic, data access queries, server actions, validation schemas, and feature-specific UI live inside `src/features/<feature-name>`.
3. **Thin Routing Layer**: Files under `src/app/` are restricted to route composition, metadata generation, layout wrapping, and passing URL/search parameters into feature modules.
4. **Database Isolation**: UI components (both Server and Client) never construct raw database queries directly. All database access is encapsulated in feature-level server queries (`queries.ts`) and mutations (`actions.ts`).
5. **Single Account, Dual Mode**: In accordance with the core product business rule, a single authenticated user account can operate in **Customer (Service Seeker)** mode and activate **Provider** mode without separate credentials. Route groups `(customer)` and `(provider)` provide dedicated workspaces backed by the same identity.

```mermaid
flowchart TB
  subgraph AppLayer["src/app (Routing & Layouts)"]
    PublicGroup["(public)"]
    AuthGroup["(auth)"]
    CustomerGroup["(customer)"]
    ProviderGroup["(provider)"]
    AdminGroup["(admin)"]
  end

  subgraph FeatureLayer["src/features (Domain Modules)"]
    AuthFeat["authentication"]
    UsersFeat["users"]
    ProvidersFeat["providers"]
    ServicesFeat["services"]
    CategoriesFeat["categories"]
    SearchFeat["search"]
    RequestsFeat["requests"]
    ReviewsFeat["reviews"]
    PortfolioFeat["portfolio"]
    LocationsFeat["locations"]
    NotificationsFeat["notifications"]
    FavoritesFeat["favorites"]
    ModerationFeat["moderation"]
    AdminFeat["admin"]
  end

  subgraph SharedLayer["Shared Foundation (Domain-Agnostic)"]
    Components["src/components (ui, shared, layout)"]
    Lib["src/lib (utils, constants, env)"]
    Hooks["src/hooks"]
    Config["src/config"]
    Types["src/types"]
  end

  AppLayer --> FeatureLayer
  AppLayer --> SharedLayer
  FeatureLayer --> SharedLayer
```

---

## 2. Folder Responsibilities

```text
src/
├── app/                  # Next.js App Router
│   ├── [locale]/         # Dynamic locale segment ("ar" default, "en" supported)
│   │   ├── (public)/     # Public marketplace discovery (landing, design-system, search, profiles)
│   │   ├── (auth)/       # Authentication flows (sign-in, sign-up, password reset, verification)
│   │   ├── (customer)/   # Service seeker workspace (sent service requests, favorites, account profile)
│   │   ├── (provider)/   # Service provider workspace (provider profile, services, portfolio, incoming requests)
│   │   ├── (admin)/      # Platform administration and moderation dashboard
│   │   ├── layout.tsx    # Localized root <html lang={locale} dir={dir}> shell & NextIntlClientProvider
│   │   └── not-found.tsx # Localized 404 boundary
│   ├── layout.tsx        # Root pass-through layout + global stylesheet import
│   └── not-found.tsx     # Fallback root 404 boundary
├── middleware.ts         # next-intl locale detection and prefix enforcement (/ar, /en)
│
├── features/             # Self-contained domain modules (vertical slices)
│   ├── authentication/   # Session management, sign-in/up/out flows, auth guards
│   ├── users/            # Personal account profiles and user settings
│   ├── providers/        # Provider profile activation, bio, skills, qualifications, experience
│   ├── services/         # Service listings, pricing models, delivery modes, service areas
│   ├── categories/       # Hierarchical service categories and specializations
│   ├── search/           # Full-text search, multi-criteria filtering, sorting, map discovery
│   ├── requests/         # Service request lifecycle (pending -> accepted/declined -> completed/cancelled)
│   ├── reviews/          # Verified customer reviews, ratings aggregation, provider replies
│   ├── portfolio/        # Provider portfolio projects and media attachments
│   ├── locations/        # Governorates, districts, and geographic coordinates
│   ├── notifications/    # In-app notifications and real-time read state
│   ├── favorites/        # Saved providers and services
│   ├── moderation/       # Content/user reporting and moderator review workflows
│   └── admin/            # Platform metrics, catalog management, user & role administration
│
├── components/           # Domain-agnostic, reusable UI components
│   ├── ui/               # Low-level design-system primitives (Button, Input, Dialog, Badge, etc.)
│   ├── shared/           # Cross-feature UI (LanguageSwitcher, ThemeToggle, ThemeProvider, Motion)
│   └── layout/           # Structural shell primitives (Container, PublicHeader, PublicFooter)
│
├── lib/                  # Framework-agnostic utilities, constants, and infrastructure clients
│   ├── i18n/             # next-intl routing, request config, and locale-aware navigation wrappers
│   ├── utils/            # Pure helper functions (class merging, formatting, normalization)
│   ├── constants/        # Immutable application-wide constants (locales, route map, pagination defaults)
│   ├── fonts.ts          # Bilingual Arabic/Latin font stack configuration
│   ├── motion.ts         # Centralized Motion variants and transitions
│   └── env.ts            # Validated environment variable access
│
├── hooks/                # Reusable client-side React hooks (e.g., debounce, media queries)
├── types/                # Global TypeScript contracts (index.ts, compile-time i18n schema check in i18n.ts)
├── config/               # Application-level configuration (siteConfig, themeConfig)
└── styles/               # Global stylesheet and Tailwind CSS theme tokens (globals.css)

messages/
├── ar.json               # Arabic translation catalog (default locale, RTL)
└── en.json               # English translation catalog (LTR)
```

### Anatomy of a Feature Module
When a feature inside `src/features/<feature>/` is implemented in a subsequent task, it follows a standardized internal layout (created only when needed):
```text
src/features/<feature>/
├── components/           # Feature-specific UI components (Server and Client)
├── actions.ts            # Next.js Server Actions (entry points for mutations)
├── queries.ts            # Server-only data-fetching functions
├── schemas.ts            # Validation schemas (shared between client forms and server actions)
├── types.ts              # Feature-specific TypeScript interfaces and types
├── constants.ts          # Feature-specific constants
├── utils.ts              # Pure domain calculation/transformation helpers
└── index.ts              # Public API barrel exposing only what external callers may use
```

---

## 3. Dependency Rules

Strict, unidirectional dependency flow prevents circular dependencies and tight coupling:

| Source Layer | May Import From | Must NEVER Import From |
|---|---|---|
| `src/app/**` | `src/features/**`, `src/components/**`, `src/lib/**`, `src/hooks/**`, `src/config/**`, `src/types/**`, `src/styles/**` | Other route files in `src/app/**` |
| `src/features/<feature>/**` | Own feature files, `src/components/**`, `src/lib/**`, `src/hooks/**`, `src/config/**`, `src/types/**`, and public `index.ts` of foundation features when explicitly required | `src/app/**`, internal unexported files of another feature |
| `src/components/**` | `src/components/**`, `src/lib/**`, `src/hooks/**`, `src/config/**`, `src/types/**` | `src/features/**`, `src/app/**` |
| `src/lib/**`, `src/hooks/**`, `src/config/**`, `src/types/**` | `src/lib/**`, `src/types/**` | `src/features/**`, `src/components/**`, `src/app/**` |

### Automated Enforcement
`eslint.config.mjs` enforces these boundaries via `no-restricted-imports`:
- Any import of `@/features/*` or `@/app/*` inside `src/components/**`, `src/lib/**`, `src/hooks/**`, `src/types/**`, or `src/config/**` fails `npm run lint`.
- Any import of `@/app/*` inside `src/features/**` fails `npm run lint`.

---

## 4. Component Organization

### Server vs. Client Components
- **Server Components (default)**: Fetch data via feature `queries.ts`, access server-only configuration, render static and SEO-critical markup, and pass serializable props down to Client Components.
- **Client Components (`"use client"`)**: Kept as small and close to the leaves of the component tree as possible. Used only when browser APIs, React state (`useState`, `useReducer`), effects (`useEffect`), event listeners, or interactive hooks are required.
- **Composition Pattern**: When a Client Component needs to wrap Server-rendered content, pass the Server Component as `children` rather than importing the Server Component inside the Client module.

### Component Sizing & Responsibility
- **Single Responsibility**: Each component file handles one clear visual or behavioral concern.
- **No Embedded Business Logic**: Calculation, validation, and data transformation logic is extracted to feature `utils.ts`, `schemas.ts`, or `actions.ts`.
- **RTL/LTR Readiness**: Components use Tailwind logical properties (`ms-*`, `me-*`, `ps-*`, `pe-*`, `start-*`, `end-*`, `text-start`, `text-end`) instead of physical directional classes (`ml-*`, `mr-*`, `pl-*`, `pr-*`, `left-*`, `right-*`).

---

## 5. Naming Conventions

| Artifact | Convention | Example |
|---|---|---|
| Directories & files | `kebab-case` | `service-card.tsx`, `provider-profile/` |
| Next.js App Router special files | Next.js standard lowercase | `layout.tsx`, `page.tsx`, `loading.tsx`, `error.tsx`, `not-found.tsx` |
| Route groups | `(kebab-case)` | `(public)`, `(auth)`, `(customer)`, `(provider)`, `(admin)` |
| React components | `PascalCase` (named export; default export only for Next.js `page`/`layout`/`error`) | `export function ServiceCard()` |
| Custom React hooks | `camelCase` prefixed with `use` | `useDebounce.ts` → `export function useDebounce()` |
| Server Actions | `camelCase` verb phrase + `Action` suffix | `createServiceRequestAction` |
| Server Queries | `camelCase` prefixed with `get` / `list` / `find` | `getProviderBySlug`, `listServices` |
| TypeScript types & interfaces | `PascalCase` | `ServiceRequest`, `ActionResult<T>` |
| Constants (module-level immutable) | `UPPER_SNAKE_CASE` | `DEFAULT_PAGE_SIZE`, `SUPPORTED_LOCALES` |
| Schemas | `camelCase` + `Schema` suffix | `createServiceSchema` |

---

## 6. Data Flow Principles

### Read Path (Queries)
```mermaid
sequenceDiagram
  participant Browser
  participant Page as App Router Page (RSC)
  participant Query as Feature Query (queries.ts)
  participant DB as Database (Supabase + RLS)

  Browser->>Page: HTTP GET Route
  Page->>Query: Call typed query function
  Query->>DB: Execute parameterized query under RLS
  DB-->>Query: Return rows
  Query-->>Page: Return typed domain DTO
  Page-->>Browser: Stream Server-Rendered HTML / RSC Payload
```

### Write Path (Mutations)
```mermaid
sequenceDiagram
  participant Client as Client Form Component
  participant Action as Feature Server Action (actions.ts)
  participant Schema as Validation Schema (schemas.ts)
  participant DB as Database (Supabase + RLS)

  Client->>Action: Submit payload
  Action->>Schema: Validate input server-side
  alt Validation fails
    Schema-->>Action: Field errors
    Action-->>Client: ActionResult { success: false, error }
  else Validation passes
    Action->>DB: Verify auth & execute mutation under RLS
    DB-->>Action: Mutation result
    Action->>Action: Revalidate affected paths/tags
    Action-->>Client: ActionResult { success: true, data }
  end
```

1. **Dual Validation**: Client forms validate inputs for immediate UX feedback, and Server Actions re-validate the exact same schema on the server before touching the database.
2. **Predictable Error Contract**: Server Actions return `ActionResult<T>` (`src/types/index.ts`) rather than throwing raw database errors to the client.
3. **Cache Invalidation**: After successful mutations, Server Actions explicitly call `revalidatePath` or `revalidateTag` for deterministic UI updates.

---

## 7. Internationalization (i18n) & Bidirectional (RTL/LTR) Architecture

- **Locale-Prefixed Routing (`next-intl`)**:
  - Supported locales are `ar` (Arabic — default) and `en` (English), configured in [`src/lib/i18n/routing.ts`](../src/lib/i18n/routing.ts) with `localePrefix: "always"` and `localeDetection: false`.
  - [`src/middleware.ts`](../src/middleware.ts) intercepts incoming requests and deterministically redirects unprefixed paths to the default Arabic locale (e.g., `/` → `/ar`, `/design-system` → `/ar/design-system`), while preserving explicit `/ar/*` and `/en/*` routes.
- **Document-Level Direction (`dir`) & Language (`lang`)**:
  - [`src/app/[locale]/layout.tsx`](../src/app/[locale]/layout.tsx) resolves `dir = getLocaleDirection(locale)` (`"rtl"` for `ar`, `"ltr"` for `en`) on the server and renders `<html lang={locale} dir={direction}>`.
  - Client-side locale switches via [`LanguageSwitcher`](../src/components/shared/language-switcher.tsx) preserve both the active pathname and search query (`/ar/design-system` ↔ `/en/design-system`) and synchronize `document.documentElement.lang` and `document.documentElement.dir` via [`ThemeProvider`](../src/components/shared/theme-provider.tsx).
- **Localized Metadata & SEO Alternates**:
  - `generateMetadata` in [`src/app/[locale]/layout.tsx`](../src/app/[locale]/layout.tsx), [`src/app/[locale]/(public)/page.tsx`](../src/app/[locale]/(public)/page.tsx), and [`src/app/[locale]/(public)/design-system/page.tsx`](../src/app/[locale]/(public)/design-system/page.tsx) resolves localized page titles, descriptions, OpenGraph locale tags (`ar_YE` / `en_US`), canonical URLs, and `hreflang` alternate links (`ar` and `en`).
- **Translation Namespaces & Compile-Time Parity**:
  - Translation catalogs live in [`messages/ar.json`](../messages/ar.json) and [`messages/en.json`](../messages/en.json), organized into feature and purpose namespaces: `Common`, `Navigation`, `Authentication`, `Errors`, `Validation`, `Dashboard`, `Categories`, `Services`, `Profile`, and `DesignSystem`.
  - [`src/types/i18n.ts`](../src/types/i18n.ts) enforces bidirectional compile-time schema equality between `ar.json` and `en.json` and registers `IntlMessages` with `next-intl` so missing or mismatched keys fail `npm run typecheck`.
- **Locale-Aware Navigation**:
  - Components use `Link`, `redirect`, `usePathname`, and `useRouter` exported from [`src/lib/i18n/navigation.ts`](../src/lib/i18n/navigation.ts) rather than raw `next/link` or `next/navigation`.

---

## 8. Authentication, Session Management & Scalability

- **Supabase Middleware Composition**: [`src/middleware.ts`](../src/middleware.ts) composes the `next-intl` routing middleware with [`updateSessionAndEnforceAuth`](../src/lib/supabase/middleware.ts) in a single pipeline to revalidate sessions via `supabase.auth.getUser()`, refresh expired tokens, and enforce protected/guest route boundaries.
- **Database & RLS Client Factories**: Typed `@supabase/ssr` client factories ([`browser.ts`](../src/lib/supabase/browser.ts), [`server.ts`](../src/lib/supabase/server.ts), [`middleware.ts`](../src/lib/supabase/middleware.ts)) live in `src/lib/supabase/` and are consumed exclusively by `src/features/*/queries.ts` and `src/features/*/actions.ts`.
- **Geographic Expansion**: Location references are isolated inside `src/features/locations/` (governorates → districts → coordinates), enabling expansion across Yemen and neighboring markets without altering service or search contracts.
- **Independent Feature Evolution**: Because features communicate through typed contracts and never reach into each other's internals, individual features can evolve without cascading changes across the codebase.


---

## 9. Shared Engineering Rules & WP01 Identity Verification Module

- Mandatory cross-work-package engineering and security rules are documented in [`docs/ENGINEERING_RULES.md`](./ENGINEERING_RULES.md).
- Provider identity verification lives in the self-contained feature slice `src/features/identity-verification/` (strictly separate from professional `qualifications`), extending `/workspace` onboarding, `/provider/dashboard`, and `/admin/providers?tab=identity` under explicit `identity:review` RBAC.
- Private identity previews are streamed server-side through `/api/admin/identity/documents/[submissionId]/[documentId]` with `Cache-Control: no-store, no-cache, must-revalidate, private, max-age=0` and immutable audit logging, and background screening/retention jobs execute via `/api/cron/process-identity-screening`.
- Detailed WP01 architecture, privacy analysis, AI limitations, and test report: [`docs/DALILAK_IDENTITY_VERIFICATION_REPORT.md`](./DALILAK_IDENTITY_VERIFICATION_REPORT.md).

---

## 10. WP02 Centralized Provider Readiness & Publication Enforcement

- Single authoritative readiness engine in [`src/features/providers/readiness.ts`](../src/features/providers/readiness.ts) + server loader [`src/features/providers/server/readiness-server.ts`](../src/features/providers/server/readiness-server.ts), mirrored in Postgres by `public.evaluate_provider_readiness_internal(uuid)` and `public.get_provider_readiness(uuid)`.
- Reusable [`ProviderReadinessChecklist`](../src/features/providers/components/provider-readiness-checklist.tsx) replaces duplicated completion displays across `/provider/dashboard`, `/workspace`, `/workspace/profile`, `/provider/services`, `/provider/services/new`, and `/provider/services/[id]/edit`.
- Multi-layer service eligibility enforcement spans UI gating, Server Actions (`createServiceAction`, `updateServiceAction`, `updateServiceStatusAction`, provider publish actions), direct API routes (`GET /api/provider/readiness`, `POST /api/ai/provider/service-draft`), admin reactivation RPCs, RLS policies, and the `BEFORE INSERT OR UPDATE` trigger on `public.services`.
- Detailed Arabic WP02 implementation & verification report: [`docs/DALILAK_PROVIDER_READINESS_REPORT.md`](./DALILAK_PROVIDER_READINESS_REPORT.md).

---

## 11. Genuine LLM-First Conversational Assistant & Marketplace Discovery (`v4.0.0`)

- **Primary Intelligence Engine:** Powered server-side via OpenRouter (`AI_BASE_URL=https://openrouter.ai/api/v1`, `AI_API_KEY`, `AI_MODEL`) in [`src/lib/ai/client.ts`](../src/lib/ai/client.ts) and [`src/lib/ai/system-instructions.ts`](../src/lib/ai/system-instructions.ts) (`DALILAK_MASTER_SYSTEM_INSTRUCTIONS` `v4.0.0`).
- **Unified Conversational Orchestration:** [`src/features/ai/customer/agent-orchestrator.ts`](../src/features/ai/customer/agent-orchestrator.ts) routes every accepted turn directly to the configured LLM with multi-turn context (`recentHistory` + `lastResultSummaries`) and 7 read-only, Zod-validated marketplace tools (`search_services`, `search_providers`, `get_service_details`, `get_provider_profile`, `compare_providers`, `get_categories`, `get_platform_help`), plus an LLM-generated structured JSON tool-selection fallback if a model downgrades native `tools`.
- **Grounded Discovery & Error Separation:** [`src/features/ai/recommendations/queries.ts`](../src/features/ai/recommendations/queries.ts) and [`src/features/ai/recommendations/scoring.ts`](../src/features/ai/recommendations/scoring.ts) apply bilingual morphological stem expansion (`getSemanticStemVariants`), search across both `services` and `provider_profiles` (`scope: "all"`), preserve newly published unrated providers honestly, and strictly separate technical/database failures (`AI_DATABASE_ERROR` / `AI_TOOL_EXECUTION_ERROR`) from genuine `no_results`. Migration `059` ([`supabase/migrations/20261205000059_fix_anon_services_rls_visibility.sql`](../supabase/migrations/20261205000059_fix_anon_services_rls_visibility.sql)) restores `anon` execution permission on `app_private.is_account_active(uuid)` required by `services_select_active_published_anon`.
- **Unified Real-Time UI:** Both [`FloatingAiChatbotWidget`](../src/features/ai/customer/components/floating-ai-chatbot-widget.tsx) and [`CustomerAssistantWorkspace`](../src/features/ai/customer/components/customer-assistant-workspace.tsx) share [`useCustomerAiChat`](../src/features/ai/customer/components/use-customer-ai-chat.ts) and XSS-safe [`AiMessageMarkdown`](../src/features/ai/customer/components/ai-message-markdown.tsx) with NDJSON phase streaming (`thinking` -> `searching` only during actual tool execution), `AbortController` cancellation, and localized retry controls.
- **Full Arabic Re-Engineering Report:** [`docs/DALILAK_AI_CORE_REENGINEERING_FINAL_REPORT.md`](./DALILAK_AI_CORE_REENGINEERING_FINAL_REPORT.md).
