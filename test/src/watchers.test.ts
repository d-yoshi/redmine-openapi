import { before, after, describe, test } from "node:test";
import assert from "node:assert/strict";

import { client, assertStatus, createTestUser, currentUserId, serializeRepeatedArrays, visibilityRoleId } from "./helpers.js";

describe("Watchers", () => {
  let projectId: number;
  let issueId: number;

  const watcherIds = async (targetIssueId = issueId) => {
    const response = await client.GET("/issues/{issue_id}.json", {
      params: {
        path: { issue_id: targetIssueId },
        query: { include: ["watchers"] },
      },
    });
    assertStatus(200, response);
    const watchers = response.data!.issue.watchers;
    assert(watchers, "Expected include=watchers to return a watchers array");
    return watchers.map((watcher) => watcher.id);
  };

  before(async () => {
    const projectName = `watcher-${Date.now()}`;
    const projectResponse = await client.POST("/projects.json", {
      body: {
        project: { name: projectName, identifier: projectName },
      },
    });
    assertStatus(201, projectResponse);
    projectId = projectResponse.data!.project.id;

    const issueResponse = await client.POST("/issues.json", {
      body: {
        issue: { project_id: projectId, subject: "watcher-test" },
      },
    });
    assertStatus(201, issueResponse);
    issueId = issueResponse.data!.issue.id;

    // Account preferences can add the author as a watcher automatically.
    const resetResponse = await client.DELETE(
      "/issues/{issue_id}/watchers/{user_id}.json",
      {
        params: {
          path: {
            issue_id: issueId,
            user_id: await currentUserId(),
          },
        },
      }
    );
    assertStatus(204, resetResponse);
  });

  after(async () => {
    if (projectId) {
      const response = await client.DELETE("/projects/{project_id}.json", {
        params: { path: { project_id: projectId } },
      });
      assertStatus(204, response);
    }
  });

  test("POST /issues/{issue_id}/watchers.json", async () => {
    const userId = await currentUserId();
    assert(
      !(await watcherIds()).includes(userId),
      "Expected the issue to have no watchers before the request"
    );

    const response = await client.POST(
      "/issues/{issue_id}/watchers.json",
      {
        params: { path: { issue_id: issueId } },
        body: { user_id: userId },
      }
    );
    assertStatus(204, response);
    assert(
      (await watcherIds()).includes(userId),
      "Expected the user to have been added as a watcher"
    );
  });

  test("DELETE /issues/{issue_id}/watchers/{user_id}.json", async () => {
    const userId = await currentUserId();
    const response = await client.DELETE(
      "/issues/{issue_id}/watchers/{user_id}.json",
      {
        params: {
          path: { issue_id: issueId, user_id: userId },
        },
      }
    );
    assertStatus(204, response);
    assert(
      !(await watcherIds()).includes(userId),
      "Expected the user to have been removed as a watcher"
    );
  });

  test("issue and generic watcher routes accept regular group IDs", async () => {
    const created = await client.POST("/groups.json", {
      body: { group: { name: `group-watcher-${Date.now()}` } },
    });
    assertStatus(201, created);
    const groupId = created.data!.group.id;
    const userId = await currentUserId();
    try {
      assert(!(await watcherIds()).includes(userId));
      const added = await client.POST("/issues/{issue_id}/watchers.json", {
        params: { path: { issue_id: issueId } },
        body: { watcher: { user_ids: [groupId, userId] } },
      });
      assertStatus(204, added);
      const addedIds = await watcherIds();
      assert(addedIds.includes(groupId));
      assert(addedIds.includes(userId));
      const removed = await client.DELETE("/watchers.json", {
        params: {
          query: { object_type: "issue", "object_id[]": [issueId], user_id: groupId },
        },
        querySerializer: serializeRepeatedArrays,
      });
      assertStatus(204, removed);
      assert(!(await watcherIds()).includes(groupId));
    } finally {
      assertStatus(204, await client.DELETE("/groups/{group_id}.json", {
        params: { path: { group_id: groupId } },
      }));
    }
  });

  test("POST /issues/{issue_id}/watchers.json returns 403 for nonexistent issue", async () => {
    const response = await client.POST(
      "/issues/{issue_id}/watchers.json",
      {
        params: { path: { issue_id: 999999 } },
        body: { user_id: await currentUserId() },
      }
    );
    assertStatus(403, response);
  });

  test("DELETE /issues/{issue_id}/watchers/{user_id}.json returns 404 for nonexistent user", async () => {
    const response = await client.DELETE(
      "/issues/{issue_id}/watchers/{user_id}.json",
      {
        params: {
          path: { issue_id: issueId, user_id: 999999 },
        },
      }
    );
    assertStatus(404, response);
  });
  test("generic watcher routes add watchers only to resources the user can view", async (t) => {
    const second = await client.POST("/issues.json", {
      body: { issue: { project_id: projectId, subject: "Second watched issue" } },
    });
    assertStatus(201, second);
    const secondId = second.data!.issue.id;
    const privateIssue = await client.POST("/issues.json", {
      body: { issue: { project_id: projectId, subject: "Private watched issue", is_private: true } },
    });
    assertStatus(201, privateIssue);
    assert.equal(privateIssue.data!.issue.is_private, true);
    const privateId = privateIssue.data!.issue.id;
    const userId = await createTestUser("partial-watcher");
    t.after(async () => {
      assertStatus(204, await client.DELETE("/users/{user_id}.json", {
        params: { path: { user_id: userId } },
      }));
    });
    assertStatus(201, await client.POST("/projects/{project_id}/memberships.json", {
      params: { path: { project_id: projectId } },
      body: { membership: { user_id: userId, role_ids: [await visibilityRoleId()] } },
    }));
    const added = await client.POST("/watchers.json", {
      body: {
        object_type: "issue",
        object_id: [issueId, secondId, privateId],
        watcher: { user_ids: [userId] },
      },
    });
    assertStatus(204, added);
    assert((await watcherIds()).includes(userId));
    assert((await watcherIds(secondId)).includes(userId));
    assert(!(await watcherIds(privateId)).includes(userId));
    const removed = await client.DELETE("/watchers.json", {
      params: {
        query: { object_type: "issue", "object_id[]": [issueId, secondId], user_id: userId },
      },
      querySerializer: serializeRepeatedArrays,
    });
    assertStatus(204, removed);
    assert(!(await watcherIds()).includes(userId));
    assert(!(await watcherIds(secondId)).includes(userId));
  });

  test("generic watcher deletion returns 404 for an unknown user", async () => {
    const result = await client.DELETE("/watchers.json", {
      params: {
        query: { object_type: "issue", "object_id[]": [issueId], user_id: 999999 },
      },
    });
    assertStatus(404, result);
  });

});
