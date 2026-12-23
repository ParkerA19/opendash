import { defineConfig } from "eslint/config";

import { baseConfig } from "@opendash/eslint-config/base";
import { reactConfig } from "@opendash/eslint-config/react";

export default defineConfig(
  {
    ignores: [".expo/**", "expo-plugins/**"],
  },
  baseConfig,
  reactConfig,
);
