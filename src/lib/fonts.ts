/**
 * Centralized Typography & Font Configuration.
 *
 * Cairo is the single platform typeface for Arabic and Latin text. It is
 * self-hosted (`public/fonts/cairo-*.woff2`, declared with `@font-face` in
 * `src/styles/globals.css`) so `next build` and `next dev` never depend on an
 * external font CDN.
 *
 * Weight roles:
 *   - 700  main headings
 *   - 600  section headings
 *   - 400  body text and small labels
 *   - 500  buttons, navigation, and emphasized small labels
 */

export interface FontSpec {
  name: string;
  cssVariable: string;
  weights: readonly number[];
  stack: string;
}

export const TYPOGRAPHY_FONTS: Readonly<Record<"cairo", FontSpec>> = {
  cairo: {
    name: "Cairo",
    cssVariable: "--font-cairo",
    weights: [400, 500, 600, 700],
    stack: '"Cairo", "Segoe UI", Tahoma, system-ui, sans-serif',
  },
} as const;

export const FONT_WEIGHT_ROLES = {
  heading: 700,
  section: 600,
  body: 400,
  interactive: 500,
  label: 500,
} as const;

/**
 * Root typography class hook applied to `<html>`.
 */
export const fontVariables = "antialiased";
