// Lets plain Node run the server modules: resolves "@/", adds ".ts", and drops the "server-only" marker.
import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
const src = fileURLToPath(new URL("../../src/", import.meta.url));
registerHooks({ resolve(specifier, context, next) {
  if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
  if (specifier === "react") return { url: "data:text/javascript,export const cache = (f) => f;", shortCircuit: true };
  if (specifier === "next/headers") return { url: "data:text/javascript,export const cookies = async () => new Map(); export const headers = async () => new Headers();", shortCircuit: true };
  if (specifier === "next/navigation") return { url: "data:text/javascript,export const redirect = () => { throw new Error('redirect'); };", shortCircuit: true };
  const path = specifier.startsWith("@/") ? src + specifier.slice(2) : specifier.startsWith(".") && context.parentURL?.startsWith(pathToFileURL(src).href) ? fileURLToPath(new URL(specifier, context.parentURL)) : null;
  return path && !existsSync(path) && existsSync(`${path}.ts`) ? next(pathToFileURL(`${path}.ts`).href, context) : next(specifier.startsWith("@/") ? pathToFileURL(path).href : specifier, context);
} });
