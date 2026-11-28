# Project Context — Dalilak

## Purpose
Dalilak is a digital marketplace for the local market in **Yemen** (with future expansion in mind) that connects **students, parents, graduates, freelancers, teachers, and professional service providers**.

People can discover, compare, and contact service providers based on:
- Service category and specialization
- Geographic location
- Skills, experience, and qualifications
- Portfolio and previous work
- Pricing
- Ratings and verified reviews

## User journeys
- **Service seekers**: create an account, search and filter providers, explore profiles, send service requests, manage requests.
- **Service providers**: build a professional profile, add skills/qualifications/experience, upload portfolio items, publish services with pricing and service locations, receive and manage requests, build reputation via verified reviews.

## Core business rule
A **single account** can act as both a service seeker and a service provider. Users never need separate accounts for the two roles.

## Planned modules
Authentication & users · User profiles · Provider profiles · Categories & specializations · Services · Skills & qualifications · Portfolio · Geographic locations · Search & filtering · Service requests · Reviews & ratings · Favorites · Notifications · Reports & moderation · Admin dashboard.

## Development methodology
Prompt-Driven Development: the project is built through small, independent, reviewed tasks (`T-xxx`). Each task is implemented, validated (lint, typecheck, build, tests), and documented before the next begins.

## Current status
| Task | Status |
|---|---|
| T-001 Project initialization | ✅ Done |
| T-002 Software architecture | ✅ Done |
| T-003 Design system & visual foundation | ✅ Done |
| T-004 Internationalization & RTL/LTR | ✅ Done |
| T-005 Database schema & RLS foundation | ✅ Done |
| T-006 Authentication & account foundation | ✅ Done |
| T-007 User profile management | ✅ Done |
| T-008 Provider profile management | ✅ Done |
| T-009 Categories & specializations | ✅ Done |
| T-010 Services management | ✅ Done |
| T-011 Core search foundation | ✅ Done |
| T-012 Provider discovery page | ✅ Done |
| T-013 Advanced search filters | ✅ Done |
| T-014 Public Provider Profile Page | ✅ Done |
| T-015 Public Service Details Page | ✅ Done |

Implemented modules include authentication (`src/features/authentication`), user profiles (`src/features/users`), provider profiles, qualifications, public profile & discovery directory (`src/features/providers`), categories & specializations (`src/features/categories`), services management & dedicated public service details page (`src/features/services`), and unified marketplace search & advanced filtering (`src/features/search`).

## Project structure
```text
src/
  app/
    [locale]/
      (public)/    Public pages (home, search, categories, services, providers)
      (auth)/      Authentication pages (login, register, 4-digit OTP, reset password)
      (customer)/  Service seeker workspace & dashboard
      (provider)/  Service provider workspace, services, portfolio, payment methods
      admin/       Administration & moderation dashboard
  features/        Self-contained feature modules
  components/
    ui/            Design system primitives (Button, Input, Select, Dialog, etc.)
    shared/        ThemeProvider, MotionPrimitives, SmoothScrollProvider
    layout/        Structural layout components (Container)
    layouts/       Shell layouts (PublicLayout, CustomerLayout, ProviderLayout)
  lib/
    utils/         Class merging (cn) and shared pure helpers
    constants/     Application-wide constants and routes
    fonts.ts       Cairo typography config (Arabic + Latin)
    motion.ts      Centralized Motion variants and transitions
    env.ts         Typed environment variable access and server-only guards
  hooks/           Shared client React hooks
  types/           Shared cross-boundary TypeScript contracts
  config/          Centralized site and theme configuration (site.ts, theme.ts)
  styles/          Global styles and semantic CSS variables (globals.css)
public/            Static assets
docs/              Project documentation (PROJECT_CONTEXT, TECH_STACK, ARCHITECTURE, DESIGN_SYSTEM)
```
