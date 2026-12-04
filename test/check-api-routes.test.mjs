import assert from "node:assert/strict";
import { test } from "node:test";
import { checkApiRoutes } from "./check-api-routes.mjs";

const route = (path, methods, action, options = {}) => ({
  path,
  methods,
  action,
  apiAuth: true,
  jsonSuffixAllowed: true,
  ...options,
});

test("checks reviewed methods and registered routes in both directions", () => {
  const spec = {
    paths: { "/projects/{project_id}/archive.{format}": { post: {}, delete: {} } },
  };
  const inventory = {
    version: "6.1.6",
    routes: [route("/projects/:id/archive(.:format)", ["POST", "PUT"], "projects#archive")],
  };
  const reviewed = { operations: { "/projects/{id}/archive.json": ["POST", "PUT"] } };

  assert.deepEqual(checkApiRoutes(spec, inventory, reviewed), {
    operationCount: 2,
    errors: [
      "Reviewed operation is missing from the specification: PUT /projects/{id}/archive.json",
      "No matching Rails route: DELETE /projects/{project_id}/archive.{format}",
    ],
    candidates: ["PUT /projects/:id/archive(.:format) projects#archive"],
  });
});

test("requires the additional operation only in the series where it was reviewed", () => {
  const spec = { paths: { "/groups/{group_id}/users.json": { post: {} } } };
  const routes = [route("/groups/:id/users(.:format)", ["POST"], "groups#add_users")];
  const reviewed = {
    operations: { "/groups/{group_id}/users.json": ["POST"] },
    seriesOperations: { "7.0": { "/groups/{group_id}/users.json": ["DELETE"] } },
  };

  assert.deepEqual(checkApiRoutes(spec, { version: "6.1.6", routes }, reviewed).errors, []);
  assert.deepEqual(checkApiRoutes(spec, { version: "7.0.3", routes }, reviewed).errors, [
    "Reviewed operation is missing from the specification: DELETE /groups/{group_id}/users.json",
  ]);
});

test("matches documented literal values and respects JSON suffix constraints", () => {
  const spec = {
    paths: {
      "/users/current.json": { get: {} },
      "/users/other.json": { get: {} },
      "/report.json": { get: {} },
    },
  };
  const inventory = {
    version: "7.0.3",
    routes: [
      route("/users/:id(.:format)", ["GET"], "users#show"),
      route("/report.:format", ["GET"], "reports#show", { jsonSuffixAllowed: false, apiAuth: false }),
    ],
  };
  const reviewed = {
    operations: { "/users/current.json": ["GET"] },
    literalPaths: { "GET /users/:id(.:format) users#show": ["/users/current.json"] },
  };

  assert.deepEqual(checkApiRoutes(spec, inventory, reviewed), {
    operationCount: 3,
    errors: ["No matching Rails route: GET /users/other.json", "No matching Rails route: GET /report.json"],
    candidates: [],
  });
});

test("reports unmatched API candidates and recognizes documented URL aliases", () => {
  const thumbnail = "/attachments/thumbnail/{attachment_id}";
  const alias = `${thumbnail}/{size}`;
  const operations = { [thumbnail]: ["GET"] };
  const inventory = {
    version: "7.0.3",
    routes: [
      route("/attachments/thumbnail/:id(/:size)(.:format)", ["GET"], "attachments#thumbnail"),
      route("/attachments/:id/:filename(.:format)", ["GET"], "attachments#show"),
      route("/new_api(.:format)", ["GET"], "new_api#index"),
      route("/sign_in", ["GET"], "account#login", { apiAuth: false }),
    ],
  };
  const reviewed = {
    operations,
    aliases: {
      "GET /attachments/thumbnail/:id/:size(.:format) attachments#thumbnail": { [`GET ${thumbnail}`]: alias },
    },
    excluded: { "GET /attachments/:id/:filename(.:format) attachments#show": "HTML attachment preview" },
  };
  const check = (description, options) =>
    checkApiRoutes({ paths: { [thumbnail]: { get: { description } } } }, inventory, reviewed, options);

  assert.deepEqual(check(`The alternate URL is \`${alias}\`.`), {
    operationCount: 1,
    errors: [],
    candidates: ["GET /new_api(.:format) new_api#index"],
  });
  assert.deepEqual(check("").candidates, [
    "GET /attachments/thumbnail/:id/:size(.:format) attachments#thumbnail",
    "GET /new_api(.:format) new_api#index",
  ]);
  assert.deepEqual(check(alias, { all: true }).candidates, [
    "GET /new_api(.:format) new_api#index",
    "GET /sign_in account#login",
  ]);
});
