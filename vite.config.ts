import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  base: "./",
  build: { rolldownOptions: { input: ["index.html", "studio.html"] } },
  server: { proxy: { "/api/portrait": "http://127.0.0.1:8787" } },
});
