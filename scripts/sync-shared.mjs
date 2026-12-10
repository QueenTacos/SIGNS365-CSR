// Copies shared pure-TS modules into the Edge Functions folder (Deno needs explicit .ts import paths).
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
const files = ["xlsx", "workbook", "dates", "gather"];
mkdirSync("supabase/functions/_shared", { recursive: true });
for (const f of files) {
  let s = readFileSync(`lib/${f}.ts`, "utf8");
  if (f === "xlsx") s = s.split("// ------------------------------------------------------------------ reader")[0];   // server only writes
  s = s.replace(/from "\.\/([a-zA-Z]+)"/g, 'from "./$1.ts"')
       .replace(/from "@supabase\/supabase-js"/g, 'from "npm:@supabase/supabase-js@2.120.0"');
  writeFileSync(`supabase/functions/_shared/${f}.ts`, "// GENERATED from lib/" + f + ".ts by scripts/sync-shared.mjs — do not edit\n" + s);
}
console.log("synced", files.join(", "));
