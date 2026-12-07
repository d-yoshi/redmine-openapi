// Closing a summary schema with additionalProperties:false prevents extending
// it with allOf in OpenAPI 3.0, so summary/detail properties are duplicated.
// Required lists and descriptions may differ with list/detail rendering conditions.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { load } from "js-yaml";

const schemaDir =
  process.argv[2] ??
  path.join(path.dirname(fileURLToPath(import.meta.url)), "../src/components/schemas");
const loadSchema = (f) => load(fs.readFileSync(f, "utf8"));

let failures = 0;
for (const file of fs.readdirSync(schemaDir).filter((f) => f.endsWith(".summary.yaml"))) {
  const detailFile = file.replace(".summary.yaml", ".yaml");
  const detailPath = path.join(schemaDir, detailFile);
  if (!fs.existsSync(detailPath)) continue;

  const summary = loadSchema(path.join(schemaDir, file));
  const detail = loadSchema(detailPath);
  for (const [key, def] of Object.entries(summary.properties ?? {})) {
    const detailDef = (detail.properties ?? {})[key];
    const comparable = { ...def };
    const comparableDetail = { ...detailDef };
    delete comparable.description;
    delete comparableDetail.description;
    // News list responses retain null summaries; detail responses omit blank summaries.
    if (detailFile === "news.yaml" && key === "summary") {
      if (comparable.nullable === true) delete comparable.nullable;
      if (Array.isArray(comparable.type) && comparable.type.includes("null")) {
        const types = comparable.type.filter((type) => type !== "null");
        comparable.type = types.length === 1 ? types[0] : types;
      }
    }
    if (detailDef === undefined) {
      console.error(`${detailFile}: missing field "${key}" defined in ${file}`);
      failures++;
    } else if (JSON.stringify(comparable) !== JSON.stringify(comparableDetail)) {
      console.error(`${detailFile}: field "${key}" differs from ${file}`);
      failures++;
    }
  }
}

if (failures > 0) {
  console.error(
    `\n${failures} summary/detail mismatch(es) found. Apply the same change to both files.`
  );
  process.exit(1);
}
console.log("summary/detail schemas are in sync.");
