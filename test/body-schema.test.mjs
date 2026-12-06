import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

test("requires named JSON object bodies, including composed and shared responses", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "redmine-body-schema-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const specPath = path.join(directory, "openapi.yaml");
  const configPath = path.join(directory, "redocly.yaml");
  const rule = "body-schema/require-named-json-object";
  const object = { type: "object", properties: { nested: { type: "object" } } };
  const named = { $ref: "#/components/schemas/NamedBody" };
  const content = (schema) => ({ "application/json": { schema } });
  const response = (schema) => ({ description: "Response", content: content(schema) });

  fs.writeFileSync(path.join(directory, "body.yaml"), JSON.stringify(object));
  fs.writeFileSync(configPath, JSON.stringify({
    plugins: [fileURLToPath(new URL("../redocly/plugins/body-schema.js", import.meta.url))],
    rules: { [rule]: "error" },
  }));
  fs.writeFileSync(specPath, JSON.stringify({
    openapi: "3.1.2",
    info: { title: "Body schema lint fixtures", version: "1" },
    paths: {
      "/items": {
        post: {
          parameters: [{ name: "filter", in: "query", content: content(object) }],
          requestBody: { content: content({ type: ["object", "null"] }) },
          responses: {
            200: response(named),
            201: response({ oneOf: [named, { type: "null" }] }),
            202: response({ type: "array", items: object }),
            203: response({ $ref: "./body.yaml" }),
            404: { $ref: "#/components/responses/Missing" },
          },
        },
      },
      "/file": {
        post: {
          requestBody: { content: { "multipart/form-data": { schema: object } } },
          responses: { 204: { description: "Uploaded" } },
        },
      },
    },
    components: {
      schemas: { NamedBody: object },
      responses: { Missing: response({ properties: object.properties }) },
    },
  }));

  const redocly = fileURLToPath(new URL("../node_modules/.bin/redocly", import.meta.url));
  const result = spawnSync(redocly, ["lint", "--config", configPath, "--format", "json", specPath], {
    encoding: "utf8",
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1, result.stderr);
  const problems = JSON.parse(result.stdout).problems.filter((problem) => problem.ruleId === rule);
  assert.deepEqual(problems.map((problem) => problem.location[0].pointer).sort(), [
    "#/components/responses/Missing/content/application~1json/schema",
    "#/paths/~1items/post/requestBody/content/application~1json/schema",
    "#/paths/~1items/post/responses/201/content/application~1json/schema",
  ]);
});
