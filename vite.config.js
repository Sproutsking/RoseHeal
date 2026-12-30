import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: {
    chunkSizeWarningLimit: 550,
    rolldownOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("@supabase")) return "supabase";
          if (id.includes("qrcode")) return "qrcode";
          if (id.includes("@zxing")) return "zxing";
          if (id.includes("react-dom") || id.includes("react/") || id.includes("scheduler")) return "react";
          return undefined;
        },
      },
    },
  },
});
