import "./env.js";
import type { Router } from "express";
import { initDependencies, type Dependencies } from "./dependencies.js";
import { createApp } from "./app.js";
import { closeDb } from "./lib/db/index.js";

// The dev routes are loaded only when DEV_TOOLS is on. The specifier is a variable on purpose:
// the build's TypeScript does not follow it, so src/dev stays out of dist.
const DEV_ROUTES_MODULE = "./routes/dev.js";
type DevRoutesModule = { createDevRouter: (deps: Dependencies) => Router };

async function loadDevRouter(deps: Dependencies): Promise<Router> {
    let devRoutes: DevRoutesModule;
    try {
        devRoutes = (await import(DEV_ROUTES_MODULE)) as DevRoutesModule;
    } catch {
        throw new Error("DEV_TOOLS is on, but this build does not include the dev tools. Unset DEV_TOOLS.");
    }
    return devRoutes.createDevRouter(deps);
}

const deps = initDependencies();
const devRouter = deps.devTools ? await loadDevRouter(deps) : undefined;
let server;

try {
    const app = createApp(deps, devRouter);
    server = app.listen(deps.port, deps.host,() => {
        console.log(`Kitchen Warden is running at http://localhost:${deps.port}`);
    });
    server.headersTimeout = 10_000;
    server.requestTimeout = 30_000;
    server.once("error", (error) => {
        closeDb();
        throw error;
    })
} catch (error) {
    server?.close();
    closeDb();
    throw error;
}
