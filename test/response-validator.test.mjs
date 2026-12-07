import assert from "node:assert/strict";
import { test } from "node:test";
import { createResponseValidator } from "./src/response-validator.ts";

test("validates calendar dates and timezone-qualified timestamps, including nullable values", async () => {
  const validate = createResponseValidator({
    200: {
      description: "",
      content: {
        "application/json": {
          schema: {
            type: "object",
            additionalProperties: false,
            required: ["date", "timestamp"],
            properties: {
              date: { type: "string", format: "date", nullable: true },
              timestamp: { type: "string", format: "date-time", nullable: true },
            },
          },
        },
      },
    },
  });
  const check = (value) => validate(Response.json(value));
  await check({ date: "2024-02-29", timestamp: "2024-02-29T12:34:56+09:00" });
  await check({ date: null, timestamp: null });
  await assert.rejects(check({ date: null }));
  for (const value of [
    { date: "2023-02-29", timestamp: null },
    { date: "2024-13-01", timestamp: null },
    { date: null, timestamp: "2024-02-30T12:34:56Z" },
    { date: null, timestamp: "2024-02-29T12:34:56" },
  ])
    await assert.rejects(check(value));
});

test("checks JSON when HTML is listed first and permits an explicitly empty HTTP response", async () => {
  const validate = createResponseValidator({
    404: {
      description: "",
      content: {
        "text/html": {},
        "application/json": {
          schema: {
            type: "object",
            additionalProperties: false,
            properties: { status: { type: "integer" } },
          },
        },
      },
    },
  }, undefined, [404]);
  await validate(new Response(null, { status: 404 }));
  await validate(Response.json({ status: 404 }, { status: 404 }));
  await validate(
    new Response("<html>Error</html>", { status: 404, headers: { "Content-Type": "text/html" } })
  );
  await assert.rejects(validate(Response.json(null, { status: 404 })));
  await assert.rejects(validate(Response.json({ status: "404" }, { status: 404 })));
  await assert.rejects(
    validate(new Response("invalid", { status: 404, headers: { "Content-Type": "text/plain" } }))
  );
  await assert.rejects(
    validate(new Response(null, { status: 404, headers: { "Content-Type": "text/plain" } }))
  );
});

test("accepts JSON null through a schema reference and requires a JSON body", async () => {
  const validate = createResponseValidator({
    404: {
      description: "Not found",
      content: {
        "application/json": { schema: { $ref: "#/components/schemas/NotFound" } },
      },
    },
  }, {
    schemas: { NotFound: { type: "object", nullable: true } },
  });

  await validate(Response.json(null, { status: 404 }));
  await assert.rejects(
    validate(new Response(null, { status: 404 })),
    /Content-Type '' is not declared/
  );
  await assert.rejects(
    validate(new Response(null, { status: 404, headers: { "Content-Type": "application/json" } })),
    /Expected a JSON response body/
  );
});

test("uses a specific JSON definition when present and treats wildcard downloads as files", async () => {
  const json = createResponseValidator({
    200: {
      description: "",
      content: { "*/*": {}, "application/json": { schema: { type: "integer" } } },
    },
  });
  await json(Response.json(1));
  await assert.rejects(json(Response.json("not an integer")));

  const download = createResponseValidator({
    200: { description: "", content: { "*/*": {} } },
  });
  await download(new Response("file bytes", {
    headers: { "Content-Type": "application/json" },
  }));
});
