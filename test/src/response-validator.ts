import assert from "node:assert/strict";
import { createRequire } from "node:module";
import type { OpenAPIV3 } from "openapi-types";
import type { OpenAPIResponseValidatorArgs } from "openapi-response-validator";

// The package accepts OpenAPI 3 responses but declares the OpenAPI 2 shape.
type ValidatorArgs = Omit<OpenAPIResponseValidatorArgs, "responses"> & {
  responses: OpenAPIV3.ResponsesObject;
};
const require = createRequire(import.meta.url);
const formats: {
  get(name: "date" | "date-time"): { validate(value: string): boolean };
} = require("ajv-formats");
const Validator: new (args: ValidatorArgs) => {
  validateResponse(status: number, body: unknown): unknown;
} = require("openapi-response-validator").default;

export const createResponseValidator = (
  responses: OpenAPIV3.ResponsesObject,
  components?: OpenAPIV3.ComponentsObject,
  emptyBodyStatuses: readonly number[] = []
) => {
  const resolved = Object.fromEntries(
    Object.entries(responses).map(([status, response]) => {
      if (!("$ref" in response)) return [status, response];
      const name = response.$ref.replace("#/components/responses/", "");
      const definition = components?.responses?.[name];
      assert(
        definition && !("$ref" in definition),
        `Unresolved response reference: ${response.$ref}`
      );
      return [status, definition];
    })
  );
  // The library selects the first media type. Give it the JSON representation
  // when one is declared so it validates the schema used below.
  const jsonResponses = Object.fromEntries(
    Object.entries(resolved).map(([status, response]) => [
      status,
      "content" in response && response.content?.["application/json"]
        ? { ...response, content: { "application/json": response.content["application/json"] } }
        : response,
    ])
  );
  const validator = new Validator({
    responses: jsonResponses,
    components,
    customFormats: {
      date: formats.get("date").validate,
      "date-time": formats.get("date-time").validate,
    },
  });

  return async (response: Response) => {
    const definition = resolved[response.status];
    assert(definition, `No response schema for status ${response.status}`);
    assert(!("$ref" in definition), "Response references must be resolved before validation");
    if (!definition.content) {
      const text = await response.clone().text();
      assert.equal(text, "", `Expected an empty response body, got: ${text}`);
      const error = validator.validateResponse(response.status, undefined);
      assert(!error, JSON.stringify(error, null, 2));
      return;
    }
    const actualType = (response.headers.get("content-type") ?? "")
      .split(";")[0]
      .trim()
      .toLowerCase();
    const types = Object.keys(definition.content);
    const actualParts = actualType.split("/");
    const media = types.find((declared) => declared.toLowerCase() === actualType) ?? types.find(
      (declared) =>
        actualParts.length === 2 &&
        declared
          .toLowerCase()
          .split("/")
          .every((part, index) => part === "*" || part === actualParts[index])
    );
    if (media && media.toLowerCase() !== "application/json") return;

    const text = await response.clone().text();
    if (
      text === "" &&
      (media || actualType === "") &&
      emptyBodyStatuses.includes(response.status)
    ) {
      return;
    }

    assert(
      media,
      `Content-Type '${actualType}' is not declared (${types.join(", ")})`
    );
    assert.notEqual(text, "", "Expected a JSON response body");
    const data: unknown = JSON.parse(text);
    const error = validator.validateResponse(response.status, data);
    assert(!error, JSON.stringify([error, data], null, 2));
  };
};
