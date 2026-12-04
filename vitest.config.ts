import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import { domSetupFiles, setupFiles, timeouts } from "./vitest.shared.ts";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "repo",
          environment: "node",
          include: ["tests/**/*.test.ts"],
          setupFiles,
          ...timeouts,
        },
      },
      {
        test: {
          name: "server",
          environment: "node",
          include: ["apps/server/src/**/*.test.ts"],
          setupFiles,
          ...timeouts,
        },
      },
      {
        plugins: [react()],
        test: {
          name: "panel",
          environment: "jsdom",
          include: ["packages/panel/src/**/*.test.{ts,tsx}"],
          setupFiles: domSetupFiles,
          ...timeouts,
        },
      },
      {
        plugins: [react()],
        resolve: {
          alias: { "@": fileURLToPath(new URL("./apps/web/src", import.meta.url)) },
        },
        test: {
          name: "web",
          environment: "jsdom",
          include: ["apps/web/src/**/*.test.{ts,tsx}"],
          setupFiles: domSetupFiles,
          ...timeouts,
        },
      },
    ],
  },
});
