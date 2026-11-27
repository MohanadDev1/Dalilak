# Design System & Visual Foundation — Dalilak (T-030)

## 1. Design Philosophy & Visual Identity — "Dark Emerald & Glowing Turquoise"

Dalilak's visual system establishes a premium dark emerald aesthetic with layered dark surfaces, high-contrast readability, subtle emerald gradients, and controlled turquoise glow highlights, with Arabic (RTL) and English (LTR) rendered in the unified **Cairo** typeface.

### Core Visual Principles
1. **Dark Emerald & Glowing Turquoise Palette**: layered dark emerald surfaces starting from **Space Black** (`#040A0C`) canvas, **Night Green** (`#0A201C`) cards, **Deep Green** (`#13342B`) secondary surfaces, **Forest Green** (`#144134`) elevated surfaces/borders, **Dark Emerald** (`#1D5D48`) accents/input outlines, and **Glowing Turquoise** (`#26B793`) for primary actions, brand highlights, and focus rings.
2. **One typeface: Cairo**: used for Arabic and English/Latin alike. Logical layout properties (`ms-*`, `me-*`, `ps-*`, `pe-*`, `start-*`, `end-*`) maintain RTL/LTR parity.
3. **High-Contrast Clarity**: every text/background token pair meets **WCAG 2.1 AA/AAA** (`#ECFDF8` primary text and `#9CC7BC` muted text on `#040A0C` / `#0A201C` surfaces, and `#040A0C` ink on `#26B793` Glowing Turquoise fills).
4. **Controlled Glow & Purposeful Motion**: turquoise glow effects (`--glow-turquoise-sm`, `--glow-turquoise-md`) are reserved strictly for primary interactive actions and selected brand highlights. Micro-interactions respect `prefers-reduced-motion: reduce`.

---

## 2. Centralized Color System

All colors live in [`src/styles/globals.css`](../src/styles/globals.css) in three layers, mapped into Tailwind v4 via `@theme inline`. Components never use raw hex values: they use semantic utilities (`bg-primary`, `bg-brand`, `text-muted-foreground`, `border-border`, `bg-success-subtle`…).

1. **Palette** (`--palette-*`): the official HEX values.
2. **Semantic tokens** (`:root` and `.dark`): role-based tokens that reference the palette.
3. **Tailwind bridge** (`@theme inline`): exposes the semantic tokens as utilities.

### Official Brand Palettes (Light Mode & Dark Mode)

#### 1. Dark Mode (`.dark`) — "Dark Emerald & Glowing Turquoise"
| Role | Token | HEX | Usage |
|---|---|---|---|
| **Space Black** | `--palette-space-black` | `#040A0C` | Main page canvas (`--background`) |
| **Night Green** | `--palette-night-green` | `#0A201C` | Card & primary container surface (`--card`) |
| **Deep Green** | `--palette-deep-green` | `#13342B` | Secondary surface, muted containers, subtle dividers (`--surface`, `--muted`, `--border-subtle`) |
| **Forest Green** | `--palette-forest-green` | `#144134` | Elevated/popover surface, secondary buttons, default borders (`--elevated`, `--popover`, `--secondary`, `--border`) |
| **Dark Emerald** | `--palette-dark-emerald` | `#1D5D48` | Accent highlights, form input borders, secondary hover (`--accent`, `--input`, `--secondary-hover`) |
| **Glowing Turquoise** | `--palette-glowing-turquoise` | `#26B793` | Primary buttons, brand accent, focus ring, success state (`--primary`, `--brand`, `--ring`, `--success`) |

