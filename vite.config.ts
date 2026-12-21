import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

export default defineConfig({
  define: {
    __COMPANION_DIGEST__: JSON.stringify(createHash("sha256")
      .update(readFileSync(new URL("./public/dropdeck-companion.zip", import.meta.url))).digest("hex")),
  },
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  plugins: [
    react(),
    {
      name: "dropdeck-api-dev",
      configureServer(server) {
        process.env.DROPDECK_SIGNING_KEY ??= randomBytes(32).toString("hex");
        server.middlewares.use(async (req, res, next) => {
          const match = req.url?.match(/^\/api\/(free|deals|steam|library|extension)(?:\?|$)/);
          if (!match) return next();
          try {
            const route = new URL("./api/" + match[1] + ".mjs", import.meta.url);
            const { default: handler } = await import(route.href);
            let body = "";
            for await (const chunk of req) {
              body += chunk;
              if (body.length > 16000) throw Error();
            }
            Object.assign(req, { body: body ? JSON.parse(body) : {} });
            Object.assign(res, {
              status(n: number) {
                res.statusCode = n;
                return res;
              },
              json(data: unknown) {
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify(data));
              },
            });
            await handler(req, res);
          } catch (error) {
            console.error("Dropdeck dev route failed", match[1], error instanceof Error ? error.message : "");
            res.statusCode = 500;
            res.end();
          }
        });
      },
    },
  ],
});
