import { resolve } from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react(), {
    name: "immutable-assets",
    // A wildcard also caches SPA fallback HTML for missing assets. Only
    // grant a year to fingerprints actually emitted in this build.
    generateBundle(_, bundle) {
      const rules = Object.keys(bundle)
        .filter(path => /^assets\/.+-[\w-]{8}\.(js|css|woff2)$/.test(path))
        .sort()
        .map(path => `/${path}\n  Cache-Control: public, max-age=31536000, immutable\n`);
      this.emitFile({ type: "asset", fileName: "_headers", source: rules.join("") });
    },
  }],
  resolve: {
    alias: {
      "@shared": resolve(__dirname, "src/shared"),
      "@data": resolve(__dirname, "src/data"),
    },
  },
  build: {
    outDir: "dist/client",
    emptyOutDir: true,
    sourcemap: true,
    // start.ts imports the renderer directly. Vite also generates modulepreload
    // links for dynamic imports unless their dependency list excludes it.
    modulePreload: {
      resolveDependencies: (_, deps) => deps.filter(file => !file.includes("/react-dom-")),
    },
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("/node_modules/react-dom/") || id.includes("/node_modules/scheduler/")) {
            return "react-dom";
          }
          // Keep the CommonJS interop helper with React. Putting it in the
          // renderer creates a cycle that can fail if React evaluates first.
          if (id.includes("/node_modules/react/") || id.includes("commonjsHelpers.js")) return "react";
          if (id.includes("/node_modules/maplibre-gl/")) {
            return "maplibre";
          }
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8788",
        changeOrigin: true,
      },
    },
  },
});
