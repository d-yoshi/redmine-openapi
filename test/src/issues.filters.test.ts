import { before, after, describe, test } from "node:test";
import assert from "node:assert/strict";

import {
  client,
  assertStatus,
  currentUserId,
  uploadFile,
  createTestUser,
  deleteTestProject,
  runCleanup,
  serializeExplicitFilters,
  someRoleId,
  type IssuesQuery,
} from "./helpers.js";

describe("Issue filter representations", () => {
  let projectId: number;
  let userId: number;
  let otherUserId: number;
  let assignedId: number;
  let datedId: number;
  let emptyId: number;
  let cfId: number;

  before(async () => {
    const name = `issue-filters-${Date.now()}`;
    const project = await client.POST("/projects.json", {
      body: { project: { name, identifier: name, enabled_module_names: ["issue_tracking", "time_tracking"] } },
    });
    assertStatus(201, project);
    projectId = project.data!.project.id;

    userId = await currentUserId();
    otherUserId = await createTestUser("filter-assignee");
    for (const memberId of [userId, otherUserId]) {
      const membership = await client.POST("/projects/{project_id}/memberships.json", {
        params: { path: { project_id: projectId } },
        body: { membership: { user_id: memberId, role_ids: [await someRoleId()] } },
      });
      assertStatus(201, membership);
    }

    const customFields = await client.GET("/custom_fields.json");
    assertStatus(200, customFields);
    const customField = customFields.data!.custom_fields.find((cf) => cf.name === "CF String");
    assert(customField, "Expected the seeded 'CF String' custom field");
    assert.strictEqual(customField.is_filter, true);
    cfId = customField.id;

    const activities = await client.GET("/enumerations/time_entry_activities.json");
    assertStatus(200, activities);
    const activity = activities.data!.time_entry_activities[0];
    assert(activity, "Expected at least one time entry activity");

    for (const [subject, startDate, assignee, estimatedHours, doneRatio] of [
      ["assigned", "2024-01-01", userId, 1.5, 30],
      ["dated", "2024-02-01", otherUserId, 2.5, 40],
      ["empty", null, undefined, undefined, 0],
    ] as const) {
      const response = await client.POST("/issues.json", {
        body: {
          issue: {
            project_id: projectId,
            subject,
            start_date: startDate,
            assigned_to_id: assignee,
            estimated_hours: estimatedHours,
            done_ratio: doneRatio,
            custom_fields: [{ id: cfId, value: subject === "assigned" ? "matching" : "other" }],
          },
        },
      });
      assertStatus(201, response);
      if (subject === "assigned") assignedId = response.data!.issue.id;
      if (subject === "dated") datedId = response.data!.issue.id;
      if (subject === "empty") emptyId = response.data!.issue.id;
      if (estimatedHours !== undefined) {
        const timeEntry = await client.POST("/time_entries.json", {
          body: {
            time_entry: {
              issue_id: response.data!.issue.id,
              hours: estimatedHours,
              activity_id: activity.id,
              spent_on: "2024-03-01",
            },
          },
        });
        assertStatus(201, timeEntry);
      }
    }
  });

  after(async () => {
    await runCleanup([
      async () => {
        if (!projectId) return;
        await deleteTestProject(projectId);
      },
      async () => {
        if (!otherUserId) return;
        const response = await client.DELETE("/users/{user_id}.json", {
          params: { path: { user_id: otherUserId } },
        });
        assertStatus(204, response);
      },
    ]);
  });

  const cases: Array<{
    name: string;
    query: () => IssuesQuery;
    expected: () => number[];
  }> = [
    {
      name: "unfiltered control",
      query: () => ({}),
      expected: () => [assignedId, datedId, emptyId],
    },
    {
      name: "project status is ignored for a project without subprojects",
      query: () => ({ "project.status": "5" }),
      expected: () => [assignedId, datedId, emptyId],
    },
    {
      name: "comma-delimited issue IDs",
      query: () => ({ issue_id: `${assignedId},${datedId}` }),
      expected: () => [assignedId, datedId],
    },
    {
      name: "pipe-delimited assignees",
      query: () => ({ assigned_to_id: `${userId}|${otherUserId}` }),
      expected: () => [assignedId, datedId],
    },
    {
      name: "comma-separated completion percentages match both values",
      query: () => ({ done_ratio: "30,40" }),
      expected: () => [assignedId, datedId],
    },
    {
      name: "pipe-separated completion percentages match only the first value",
      query: () => ({ done_ratio: "30|40" }),
      expected: () => [assignedId],
    },
    {
      name: "negated assignee",
      query: () => ({ assigned_to_id: "!me" }),
      expected: () => [datedId, emptyId],
    },
    {
      name: "date comparison",
      query: () => ({ start_date: ">=2024-02-01" }),
      expected: () => [datedId],
    },
    {
      name: "me assignee",
      query: () => ({ assigned_to_id: "me" }),
      expected: () => [assignedId],
    },
    {
      name: "custom field key and value",
      query: () => ({ cf_x: { [`cf_${cfId}`]: "matching" } }),
      expected: () => [assignedId],
    },
    {
      name: "subject without an operator matches the entire value",
      query: () => ({ subject: "assigned" }),
      expected: () => [assignedId],
    },
    {
      name: "subject without an operator does not match a substring",
      query: () => ({ subject: "sign" }),
      expected: () => [],
    },
    {
      name: "subject accepts multiple exact values separated by pipes",
      query: () => ({ subject: "assigned|dated" }),
      expected: () => [assignedId, datedId],
    },
    {
      name: "subject treats leading = as part of the value",
      query: () => ({ subject: "=assigned" }),
      expected: () => [],
    },
    {
      name: "subject=~sign matches a substring",
      query: () => ({ subject: "~sign" }),
      expected: () => [assignedId],
    },
    {
      name: "subject=!~sign excludes matching issues",
      query: () => ({ subject: "!~sign" }),
      expected: () => [datedId, emptyId],
    },
    {
      name: "estimated_hours=1:30 matches 1.5 hours",
      query: () => ({ estimated_hours: "1:30" }),
      expected: () => [assignedId],
    },
    {
      name: "estimated_hours=><1:30|2:30 includes both bounds",
      query: () => ({ estimated_hours: "><1:30|2:30" }),
      expected: () => [assignedId, datedId],
    },
    {
      name: "spent_time=1h30 matches 1.5 hours",
      query: () => ({ spent_time: "1h30" }),
      expected: () => [assignedId],
    },
  ];

  for (const scoped of [false, true]) {
    for (const example of cases) {
      test(`${scoped ? "Project-scoped" : "Global"} issues: ${example.name}`, async () => {
        const query = {
          status_id: "*",
          sort: "id:asc",
          ...example.query(),
        };
        const response = scoped
          ? await client.GET("/projects/{project_id}/issues.json", {
              params: { path: { project_id: projectId }, query },
            })
          : await client.GET("/issues.json", {
              params: { query: { ...query, project_id: String(projectId) } },
            });
        assertStatus(200, response);
        assert.deepStrictEqual(
          response.data!.issues.map((issue) => issue.id),
          example.expected()
        );
      });
    }
  }

  test("Explicit completion percentage filters read only the first value", async () => {
    for (const { values, expected } of [
      { values: ["30,40"], expected: [assignedId, datedId] },
      { values: ["30", "40"], expected: [assignedId] },
    ]) {
      const result = await client.GET("/issues.json", {
        params: {
          query: {
            "f[]": ["project_id", "done_ratio"],
            op: { project_id: "=", done_ratio: "=" },
            v: { project_id: [String(projectId)], done_ratio: values },
          },
        },
        querySerializer: serializeExplicitFilters,
      });
      assertStatus(200, result);
      assert.deepEqual(result.data!.issues.map(({ id }) => id).sort((a, b) => a - b), expected);
    }
  });

  test("Issue category filters require a project context", async () => {
    const category = await client.POST("/projects/{project_id}/issue_categories.json", {
      params: { path: { project_id: projectId } },
      body: { issue_category: { name: "Filter category" } },
    });
    assertStatus(201, category);
    const categoryId = category.data!.issue_category.id;

    assertStatus(204, await client.PUT("/issues/{issue_id}.json", {
      params: { path: { issue_id: assignedId } },
      body: { issue: { category_id: categoryId } },
    }));

    const context = await client.GET("/issues.json", {
      params: { query: { project_id: String(projectId), category_id: String(categoryId) } },
    });
    assertStatus(200, context);
    assert.deepEqual(context.data!.issues.map(({ id }) => id), [assignedId]);

    const explicit = await client.GET("/issues.json", {
      params: {
        query: {
          "f[]": ["project_id", "category_id"],
          op: { project_id: "=", category_id: "=" },
          v: { project_id: [String(projectId)], category_id: [String(categoryId)] },
        },
      },
      querySerializer: serializeExplicitFilters,
    });
    assertStatus(200, explicit);
    assert.deepEqual(explicit.data!.issues.map(({ id }) => id).sort((a, b) => a - b), [assignedId, datedId, emptyId]);
  });

  test("Issue relationship filters distinguish immediate relatives from subtree matches", async () => {
    const createChild = async (parentId: number) => {
      const child = await client.POST("/issues.json", {
        body: { issue: { project_id: projectId, parent_issue_id: parentId, subject: "Child issue" } },
      });
      assertStatus(201, child);
      return child.data!.issue.id;
    };
    const firstChild = await createChild(assignedId);
    const secondChild = await createChild(datedId);
    const grandchild = await createChild(firstChild);
    const parents = [assignedId, datedId];
    const children = [firstChild, secondChild];

    for (const [filter, expected] of [
      [{ parent_id: parents.join(",") }, children],
      [{ parent_id: `~${parents.join(",")}` }, [...children, grandchild]],
      [{ child_id: children.join(",") }, parents],
      [{ child_id: `~${grandchild}` }, [assignedId, firstChild]],
    ] as const) {
      const query = { status_id: "*", sort: "id:asc", ...filter };
      const label = JSON.stringify(filter);
      const global = await client.GET("/issues.json", {
        params: { query },
      });
      assertStatus(200, global);
      assert.deepEqual(global.data!.issues.map((issue) => issue.id), expected, label);

      const scoped = await client.GET("/projects/{project_id}/issues.json", {
        params: { path: { project_id: projectId }, query },
      });
      assertStatus(200, scoped);
      assert.deepEqual(scoped.data!.issues.map((issue) => issue.id), expected, label);
    }
  });

  test("An unassigned issue exposes nullable values and omits absent associations", async () => {
    const response = await client.GET("/issues/{issue_id}.json", {
      params: { path: { issue_id: emptyId } },
    });
    assertStatus(200, response);
    const issue = response.data!.issue;
    for (const field of ["start_date", "due_date", "closed_on", "estimated_hours"] as const) {
      assert.strictEqual(issue[field], null, `Expected null ${field}`);
    }
    for (const field of ["assigned_to", "category", "fixed_version", "parent"]) {
      assert(!Object.hasOwn(issue, field), `Expected omitted ${field}`);
    }
  });

  test("the attachment suffix example distinguishes PDF and text filenames", async () => {
    for (const [id, filename] of [
      [assignedId, "report.pdf"],
      [datedId, "report.txt"],
    ] as const) {
      const upload = await uploadFile(filename, "Attachment filter fixture");
      const update = await client.PUT("/issues/{issue_id}.json", {
        params: { path: { issue_id: id } },
        body: { issue: { uploads: [{ token: upload.token }] } },
      });
      assertStatus(204, update);
    }
    const result = await client.GET("/issues.json", {
      params: {
        query: { project_id: String(projectId), attachment: "$.pdf" },
      },
    });
    assertStatus(200, result);
    assert.deepEqual(
      result.data!.issues.map((i) => i.id),
      [assignedId]
    );
  });

});