#### 2. Light Mode (`:root`) — "Emerald Daylight"
| Role | Token | HEX | Usage |
|---|---|---|---|
| **Main Background** | `--palette-light-bg` | `#F5FAF7` | Soft natural emerald-mist canvas (`--background`) |
| **Secondary Background** | `--palette-light-bg-secondary` | `#EAF3EE` | Pale sage-green section surfaces, filter panels, muted containers (`--surface`, `--secondary`, `--muted`) |
| **Surface / Cards** | `--palette-light-card` | `#FFFFFF` | Cards, listings, inputs, popovers, dialogs (`--card`, `--elevated`, `--popover`) |
| **Primary Text** | `--palette-light-text` | `#10251D` | Deep forest ink (`--foreground`, `--text`) |
| **Secondary Text** | `--palette-light-text-secondary` | `#52675D` | Muted copy and supporting labels (`--muted-foreground`, `--text-muted`) |
| **Primary Green** | `--palette-light-primary` | `#176B50` | Primary buttons, brand accents, success states (`--primary`, `--brand`, `--success`) |
| **Secondary Green** | `--palette-light-secondary-green` | `#238B68` | Subtle brand fills and secondary emerald highlights (`--secondary-green`) |
| **Accent Turquoise** | `--palette-light-accent-turquoise` | `#168F79` | Accent highlights and keyboard focus ring (`--accent`, `--ring`) |
| **Borders & Input** | `--palette-light-border` / `--palette-light-input` | `#DCE9E1` / `#B8D0C3` | Visible card borders (`--border`) and form outlines (`--input`) |

### Semantic Token Reference

| Semantic Token | CSS Variable | Light Mode (`:root`) | Dark Mode (`.dark`) | Purpose |
|---|---|---|---|---|
| **Background** | `--background` | `#F5FAF7` | `#040A0C` | Page canvas (with `--gradient-emerald-canvas` ambient depth) |
| **Foreground / Text** | `--foreground`, `--text` | `#10251D` | `#ECFDF8` | Body and heading ink |
| **Card** | `--card` | `#FFFFFF` | `#0A201C` | Cards, service listings, form fields |
| **Surface** | `--surface` | `#EAF3EE` | `#13342B` | Hover fills, filter panels, grouped sections |
| **Popover / Elevated** | `--popover`, `--elevated` | `#FFFFFF` | `#144134` | Dialogs, dropdowns, selects, tooltips |
| **Primary** | `--primary` (+ `-hover`, `-foreground`) | `#176B50` (`#125640`, `#FFFFFF`) | `#26B793` (`#32CBA5`, `#040A0C`) | Primary buttons, strong hierarchy |
| **Brand** | `--brand` (+ `-hover`, `-foreground`, `-subtle`, `-text`) | `#176B50` (`#125640`, `#FFFFFF`, `#125841`) | `#26B793` (`#32CBA5`, `#040A0C`, `#4CE0BA`) | Highlighted actions, logo mark, active nav, focus ring |
| **Secondary** | `--secondary` (+ `-hover`, `-foreground`) | `#EAF3EE` (`#DCE9E1`, `#10251D`) | `#144134` (`#1D5D48`, `#ECFDF8`) | Secondary buttons and chips |
| **Muted / Muted Text** | `--muted`, `--muted-foreground`, `--text-muted` | `#EAF3EE`, `#52675D` | `#13342B`, `#9CC7BC` | Subdued fills and secondary copy |
| **Accent** | `--accent` (+ `-hover`, `-foreground`, `-subtle`) | `#168F79` (`#127865`, `#FFFFFF`) | `#1D5D48` (`#247058`, `#ECFDF8`) | Featured emphasis and badges |
| **Success / Warning / Information / Error (Destructive)** | `--success`, `--warning`, `--info`, `--error`, `--destructive` | `#176B50` / `#B87514` / `#16728F` / `#C83E3B` | `#26B793` / `#F0B429` / `#38BDF8` / `#F06565` | Status badges, alerts, validation |
| **Border / Input / Ring** | `--border`, `--input`, `--ring` | `#DCE9E1`, `#B8D0C3`, `#168F79` | `#144134`, `#1D5D48`, `#26B793` | Dividers, form outlines, keyboard focus |

### How to Adjust the Palette Later
1. Open [`src/styles/globals.css`](../src/styles/globals.css).
2. Update the `--palette-*` values and semantic mappings under `:root`.
3. No changes to React components are required.

---

## 3. Typography Strategy

**Cairo** is the single platform typeface (Arabic + English/Latin). It is self-hosted as a variable font (weights 300–800) in `public/fonts/cairo-*.woff2`, declared via `@font-face` with unicode-range subsets in [`src/styles/globals.css`](../src/styles/globals.css), and preloaded in [`src/app/[locale]/layout.tsx`](../src/app/[locale]/layout.tsx). Configuration metadata lives in [`src/lib/fonts.ts`](../src/lib/fonts.ts).

| Role | Weight |
|---|---|
| Main headings (`h1`, display, page) | 700 |
| Section headings (`h2`–`h6`) | 600 |
| Body text, small labels | 400 (labels may use 500) |
| Buttons, navigation, form labels | 500 |

