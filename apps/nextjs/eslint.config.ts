import { defineConfig } from "eslint/config";

import { baseConfig, restrictEnvAccess } from "@opendash/eslint-config/base";
import { nextjsConfig } from "@opendash/eslint-config/nextjs";
import { reactConfig } from "@opendash/eslint-config/react";

export default defineConfig(
  {
    ignores: [".next/**"],
  },
  baseConfig,
  reactConfig,
  nextjsConfig,
  restrictEnvAccess,
);
