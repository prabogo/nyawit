import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
  {
    files: ["src/components/screenshots.tsx"],
    rules: { "@next/next/no-img-element": "off" },
  },
  {
    files: ["src/components/ui.tsx"],
    rules: { "react-hooks/incompatible-library": "off" },
  },
  {
    files: ["src/types/react-table.d.ts"],
    rules: { "@typescript-eslint/no-unused-vars": "off" },
  },
]);

export default eslintConfig;
