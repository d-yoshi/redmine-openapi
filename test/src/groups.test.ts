import { before, after, describe, test } from "node:test";
import assert from "node:assert/strict";

import {
  client,
  assertStatus,
  createTestUser,
  runCleanup,
  serializeRepeatedArrays,
} from "./helpers.js";

describe("Groups", () => {
  let groupId: number;
  let userId: number;
  let extraUserId: number;
  let bulkUserIds: number[] = [];

  before(async () => {
    userId = await createTestUser("grpuser");
    extraUserId = await createTestUser("grpuser2");
    // Track each user immediately so cleanup can run if the next creation fails.
    bulkUserIds.push(await createTestUser("grpbulk1"));
    bulkUserIds.push(await createTestUser("grpbulk2"));
  });

  after(async () => {
    await runCleanup([
      async () => {
        if (!groupId) return;
        const response = await client.DELETE("/groups/{group_id}.json", {
          params: { path: { group_id: groupId } },
        });
        assertStatus(204, response);
      },
      ...[userId, extraUserId, ...bulkUserIds].map((id) => async () => {
        if (!id) return;
        const response = await client.DELETE("/users/{user_id}.json", {
          params: { path: { user_id: id } },
        });
        assertStatus(204, response);
      }),
    ]);
  });

  test("POST /groups.json", async () => {
    const response = await client.POST("/groups.json", {
      params: {
        query: { include: ["users", "memberships"] },
      },
      body: {
        group: {
          name: `test-group-${Date.now()}`,
          user_ids: [userId],
          twofa_required: false,
          custom_fields: [],
          custom_field_values: {},
        },
      },
    });
    assertStatus(201, response);
    groupId = response.data!.group.id;
    assert.deepEqual(response.data?.group.users?.map((user) => user.id), [userId]);
    assert.deepEqual(response.data?.group.memberships, []);
  });

  test("GET /groups/{group_id}.json with include=users,memberships", async () => {
    const response = await client.GET("/groups/{group_id}.json", {
      params: {
        path: { group_id: groupId },
        query: { include: ["users", "memberships"] },
      },
    });
    assertStatus(200, response);
    assert.deepStrictEqual(response.data!.group.users!.map((user) => user.id), [userId]);
    assert(Array.isArray(response.data!.group.memberships));
  });

  test("PUT /groups/{group_id}.json", async () => {
    const name = `test-group-updated-${Date.now()}`;
    const response = await client.PUT("/groups/{group_id}.json", {
      params: { path: { group_id: groupId } },
      body: {
        group: {
          name,
          user_ids: [extraUserId],
          twofa_required: false,
          custom_fields: [],
          custom_field_values: {},
        },
      },
    });
    assertStatus(204, response);

    const readback = await client.GET("/groups/{group_id}.json", {
      params: { path: { group_id: groupId }, query: { include: ["users"] } },
    });
    assertStatus(200, readback);
    assert.strictEqual(readback.data!.group.name, name);
    assert.deepStrictEqual(readback.data!.group.users!.map((user) => user.id), [extraUserId]);
  });

  test("POST /groups/{group_id}/users.json (add user)", async () => {
    const response = await client.POST(
      "/groups/{group_id}/users.json",
      {
        params: { path: { group_id: groupId } },
        body: { user_id: userId },
      }
    );
    assertStatus(204, response);
  });

  test("DELETE /groups/{group_id}/users/{user_id}.json returns 404 after membership removal", async () => {
    const params = { path: { group_id: groupId, user_id: userId } };
    const response = await client.DELETE("/groups/{group_id}/users/{user_id}.json", { params });
    assertStatus(204, response);
    const repeated = await client.DELETE("/groups/{group_id}/users/{user_id}.json", { params });
    assertStatus(404, repeated);
  });

  const groupUserIds = async () => {
    const response = await client.GET("/groups/{group_id}.json", {
      params: {
        path: { group_id: groupId },
        query: { include: ["users"] },
      },
    });
    assertStatus(200, response);
    const users = response.data!.group.users;
    assert(users, "Expected include=users to return a users array");
    return users.map((user) => user.id);
  };

  test("DELETE /groups/{group_id}/users.json (bulk remove)", async () => {
    const added = await client.POST("/groups/{group_id}/users.json", {
      params: { path: { group_id: groupId } },
      body: { user_ids: [...bulkUserIds, extraUserId, 999999] },
    });
    assertStatus(204, added);
    const membersBefore = await groupUserIds();
    for (const id of bulkUserIds) {
      assert(
        membersBefore.includes(id),
        `Expected user ${id} to be a member first`
      );
    }

    const response = await client.DELETE("/groups/{group_id}/users.json", {
      params: {
        path: { group_id: groupId },
        query: { "user_ids[]": [...bulkUserIds, 999999] },
      },
      querySerializer: serializeRepeatedArrays,
    });
    assertStatus(204, response);

    const remaining = await groupUserIds();
    for (const id of bulkUserIds) {
      assert(
        !remaining.includes(id),
        `Expected user ${id} to be removed from the group`
      );
    }
    assert(
      remaining.includes(extraUserId),
      "Expected the unlisted member to remain in the group"
    );
  });

  test("DELETE /groups/{group_id}/users.json returns 404 when no given user is a member", async () => {
    // A missing group produces the same 404, so confirm the group exists first;
    // otherwise this test passes even when the group was never created
    const groupResponse = await client.GET("/groups/{group_id}.json", {
      params: { path: { group_id: groupId } },
    });
    assertStatus(200, groupResponse);

    const response = await client.DELETE("/groups/{group_id}/users.json", {
      params: {
        path: { group_id: groupId },
        query: { "user_ids[]": [999999] },
      },
      querySerializer: serializeRepeatedArrays,
    });
    assertStatus(404, response);
  });

  test("DELETE /groups/{group_id}/users.json returns 404 for nonexistent group", async () => {
    const response = await client.DELETE("/groups/{group_id}/users.json", {
      params: {
        path: { group_id: 999999 },
        query: { "user_ids[]": [userId] },
      },
      querySerializer: serializeRepeatedArrays,
    });
    assertStatus(404, response);
  });

  test("GET /groups.json", async () => {
    const response = await client.GET("/groups.json");
    assertStatus(200, response);
    assert(
      response.data!.groups.some((group) => group.id === groupId),
      "Expected the created group in the list"
    );
    assert(response.data!.groups.every((group) => !Object.hasOwn(group, "builtin")));
  });

  test("GET /groups.json with builtin", async () => {
    const response = await client.GET("/groups.json", {
      params: {
        query: { builtin: "1" },
      },
    });
    assertStatus(200, response);
    assert.deepStrictEqual(
      response.data!.groups.filter((group) => group.builtin).map((group) => group.builtin).sort(),
      ["anonymous", "non_member"]
    );
    assert(response.data!.groups.some((group) => group.id === groupId));
  });

  test("POST /groups/{group_id}/users.json returns 422 when there are no new users to add", async () => {
    const firstResponse = await client.POST("/groups/{group_id}/users.json", {
      params: { path: { group_id: groupId } },
      body: { user_id: userId },
    });
    assertStatus(204, firstResponse);

    const response = await client.POST("/groups/{group_id}/users.json", {
      params: { path: { group_id: groupId } },
      body: { user_ids: [userId, 999999] },
    });
    assertStatus(422, response);
  });

  test("GET /users/{user_id}.json with include=groups returns the group", async () => {
    const response = await client.GET("/users/{user_id}.json", {
      params: {
        path: { user_id: userId },
        query: { include: ["groups"] },
      },
    });
    assertStatus(200, response);
    assert(
      response.data!.user.groups!.some((group) => group.id === groupId),
      "Expected the user to belong to the group"
    );
  });

  test("POST /groups.json returns 422 for invalid data", async () => {
    const response = await client.POST("/groups.json", {
      body: { group: { name: "" } },
    });
    assertStatus(422, response);
  });

  test("GET /groups/{group_id}.json returns 404", async () => {
    const response = await client.GET("/groups/{group_id}.json", {
      params: { path: { group_id: 999999 } },
    });
    assertStatus(404, response);
  });

  test("PUT /groups/{group_id}.json returns 404", async () => {
    const response = await client.PUT("/groups/{group_id}.json", {
      params: { path: { group_id: 999999 } },
      body: { group: { name: "missing" } },
    });
    assertStatus(404, response);
  });

  test("group user IDs can change even when an update returns 422", async (t) => {
    const name = `group-validation-${Date.now()}`;
    const created = await client.POST("/groups.json", {
      body: { group: { name, user_ids: [userId] } },
    });
    assertStatus(201, created);
    const path = { group_id: created.data!.group.id };
    t.after(async () => {
      const response = await client.DELETE("/groups/{group_id}.json", { params: { path } });
      assertStatus(204, response);
    });

    const response = await client.PUT("/groups/{group_id}.json", {
      params: { path },
      body: { group: { name: "", user_ids: [extraUserId] } },
    });
    assertStatus(422, response);

    const readback = await client.GET("/groups/{group_id}.json", {
      params: { path, query: { include: ["users"] } },
    });
    assertStatus(200, readback);
    assert.equal(readback.data!.group.name, name);
    assert.deepEqual(readback.data!.group.users?.map(({ id }) => id), [extraUserId]);
  });

  test("DELETE /groups/{group_id}.json returns 404", async () => {
    const response = await client.DELETE("/groups/{group_id}.json", {
      params: { path: { group_id: 999999 } },
    });
    assertStatus(404, response);
  });

  test("POST /groups/{group_id}/users.json returns 404 for nonexistent group", async () => {
    const response = await client.POST("/groups/{group_id}/users.json", {
      params: { path: { group_id: 999999 } },
      body: { user_id: userId },
    });
    assertStatus(404, response);
  });

  test("DELETE /groups/{group_id}/users/{user_id}.json returns 404 for nonexistent group", async () => {
    const response = await client.DELETE(
      "/groups/{group_id}/users/{user_id}.json",
      {
        params: { path: { group_id: 999999, user_id: userId } },
      }
    );
    assertStatus(404, response);
  });

  test("PATCH updates a group", async () => {
    const params = { path: { group_id: groupId } };
    const updated = await client.PATCH("/groups/{group_id}.json", {
      params,
      body: { group: { name: "Group via PATCH" } },
    });
    assertStatus(204, updated);
    const current = await client.GET("/groups/{group_id}.json", { params });
    assertStatus(200, current);
    assert.equal(current.data!.group.name, "Group via PATCH");
  });


  test("DELETE /groups/{group_id}.json", async () => {
    const response = await client.DELETE("/groups/{group_id}.json", {
      params: { path: { group_id: groupId } },
    });
    assertStatus(204, response);
    groupId = 0;
  });
});
