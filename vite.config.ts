import path from "path";
import { fileURLToPath } from "url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";
import { lanRelay } from "./src/net/lan";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Resolve a base path:
//  - GITHUB_PAGES=1 → "/Taxibe/" (matches repo name for GitHub Pages deploy)
//  - default → "./" (works from any static host, including `file://`)
const base = process.env.GITHUB_PAGES ? "/Taxibe/" : "./";

// https://vite.dev/config/
export default defineConfig({
  base,
  plugins: [
    react(),
    tailwindcss(),
    viteSingleFile(),
    { name: "taxibe-lan", configureServer: (server) => lanRelay(server.ws) },
  ],
  server: {
    host: true,
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: true,
    port: 5173,
    strictPort: true,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
});
