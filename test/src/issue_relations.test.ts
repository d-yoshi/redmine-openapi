import { before, after, describe, test } from "node:test";
import assert from "node:assert/strict";

import { client, assertStatus } from "./helpers.js";

describe("Issue Relations", () => {
  let projectId: number;
  let issueId1: number;
  let issueId2: number;
  let relationId: number;

  before(async () => {
    const projectIdentifier = `rel-${Date.now()}`;
    const projectResponse = await client.POST("/projects.json", {
      body: {
        project: {
          name: projectIdentifier,
          identifier: projectIdentifier,
        },
      },
    });
    assertStatus(201, projectResponse);
    projectId = projectResponse.data!.project.id;

    const issue1Response = await client.POST("/issues.json", {
      body: {
        issue: {
          project_id: projectId,
          subject: "issue-1",
        },
      },
    });
    assertStatus(201, issue1Response);
    issueId1 = issue1Response.data!.issue.id;

    const issue2Response = await client.POST("/issues.json", {
      body: {
        issue: {
          project_id: projectId,
          subject: "issue-2",
        },
      },
    });
    assertStatus(201, issue2Response);
    issueId2 = issue2Response.data!.issue.id;
  });

  after(async () => {
    if (projectId) {
      const response = await client.DELETE("/projects/{project_id}.json", {
        params: { path: { project_id: projectId } },
      });
      assertStatus(204, response);
    }
  });

  test("POST /issues/{issue_id}/relations.json", async () => {
    const response = await client.POST(
      "/issues/{issue_id}/relations.json",
      {
        params: {
          path: { issue_id: issueId1 },
        },
        body: {
          relation: {
            issue_to_id: issueId2,
            relation_type: "precedes",
            delay: 3,
          },
        },
      }
    );
    assertStatus(201, response);
    relationId = response.data!.relation.id;
  });

  test("GET /relations/{issue_relation_id}.json", async () => {
    const response = await client.GET(
      "/relations/{issue_relation_id}.json",
      {
        params: {
          path: { issue_relation_id: relationId },
        },
      }
    );
    assertStatus(200, response);
  });

  test("GET /issues/{issue_id}/relations.json", async () => {
    const response = await client.GET(
      "/issues/{issue_id}/relations.json",
      {
        params: {
          path: { issue_id: issueId1 },
        },
      }
    );
    assertStatus(200, response);
    assert(response.data!.relations.some((relation) => relation.id === relationId));
  });

  test("POST /issues/{issue_id}/relations.json returns 404 for nonexistent issue", async () => {
    const response = await client.POST(
      "/issues/{issue_id}/relations.json",
      {
        params: { path: { issue_id: 999999 } },
        body: { relation: { issue_to_id: issueId2, relation_type: "relates" } },
      }
    );
    assertStatus(404, response);
  });

  test("POST /issues/{issue_id}/relations.json returns 422 for invalid data", async () => {
    const response = await client.POST(
      "/issues/{issue_id}/relations.json",
      {
        params: { path: { issue_id: issueId1 } },
        body: { relation: { issue_to_id: 999999, relation_type: "relates" } },
      }
    );
    assertStatus(422, response);
  });

  test("GET /issues/{issue_id}/relations.json returns 404 for nonexistent issue", async () => {
    const response = await client.GET(
      "/issues/{issue_id}/relations.json",
      {
        params: { path: { issue_id: 999999 } },
      }
    );
    assertStatus(404, response);
  });

  test("GET /relations/{issue_relation_id}.json returns 404", async () => {
    const response = await client.GET(
      "/relations/{issue_relation_id}.json",
      {
        params: { path: { issue_relation_id: 999999 } },
      }
    );
    assertStatus(404, response);
  });

  test("DELETE /relations/{issue_relation_id}.json returns 404", async () => {
    const response = await client.DELETE(
      "/relations/{issue_relation_id}.json",
      {
        params: { path: { issue_relation_id: 999999 } },
      }
    );
    assertStatus(404, response);
  });

  test("DELETE /relations/{issue_relation_id}.json", async () => {
    const response = await client.DELETE(
      "/relations/{issue_relation_id}.json",
      {
        params: {
          path: { issue_relation_id: relationId },
        },
      }
    );
    assertStatus(204, response);
  });
  test("relation creation defaults to relates and accepts several target IDs", async (t) => {
    const ids: number[] = [];
    for (const subject of ["Batch relation source", "First target", "Second target"]) {
      const result = await client.POST("/issues.json", {
        body: { issue: { project_id: projectId, subject } },
      });
      assertStatus(201, result);
      ids.push(result.data!.issue.id);
    }
    const created = await client.POST("/issues/{issue_id}/relations.json", {
      params: { path: { issue_id: ids[0] } },
      body: { relation: { issue_to_id: ids.slice(1).join(",") } },
    });
    assertStatus(201, created);
    assert.equal(created.data!.relation.relation_type, "relates");
    assert.equal(created.data!.relation.issue_to_id, ids[2]);
    const result = await client.GET("/issues/{issue_id}/relations.json", {
      params: { path: { issue_id: ids[0] } },
    });
    assertStatus(200, result);
    assert.deepEqual(
      result.data!.relations.map((r) => r.issue_to_id).sort((a, b) => a - b),
      ids.slice(1)
    );

    await t.test("shortcut relation filters use commas to match several issue IDs", async () => {
      for (const [separator, expected] of [
        [",", ids],
        ["|", ids.slice(1)],
      ] as const) {
        const list = await client.GET("/projects/{project_id}/issues.json", {
          params: {
            path: { project_id: projectId },
            query: { relates: `${ids[0]}${separator}${ids[1]}` },
          },
        });
        assertStatus(200, list);
        assert.deepEqual(list.data!.issues.map(({ id }) => id).sort((a, b) => a - b), expected, separator);
      }
    });
  });


});
