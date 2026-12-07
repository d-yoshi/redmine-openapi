import assert from "node:assert/strict";
import { test } from "node:test";
import { createResponseValidator } from "./src/response-validator.ts";

const createValidator = (responses, components, emptyStatuses = []) => {
  const path = "/items/{id}";
  const validate = createResponseValidator({
    paths: { [path]: { get: { responses } } },
    components,
  });
  return (response) => validate(response, path, "get", emptyStatuses.includes(response.status));
};

test("validates calendar dates and timezone-qualified timestamps, including nullable values", async () => {
  const validate = createValidator({
    200: {
      description: "",
      content: {
        "application/json": {
          schema: {
            type: "object",
            additionalProperties: false,
            required: ["date", "timestamp"],
            properties: {
              date: { type: ["string", "null"], format: "date" },
              timestamp: { type: ["string", "null"], format: "date-time" },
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
  const validate = createValidator({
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

test("permits a JSON Content-Type on an explicitly empty error", async () => {
  const responses = {
    404: {
      description: "",
      content: { "text/html": { schema: { type: "string" } } },
    },
  };
  const emptyJsonError = () => new Response(null, {
    status: 404,
    headers: { "Content-Type": "application/json" },
  });
  const validate = createValidator(responses, undefined, [404]);
  await validate(emptyJsonError());
  await assert.rejects(validate(Response.json(null, { status: 404 })), /Content-Type 'application\/json' is not declared/);
  await assert.rejects(createValidator(responses)(emptyJsonError()), /Content-Type 'application\/json' is not declared/);
});

test("accepts JSON null through response and schema references and requires a JSON body", async () => {
  const validate = createValidator({
    404: { $ref: "#/components/responses/NotFound" },
  }, {
    responses: {
      NotFound: {
        description: "Not found",
        content: {
          "application/json": { schema: { $ref: "#/components/schemas/NotFound" } },
        },
      },
    },
    schemas: { NotFound: { type: ["object", "null"] } },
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
  const json = createValidator({
    200: {
      description: "",
      content: { "*/*": {}, "application/json": { schema: { type: "integer" } } },
    },
  });
  await json(Response.json(1));
  await assert.rejects(json(Response.json("not an integer")));

  const download = createValidator({
    200: { description: "", content: { "*/*": {} } },
  });
  await download(new Response("file bytes", {
    headers: { "Content-Type": "application/json" },
  }));
});

test("enforces Draft 2020-12 prefixItems", async () => {
  const validate = createValidator({
    200: {
      description: "",
      content: {
        "application/json": {
          schema: {
            type: "array",
            minItems: 2,
            prefixItems: [{ type: "string" }, { type: "integer" }],
            items: false,
          },
        },
      },
    },
  });
  await validate(Response.json(["id", 7]));
  await assert.rejects(validate(Response.json([7, "id"])), /prefixItems/);
});
