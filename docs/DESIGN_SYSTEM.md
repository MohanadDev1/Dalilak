# Design System & Visual Foundation — Dalilak

## 1. Design Philosophy & Visual Identity — "Petrol Blue & Silver"

Dalilak's visual system establishes a refined **Petrol Blue & Silver** brand identity across both **Light Mode ("Petrol Daylight & Silver")** and **Dark Mode ("Deep Petrol & Luminous Silver")**, with Arabic (RTL) and English (LTR) rendered uniformly in the self-hosted **Cairo** variable typeface.

### Core Visual Principles
1. **Petrol Blue & Silver Brand Palette**: Anchored by **Deep Petrol** (`#102A36`), **Primary Petrol** (`#17485A`), **Secondary Petrol Blue** (`#34798A`), **Silver** (`#C5D4D9`), and **Cool White** (`#F4F7F8`).
2. **One Typeface — Cairo**: Self-hosted variable font (weights 300–800) serving both Arabic (RTL) and English/Latin (LTR) cleanly offline and online. Logical CSS properties (`ms-*`, `me-*`, `ps-*`, `pe-*`, `start-*`, `end-*`) maintain full RTL/LTR parity.
3. **High-Contrast Clarity (WCAG 2.1 AA/AAA)**:
   - Light Mode: `#17485A` Primary Petrol with `#FFFFFF` ink (`9.7:1` AAA), `#102A36` primary text on `#F4F7F8` / `#FFFFFF` surfaces.
   - Dark Mode: `#F4F7F8` primary text and `#B1C2C9` secondary text on `#0A151B` / `#142B35` surfaces; `#34798A` primary actions (`4.61:1` AA) and `#F57C7C` error tone (`>= 4.8:1` AA on `#193744`, `7.09:1` on `#0A151B`).
4. **Restrained Elevation & Purposeful Motion**: Deep Petrol-tinted shadows and subtle focus glows highlight interactive elements without clutter, and all motion honors `prefers-reduced-motion: reduce`.

---

## 2. Centralized Color System

All colors live in [`src/styles/globals.css`](../src/styles/globals.css) in three layers, mapped into Tailwind CSS v4 via `@theme inline`. Components never hardcode raw hex values — they consume semantic utilities (`bg-background`, `bg-surface`, `bg-card`, `bg-primary`, `bg-brand`, `text-foreground`, `text-muted-foreground`, `border-border`, `border-input`, etc.).

1. **Palette Constants** (`--palette-*`): Official HEX brand constants.
2. **Semantic Tokens** (`:root` for Light Mode and `.dark` for Dark Mode): Role-based tokens referencing the palette.
3. **Tailwind Bridge** (`@theme inline`): Exposes semantic tokens as standard Tailwind utilities.

### Official Brand Constants

| Name | CSS Variable | HEX |
|---|---|---|
| **Deep Petrol** | `--palette-deep-petrol` | `#102A36` |
| **Primary Petrol** | `--palette-primary-petrol` | `#17485A` |
| **Secondary Petrol Blue** | `--palette-secondary-petrol` | `#34798A` |
| **Silver** | `--palette-silver` | `#C5D4D9` |
| **Cool White** | `--palette-cool-white` | `#F4F7F8` |

### Semantic Token Reference (Light Mode vs. Dark Mode)

