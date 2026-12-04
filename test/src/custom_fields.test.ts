import { before, after, describe, test } from "node:test";
import assert from "node:assert/strict";

import {
  client,
  assertStatus,
  currentUserId,
  someRoleId,
  someTrackerId,
  uploadFile,
} from "./helpers.js";

describe("Custom Fields", async () => {
  test("GET /custom_fields.json", async () => {
    const response = await client.GET("/custom_fields.{format}", {
      params: { path: { format: "json" } },
    });
    assertStatus(200, response);

    const customFields = response.data!.custom_fields;
    assert(customFields.length > 0, "Expected at least one custom field");

    const formats = new Set<string>(customFields.map((cf) => cf.field_format));
    for (const expected of ["string", "text", "int", "float", "date", "bool", "link", "list"]) {
      assert(formats.has(expected), `Expected field_format '${expected}' in custom fields`);
    }

    const issueCf = customFields.find(
      (cf) => cf.customized_type === "issue" && cf.trackers !== undefined
    );
    assert(issueCf, "Expected at least one issue custom field with trackers");
    assert(Array.isArray(issueCf!.trackers), "trackers should be an array");
    assert(Array.isArray(issueCf!.roles), "roles should be an array");
    assert(Array.isArray(issueCf!.projects), "projects should be an array");
    assert.strictEqual(typeof issueCf!.is_for_all, "boolean");

    // Date fields expose default_value_mode; with date_offset, default_value
    // holds the offset in days instead of a date
    const dateCf = customFields.find((cf) => cf.name === "CF Date");
    assert(dateCf, "Expected the seeded 'CF Date' custom field");
    assert.strictEqual(dateCf!.default_value_mode, "fixed_date");
    const dateOffsetCf = customFields.find((cf) => cf.name === "CF Date Offset");
    assert(dateOffsetCf, "Expected the seeded 'CF Date Offset' custom field");
    assert.strictEqual(dateOffsetCf!.default_value_mode, "date_offset");
    assert.strictEqual(dateOffsetCf!.default_value, "5");
    const stringCf = customFields.find((cf) => cf.name === "CF String");
    assert(stringCf, "Expected the seeded 'CF String' custom field");
    assert.strictEqual(
      stringCf!.default_value_mode,
      undefined,
      "Non-date custom fields should not have default_value_mode"
    );

    const listCf = customFields.find(
      (cf) => cf.field_format === "list" && cf.possible_values !== undefined
    );
    assert(listCf, "Expected a list custom field with possible_values");
    assert(
      Array.isArray(listCf!.possible_values),
      "possible_values should be an array"
    );
    assert(
      listCf!.possible_values!.length > 0,
      "possible_values should not be empty"
    );

    const multiCf = customFields.find((cf) => cf.multiple === true);
    assert(multiCf, "Expected at least one multiple custom field");

    const projectCf = customFields.find(
      (cf) => cf.customized_type === "project"
    );
    assert(projectCf, "Expected the seeded project custom field");
    assert.strictEqual(
      projectCf!.trackers,
      undefined,
      "Project custom field should not have trackers"
    );
    assert.strictEqual(
      projectCf!.projects,
      undefined,
      "Project custom field should not have projects"
    );
    assert(
      Array.isArray(projectCf!.roles),
      "Project custom field should have roles"
    );
  });

  describe("Issue custom fields", async () => {
    let projectId: number;
    let versionId: number;
    let issueId: number;
    let cfIds: Record<string, number>;

    before(async () => {
      const projectName = `cf-test-${Date.now()}`;
      const projectRes = await client.POST("/projects.{format}", {
        params: { path: { format: "json" } },
        body: {
          project: {
            name: projectName,
            identifier: projectName,
            enabled_module_names: ["issue_tracking"],
          },
        },
      });
      assertStatus(201, projectRes);
      projectId = projectRes.data!.project.id;

      // The user custom field's possible values are the project's members
      const memberRes = await client.POST(
        "/projects/{project_id}/memberships.{format}",
        {
          params: { path: { format: "json", project_id: projectId } },
          body: {
            membership: {
              user_id: await currentUserId(),
              role_ids: [await someRoleId()],
            },
          },
        }
      );
      assertStatus(201, memberRes);

      const versionRes = await client.POST(
        "/projects/{project_id}/versions.{format}",
        {
          params: { path: { format: "json", project_id: projectId } },
          body: { version: { name: "v1.0" } },
        }
      );
      assertStatus(201, versionRes);
      versionId = versionRes.data!.version.id;

      const cfRes = await client.GET("/custom_fields.{format}", {
        params: { path: { format: "json" } },
      });
      assertStatus(200, cfRes);
      cfIds = {};
      for (const cf of cfRes.data!.custom_fields) {
        cfIds[cf.name] = cf.id;
      }
    });

    after(async () => {
      if (!projectId) return;
      const response = await client.DELETE("/projects/{project_id}.{format}", {
        params: { path: { format: "json", project_id: projectId } },
      });
      assertStatus(204, response);
    });

    test("POST /issues.json with various custom field types (custom_fields format)", async () => {
      const response = await client.POST("/issues.{format}", {
        params: { path: { format: "json" } },
        body: {
          issue: {
            project_id: projectId,
            tracker_id: await someTrackerId(),
            subject: "CF test - custom_fields format",
            custom_fields: [
              { id: cfIds["CF String"], value: "hello" },
              { id: cfIds["CF Text"], value: "multi\nline\ntext" },
              { id: cfIds["CF Int"], value: "42" },
              { id: cfIds["CF Float"], value: "3.14" },
              { id: cfIds["CF Date"], value: "2024-06-15" },
              { id: cfIds["CF Bool"], value: "1" },
              { id: cfIds["CF Link"], value: "https://example.com" },
              { id: cfIds["CF List"], value: "Alpha" },
              { id: cfIds["CF List Multi"], value: ["Red", "Blue"] },
              { id: cfIds["CF User"], value: String(await currentUserId()) },
              { id: cfIds["CF Version"], value: String(versionId) },
            ],
          },
        },
      });
      assertStatus(201, response);
      issueId = response.data!.issue.id;

      const cfs = response.data!.issue.custom_fields!;
      assert(cfs.length > 0, "Expected custom fields in response");

      const findCf = (name: string) => cfs.find((cf) => cf.name === name);

      assert.strictEqual(findCf("CF String")?.value, "hello");
      assert.strictEqual(findCf("CF Text")?.value, "multi\nline\ntext");
      assert.strictEqual(findCf("CF Int")?.value, "42");
      assert.strictEqual(findCf("CF Float")?.value, "3.14");
      assert.strictEqual(findCf("CF Date")?.value, "2024-06-15");
      assert.strictEqual(findCf("CF Bool")?.value, "1");
      assert.strictEqual(findCf("CF Link")?.value, "https://example.com");
      assert.strictEqual(findCf("CF List")?.value, "Alpha");

      const multiCf = findCf("CF List Multi");
      assert(multiCf, "Expected CF List Multi in response");
      assert.strictEqual(multiCf!.multiple, true);
      assert(Array.isArray(multiCf!.value), "Multi-value field should return array");
      const multiValue = multiCf!.value;
      assert(multiValue.includes("Red"), "Expected 'Red' in multi-value");
      assert(multiValue.includes("Blue"), "Expected 'Blue' in multi-value");

      assert.strictEqual(findCf("CF User")?.value, String(await currentUserId()));
      assert.strictEqual(findCf("CF Version")?.value, String(versionId));
    });

    test("GET /issues/{issue_id}.json returns custom fields", async () => {
      const response = await client.GET("/issues/{issue_id}.{format}", {
        params: { path: { format: "json", issue_id: issueId } },
      });
      assertStatus(200, response);

      const cfs = response.data!.issue.custom_fields!;
      assert(cfs.length > 0, "Expected custom fields in response");

      const findCf = (name: string) => cfs.find((cf) => cf.name === name);
      assert.strictEqual(findCf("CF String")?.value, "hello");

      const multiCf = findCf("CF List Multi");
      assert.strictEqual(multiCf!.multiple, true);
      assert(Array.isArray(multiCf!.value), "Multi-value should be array");
    });

    test("PUT /issues/{issue_id}.json update custom fields (custom_field_values format)", async () => {
      const response = await client.PUT("/issues/{issue_id}.{format}", {
        params: { path: { format: "json", issue_id: issueId } },
        body: {
          issue: {
            custom_field_values: {
              [String(cfIds["CF String"])]: "updated",
              [String(cfIds["CF Int"])]: "99",
              [String(cfIds["CF Bool"])]: "0",
              [String(cfIds["CF List Multi"])]: ["Green"],
            },
          },
        },
      });
      assertStatus(204, response);

      const getRes = await client.GET("/issues/{issue_id}.{format}", {
        params: { path: { format: "json", issue_id: issueId } },
      });
      assertStatus(200, getRes);

      const cfs = getRes.data!.issue.custom_fields!;
      const findCf = (name: string) => cfs.find((cf) => cf.name === name);
      assert.strictEqual(findCf("CF String")?.value, "updated");
      assert.strictEqual(findCf("CF Int")?.value, "99");
      assert.strictEqual(findCf("CF Bool")?.value, "0");

      const multiCf = findCf("CF List Multi");
      assert(Array.isArray(multiCf!.value), "Multi-value should be array");
      assert.deepStrictEqual(multiCf!.value, ["Green"]);
    });

    test("attachment custom fields accept upload token objects in both request forms", async () => {
      const fieldId = cfIds["CF Attachment"];
      assert(fieldId, "Expected the attachment custom field");
      const params = { path: { format: "json" as const, issue_id: issueId } };

      for (const form of ["custom_fields", "custom_field_values"]) {
        const upload = await uploadFile(`${form}.txt`, "attachment custom field");
        const value = { token: upload.token };
        const issue = form === "custom_fields"
          ? { custom_fields: [{ id: fieldId, value }] }
          : { custom_field_values: { [fieldId]: value } };
        const updated = await client.PUT("/issues/{issue_id}.{format}", {
          params,
          body: { issue },
        });
        assertStatus(204, updated);

        const readback = await client.GET("/issues/{issue_id}.{format}", { params });
        assertStatus(200, readback);
        const field = readback.data?.issue.custom_fields?.find((item) => item.id === fieldId);
        assert.equal(field?.value, String(upload.id), `Expected the attachment ID for ${form}`);
      }

      const invalid = await client.PUT("/issues/{issue_id}.{format}", {
        params,
        body: { issue: { custom_field_values: { [fieldId]: { token: "missing" } } } },
      });
      assertStatus(422, invalid);
    });

    test("POST /issues.json with null/empty custom field values", async () => {
      const response = await client.POST("/issues.{format}", {
        params: { path: { format: "json" } },
        body: {
          issue: {
            project_id: projectId,
            tracker_id: await someTrackerId(),
            subject: "CF test - null values",
            custom_fields: [
              { id: cfIds["CF String"], value: null },
              { id: cfIds["CF List Multi"], value: [] },
            ],
          },
        },
      });
      assertStatus(201, response);

      const cfs = response.data!.issue.custom_fields!;
      const findCf = (name: string) => cfs.find((cf) => cf.name === name);

      const strCf = findCf("CF String");
      assert(
        strCf!.value === null || strCf!.value === "",
        `Expected null or empty string, got: ${strCf!.value}`
      );

      const multiCf = findCf("CF List Multi");
      assert(Array.isArray(multiCf!.value), "Multi-value should be array");
      assert.strictEqual(
        multiCf!.value.length,
        0,
        "Expected empty array"
      );
    });
  });

  describe("Project custom fields", async () => {
    let projectId: number;
    let cfId: number;

    before(async () => {
      const cfRes = await client.GET("/custom_fields.{format}", {
        params: { path: { format: "json" } },
      });
      assertStatus(200, cfRes);
      const cf = cfRes.data!.custom_fields.find(
        (cf) => cf.name === "CF Project String"
      );
      assert(cf, "Expected CF Project String custom field");
      cfId = cf!.id;
    });

    after(async () => {
      if (projectId) {
        const response = await client.DELETE("/projects/{project_id}.{format}", {
          params: { path: { format: "json", project_id: projectId } },
        });
        assertStatus(204, response);
      }
    });

    test("POST /projects.json with custom_fields", async () => {
      const projectName = `cf-proj-${Date.now()}`;
      const response = await client.POST("/projects.{format}", {
        params: { path: { format: "json" } },
        body: {
          project: {
            name: projectName,
            identifier: projectName,
            custom_fields: [{ id: cfId, value: "project-cf-value" }],
          },
        },
      });
      assertStatus(201, response);
      projectId = response.data!.project.id;

      const cfs = response.data!.project.custom_fields!;
      const cf = cfs.find((c) => c.name === "CF Project String");
      assert(cf, "Expected CF Project String in response");
      assert.strictEqual(cf!.value, "project-cf-value");
    });

    test("GET /projects/{project_id}.json returns custom fields", async () => {
      const response = await client.GET("/projects/{project_id}.{format}", {
        params: { path: { format: "json", project_id: projectId } },
      });
      assertStatus(200, response);

      const cfs = response.data!.project.custom_fields!;
      const cf = cfs.find((c) => c.name === "CF Project String");
      assert(cf, "Expected CF Project String in response");
      assert.strictEqual(cf!.value, "project-cf-value");
    });
  });

  describe("Time entry custom fields", async () => {
    let projectId: number;
    let issueId: number;
    let timeEntryId: number;
    let activityId: number;
    let cfId: number;

    before(async () => {
      const cfRes = await client.GET("/custom_fields.{format}", {
        params: { path: { format: "json" } },
      });
      assertStatus(200, cfRes);
      const cf = cfRes.data!.custom_fields.find(
        (cf) => cf.name === "CF TimeEntry String"
      );
      assert(cf, "Expected CF TimeEntry String custom field");
      cfId = cf!.id;

      const projectName = `cf-time-${Date.now()}`;
      const projectRes = await client.POST("/projects.{format}", {
        params: { path: { format: "json" } },
        body: {
          project: {
            name: projectName,
            identifier: projectName,
            enabled_module_names: ["issue_tracking", "time_tracking"],
          },
        },
      });
      assertStatus(201, projectRes);
      projectId = projectRes.data!.project.id;

      const issueRes = await client.POST("/issues.{format}", {
        params: { path: { format: "json" } },
        body: {
          issue: {
            project_id: projectId,
            tracker_id: await someTrackerId(),
            subject: "time-cf-test",
          },
        },
      });
      assertStatus(201, issueRes);
      issueId = issueRes.data!.issue.id;

      const actRes = await client.GET(
        "/enumerations/time_entry_activities.{format}",
        { params: { path: { format: "json" } } }
      );
      assertStatus(200, actRes);
      activityId = actRes.data!.time_entry_activities[0].id;
    });

    after(async () => {
      if (!projectId) return;
      const response = await client.DELETE("/projects/{project_id}.{format}", {
        params: { path: { format: "json", project_id: projectId } },
      });
      assertStatus(204, response);
    });

    test("POST /time_entries.json with custom_fields", async () => {
      const response = await client.POST("/time_entries.{format}", {
        params: { path: { format: "json" } },
        body: {
          time_entry: {
            issue_id: issueId,
            hours: 1,
            activity_id: activityId,
            custom_fields: [{ id: cfId, value: "time-entry-cf" }],
          },
        },
      });
      assertStatus(201, response);
      timeEntryId = response.data!.time_entry.id;

      const cfs = response.data!.time_entry.custom_fields!;
      const cf = cfs.find((c) => c.name === "CF TimeEntry String");
      assert(cf, "Expected CF TimeEntry String in response");
      assert.strictEqual(cf!.value, "time-entry-cf");
    });

    test("GET /time_entries/{time_entry_id}.json returns custom fields", async () => {
      const response = await client.GET(
        "/time_entries/{time_entry_id}.{format}",
        {
          params: {
            path: { format: "json", time_entry_id: timeEntryId },
          },
        }
      );
      assertStatus(200, response);

      const cfs = response.data!.time_entry.custom_fields!;
      const cf = cfs.find((c) => c.name === "CF TimeEntry String");
      assert(cf, "Expected CF TimeEntry String in response");
      assert.strictEqual(cf!.value, "time-entry-cf");
    });
  });
});