Letter-spacing is forced to `0` in RTL (it breaks Arabic letter joining). Arabic and English line-heights (`1.7` / `1.62`) ensure comfortable readability across both scripts.

### Typographic Scale ([`src/components/ui/typography.tsx`](../src/components/ui/typography.tsx))

| Role | Component / Variant | Sizing | Weight | Line Height |
|---|---|---|---|---|
| **Display Heading** | `<Heading variant="display">` | `text-3xl sm:text-4xl lg:text-5xl` | 700 | 1.35 / 1.3 |
| **Page Heading** | `<Heading variant="page">` | `text-2xl sm:text-3xl` | 700 | 1.4 |
| **Section Heading** | `<Heading variant="section">` | `text-xl sm:text-2xl` | 600 | 1.45 |
| **Subsection Heading** | `<Heading variant="subsection">` | `text-lg` | 600 | 1.5 |
| **Lead Body** | `<Text variant="lead">` | `text-base sm:text-lg` | 400 | 1.9 |
| **Body Text** | `<Text variant="body">` | `text-base` | 400 | 1.85 |
| **Small Body / Muted** | `<Text variant="bodySm">` / `muted` | `text-sm` | 400 | 1.8 / 1.75 |
| **Label** | `<Text variant="label">` / `<Label>` | `text-sm` | 500 | normal |
| **Caption** | `<Text variant="caption">` | `text-xs` | 400 | relaxed |
| **Numeric** | `<Text variant="numeric">` | Contextual | 600 | — (`tabular-nums lining-nums`) |

---

## 4. Spacing, Elevation & Radii

- **Spacing Scale**: Standard 4px grid (`gap-2` = 8px, `gap-4` = 16px, `gap-6` = 24px, `p-6` = 24px card padding).
- **Border Radii**:
  - `--radius-xs`: `4px` (`0.25rem`) — checkboxes, inline code chips
  - `--radius-sm`: `6px` (`0.375rem`) — badges, small buttons, select items
  - `--radius-md`: `8px` (`0.5rem`) — standard buttons, inputs, selects
  - `--radius-lg`: `12px` (`0.75rem`) — cards, alerts
  - `--radius-xl`: `16px` (`1rem`) — dialogs, feature banners
  - `--radius-2xl`: `20px` (`1.25rem`) — large feature surfaces
- **Shadows**: Restrained, low-opacity shadows tinted with Dark Brown (`--shadow-xs`, `--shadow-sm`, `--shadow-md`, `--shadow-lg`) paired with a `1px solid var(--border)` hairline so boundaries remain crisp even on low-contrast screens.

---

## 5. Component Catalog (`src/components/ui/`)

All 17 required component families are implemented in [`src/components/ui/`](../src/components/ui/) and exported via [`src/components/ui/index.ts`](../src/components/ui/index.ts):

