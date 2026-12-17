import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    ignores: [
      "node_modules/**",
      ".recovery-local/**",
      "backend/vendor/**",
      "backend/storage/**",
      ".next/**",
      "out/**",
      "build/**",
      "playwright-report/**",
      "test-results/**",
      "next-env.d.ts",
    ],
  },
  // Architectural Boundary Rule 1:
  // Shared layers (components, lib, hooks, types, config) must never import from
  // feature modules or the app routing layer.
  {
    files: [
      "src/components/**/*.{ts,tsx}",
      "src/lib/**/*.{ts,tsx}",
      "src/hooks/**/*.{ts,tsx}",
      "src/types/**/*.{ts,tsx}",
      "src/config/**/*.{ts,tsx}",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/features/*", "@/features/**"],
              message:
                "Shared modules (components, lib, hooks, types, config) must not depend on feature modules.",
            },
            {
              group: ["@/app/*", "@/app/**"],
              message: "Shared modules must not import from the app router layer.",
            },
          ],
        },
      ],
    },
  },
  // Architectural Boundary Rule 2:
  // Feature modules must never import from the app routing layer.
  {
    files: ["src/features/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/app/*", "@/app/**"],
              message:
                "Feature modules must not import from the app router layer.",
            },
          ],
        },
      ],
    },
  },
];

export default eslintConfig;
