import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist/", "coverage/", "node_modules/"] },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      "no-console": "error", // use core/logger.ts
      "no-restricted-properties": [
        "error",
        { object: "process", property: "env", message: "Read the environment only in src/config.ts." },
      ],
      eqeqeq: ["error", "always"],
      "no-var": "error",
      "prefer-const": "error",
    },
  },
  // Plain JS files are not part of the TS project, so skip type-aware rules for them.
  { files: ["**/*.{js,mjs,cjs}"], ...tseslint.configs.disableTypeChecked },
  // Operational scripts and PM2 config run in plain Node: CLI output and env access are expected there.
  {
    files: ["scripts/**", "*.cjs"],
    languageOptions: {
      globals: { process: "readonly", console: "readonly", __dirname: "readonly", module: "writable" },
    },
    rules: { "no-console": "off", "no-restricted-properties": "off" },
  },
  // The one module allowed to read the environment.
  { files: ["src/config.ts"], rules: { "no-restricted-properties": "off" } },
  // Tests may build ad-hoc JSON and use looser typing.
  {
    files: ["test/**/*.ts"],
    rules: {
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-argument": "off",
      "@typescript-eslint/unbound-method": "off",
    },
  },
);