1. **Button** ([`button.tsx`](../src/components/ui/button.tsx)): `default` (dark brown primary), `brand` (terracotta highlighted action), `secondary` (surface + border), `accent` (peach, sparing), `outline`, `ghost`, `success`, `destructive`, `link`; sizes `sm`, `default`, `lg`, `icon`; `isLoading` prop.
2. **Input** ([`input.tsx`](../src/components/ui/input.tsx)): 40px height, focus-visible ring, disabled and `aria-[invalid=true]` error styling.
3. **Textarea** ([`textarea.tsx`](../src/components/ui/textarea.tsx)): Multi-line text input with matching validation states.
4. **Select** ([`select.tsx`](../src/components/ui/select.tsx)): Accessible Radix Select with RTL-safe item indicator (`end-2`, `ps-2 pe-8`).
5. **Checkbox** ([`checkbox.tsx`](../src/components/ui/checkbox.tsx)): Accessible Radix Checkbox.
6. **RadioGroup** ([`radio-group.tsx`](../src/components/ui/radio-group.tsx)): Accessible Radix RadioGroup & RadioGroupItem.
7. **Switch** ([`switch.tsx`](../src/components/ui/switch.tsx)): Accessible Radix Switch with RTL thumb translation (`rtl:data-[state=checked]:-translate-x-4`).
8. **Badge** ([`badge.tsx`](../src/components/ui/badge.tsx)): `default`, `brand`, `secondary`, `outline`, `accent`, `success`, `warning`, `info`, `destructive`.
9. **Card** ([`card.tsx`](../src/components/ui/card.tsx)): `Card`, `CardHeader`, `CardTitle`, `CardDescription`, `CardContent`, `CardFooter`.
10. **Avatar** ([`avatar.tsx`](../src/components/ui/avatar.tsx)): `Avatar`, `AvatarImage`, `AvatarFallback` with sizes `sm`, `md`, `lg`, `xl`.
11. **Separator** ([`separator.tsx`](../src/components/ui/separator.tsx)): Horizontal and vertical hairline dividers.
12. **Dialog** ([`dialog.tsx`](../src/components/ui/dialog.tsx)): Accessible modal dialog with RTL-aware close button (`end-4`).
13. **DropdownMenu** ([`dropdown-menu.tsx`](../src/components/ui/dropdown-menu.tsx)): Accessible action menu supporting items, checkboxes, radios, labels, shortcuts, and submenus.
14. **Tooltip** ([`tooltip.tsx`](../src/components/ui/tooltip.tsx)): Accessible hover/focus tooltips.
15. **Tabs** ([`tabs.tsx`](../src/components/ui/tabs.tsx)): Accessible tabbed panels.
16. **Skeleton** ([`skeleton.tsx`](../src/components/ui/skeleton.tsx)): Pulse placeholder loader.
17. **Alert** ([`alert.tsx`](../src/components/ui/alert.tsx)): Semantic `default`, `info`, `success`, `warning`, and `destructive` inline alerts.
18. **Label & Typography** ([`label.tsx`](../src/components/ui/label.tsx), [`typography.tsx`](../src/components/ui/typography.tsx)).

---

## 6. Motion Foundation (T-031)

Defined in [`src/lib/motion.ts`](../src/lib/motion.ts), [`src/components/shared/motion-primitives.tsx`](../src/components/shared/motion-primitives.tsx), and synchronized with CSS motion tokens in [`src/styles/globals.css`](../src/styles/globals.css) using **Motion for React** (`motion/react` v14.11.1):
- **Durations (`MOTION_DURATION` & `--motion-duration-*`)**:
  - `fast` (`0.15s` / `150ms`) — fast micro-interactions (hover, press, chips, icon swaps, tooltips).
  - `normal` / `standard` (`0.24s` / `240ms`) — standard UI transitions (cards, dropdowns, modals, alerts).
  - `slow` (`0.36s` / `360ms`) — larger section reveals, slide-over drawers & page transitions.
  - `cinematic` (`0.52s` / `520ms`) — slow cinematic transitions (hero & major feature reveals).
- **Easing & Springs (`MOTION_EASING`, `MOTION_TRANSITION` & `--motion-ease-*`)**:
  - `EASE_OUT_QUART` (`[0.25, 1, 0.5, 1]`) for micro and standard UI transitions.
  - `EASE_OUT_EXPO` (`[0.16, 1, 0.3, 1]`) for cinematic entrances.
  - `EASE_IN_OUT_CUBIC` (`[0.65, 0, 0.35, 1]`) for symmetric state changes.
  - `SPRING_SUBTLE` (`stiffness: 360, damping: 30, mass: 0.8`) and `SPRING_LAYOUT` (`stiffness: 320, damping: 32, mass: 0.9`).
- **Reusable Presets & Primitives**:
  - **Subtle Fade & Directional Reveal**: `fadeInVariants`, `fadeUpVariants`, `fadeDownVariants`, `fadeLeftVariants`, `fadeRightVariants`, `createDirectionalRevealVariants()`, `MOTION_VIEWPORT`, `<FadeIn>`, `<DirectionalReveal>`.
  - **Staggered Children**: `staggerContainerVariants`, `staggerItemVariants`, `createStaggerContainerVariants()`, `<StaggerContainer>`, `<StaggerItem>`.
  - **Modal, Overlay & Drawer Entry/Exit**: `overlayBackdropVariants`, `modalSurfaceVariants`, `scaleInVariants`, `createDrawerVariants()`, `<ModalPresence>`, `<DrawerPresence>`, plus GPU-composited Radix CSS utilities (`.motion-overlay`, `.motion-modal`, `.motion-popover`).
  - **Micro-Interaction Icon Swap**: `createIconSwapVariants()` (used in `ThemeToggle`).
  - **Card Hover & Press**: `CARD_HOVER_TARGET`, `CARD_PRESS_TARGET`, `getCardInteractionProps()`, `<HoverLift>`.
  - **Page Transitions**: `pageTransitionVariants`, `<PageTransition>`.
  - **Layout Transitions**: `layoutContentVariants`, `getLayoutTransitionProps()`, `<LayoutTransition>`.
  - **Reduced-Motion Helpers**: `resolveMotionTransition()`, `resolveMotionVariants()`.
