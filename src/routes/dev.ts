import express from "express";
import { fileURLToPath } from "node:url";
import type { Dependencies } from "../dependencies.js";
import { handlerReset } from "../dev/handlerReset.js";
import { requireCsrf } from "../lib/auth/middleware.js";
import { renderDevResetPage, renderDevResetResultPage } from "../views/dev.js";

// The barcode scanner library. In dev it is served from node_modules; the build copies it into dist/assets.
const SCANNER_FILE = fileURLToPath(new URL("../../node_modules/@ericblade/quagga2/dist/quagga.min.js", import.meta.url));

// Dev-only routes. app.ts mounts this router only when deps.devTools is true.
export function createDevRouter(deps: Dependencies): express.Router {
    const router = express.Router();

    router.get("/health", (_req, res) => {
        res.json({ ok: true, app: "kitchen-warden" });
    });

    router.get("/assets/vendor/quagga2/quagga.min.js", (_req, res) => {
        res.set("Cache-Control", "no-cache");
        res.sendFile(SCANNER_FILE, (error) => {
            if (error && !res.headersSent) {
                res.status(404).type("text").send("Scanner library not found. Run npm install.");
            }
        });
    });

    // The GET only shows the confirmation form. The POST performs the delete.
    router.get("/reset", (_req, res) => {
        res.type("html").send(renderDevResetPage({ csrfToken: res.locals.csrfToken }));
    });

    router.post("/reset", requireCsrf, async (_req, res) => {
        const deleted = await handlerReset("reset");
        res.type("html").send(renderDevResetResultPage(deleted));
    });

    return router;
}