describe("Issue timestamp filter representations", () => {
  let projectId: number;
  const issueIds = new Map<string, number>();

  before(async () => {
    const project = await client.GET("/projects/{project_id}.json", {
      params: { path: { project_id: "timestamp-filter-fixture" } },
    });
    assertStatus(200, project);
    projectId = project.data!.project.id;

    const issues = await client.GET("/issues.json", {
      params: {
        query: { project_id: String(projectId), status_id: "*" },
      },
    });
    assertStatus(200, issues);
    for (const issue of issues.data!.issues) {
      issueIds.set(issue.subject, issue.id);
    }
  });

  after(async () => {
    if (!projectId) return;
    const response = await client.DELETE("/projects/{project_id}.json", {
      params: { path: { project_id: projectId } },
    });
    assertStatus(204, response);
  });

  const cases: Array<{ name: string; query: IssuesQuery; expected: string[] }> = [
    {
      name: "unfiltered timestamp control",
      query: {},
      expected: ["before", "overlap", "lower", "upper", "after"],
    },
    {
      name: "timestamp lower bound includes the preceding fractional second",
      query: { updated_on: ">=2024-01-01T08:00:00Z" },
      expected: ["overlap", "lower", "upper", "after"],
    },
    {
      name: "timestamp range overlaps the lower bound and includes the upper bound",
      query: { updated_on: "><2024-01-01T08:00:00Z|2024-01-01T08:00:01Z" },
      expected: ["overlap", "lower", "upper"],
    },
  ];

  for (const scoped of [false, true]) {
    for (const example of cases) {
      test(`${scoped ? "Project-scoped" : "Global"} issues: ${example.name}`, async () => {
        const query = { status_id: "*", ...example.query };
        const response = scoped
          ? await client.GET("/projects/{project_id}/issues.json", {
              params: { path: { project_id: projectId }, query },
            })
          : await client.GET("/issues.json", {
              params: {
                query: { ...query, project_id: String(projectId) },
              },
            });
        assertStatus(200, response);
        const expectedIds = example.expected.map((subject) => {
          const id = issueIds.get(subject);
          assert(id, `Missing timestamp fixture: ${subject}`);
          return id;
        });
        assert.deepStrictEqual(
          response.data!.issues.map((issue) => issue.id).sort((a, b) => a - b),
          expectedIds.sort((a, b) => a - b)
        );
      });
    }
  }
});