| Semantic Token | CSS Variable(s) | Light Mode (`:root`) | Dark Mode (`.dark`) | Purpose |
|---|---|---|---|---|
| **Background** | `--background` | `#F4F7F8` | `#0A151B` | Main page canvas (`--gradient-petrol-canvas` ambient depth) |
| **Secondary / Surface** | `--surface` | `#EAF0F2` | `#10232C` | Secondary bands, filter panels, muted groupings |
| **Card** | `--card` | `#FFFFFF` | `#142B35` | Service/provider cards, listing containers, form panels |
| **Elevated / Popover** | `--elevated`, `--popover` | `#FFFFFF` | `#193744` | Dialogs, dropdown menus, selects, tooltips |
| **Foreground / Text** | `--foreground`, `--text` | `#102A36` | `#F4F7F8` | Primary headings and body ink |
| **Muted Text** | `--muted-foreground`, `--text-muted` | `#52666F` | `#B1C2C9` | Supporting copy, metadata, helper labels |
| **Primary** | `--primary` (`-hover`, `-foreground`) | `#17485A` (`#102A36`, `#FFFFFF`) | `#34798A` (`#4B91A1`, `#F4F7F8`) | Primary buttons and key actions |
| **Brand** | `--brand` (`-hover`, `-foreground`, `-subtle`, `-text`) | `#17485A` (`#102A36`, `#FFFFFF`, `#E2ECEF`, `#17485A`) | `#34798A` (`#4B91A1`, `#F4F7F8`, 24% mix, `#78B2BE`) | Highlighted CTAs, logo accents, active nav |
| **Secondary** | `--secondary` (`-hover`, `-foreground`) | `#EAF0F2` (`#E2ECEF`, `#102A36`) | `#193744` (`#214656`, `#F4F7F8`) | Secondary actions, pills, and chips |
| **Accent** | `--accent` (`-hover`, `-foreground`, `-subtle`) | `#34798A` (`#296574`, `#FFFFFF`, `#E2ECEF`) | `#78B2BE` (`#97C6D0`, `#0A151B`, 28% mix) | Subtle badges and interactive accents |
| **Semantic Status** | `--success` / `--warning` / `--info` / `--error` (`--destructive`) | `#17485A` / `#29434D` / `#34798A` / `#102A36` | `#4B91A1` / `#C5D4D9` / `#78B2BE` / `#F57C7C` | Status badges, inline alerts, form validation |
| **Border / Input / Ring** | `--border`, `--input`, `--ring` | `#D5E0E4`, `#C5D4D9`, `#34798A` | `#29434D`, `#345663`, `#78B2BE` | Hairline dividers, input outlines, keyboard focus rings |
| **Sidebar** | `--sidebar`, `--sidebar-border`, `--sidebar-accent` | `#EAF0F2`, `#D5E0E4`, `#E2ECEF` | `#0D1C24`, `#29434D`, `#193744` | Dashboard and admin navigation sidebars |

### Adjusting the Palette
1. Edit `--palette-*` and semantic mappings in [`src/styles/globals.css`](../src/styles/globals.css).
2. React components require zero changes because they consume semantic tokens only.

---

## 3. Typography Strategy

**Cairo** is the single platform typeface (Arabic + English/Latin), self-hosted as variable WOFF2 subsets (`public/fonts/cairo-arabic.woff2`, `cairo-latin-ext.woff2`, `cairo-latin.woff2`, weights 300–800), declared via `@font-face` in [`src/styles/globals.css`](../src/styles/globals.css) and preloaded in [`src/app/[locale]/layout.tsx`](../src/app/[locale]/layout.tsx). Metadata lives in [`src/lib/fonts.ts`](../src/lib/fonts.ts).

| Role | Component / Variant ([`typography.tsx`](../src/components/ui/typography.tsx)) | Sizing | Weight | Notes |
|---|---|---|---|---|
| **Display Heading** | `<Heading variant="display">` | `text-3xl sm:text-4xl lg:text-5xl` | 700 | Hero titles |
| **Page Heading** | `<Heading variant="page">` | `text-2xl sm:text-3xl` | 700 | Primary `<h1>` titles |
| **Section Heading** | `<Heading variant="section">` | `text-xl sm:text-2xl` | 600 | Section headers (`<h2>`) |
| **Subsection Heading** | `<Heading variant="subsection">` | `text-lg` | 600 | Card & group titles (`<h3>`) |
| **Lead / Body** | `<Text variant="lead">` / `<Text variant="body">` | `text-base sm:text-lg` / `text-base` | 400 | Comfortable line heights across Arabic & English |
| **Small / Muted** | `<Text variant="bodySm">` / `muted` | `text-sm` | 400 | Supporting descriptions |
| **Label / Caption** | `<Label>` / `<Text variant="caption">` | `text-sm` (500) / `text-xs` (400) | 500 / 400 | Form fields, badges, timestamps |
| **Numeric** | `<Text variant="numeric">` | Contextual | 600 | Uses `tabular-nums lining-nums` for prices and counts |

Letter-spacing is forced to `0` in RTL to protect Arabic letter joining.

---

## 4. Spacing, Elevation & Radii

