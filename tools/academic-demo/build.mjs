// Standalone and separate from the production editor bundle.
import { fileURLToPath } from "node:url";
import { build } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";

await build({
  root: fileURLToPath(new URL(".", import.meta.url)),
  configFile: false,
  publicDir: false,
  build: { target: "es2022", modulePreload: false },
  plugins: [react(), viteSingleFile()],
});
