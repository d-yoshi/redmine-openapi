import { before, after, describe, test } from "node:test";
import assert from "node:assert/strict";

import {
  client,
  assertStatus,
  currentUserId,
  deleteTestProject,
  someTrackerId,
} from "./helpers.js";

describe("Time Entries", () => {
  let projectId: number;
  let issueId: number;
  let activityId: number;
  let timeEntryId: number;
  let trackerId: number;
  let userId: number;

  before(async () => {
    trackerId = await someTrackerId();
    userId = await currentUserId();
    const projectName = `time-${Date.now()}`;
    const projectResponse = await client.POST("/projects.{format}", {
      params: { path: { format: "json" } },
      body: {
        project: {
          name: projectName,
          identifier: projectName,
          enabled_module_names: ["time_tracking", "issue_tracking"],
        },
      },
    });
    assertStatus(201, projectResponse);
    projectId = projectResponse.data!.project.id;

    const issueResponse = await client.POST("/issues.{format}", {
      params: { path: { format: "json" } },
      body: {
        issue: {
          project_id: projectId,
          tracker_id: trackerId,
          subject: "issue-1",
        },
      },
    });
    assertStatus(201, issueResponse);
    issueId = issueResponse.data!.issue.id;

    const activitiesResponse = await client.GET(
      "/enumerations/time_entry_activities.{format}",
      { params: { path: { format: "json" } } }
    );
    assertStatus(200, activitiesResponse);
    activityId = activitiesResponse.data!.time_entry_activities[0].id;
  });

  after(async () => {
    if (projectId) {
      const response = await client.DELETE("/projects/{project_id}.{format}", {
        params: { path: { format: "json", project_id: projectId } },
      });
      assertStatus(204, response);
    }
  });

  test("POST /time_entries.json", async () => {
    const response = await client.POST("/time_entries.{format}", {
      params: { path: { format: "json" } },
      body: {
        time_entry: {
          issue_id: issueId,
          project_id: projectId,
          hours: 1.5,
          activity_id: activityId,
          comments: "entry-1",
          spent_on: new Date().toISOString().slice(0, 10),
          user_id: userId,
          custom_fields: [],
          custom_field_values: {},
        },
      },
    });
    assertStatus(201, response);
    timeEntryId = response.data!.time_entry.id;
    assert.strictEqual(response.data!.time_entry.hours, 1.5);
    assert.strictEqual(response.data!.time_entry.issue?.id, issueId);
    assert.strictEqual(response.data!.time_entry.user?.id, userId);
  });

  test("GET /time_entries/{time_entry_id}.json", async () => {
    const response = await client.GET(
      "/time_entries/{time_entry_id}.{format}",
      {
        params: {
          path: { format: "json", time_entry_id: timeEntryId },
        },
      }
    );
    assertStatus(200, response);
  });

  test("PUT /time_entries/{time_entry_id}.json", async () => {
    const response = await client.PUT(
      "/time_entries/{time_entry_id}.{format}",
      {
        params: {
          path: { format: "json", time_entry_id: timeEntryId },
        },
        body: {
          time_entry: {
            issue_id: issueId,
            project_id: projectId,
            spent_on: new Date().toISOString().slice(0, 10),
            hours: 2.5,
            activity_id: activityId,
            comments: "entry-1-updated",
            user_id: userId,
            custom_fields: [],
            custom_field_values: {},
          },
        },
      }
    );
    assertStatus(204, response);

    const readback = await client.GET("/time_entries/{time_entry_id}.{format}", {
      params: { path: { format: "json", time_entry_id: timeEntryId } },
    });
    assertStatus(200, readback);
    assert.strictEqual(readback.data!.time_entry.hours, 2.5);
    assert.strictEqual(readback.data!.time_entry.comments, "entry-1-updated");
  });

  test("GET /time_entries.json with project filters", async () => {
    const response = await client.GET("/time_entries.{format}", {
      params: {
        path: { format: "json" },
        query: { project_id: String(projectId), "project.status": "1" },
      },
    });
    assertStatus(200, response);
    assert(response.data!.time_entries.some((entry) => entry.id === timeEntryId));
  });

  test("GET /time_entries.json with filters", async () => {
    const response = await client.GET("/time_entries.{format}", {
      params: {
        path: { format: "json" },
        query: {
          "issue.parent_id": "*",
          "issue.subject": "issue-1",
          "user.group": "*",
          "user.role": "*",
          spent_on: ">=2020-01-01",
          activity_id: String(activityId),
          comments: "entry",
          hours: ">=0",
          sort: "spent_on:desc",
          offset: 0,
          limit: 25,
        },
      },
    });
    assertStatus(200, response);
  });

  test("POST /projects/{project_id}/time_entries.json", async () => {
    const response = await client.POST(
      "/projects/{project_id}/time_entries.{format}",
      {
        params: {
          path: { format: "json", project_id: projectId },
        },
        body: {
          time_entry: {
            issue_id: issueId,
            hours: 0.5,
            activity_id: activityId,
            comments: "project-scoped-entry",
            spent_on: new Date().toISOString().slice(0, 10),
            user_id: userId,
            custom_fields: [],
            custom_field_values: {},
          },
        },
      }
    );
    assertStatus(201, response);
  });

  test("GET /projects/{project_id}/time_entries.json with filters", async () => {
    const response = await client.GET(
      "/projects/{project_id}/time_entries.{format}",
      {
        params: {
          path: { format: "json", project_id: projectId },
          query: {
            spent_on: ">=2020-01-01",
            user_id: String(userId),
            activity_id: String(activityId),
            sort: "spent_on:desc",
            offset: 0,
            limit: 25,
          },
        },
      }
    );
    assertStatus(200, response);
  });

  test("POST /issues/{issue_id}/time_entries.json", async () => {
    const response = await client.POST(
      "/issues/{issue_id}/time_entries.{format}",
      {
        params: {
          path: { format: "json", issue_id: issueId },
        },
        body: {
          time_entry: {
            hours: 0.25,
            activity_id: activityId,
            project_id: projectId,
            comments: "issue-scoped-entry",
            spent_on: new Date().toISOString().slice(0, 10),
            user_id: userId,
            custom_fields: [],
            custom_field_values: {},
          },
        },
      }
    );
    assertStatus(201, response);
  });

  test("scoped time entry creation uses the project and issue selected in the body", async (t) => {
    const identifier = `time-path-${Date.now()}`;
    const project = await client.POST("/projects.{format}", {
      params: { path: { format: "json" } },
      body: {
        project: { name: identifier, identifier, enabled_module_names: ["time_tracking", "issue_tracking"] },
      },
    });
    assertStatus(201, project);
    const pathProjectId = project.data!.project.id;
    t.after(() => deleteTestProject(pathProjectId));

    const alternateIssue = await client.POST("/issues.{format}", {
      params: { path: { format: "json" } },
      body: { issue: { project_id: pathProjectId, tracker_id: trackerId, subject: "alternate issue" } },
    });
    assertStatus(201, alternateIssue);
    const alternateIssueId = alternateIssue.data!.issue.id;

    const route = "/projects/{project_id}/time_entries.{format}";
    const params = { path: { format: "json" as const, project_id: pathProjectId } };
    const entry = { hours: 0.5, activity_id: activityId };

    const withoutIssue = await client.POST(route, { params, body: { time_entry: entry } });
    assertStatus(201, withoutIssue);
    assert.equal(withoutIssue.data!.time_entry.project?.id, pathProjectId);

    const withProject = await client.POST(route, {
      params,
      body: { time_entry: { ...entry, project_id: projectId } },
    });
    assertStatus(201, withProject);
    assert.equal(withProject.data!.time_entry.project?.id, projectId);

    const withIssue = await client.POST(route, {
      params,
      body: { time_entry: { ...entry, issue_id: issueId } },
    });
    assertStatus(201, withIssue);
    assert.equal(withIssue.data!.time_entry.project?.id, projectId);
    assert.equal(withIssue.data!.time_entry.issue?.id, issueId);

    const issueRoute = "/issues/{issue_id}/time_entries.{format}";
    const issueParams = { path: { format: "json" as const, issue_id: issueId } };
    const withAnotherIssue = await client.POST(issueRoute, {
      params: issueParams,
      body: { time_entry: { ...entry, issue_id: alternateIssueId, project_id: pathProjectId } },
    });
    assertStatus(201, withAnotherIssue);
    assert.equal(withAnotherIssue.data!.time_entry.project?.id, pathProjectId);
    assert.equal(withAnotherIssue.data!.time_entry.issue?.id, alternateIssueId);

    const withoutLinkedIssue = await client.POST(issueRoute, {
      params: issueParams,
      body: { time_entry: { ...entry, issue_id: null } },
    });
    assertStatus(201, withoutLinkedIssue);
    assert.equal(withoutLinkedIssue.data!.time_entry.project?.id, projectId);
    assert.equal(withoutLinkedIssue.data!.time_entry.issue, undefined);

    const conflictingProject = await client.POST("/issues/{issue_id}/time_entries.{format}", {
      params: issueParams,
      body: { time_entry: { ...entry, project_id: pathProjectId } },
    });
    assertStatus(422, conflictingProject);
  });

  test("GET /time_entries.json with remaining filters", async () => {
    const response = await client.GET("/time_entries.{format}", {
      params: {
        path: { format: "json" },
        query: {
          project_id: String(projectId),
          subproject_id: "!*",
          issue_id: String(issueId),
          "issue.tracker_id": String(trackerId),
          "issue.status_id": "*",
          "issue.fixed_version_id": "!*",
          "issue.category_id": "!*",
          user_id: "me",
          author_id: "me",
          from: "2020-01-01",
          to: "2030-12-31",
        },
      },
    });
    assertStatus(200, response);
  });

  test("POST /time_entries.json returns 422 for invalid data", async () => {
    const response = await client.POST("/time_entries.{format}", {
      params: { path: { format: "json" } },
      // @ts-expect-error Deliberately omit the required hours field.
      body: { time_entry: { issue_id: issueId } },
    });
    assertStatus(422, response);
  });

  test("GET /time_entries/{time_entry_id}.json returns 404", async () => {
    const response = await client.GET(
      "/time_entries/{time_entry_id}.{format}",
      {
        params: { path: { format: "json", time_entry_id: 999999 } },
      }
    );
    assertStatus(404, response);
  });

  test("PUT /time_entries/{time_entry_id}.json returns 404", async () => {
    const response = await client.PUT(
      "/time_entries/{time_entry_id}.{format}",
      {
        params: { path: { format: "json", time_entry_id: 999999 } },
        body: { time_entry: { hours: 1 } },
      }
    );
    assertStatus(404, response);
  });

  test("PUT /time_entries/{time_entry_id}.json returns 422 for invalid data", async () => {
    const response = await client.PUT(
      "/time_entries/{time_entry_id}.{format}",
      {
        params: { path: { format: "json", time_entry_id: timeEntryId } },
        body: { time_entry: { spent_on: "invalid-date" } },
      }
    );
    assertStatus(422, response);
  });

  test("DELETE /time_entries/{time_entry_id}.json returns 404", async () => {
    const response = await client.DELETE(
      "/time_entries/{time_entry_id}.{format}",
      {
        params: { path: { format: "json", time_entry_id: 999999 } },
      }
    );
    assertStatus(404, response);
  });

  test("GET /projects/{project_id}/time_entries.json returns 404 for nonexistent project", async () => {
    const response = await client.GET(
      "/projects/{project_id}/time_entries.{format}",
      {
        params: { path: { format: "json", project_id: "nonexistent-project" } },
      }
    );
    assertStatus(404, response);
  });

  test("POST /projects/{project_id}/time_entries.json returns 404 for nonexistent project", async () => {
    const response = await client.POST(
      "/projects/{project_id}/time_entries.{format}",
      {
        params: { path: { format: "json", project_id: "nonexistent-project" } },
        body: { time_entry: { hours: 1, activity_id: activityId } },
      }
    );
    assertStatus(404, response);
  });

  test("POST /projects/{project_id}/time_entries.json returns 422 for invalid data", async () => {
    const response = await client.POST(
      "/projects/{project_id}/time_entries.{format}",
      {
        params: { path: { format: "json", project_id: projectId } },
        // @ts-expect-error Deliberately omit the required hours field.
        body: { time_entry: {} },
      }
    );
    assertStatus(422, response);
  });

  test("POST /issues/{issue_id}/time_entries.json returns 404 for nonexistent issue", async () => {
    const response = await client.POST(
      "/issues/{issue_id}/time_entries.{format}",
      {
        params: { path: { format: "json", issue_id: 999999 } },
        body: { time_entry: { hours: 1, activity_id: activityId } },
      }
    );
    assertStatus(404, response);
  });

  test("POST /issues/{issue_id}/time_entries.json returns 422 for invalid data", async () => {
    const response = await client.POST(
      "/issues/{issue_id}/time_entries.{format}",
      {
        params: { path: { format: "json", issue_id: issueId } },
        // @ts-expect-error Deliberately omit the required hours field.
        body: { time_entry: {} },
      }
    );
    assertStatus(422, response);
  });

  test("PATCH updates a time entry", async () => {
    const params = { path: { format: "json" as const, time_entry_id: timeEntryId } };
    const updated = await client.PATCH("/time_entries/{time_entry_id}.{format}", {
      params,
      body: { time_entry: { comments: "Comment via PATCH" } },
    });
    assertStatus(204, updated);
    const current = await client.GET("/time_entries/{time_entry_id}.{format}", { params });
    assertStatus(200, current);
    assert.equal(current.data!.time_entry.comments, "Comment via PATCH");
  });

  test("DELETE /time_entries/{time_entry_id}.json", async () => {
    const response = await client.DELETE(
      "/time_entries/{time_entry_id}.{format}",
      {
        params: {
          path: { format: "json", time_entry_id: timeEntryId },
        },
      }
    );
    assertStatus(204, response);
  });
});
