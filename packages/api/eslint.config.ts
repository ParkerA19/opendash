import { defineConfig } from "eslint/config";

import { baseConfig } from "@opendash/eslint-config/base";

export default defineConfig(
  {
    ignores: ["dist/**"],
  },
  baseConfig,
);
