import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const apiTarget =
    process.env.VITE_MERIDIAN_API_URL ||
    env.VITE_MERIDIAN_API_URL ||
    "http://localhost:5000";

  const proxy = {
    "/api": {
      target: apiTarget,
      changeOrigin: true,
    },
    "/dev": {
      target: apiTarget,
      changeOrigin: true,
    },
    "/health": {
      target: apiTarget,
      changeOrigin: true,
    },
    "/.well-known": {
      target: apiTarget,
      changeOrigin: true,
    },
  };

  return {
    plugins: [react()],
    server: { proxy },
    preview: { proxy },
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            xyflow: ["@xyflow/react"],
            icons: ["lucide-react"],
          },
        },
      },
    },
  };
});