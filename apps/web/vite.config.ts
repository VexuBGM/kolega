import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import { VitePWA } from "vite-plugin-pwa";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

/** Кремавото от логото и от светлата тема (`--background` в tokens.css). */
const CREAM = "#f5f0e6";

export default defineConfig(({ mode }) => {
  // Портовете идват от същия .env в корена, който чете и сървърът.
  const env = loadEnv(mode, repoRoot, "");
  const serverPort = env.PORT || "3000";
  const webPort = Number(env.WEB_PORT || "5173");

  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        // Service worker-ът е наш (src/sw.ts) и пази само страницата „Няма връзка“:
        // приложението работи само онлайн, затова от него не се кешира нищо.
        strategies: "injectManifest",
        srcDir: "src",
        filename: "sw.ts",
        injectManifest: { injectionPoint: undefined },
        injectRegister: "auto",
        registerType: "autoUpdate",
        // И при `pnpm dev`, за да се проверява в същите тестове в браузър.
        devOptions: { enabled: true, type: "module" },
        manifest: {
          name: "KOLEGA",
          short_name: "KOLEGA",
          description:
            "Специализирани асистенти („колеги“), които създаваш само като пишеш в чата.",
          lang: "bg",
          start_url: "/",
          scope: "/",
          display: "standalone",
          background_color: CREAM,
          theme_color: CREAM,
          icons: [
            { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
            { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
            // Знакът е в средата и се побира в кръга, който телефоните изрязват.
            {
              src: "/icons/icon-512.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "maskable",
            },
          ],
        },
      }),
    ],
    resolve: {
      alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    },
    server: {
      port: webPort,
      strictPort: true,
      proxy: {
        "/api": `http://localhost:${serverPort}`,
      },
    },
  };
});