- **Accessibility & Performance**:
  - Only GPU-composited `opacity` and `transform` (`x`, `y`, `scale`, `rotate`) are animated.
  - Root `<MotionConfig reducedMotion="user" transition={MOTION_TRANSITION.standard}>` in [`theme-provider.tsx`](../src/components/shared/theme-provider.tsx), `useReducedMotion()` inside all primitives, and `.motion-reduce-visible` + `@media (prefers-reduced-motion: reduce)` in [`globals.css`](../src/styles/globals.css) ensure immediate visibility and zero interference with keyboard `Tab` focus or screen readers.
- **GSAP & ScrollTrigger Choreography (T-032)**:
  - Installed packages: `gsap@3.15.1` and `@gsap/react@2.1.2`.
  - Centralized client-only configuration in [`src/lib/gsap.ts`](../src/lib/gsap.ts) and reusable client wrappers in [`src/components/shared/scroll-choreography.tsx`](../src/components/shared/scroll-choreography.tsx) (`<ScrollReveal>`, `<ScrollTransform>`, `<CinematicSequence>`, `<PinnedStorySection>`).
  - **Strict Engine Isolation**: GSAP is reserved exclusively for scroll-driven cinematic sequences and tagged with `data-motion-engine="gsap"`; never apply both Motion and GSAP to the same DOM node. Ordinary buttons, inputs, menus, modals, and card hover/press interactions always use Motion (`src/lib/motion.ts`).
  - **Cleanup & Touch Safety**: `useDalilakGsap` wraps `@gsap/react`'s `useGSAP` with `gsap.matchMedia()` so every tween, timeline, and `ScrollTrigger` instance reverts cleanly on unmount, disables under `prefers-reduced-motion: reduce`, configures `ScrollTrigger.config({ ignoreMobileResize: true })`, and restricts pinned storytelling (`<PinnedStorySection>`) to desktop fine-pointer viewports (`>=1024px`, `pointer: fine`).
- **Lenis Smooth Scrolling (T-033)**:
  - Installed package: `lenis@1.3.27`.
  - Mounted once at the root via [`SmoothScrollProvider`](../src/components/shared/smooth-scroll-provider.tsx) in [`src/app/[locale]/layout.tsx`](../src/app/[locale]/layout.tsx) (no duplicate scroll controllers).
  - **Single-Loop GSAP Sync**: Configured with `autoRaf: false`, driven exclusively through `gsap.ticker` (`lenis.raf(time * 1000)` + `gsap.ticker.lagSmoothing(0)`) with `lenis.on("scroll", ScrollTrigger.update)` and full teardown on unmount.
  - **Restrained & Accessible**: Uses `lerp: 0.14`, `syncTouch: false`, `allowNestedScroll: true`, `anchors: true`, and `stopInertiaOnNavigate: true`. Completely bypassed on pure touch devices (`!(any-pointer: fine)`) and whenever `prefers-reduced-motion: reduce` is active, preserving 100% native touch, keyboard, focus, and modal/panel scrolling.
