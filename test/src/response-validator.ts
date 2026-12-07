import assert from "node:assert/strict";
import { Ajv2020 } from "ajv/dist/2020.js";
import ajvFormats from "ajv-formats";
import type { OpenAPIV3_1 } from "openapi-types";

const documentId = "https://redmine-openapi.invalid/openapi.yaml";
const pointerToken = (value: string) =>
  encodeURIComponent(value.replaceAll("~", "~0").replaceAll("/", "~1"));

export const createSchemaValidator = (
  document: Pick<OpenAPIV3_1.Document, "paths" | "webhooks" | "components">
) => {
  // Keep bundle JSON Pointers intact and treat OpenAPI's discriminator as an annotation.
  const ajv = new Ajv2020({
    allErrors: true,
    keywords: ["paths", "webhooks", "components", "discriminator"],
  });
  ajvFormats.default(ajv, ["date", "date-time"]);
  ajv.addSchema(document, documentId);
  return (pointer: string, data: unknown) => {
    const validate = ajv.getSchema(`${documentId}${pointer}`);
    assert(validate, `Unresolved schema: ${pointer}`);
    if (!validate(data)) assert.fail(JSON.stringify([validate.errors, data], null, 2));
  };
};

export const createResponseValidator = (
  { paths, components }: Pick<OpenAPIV3_1.Document, "paths" | "components">
) => {
  const validateSchema = createSchemaValidator({ paths, components });

  return async (
    response: Response,
    schemaPath: string,
    method: OpenAPIV3_1.HttpMethods,
    allowEmptyBody = false
  ) => {
    let definition: OpenAPIV3_1.ResponseObject | OpenAPIV3_1.ReferenceObject | undefined =
      paths?.[schemaPath]?.[method]?.responses?.[response.status];
    assert(definition, `No response schema for ${method.toUpperCase()} ${schemaPath} status ${response.status}`);
    let responsePointer = `#/paths/${pointerToken(schemaPath)}/${method}/responses/${response.status}`;
    if ("$ref" in definition) {
      responsePointer = definition.$ref;
      const prefix = "#/components/responses/";
      const target = responsePointer.startsWith(prefix)
        ? components?.responses?.[responsePointer.slice(prefix.length)]
        : undefined;
      assert(
        target && !("$ref" in target),
        `Unresolved response reference: ${responsePointer}`
      );
      definition = target;
    }
    if (!definition.content) {
      const text = await response.clone().text();
      assert.equal(text, "", `Expected an empty response body, got: ${text}`);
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
    // Redmine can send a JSON Content-Type with a documented empty body.
    const emptyBodyHasExpectedType =
      media !== undefined || actualType === "" || actualType === "application/json";
    if (allowEmptyBody && text === "" && emptyBodyHasExpectedType) return;

    assert(
      media,
      `Content-Type '${actualType}' is not declared (${types.join(", ")})`
    );
    assert.notEqual(text, "", "Expected a JSON response body");
    const data: unknown = JSON.parse(text);
    if (definition.content[media].schema === undefined) return;

    validateSchema(`${responsePointer}/content/${pointerToken(media)}/schema`, data);
  };
};
