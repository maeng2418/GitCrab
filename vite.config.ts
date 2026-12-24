/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Tauri expects a fixed dev port and must not clear the terminal output of the Rust build.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: { target: "safari15", outDir: "dist" },
  // Files stay isolated: without it the suite is about 4 s faster, but module state (language, mocks)
  // leaks between files and it fails in about half of the runs with a shuffled order.
  test: { environment: "node", setupFiles: ["src/test-setup.ts"] },
});
