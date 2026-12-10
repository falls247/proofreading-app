import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

const serverPort = Number(process.env.PORT ?? 8791);

export default defineConfig({
  root: "src/web",
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 8792,
    proxy: {
      // "/api" だと src/web/api.ts の読み込み（/api.ts）まで転送されるため末尾スラッシュ付きにする
      "/api/": { target: `http://127.0.0.1:${serverPort}`, changeOrigin: false },
    },
  },
  build: {
    outDir: "../../dist",
    emptyOutDir: true,
  },
  test: {
    root: ".",
    include: ["tests/**/*.test.ts"],
    environment: "node",
  },
});