- **Spacing Scale**: Standard 4px Tailwind scale (`gap-2` = 8px, `gap-4` = 16px, `gap-6` = 24px, `p-6` = 24px card padding).
- **Border Radii**: `--radius-xs` (`4px`), `--radius-sm` (`6px`), `--radius-md` (`8px`), `--radius-lg` (`12px`), `--radius-xl` (`16px`), `--radius-2xl` (`20px`).
- **Shadows & Glows**: Crisp Deep Petrol-tinted elevation shadows (`--shadow-2xs` through `--shadow-2xl`, using `rgb(16 42 54 / ...)`) paired with `1px solid var(--border)` hairlines and restrained Petrol glows (`--glow-petrol-sm/md/lg`) for primary interactive buttons.

---

## 5. Component Catalog (`src/components/ui/`)

All reusable primitives live in [`src/components/ui/`](../src/components/ui/) and are exported from [`src/components/ui/index.ts`](../src/components/ui/index.ts):

1. **Button** ([`button.tsx`](../src/components/ui/button.tsx), [`button-variants.ts`](../src/components/ui/button-variants.ts)): `default` (Primary Petrol gradient `#17485A` / `#34798A`), `brand` (Primary Petrol with specular hover sheen), `secondary` (Cool Mist / Elevated Petrol surface + border), `accent` (Secondary Petrol Blue accent), `outline`, `ghost`, `success`, `destructive`, `link`; sizes `sm`, `default`, `lg`, `icon`, `icon-sm`; `isLoading` spinner and Motion micro-interactions.
2. **Input** ([`input.tsx`](../src/components/ui/input.tsx)): 40px height, focus-visible ring, disabled and `aria-[invalid=true]` error styling.
3. **Textarea** ([`textarea.tsx`](../src/components/ui/textarea.tsx)): Multi-line text input with matching validation states.
4. **Select** ([`select.tsx`](../src/components/ui/select.tsx)): Accessible Radix Select with RTL-safe item indicator (`end-2`, `ps-2 pe-8`).
5. **RadioGroup** ([`radio-group.tsx`](../src/components/ui/radio-group.tsx)): Accessible Radix RadioGroup & RadioGroupItem.
6. **Switch** ([`switch.tsx`](../src/components/ui/switch.tsx)): Accessible Radix Switch with RTL thumb translation (`rtl:data-[state=checked]:-translate-x-4`).
7. **Badge** ([`badge.tsx`](../src/components/ui/badge.tsx)): `default`, `brand`, `secondary`, `outline`, `accent`, `success`, `warning`, `info`, `destructive`.
8. **Card** ([`card.tsx`](../src/components/ui/card.tsx)): `Card`, `CardHeader`, `CardTitle`, `CardDescription`, `CardContent`, `CardFooter`.
9. **Avatar** ([`avatar.tsx`](../src/components/ui/avatar.tsx)): `Avatar`, `AvatarImage`, `AvatarFallback` with sizes `sm`, `md`, `lg`, `xl`.
10. **Separator** ([`separator.tsx`](../src/components/ui/separator.tsx)): Horizontal and vertical dividers.
11. **Dialog** ([`dialog.tsx`](../src/components/ui/dialog.tsx)): Accessible modal dialog with RTL-aware close button (`end-4`).
12. **DropdownMenu** ([`dropdown-menu.tsx`](../src/components/ui/dropdown-menu.tsx)): Accessible action menu with RTL direction awareness.
13. **Tooltip** ([`tooltip.tsx`](../src/components/ui/tooltip.tsx)): Accessible hover/focus tooltips.
14. **Tabs** ([`tabs.tsx`](../src/components/ui/tabs.tsx)): Accessible tabbed panels.
15. **Pagination** ([`pagination.tsx`](../src/components/ui/pagination.tsx)): Localized server/URL-driven pagination controls used across search, services, categories, and admin directories.
16. **Skeleton** ([`skeleton.tsx`](../src/components/ui/skeleton.tsx)): Pulse placeholder loader used in route `loading.tsx` boundaries.
17. **Alert** ([`alert.tsx`](../src/components/ui/alert.tsx)): Semantic `default`, `info`, `success`, `warning`, and `destructive` inline alerts.
18. **Label & Typography** ([`label.tsx`](../src/components/ui/label.tsx), [`typography.tsx`](../src/components/ui/typography.tsx)).

