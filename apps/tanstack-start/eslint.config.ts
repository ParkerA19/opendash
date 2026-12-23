import { defineConfig } from "eslint/config";

import { baseConfig, restrictEnvAccess } from "@opendash/eslint-config/base";
import { reactConfig } from "@opendash/eslint-config/react";

export default defineConfig(
  {
    ignores: [".nitro/**", ".output/**", ".tanstack/**"],
  },
  baseConfig,
  reactConfig,
  restrictEnvAccess,
);