- **Three.js & React Three Fiber 3D Foundation (T-034)**:
  - Installed stable React 19 compatible packages: `three@0.187.0`, `@react-three/fiber@9.8.2`, `@react-three/drei@10.7.9`, and `@types/three@0.187.0`, with `transpilePackages: ["three"]` in [`next.config.ts`](../next.config.ts).
  - **SSR-Safe Configuration & Presets**: Pure presets and capability probes live in [`src/lib/three.ts`](../src/lib/three.ts) (`SCENE_CAMERA_PRESETS`, `SCENE_LIGHTING_PRESETS`, `SCENE_PERFORMANCE_PROFILES`, `detectWebGLSupport()`, `resolveSceneQualityTier()`, `resolveParticleCount()`), strictly decoupled from business logic and Supabase.
  - **Reusable Scene Primitives (`src/components/three/`)**:
    - [`SceneCanvas`](../src/components/three/scene-canvas.tsx) — bounded, non-blocking `<Canvas>` (`pointer-events-none` and `tabIndex={-1}` by default) with `ACESFilmicToneMapping`, WebGL context-loss/restore lifecycle handling, `<AdaptiveDpr pixelated />`, and `<PerformanceMonitor>`.
    - [`SceneLighting`](../src/components/three/scene-lighting.tsx) — live Light/Dark emerald lighting rig (`"auto"` switches between `emeraldDark` and `emeraldLight` without remounting `<Canvas>`).
    - [`SceneProvider`](../src/components/three/scene-context.tsx) / `useSceneContext()` / `useSceneCapabilities()` — bridged into R3F's reconciler root so 3D components reactively read theme, reduced-motion state, and device tier budgets.
    - [`SceneFallback`](../src/components/three/scene-fallback.tsx) & [`SceneErrorBoundary`](../src/components/three/scene-fallback.tsx) — CSS token-driven (`--scene-bg`, `--scene-ambient-light`, `--scene-accent-light`) fallback surface for SSR, lazy loading, missing WebGL, GPU context loss, or WebGL runtime errors.
    - [`LazySceneCanvas` & `createLazyScene`](../src/components/three/lazy-scene.tsx) — `next/dynamic(..., { ssr: false })` code-splitting and optional `IntersectionObserver` viewport mounting; import directly from `@/components/three/lazy-scene` in Server Components or initial route entrypoints to keep `three` out of initial chunks.
  - **Mobile Scaling & Reduced Motion**:
    - Three adaptive performance tiers (`high` desktop: DPR `[1, 2]`, max `160` particles, `48` segments, shadows on; `medium` tablet: DPR `[1, 1.5]`, max `80` particles, `32` segments, shadows off; `low` mobile/data-saver: DPR `[1, 1.25]`, max `36` particles, `16` segments, antialias & shadows off).
    - Under `prefers-reduced-motion: reduce`, `<SceneCanvas>` automatically switches `frameloop` to `"demand"` (no continuous animation loop) while keeping live theme synchronization via frame invalidation.

---

## 7. Bidirectional (RTL / LTR) Engineering Rules

1. **Document-Level Direction**:
   - Arabic (`/ar`) sets `<html lang="ar" dir="rtl">` and uses Cairo.
   - English (`/en`) sets `<html lang="en" dir="ltr">` and uses Cairo.
2. **Logical CSS Properties Only**:
   - Use `ms-*` / `me-*` (`margin-inline-start` / `margin-inline-end`) instead of `ml-*` / `mr-*`.
   - Use `ps-*` / `pe-*` (`padding-inline-start` / `padding-inline-end`) instead of `pl-*` / `pr-*`.
   - Use `start-*` / `end-*` (`inset-inline-start` / `inset-inline-end`) instead of `left-*` / `right-*`.
   - Use `text-start` / `text-end` instead of `text-left` / `text-right`.
3. **Direction-Aware Interactive Primitives (Radix UI)**:
   - Interactive primitives that portal content or handle directional arrow keys (`DropdownMenu`, `Select`, `Tabs`, `RadioGroup`) automatically resolve `dir = resolveLocaleDirection(locale)` (`"rtl"` for `ar`, `"ltr"` for `en`) so portaled menus, alignment (`align="start"` / `align="end"`), and keyboard roving focus behave accurately in both RTL and LTR.
4. **Directional Icons & Numeric Values**:
   - Directional arrows and chevrons (`ArrowRight`, `ChevronRight`) apply `rtl:rotate-180` (or `rtl:-scale-x-100` for diagonal arrows).
   - Switch thumbs translate positively in LTR (`data-[state=checked]:translate-x-4`) and negatively in RTL (`rtl:data-[state=checked]:-translate-x-4`).
   - Prices, ratings, and code identifiers apply `.font-numeric` and `dir="ltr"` where Western/tabular figure ordering must remain invariant.
5. **Zero Hardcoded Interface Text**:
   - All user-facing labels, status badges, semantic color descriptions, typography specimens, and fallback screens pull from `messages/ar.json` and `messages/en.json` via `next-intl`.
