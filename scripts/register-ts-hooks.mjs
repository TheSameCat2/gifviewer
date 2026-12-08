/**
 * Register the TypeScript alias loader before test modules are evaluated.
 * Invoked with `node --import ./scripts/register-ts-hooks.mjs`.
 */
import { register } from "node:module";
import { pathToFileURL } from "node:url";

register("./ts-alias-loader.mjs", pathToFileURL("./scripts/"));