*(The public `/[locale]/design-system` showcase page is intentionally disabled and returns `404 Not Found`.)*

---

## 6. Motion & Scroll Architecture

### 6.1 Motion for React (`motion/react` v14)
Defined in [`src/lib/motion.ts`](../src/lib/motion.ts) and [`src/components/shared/motion-primitives.tsx`](../src/components/shared/motion-primitives.tsx), synchronized with CSS `--motion-duration-*` and `--motion-ease-*` tokens in `src/styles/globals.css`:
- **Durations**: `fast` (`150ms`), `standard` (`240ms`), `slow` (`360ms`), `cinematic` (`520ms`).
- **Curves & Springs**: `EASE_OUT_QUART`, `EASE_OUT_EXPO`, `EASE_IN_OUT_CUBIC`, `SPRING_SUBTLE`, `SPRING_LAYOUT`.
- **GPU-Composited Only**: Animates only `opacity` and `transform` (`x`, `y`, `scale`, `rotate`).
- **Reduced Motion**: Root `<MotionConfig reducedMotion="user">` in [`theme-provider.tsx`](../src/components/shared/theme-provider.tsx), `useReducedMotion()` inside primitives, and `@media (prefers-reduced-motion: reduce)` CSS rules.

### 6.2 Home-Page-Only GSAP & Lenis Scroll Choreography
To keep authentication, dashboard, and admin routes fast and lightweight (zero idle RAF loops and zero extra animation JS):
- **GSAP (`gsap@3.15.1` + `@gsap/react@2.1.2`)**: Configured in [`src/lib/gsap.ts`](../src/lib/gsap.ts) and used strictly on the home page via [`src/features/home/components/home-scroll-choreography.tsx`](../src/features/home/components/home-scroll-choreography.tsx) (`HomeSectionStage`, `HomeWorkflowStory`, `HomeCtaShowcase`). Never combined with Motion on the same DOM node.
- **Lenis (`lenis@1.3.27`)**: Mounted **exclusively inside [`src/app/[locale]/page.tsx`](../src/app/[locale]/page.tsx)** via [`SmoothScrollProvider`](../src/components/shared/smooth-scroll-provider.tsx) (not in the global `[locale]/layout.tsx`). Runs with `autoRaf: false` synchronized to `gsap.ticker`, `syncTouch: false`, `allowNestedScroll: true`, and automatically disables on pure touch devices and when `prefers-reduced-motion: reduce` is enabled.

---

## 7. Accessibility (WCAG 2.1) & Bidirectional (RTL / LTR) Rules

1. **Document-Level Direction & Landmarks**:
   - `/ar` sets `<html lang="ar" dir="rtl">`; `/en` sets `<html lang="en" dir="ltr">`.
   - Every page renders exactly **one `<main id="main-content">`** landmark provided by its layout shell (`PublicLayout`, `CustomerLayout`, `ProviderLayout`, `AdminLayout`, `AuthShell`), paired with a localized **Skip-to-Content** link.
2. **Keyboard Focus & Off-Screen Navigation**:
   - `MobileNavigation` and `MediaLightbox` enforce keyboard `Tab` / `Shift+Tab` focus traps and `Escape` dismissal with focus restoration.
   - Closed mobile `AdminSidebar` applies `inert` and `aria-hidden` so off-screen links are never keyboard-focusable.
   - All `<Switch>` controls and dropdown triggers expose accessible `aria-label` attributes, and popovers/dropdowns constrain width with `max-w-[calc(100vw-2rem)]` to prevent 320px mobile overflow.
3. **Logical CSS Properties Only**:
   - Always use `ms-*`/`me-*`, `ps-*`/`pe-*`, `start-*`/`end-*`, and `text-start`/`text-end` instead of physical left/right utilities.
   - Directional arrows/chevrons apply `rtl:rotate-180`; prices and tabular figures use `.font-numeric` and `dir="ltr"` where required.
4. **Zero Hardcoded Interface Text**:
   - All visible labels, alerts, pagination controls, validation errors, and accessibility labels are localized in `messages/ar.json` and `messages/en.json` with 100% key parity.
