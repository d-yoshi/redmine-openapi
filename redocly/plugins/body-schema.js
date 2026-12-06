const namedSchemaRef = /^#\/components\/schemas\/[^/]+$/;

function describesObject(schema, resolve, from, seen = new Set()) {
  const { node, location } = resolve(schema, from);
  if (!node || seen.has(node)) return false;
  seen.add(node);

  if (node.type !== undefined) {
    return node.type === 'object' || (Array.isArray(node.type) && node.type.includes('object'));
  }
  if (node.properties !== undefined || node.additionalProperties !== undefined) return true;

  return [node.allOf, node.anyOf, node.oneOf].some(
    (branches) =>
      Array.isArray(branches) &&
      branches.some((branch) => describesObject(branch, resolve, location?.source.absoluteRef, seen))
  );
}

function requireNamedSchema(body, { location, report, resolve }) {
  const schema = body.content?.['application/json']?.schema;
  if (!schema || namedSchemaRef.test(schema.$ref)) return;
  const target = schema.$ref && resolve(schema).location?.pointer;
  if (target === '#/' || namedSchemaRef.test(target) || !describesObject(schema, resolve)) return;

  report({
    message: 'Define the JSON body schema in components.schemas and reference it with $ref.',
    location: location.child(['content', 'application/json', 'schema']),
  });
}

module.exports = function bodySchema() {
  return {
    id: 'body-schema',
    rules: {
      oas3: {
        'require-named-json-object': () => ({
          RequestBody: requireNamedSchema,
          Response: requireNamedSchema,
        }),
      },
    },
  };
};
