// Writes public/schema/<spec version>/*.schema.json from core's Zod schemas. Run `npm run schemas` after changing one.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { jsonSchemas } from "../src/schemas.ts";

for (const [path, text] of Object.entries(jsonSchemas())) {
  const file = fileURLToPath(new URL(`../public/${path}`, import.meta.url));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}
