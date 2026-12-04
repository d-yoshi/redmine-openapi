import assert from "node:assert/strict";
import fs from "node:fs";
import { parseArgs } from "node:util";
import { load } from "js-yaml";

const HTTP_METHODS = new Set(["get", "post", "put", "patch", "delete", "head", "options", "trace"]);

function operationKey(operation) {
  // The maintenance specification restricts .{format} to JSON.
  return operation.replace(/\.\{format\}$/, ".json").replace(/\{[^/{}]+\}/g, "{}");
}

function expandOptionalSegments(path) {
  const group = /\(([^()]*)\)/.exec(path);
  if (!group) return [path];
  const before = path.slice(0, group.index);
  const after = path.slice(group.index + group[0].length);
  return [...expandOptionalSegments(before + after), ...expandOptionalSegments(before + group[1] + after)];
}

function routeOperations(method, route, literalPaths) {
  // Keep a route's optional format variants together when looking for candidates.
  const suffix = /(\(\.:format\)|\.:format)$/.exec(route.path)?.[0] ?? "";
  const path = route.path.slice(0, route.path.length - suffix.length);
  return expandOptionalSegments(path).map((variant) => {
    const label = `${method} ${variant}${suffix} ${route.action}`;
    const template = variant.replace(/[:*][a-z_]\w*/gi, "{}");
    const paths = suffix === ".:format" ? [] : [template];
    if (suffix && route.jsonSuffixAllowed) paths.push(`${template}.json`);
    if (paths.some((path) => path.endsWith(".json"))) paths.push(...(literalPaths?.[label] ?? []));
    return { label, keys: paths.map((path) => operationKey(`${method} ${path}`)) };
  });
}

export function checkApiRoutes(spec, inventory, reviewed, { all = false } = {}) {
  assert(/^\d+\.\d+\.\d+$/.test(inventory.version), "Missing or invalid Redmine version in route inventory");
  assert(Array.isArray(inventory.routes) && inventory.routes.length > 0, "Redmine route inventory is empty");
  const declared = new Map();
  for (const [path, item] of Object.entries(spec.paths)) {
    for (const [verb, operation] of Object.entries(item)) {
      if (!HTTP_METHODS.has(verb)) continue;
      const name = `${verb.toUpperCase()} ${path}`;
      declared.set(operationKey(name), { name, description: operation.description });
    }
  }

  const registered = new Set();
  const candidates = new Set();
  for (const route of inventory.routes) {
    for (const method of route.methods) {
      for (const { label, keys } of routeOperations(method, route, reviewed.literalPaths)) {
        for (const key of keys) registered.add(key);
        if ((!all && (!route.apiAuth || !keys.length)) || reviewed.excluded?.[label]) continue;
        if (keys.some((key) => declared.has(key))) continue;

        const aliases = reviewed.aliases?.[label];
        if (
          aliases && Object.entries(aliases).every(([operation, url]) =>
            declared.get(operationKey(operation))?.description?.includes(url)
          )
        ) continue;
        candidates.add(label);
      }
    }
  }

  const errors = [];
  const series = inventory.version.split(".").slice(0, 2).join(".");
  const required = [...Object.entries(reviewed.operations), ...Object.entries(reviewed.seriesOperations?.[series] ?? {})];
  for (const [path, methods] of required) {
    for (const method of methods) {
      const operation = `${method} ${path}`;
      if (!declared.has(operationKey(operation))) {
        errors.push(`Reviewed operation is missing from the specification: ${operation}`);
      }
    }
  }
  for (const [key, { name }] of declared) {
    if (!registered.has(key)) errors.push(`No matching Rails route: ${name}`);
  }
  return { operationCount: declared.size, errors, candidates: [...candidates].sort() };
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    options: { all: { type: "boolean" } },
    allowPositionals: true,
  });
  const [
    specFile = new URL("./dist/openapi.strict.yaml", import.meta.url),
    inventoryFile = new URL("./dist/redmine-routes.json", import.meta.url),
  ] = positionals;
  const reviewedFile = new URL("./redmine/reviewed-api-routes.yaml", import.meta.url);
  const spec = load(fs.readFileSync(specFile, "utf8"));
  const inventory = JSON.parse(fs.readFileSync(inventoryFile, "utf8"));
  const reviewed = load(fs.readFileSync(reviewedFile, "utf8"));
  const { operationCount, errors, candidates } = checkApiRoutes(spec, inventory, reviewed, values);

  const candidateLabel = values.all ? "unmatched routes" : "unmatched routes with API authentication";
  console.log(`API routes: ${operationCount} declared operations, ${candidates.length} ${candidateLabel}`);
  for (const candidate of candidates) console.log(`  Candidate: ${candidate}`);
  for (const error of errors) console.error(`  ${error}`);
  if (errors.length) process.exitCode = 1;
}
