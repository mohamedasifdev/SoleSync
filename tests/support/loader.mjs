/**
 * Lets plain Node run the app's server code: resolves "@/" imports and
 * replaces the parts of Next.js that exist only inside a request.
 * Set globalThis.__userId to act as that user, and globalThis.__cookies to
 * give the request cookies.
 */
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const src = path.join(root, "src");
const stubs = {
  "server-only": "export {};",
  "next/cache": "export const refresh=()=>{}; export const revalidatePath=()=>{}; export const updateTag=()=>{};",
  "next/headers": "export const cookies=async()=>({get:(n)=>{const value=globalThis.__cookies?.[n];return value===undefined?undefined:{value}},set(){},delete(){}}); export const headers=async()=>new Headers();",
  "next/navigation": "export const forbidden=()=>{throw new Error('forbidden')}; export const notFound=()=>{throw new Error('notFound')}; export const redirect=(u)=>{throw new Error('redirect '+u)};",
  react: "export const cache=(f)=>f;",
  "@/auth": "export const auth=async()=>globalThis.__userId?{user:{id:globalThis.__userId}}:null;",
  "@/lib/auth/session": "export const requireUser=async()=>({id:globalThis.__userId});",
};
const file = (base) => [base, `${base}.ts`, path.join(base, "index.ts")].find((f) => existsSync(f) && /\.(ts|mjs|js)$/.test(f));

registerHooks({
  resolve(spec, context, next) {
    if (spec in stubs) return { url: `stub:${spec}`, shortCircuit: true };
    if (spec === "next/server") return next("next/server.js", context);
    let target;
    if (spec.startsWith("@/")) target = file(path.join(src, spec.slice(2)));
    else if (spec.startsWith(".") && context.parentURL?.startsWith("file:")) {
      const parent = fileURLToPath(context.parentURL);
      if (parent.startsWith(src)) target = file(path.resolve(path.dirname(parent), spec));
    }
    return target ? { url: pathToFileURL(target).href, format: "module-typescript", shortCircuit: true } : next(spec, context);
  },
  load(url, context, next) {
    return url.startsWith("stub:") ? { format: "module", source: stubs[url.slice(5)], shortCircuit: true } : next(url, context);
  },
});
