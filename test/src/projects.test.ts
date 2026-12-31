import { before, after, describe, test } from "node:test";
import assert from "node:assert/strict";

import {
  client,
  assertStatus,
  currentUserId,
  runCleanup,
  someTrackerId,
} from "./helpers.js";

describe("Projects", () => {
  let mainProjectId: number;
  let mainProjectIdentifier: string;
  let postProjectId: number;
  // These root projects survive deletion of mainProjectId and need separate cleanup.
  let sharedProjectId: number;
  let otherProjectId: number;

  before(async () => {
    const trackerId = await someTrackerId();
    mainProjectIdentifier = `proj-${Date.now()}`;
    const response = await client.POST("/projects.{format}", {
      params: {
        path: { format: "json" },
        query: {
          include: ["trackers", "issue_categories", "time_entry_activities", "enabled_modules", "issue_custom_fields"],
        },
      },
      body: {
        project: {
          name: mainProjectIdentifier,
          identifier: mainProjectIdentifier,
          description: "description",
          homepage: "http://example.com",
          is_public: true,
          inherit_members: false,
          tracker_ids: [trackerId],
          enabled_module_names: ["issue_tracking", "time_tracking"],
        },
      },
    });
    assertStatus(201, response);
    mainProjectId = response.data!.project.id;
    const project = response.data?.project;
    assert(project);
    assert.deepEqual(project.trackers?.map((tracker) => tracker.id), [trackerId]);
    assert.deepEqual(project.issue_categories, []);
    assert(Array.isArray(project.time_entry_activities));
    assert.deepEqual(project.enabled_modules?.map((module) => module.name).sort(), ["issue_tracking", "time_tracking"]);
    assert(Array.isArray(project.issue_custom_fields));

    const categoryResponse = await client.POST(
      "/projects/{project_id}/issue_categories.{format}",
      {
        params: { path: { format: "json", project_id: mainProjectId } },
        body: { issue_category: { name: "category-1" } },
      }
    );
    assertStatus(201, categoryResponse);

    const versionResponse = await client.POST(
      "/projects/{project_id}/versions.{format}",
      {
        params: { path: { format: "json", project_id: mainProjectId } },
        body: { version: { name: "v1.0" } },
      }
    );
    assertStatus(201, versionResponse);
    const versionId = versionResponse.data!.version.id;

    const putResponse = await client.PUT("/projects/{project_id}.{format}", {
      params: { path: { format: "json", project_id: mainProjectId } },
      body: {
        project: {
          default_version_id: versionId,
          default_assigned_to_id: await currentUserId(),
        },
      },
    });
    assertStatus(204, putResponse);

    // Fixture for the "not archivable" test: a project cannot be archived while
    // an issue from outside its tree is assigned to one of its shared versions
    const ts = Date.now();
    const sharedResponse = await client.POST("/projects.{format}", {
      params: { path: { format: "json" } },
      body: {
        project: { name: `arch-shared-${ts}`, identifier: `arch-shared-${ts}` },
      },
    });
    assertStatus(201, sharedResponse);
    sharedProjectId = sharedResponse.data!.project.id;

    const sharedVersionResponse = await client.POST(
      "/projects/{project_id}/versions.{format}",
      {
        params: { path: { format: "json", project_id: sharedProjectId } },
        body: { version: { name: "shared-version", sharing: "system" } },
      }
    );
    assertStatus(201, sharedVersionResponse);

    const otherResponse = await client.POST("/projects.{format}", {
      params: { path: { format: "json" } },
      body: {
        project: { name: `arch-other-${ts}`, identifier: `arch-other-${ts}` },
      },
    });
    assertStatus(201, otherResponse);
    otherProjectId = otherResponse.data!.project.id;

    const issueResponse = await client.POST("/issues.{format}", {
      params: { path: { format: "json" } },
      body: {
        issue: {
          project_id: otherProjectId,
          subject: "issue on shared version",
          fixed_version_id: sharedVersionResponse.data!.version.id,
        },
      },
    });
    assertStatus(201, issueResponse);
  });

  after(async () => {
    await runCleanup(
      [otherProjectId, sharedProjectId, mainProjectId].map((id) => async () => {
        if (!id) return;
        const response = await client.DELETE("/projects/{project_id}.{format}", {
          params: { path: { format: "json", project_id: id } },
        });
        assertStatus(204, response);
      })
    );
  });

  test("POST /projects.json", async () => {
    const projectName = `proj-post-${Date.now()}`;
    const response = await client.POST("/projects.{format}", {
      params: { path: { format: "json" } },
      body: {
        project: {
          name: projectName,
          identifier: projectName,
          description: "description",
          homepage: "http://example.com/post",
          is_public: false,
          parent_id: mainProjectId,
          inherit_members: true,
          tracker_ids: [await someTrackerId()],
          enabled_module_names: ["issue_tracking"],
          issue_custom_field_ids: [],
          default_issue_query_id: null,
          custom_fields: [],
          custom_field_values: {},
        },
      },
    });
    assertStatus(201, response);
    postProjectId = response.data!.project.id;
  });

  test("GET /projects/{project_id}.json with all includes", async () => {
    const response = await client.GET("/projects/{project_id}.{format}", {
      params: {
        path: { format: "json", project_id: mainProjectId },
        query: {
          include: [
            "trackers",
            "issue_categories",
            "time_entry_activities",
            "enabled_modules",
            "issue_custom_fields",
          ],
        },
      },
    });
    assertStatus(200, response);
    for (const field of ["trackers", "issue_categories", "time_entry_activities", "enabled_modules", "issue_custom_fields"] as const) {
      assert(response.data!.project[field]?.length, `Expected populated ${field}`);
    }
  });

  test("PUT /projects/{project_id}.json", async () => {
    const response = await client.PUT("/projects/{project_id}.{format}", {
      params: { path: { format: "json", project_id: mainProjectId } },
      body: {
        project: {
          name: "proj-updated",
          description: "updated",
          homepage: "http://example.com/updated",
          is_public: true,
          inherit_members: false,
          tracker_ids: [await someTrackerId()],
          enabled_module_names: ["issue_tracking", "time_tracking"],
          issue_custom_field_ids: [],
          identifier: "proj-updated",
          parent_id: null,
          default_issue_query_id: null,
          custom_fields: [],
          custom_field_values: {},
        },
      },
    });
    assertStatus(204, response);

    const getResponse = await client.GET("/projects/{project_id}.{format}", {
      params: { path: { format: "json", project_id: mainProjectId } },
    });
    assertStatus(200, getResponse);
    assert.strictEqual(getResponse.data!.project.name, "proj-updated");
    assert.strictEqual(
      getResponse.data!.project.identifier,
      mainProjectIdentifier,
      "Redmine ignores identifier on update; the original must be unchanged"
    );
  });

  test("GET /projects.json with filters", async () => {
    const response = await client.GET("/projects.{format}", {
      params: {
        path: { format: "json" },
        query: {
          status: "1",
          is_public: "1",
          offset: 0,
          limit: 25,
        },
      },
    });
    assertStatus(200, response);
  });

  test("GET /projects.json with all includes", async () => {
    const response = await client.GET("/projects.{format}", {
      params: {
        path: { format: "json" },
        query: {
          id: String(mainProjectId),
          include: [
            "trackers",
            "issue_categories",
            "time_entry_activities",
            "enabled_modules",
            "issue_custom_fields",
          ],
        },
      },
    });
    assertStatus(200, response);
    const project = response.data!.projects.find((project) => project.id === mainProjectId);
    assert(project, "Expected a populated project summary");
    for (const field of ["trackers", "issue_categories", "time_entry_activities", "enabled_modules", "issue_custom_fields"] as const) {
      assert(project[field]?.length, `Expected populated ${field}`);
    }
  });

  test("PUT /projects/{project_id}/close.json", async () => {
    const response = await client.PUT(
      "/projects/{project_id}/close.{format}",
      {
        params: {
          path: { format: "json", project_id: postProjectId },
        },
      }
    );
    assertStatus(204, response);
  });

  test("GET /projects.json with multiple status values", async () => {
    const response = await client.GET("/projects.{format}", {
      params: {
        path: { format: "json" },
        query: {
          status: "1|5",
          id: `${mainProjectId}|${postProjectId}`,
        },
      },
    });
    assertStatus(200, response);
    const statuses = new Set(response.data!.projects.map((p) => p.status));
    assert.deepStrictEqual(
      [...statuses].sort(),
      [1, 5],
      "Expected both the active and the closed project in the results"
    );
  });

  test("PUT /projects/{project_id}/reopen.json", async () => {
    const response = await client.PUT(
      "/projects/{project_id}/reopen.{format}",
      {
        params: {
          path: { format: "json", project_id: postProjectId },
        },
      }
    );
    assertStatus(204, response);
  });

  test("PUT /projects/{project_id}/archive.json", async () => {
    const response = await client.PUT(
      "/projects/{project_id}/archive.{format}",
      {
        params: {
          path: { format: "json", project_id: postProjectId },
        },
      }
    );
    assertStatus(204, response);
  });

  test("PUT /projects/{project_id}/unarchive.json", async () => {
    const response = await client.PUT(
      "/projects/{project_id}/unarchive.{format}",
      {
        params: {
          path: { format: "json", project_id: postProjectId },
        },
      }
    );
    assertStatus(204, response);
  });

  test("GET /projects.json with remaining filters", async () => {
    const response = await client.GET("/projects.{format}", {
      params: {
        path: { format: "json" },
        query: {
          id: String(mainProjectId),
          name: "~proj",
          description: "~",
          parent_id: "!*",
          created_on: ">=2020-01-01",
          updated_on: ">=2020-01-01",
        },
      },
    });
    assertStatus(200, response);
  });

  test("POST /projects.json returns 422 for invalid data", async () => {
    const response = await client.POST("/projects.{format}", {
      params: { path: { format: "json" } },
      body: {
        project: { name: "invalid-identifier", identifier: "INVALID IDENTIFIER" },
      },
    });
    assertStatus(422, response);
  });

  test("GET /projects/{project_id}.json returns 404", async () => {
    const response = await client.GET("/projects/{project_id}.{format}", {
      params: { path: { format: "json", project_id: 999999 } },
    });
    assertStatus(404, response);
  });

  test("PUT /projects/{project_id}.json returns 404", async () => {
    const response = await client.PUT("/projects/{project_id}.{format}", {
      params: { path: { format: "json", project_id: 999999 } },
      body: { project: { name: "missing" } },
    });
    assertStatus(404, response);
  });

  test("project modules, trackers, and issue custom fields can change even when an update returns 422", async (t) => {
    const fields = await client.GET("/custom_fields.{format}", {
      params: { path: { format: "json" } },
    });
    assertStatus(200, fields);
    const field = fields.data!.custom_fields.find(({ name }) => name === "CF Scoped Issue");
    assert(field, "Expected the project-specific issue custom field");

    const name = `project-validation-${Date.now()}`;
    const created = await client.POST("/projects.{format}", {
      params: { path: { format: "json" } },
      body: {
        project: {
          name,
          identifier: name,
          enabled_module_names: ["time_tracking"],
          tracker_ids: [],
          issue_custom_field_ids: [],
        },
      },
    });
    assertStatus(201, created);
    const path = { format: "json" as const, project_id: created.data!.project.id };
    t.after(async () => {
      const response = await client.DELETE("/projects/{project_id}.{format}", { params: { path } });
      assertStatus(204, response);
    });

    const trackerId = await someTrackerId();
    const response = await client.PUT("/projects/{project_id}.{format}", {
      params: { path },
      body: {
        project: {
          name: "",
          enabled_module_names: ["issue_tracking"],
          tracker_ids: [trackerId],
          issue_custom_field_ids: [field.id],
        },
      },
    });
    assertStatus(422, response);

    const readback = await client.GET("/projects/{project_id}.{format}", {
      params: { path, query: { include: ["enabled_modules", "trackers", "issue_custom_fields"] } },
    });
    assertStatus(200, readback);
    const project = readback.data!.project;
    assert.equal(project.name, name);
    assert.deepEqual(project.enabled_modules?.map((module) => module.name), ["issue_tracking"]);
    assert.deepEqual(project.trackers?.map(({ id }) => id), [trackerId]);
    assert(project.issue_custom_fields?.some(({ id }) => id === field.id));
  });

  test("DELETE /projects/{project_id}.json returns 404", async () => {
    const response = await client.DELETE("/projects/{project_id}.{format}", {
      params: { path: { format: "json", project_id: 999999 } },
    });
    assertStatus(404, response);
  });

  test("PUT /projects/{project_id}/close.json returns 404", async () => {
    const response = await client.PUT("/projects/{project_id}/close.{format}", {
      params: { path: { format: "json", project_id: 999999 } },
    });
    assertStatus(404, response);
  });

  test("PUT /projects/{project_id}/reopen.json returns 404", async () => {
    const response = await client.PUT(
      "/projects/{project_id}/reopen.{format}",
      {
        params: { path: { format: "json", project_id: 999999 } },
      }
    );
    assertStatus(404, response);
  });

  test("PUT /projects/{project_id}/archive.json returns 404", async () => {
    const response = await client.PUT(
      "/projects/{project_id}/archive.{format}",
      {
        params: { path: { format: "json", project_id: 999999 } },
      }
    );
    assertStatus(404, response);
  });

  test("PUT /projects/{project_id}/unarchive.json returns 404", async () => {
    const response = await client.PUT(
      "/projects/{project_id}/unarchive.{format}",
      {
        params: { path: { format: "json", project_id: 999999 } },
      }
    );
    assertStatus(404, response);
  });

  test("PUT /projects/{project_id}/archive.json returns 422 when not archivable", async () => {
    const response = await client.PUT(
      "/projects/{project_id}/archive.{format}",
      {
        params: { path: { format: "json", project_id: sharedProjectId } },
      }
    );
    assertStatus(422, response);
  });

  test("PATCH updates a project", async () => {
    const params = { path: { format: "json" as const, project_id: mainProjectId } };
    const updated = await client.PATCH("/projects/{project_id}.{format}", {
      params,
      body: { project: { name: "Project updated via PATCH" } },
    });
    assertStatus(204, updated);
    const current = await client.GET("/projects/{project_id}.{format}", { params });
    assertStatus(200, current);
    assert.equal(current.data!.project.name, "Project updated via PATCH");
  });

  test("DELETE /projects/{project_id}.json", async () => {
    const response = await client.DELETE("/projects/{project_id}.{format}", {
      params: { path: { format: "json", project_id: postProjectId } },
    });
    assertStatus(204, response);
  });
  test("project creation can omit identifier when sequential identifiers are enabled", async () => {
    const result = await client.POST("/projects.{format}", {
      params: { path: { format: "json" } },
      body: { project: { name: "Generated identifier" } },
    });
    assertStatus(201, result);
    const project = result.data!.project;
    try {
      assert(project.identifier.length > 0);
    } finally {
      assertStatus(
        204,
        await client.DELETE("/projects/{project_id}.{format}", {
          params: { path: { format: "json", project_id: project.id } },
        })
      );
    }
  });

  test("project status changes apply to descendants and unarchive restores ancestors", async () => {
    const name = `project-state-alias-${Date.now()}`;
    const created = await client.POST("/projects.{format}", {
      params: { path: { format: "json" } },      body: { project: { name, identifier: name } },
    });
    assertStatus(201, created);
    const rootId = created.data!.project.id;
    const projectParams = (projectId: number) => ({ path: { format: "json" as const, project_id: projectId } });
    try {
      const child = await client.POST("/projects.{format}", {
        params: { path: { format: "json" } },        body: { project: { name: `${name}-child`, identifier: `${name}-child`, parent_id: rootId } },
      });
      assertStatus(201, child);
      const childId = child.data!.project.id;
      const grandchild = await client.POST("/projects.{format}", {
        params: { path: { format: "json" } },        body: { project: { name: `${name}-leaf`, identifier: `${name}-leaf`, parent_id: childId } },
      });
      assertStatus(201, grandchild);
      const leafId = grandchild.data!.project.id;
      const projects = [rootId, childId, leafId];
      const root = { params: projectParams(rootId) };

      const transitions = [
        {
          request: () => client.POST("/projects/{project_id}/close.{format}", root),
          statuses: [5, 5, 5],
        },
        {
          request: () => client.POST("/projects/{project_id}/reopen.{format}", root),
          statuses: [1, 1, 1],
        },
        {
          request: () => client.POST("/projects/{project_id}/archive.{format}", root),
          statuses: [9, 9, 9],
        },
        {
          request: () => client.POST("/projects/{project_id}/unarchive.{format}", { params: projectParams(childId) }),
          statuses: [1, 1, 9],
        },
        {
          request: () => client.POST("/projects/{project_id}/close.{format}", root),
          statuses: [5, 5, 9],
        },
        {
          request: () => client.POST("/projects/{project_id}/unarchive.{format}", { params: projectParams(leafId) }),
          statuses: [5, 5, 5],
        },
      ];
      for (const transition of transitions) {
        assertStatus(204, await transition.request());
        for (const [index, status] of transition.statuses.entries()) {
          const current = await client.GET("/projects/{project_id}.{format}", { params: projectParams(projects[index]) });
          if (status === 9) {
            assertStatus(403, current);
          } else {
            assertStatus(200, current);
            assert.equal(current.data!.project.status, status);
          }
        }
      }
    } finally {
      assertStatus(204, await client.DELETE("/projects/{project_id}.{format}", { params: projectParams(rootId) }));
    }
  });

});
