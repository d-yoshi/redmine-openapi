import { before, after, describe, test } from "node:test";
import assert from "node:assert/strict";

import { client, assertEmptyErrorBody, assertStatus, createTestClient, createTestUser, uploadFile } from "./helpers.js";

const MINIMAL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==",
  "base64"
);
const MINIMAL_JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/wAALCAACAAIBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==",
  "base64"
);

describe("Attachments", () => {
  let projectId: number;
  let attachmentId: number;
  let imageAttachmentId: number;
  let jpegAttachmentId: number;
  let customTypeAttachmentId: number;

  before(async () => {
    const projectIdentifier = `att-${Date.now()}`;
    const projectResponse = await client.POST("/projects.json", {
      body: {
        project: {
          name: projectIdentifier,
          identifier: projectIdentifier,
          is_public: false,
        },
      },
    });
    assertStatus(201, projectResponse);
    projectId = projectResponse.data!.project.id;

    const uploadResponse = await client.POST("/uploads.json", {
      params: {
        query: { filename: "test.txt", content_type: "text/plain" },
      },
      body: "file content",
      bodySerializer: (body) => body,
      headers: { "Content-Type": "application/octet-stream" },
    });
    assertStatus(201, uploadResponse);
    const token = uploadResponse.data!.upload.token;

    const imageUploads: { token: string; filename: string; content_type: string }[] = [];
    for (const image of [
      { filename: "test.png", contentType: "image/png", bytes: MINIMAL_PNG },
      { filename: "test.jpg", contentType: "image/jpeg", bytes: MINIMAL_JPEG },
      { filename: "custom-type.png", contentType: "text/plain", bytes: MINIMAL_PNG },
    ]) {
      const response = await client.POST("/uploads.json", {
        params: {
          query: { filename: image.filename },
        },
        body: image.bytes,
        bodySerializer: (body) => body,
        headers: { "Content-Type": "application/octet-stream" },
      });
      assertStatus(201, response);
      imageUploads.push({
        token: response.data!.upload.token,
        filename: image.filename,
        content_type: image.contentType,
      });
    }

    const issueResponse = await client.POST("/issues.json", {
      body: {
        issue: {
          project_id: projectId,
          subject: "issue with attachment",
          uploads: [
            {
              token,
              filename: "test.txt",
              description: "test attachment",
              content_type: "text/plain",
            },
            ...imageUploads,
          ],
        },
      },
    });
    assertStatus(201, issueResponse);

    const getIssueResponse = await client.GET(
      "/issues/{issue_id}.json",
      {
        params: {
          path: { issue_id: issueResponse.data!.issue.id },
          query: { include: ["attachments"] },
        },
      }
    );
    assertStatus(200, getIssueResponse);
    const attachments = getIssueResponse.data!.issue.attachments!;
    attachmentId = attachments.find((a) => a.filename === "test.txt")!.id;
    imageAttachmentId = attachments.find((a) => a.filename === "test.png")!.id;
    jpegAttachmentId = attachments.find((a) => a.filename === "test.jpg")!.id;
    customTypeAttachmentId = attachments.find((a) => a.filename === "custom-type.png")!.id;
  });

  after(async () => {
    if (projectId) {
      const response = await client.DELETE("/projects/{project_id}.json", {
        params: { path: { project_id: projectId } },
      });
      assertStatus(204, response);
    }
  });

  test("POST /uploads.json", async () => {
    const response = await client.POST("/uploads.json", {
      params: {
        query: { filename: "another.txt" },
      },
      body: "another file",
      bodySerializer: (body) => body,
      headers: { "Content-Type": "application/octet-stream" },
    });
    assertStatus(201, response);
  });

  test("an upload token remains usable after invalid metadata and becomes invalid after attachment", async () => {
    const created = await client.POST("/issues.json", {
      body: { issue: { project_id: projectId, subject: "Upload token retry" } },
    });
    assertStatus(201, created);
    const path = { issue_id: created.data!.issue.id };
    const upload = await uploadFile("token-retry.txt", "Upload token retry");
    const route = "/issues/{issue_id}.json";

    const attach = (description: string) => client.PUT(route, {
      params: { path },
      body: { issue: { uploads: [{ token: upload.token, description }] } },
    });
    const readAttachments = async () => {
      const response = await client.GET(route, {
        params: { path, query: { include: ["attachments"] } },
      });
      assertStatus(200, response);
      return response.data!.issue.attachments;
    };

    const description = "界".repeat(255);
    assertStatus(204, await attach(`${description}界`));
    assert.deepEqual(await readAttachments(), []);

    assertStatus(204, await attach(` ${description}\t`));
    const attachments = await readAttachments();
    assert.deepEqual(attachments?.map(({ id }) => id), [upload.id]);
    assert.equal(attachments?.[0]?.description, description);

    assertStatus(422, await attach(description));
  });

  test("issue creation skips missing or blank tokens and can repeat attachments for duplicate tokens", async () => {
    const { id, token } = await uploadFile("repeated-token.txt", "Repeated token");
    const created = await client.POST("/issues.json", {
      params: { query: { include: ["attachments"] } },
      body: {
        issue: {
          project_id: projectId,
          subject: "Missing, blank, and repeated upload tokens",
          uploads: [{ description: "Missing token" }, { token: " " }, { token }, { token }],
        },
      },
    });
    assertStatus(201, created);
    assert.deepEqual(created.data!.issue.attachments?.map((attachment) => attachment.id), [id, id]);
  });

  test("GET /attachments/{attachment_id}.json", async () => {
    const response = await client.GET(
      "/attachments/{attachment_id}.json",
      {
        params: {
          path: { attachment_id: attachmentId },
        },
      }
    );
    assertStatus(200, response);
  });

  test("GET /attachments/download/{attachment_id}/{filename}", async () => {
    const response = await client.GET(
      "/attachments/download/{attachment_id}/{filename}",
      {
        params: {
          path: { attachment_id: attachmentId, filename: "test.txt" },
        },
        parseAs: "blob",
      }
    );
    assertStatus(200, response);
  });

  test("GET /attachments/thumbnail/{attachment_id} returns image/png for a PNG attachment", async () => {
    const response = await client.GET(
      "/attachments/thumbnail/{attachment_id}",
      {
        params: {
          path: { attachment_id: imageAttachmentId },
          query: { size: 100 },
        },
        parseAs: "blob",
      }
    );
    assertStatus(200, response);
    assert.strictEqual(response.response.headers.get("content-type")?.split(";")[0], "image/png");
  });

  test("GET /attachments/thumbnail/{attachment_id} returns image/jpeg for a JPEG attachment", async () => {
    const response = await client.GET("/attachments/thumbnail/{attachment_id}", {
      params: { path: { attachment_id: jpegAttachmentId } },
      parseAs: "blob",
    });
    assertStatus(200, response);
    assert.strictEqual(response.response.headers.get("content-type")?.split(";")[0], "image/jpeg");
  });

  test("GET /attachments/thumbnail/{attachment_id} returns image/png when content_type is text/plain", async () => {
    const response = await client.GET("/attachments/thumbnail/{attachment_id}", {
      params: { path: { attachment_id: customTypeAttachmentId } },
      parseAs: "blob",
    });
    assertStatus(200, response);
    assert.strictEqual(response.response.headers.get("content-type")?.split(";")[0], "image/png");
  });

  test("PATCH /attachments/{attachment_id}.json", async () => {
    const response = await client.PATCH(
      "/attachments/{attachment_id}.json",
      {
        params: {
          path: { attachment_id: attachmentId },
        },
        body: {
          attachment: {
            filename: "renamed.txt",
            description: "updated description",
            content_type: "text/markdown",
          },
        },
      }
    );
    assertStatus(204, response);

    const getResponse = await client.GET(
      "/attachments/{attachment_id}.json",
      {
        params: { path: { attachment_id: attachmentId } },
      }
    );
    assertStatus(200, getResponse);
    const attachment = getResponse.data!.attachment;
    assert.strictEqual(attachment.filename, "renamed.txt");
    assert.strictEqual(attachment.description, "updated description");
    assert.strictEqual(attachment.content_type, "text/markdown");
  });

  test("GET /attachments/{attachment_id}.json for a thumbnailable attachment", async () => {
    const response = await client.GET(
      "/attachments/{attachment_id}.json",
      {
        params: {
          path: { attachment_id: imageAttachmentId },
        },
      }
    );
    assertStatus(200, response);
    assert(
      response.data!.attachment.thumbnail_url,
      "Expected thumbnail_url for an image attachment"
    );
  });

  test("POST /uploads.json returns 406 for wrong content type", async () => {
    const response = await client.POST("/uploads.json", {
      params: {
        query: { filename: "wrong-content-type.txt" },
      },
      body: "file content",
      bodySerializer: (body) => body,
      headers: { "Content-Type": "text/plain" },
    });
    assertStatus(406, response);
  });

  test("POST /uploads.json returns 422 for invalid data", async () => {
    // Redmine rejects filenames longer than 255 characters.
    const response = await client.POST("/uploads.json", {
      params: {
        query: { filename: `${"a".repeat(300)}.txt` },
      },
      body: "file content",
      bodySerializer: (body) => body,
      headers: { "Content-Type": "application/octet-stream" },
    });
    assertStatus(422, response);
  });

  test("GET /attachments/{attachment_id}.json returns 404", async () => {
    const response = await client.GET(
      "/attachments/{attachment_id}.json",
      {
        params: { path: { attachment_id: 999999 } },
      }
    );
    assertStatus(404, response);
  });

  test("GET /attachments/download/{attachment_id}/{filename} returns 404", async () => {
    // This endpoint returns an HTML error page for a missing attachment.
    const response = await client.GET(
      "/attachments/download/{attachment_id}/{filename}",
      {
        params: {
          path: { attachment_id: 999999, filename: "missing.txt" },
        },
        parseAs: "blob",
      }
    );
    assertStatus(404, response);
  });

  test("GET /attachments/thumbnail/{attachment_id} returns an empty 404", async () => {
    for (const [attachment_id, Accept] of [[999999, "application/json"], [attachmentId, "*/*"]] as const) {
      const response = await client.GET("/attachments/thumbnail/{attachment_id}", {
        params: { path: { attachment_id } },
        headers: { Accept },
        parseAs: "blob",
      });
      assertStatus(404, response);
      assertEmptyErrorBody(response);
    }
  });

  test("PATCH /attachments/{attachment_id}.json returns 404", async () => {
    const response = await client.PATCH(
      "/attachments/{attachment_id}.json",
      {
        params: { path: { attachment_id: 999999 } },
        body: { attachment: { filename: "missing.txt" } },
      }
    );
    assertStatus(404, response);
  });

  test("PATCH /attachments/{attachment_id}.json returns 422 for invalid data", async () => {
    const response = await client.PATCH(
      "/attachments/{attachment_id}.json",
      {
        params: { path: { attachment_id: attachmentId } },
        body: { attachment: { filename: "" } },
      }
    );
    assertStatus(422, response);
  });

  test("DELETE /attachments/{attachment_id}.json returns 404", async () => {
    const response = await client.DELETE(
      "/attachments/{attachment_id}.json",
      {
        params: { path: { attachment_id: 999999 } },
      }
    );
    assertStatus(404, response);
  });

  test("PUT updates an attachment", async () => {
    const params = { path: { attachment_id: attachmentId } };
    const updated = await client.PUT("/attachments/{attachment_id}.json", {
      params,
      body: { attachment: { description: "Attachment via PUT" } },
    });
    assertStatus(204, updated);
    const current = await client.GET("/attachments/{attachment_id}.json", { params });
    assertStatus(200, current);
    assert.equal(current.data!.attachment.description, "Attachment via PUT");
  });


  test("DELETE /attachments/{attachment_id}.json", async () => {
    const response = await client.DELETE(
      "/attachments/{attachment_id}.json",
      {
        params: {
          path: { attachment_id: attachmentId },
        },
      }
    );
    assertStatus(204, response);
  });
  test("download and thumbnail ETags support conditional requests", async () => {
    const download = await client.GET("/attachments/download/{attachment_id}/{filename}", {
      params: { path: { attachment_id: imageAttachmentId, filename: "test.png" } },
      parseAs: "blob",
    });
    assertStatus(200, download);
    const downloadTag = download.response.headers.get("etag");
    assert(downloadTag);
    assertStatus(
      304,
      await client.GET("/attachments/download/{attachment_id}/{filename}", {
        params: { path: { attachment_id: imageAttachmentId, filename: "test.png" } },
        headers: { "If-None-Match": downloadTag },
        parseAs: "blob",
      })
    );
    const thumbnail = await client.GET("/attachments/thumbnail/{attachment_id}", {
      params: { path: { attachment_id: imageAttachmentId } },
      parseAs: "blob",
    });
    assertStatus(200, thumbnail);
    const thumbnailTag = thumbnail.response.headers.get("etag");
    assert(thumbnailTag);
    assertStatus(
      304,
      await client.GET("/attachments/thumbnail/{attachment_id}", {
        params: { path: { attachment_id: imageAttachmentId } },
        headers: { "If-None-Match": thumbnailTag },
        parseAs: "blob",
      })
    );
  });

  test("anonymous requests to private attachments return a sign-in redirect or an empty 401", async () => {
    const anonymous = createTestClient(undefined, { anonymous: true });
    const download = await anonymous.GET("/attachments/download/{attachment_id}/{filename}", {
      params: { path: { attachment_id: imageAttachmentId, filename: "test.png" } },
      headers: { Accept: "application/json" },
      parseAs: "blob",
    });
    assertStatus(302, download);
    assert(download.response.headers.get("location"));
    const thumbnail = await anonymous.GET("/attachments/thumbnail/{attachment_id}", {
      params: { path: { attachment_id: imageAttachmentId } },
      headers: { Accept: "*/*" },
      parseAs: "blob",
    });
    assertStatus(302, thumbnail);
    assert(thumbnail.response.headers.get("location"));

    const jsonThumbnail = await anonymous.GET("/attachments/thumbnail/{attachment_id}", {
      params: { path: { attachment_id: imageAttachmentId } },
      headers: { Accept: "application/json" },
      parseAs: "blob",
    });
    assertStatus(401, jsonThumbnail);
    assertEmptyErrorBody(jsonThumbnail);
  });

  test("attachment error representations depend on the route and Accept header", async () => {
    const userId = await createTestUser("attachment-outsider");
    try {
      const user = await client.GET("/users/{user_id}.json", {
        params: { path: { user_id: userId } },
      });
      assertStatus(200, user);
      const outsider = createTestClient(user.data!.user.login);
      const download = await outsider.GET("/attachments/download/{attachment_id}/{filename}", {
        params: { path: { attachment_id: imageAttachmentId, filename: "test.png" } },
        headers: { Accept: "application/json" },
        parseAs: "blob",
      });
      assertStatus(403, download);
      assert.match(download.response.headers.get("content-type") ?? "", /^text\/html/);
      for (const Accept of ["application/json", "*/*"]) {
        const thumbnail = await outsider.GET("/attachments/thumbnail/{attachment_id}", {
          params: { path: { attachment_id: imageAttachmentId } },
          headers: { Accept },
          parseAs: "blob",
        });
        assertStatus(403, thumbnail);
        if (Accept === "application/json") {
          assertEmptyErrorBody(thumbnail);
        } else {
          assert.match(thumbnail.response.headers.get("content-type") ?? "", /^text\/html/);
          assert(thumbnail.error);
        }
      }
      const missingThumbnail = await client.GET("/attachments/thumbnail/{attachment_id}", {
        params: { path: { attachment_id: 999999 } },
        headers: { Accept: "*/*" },
        parseAs: "blob",
      });
      assertStatus(404, missingThumbnail);
      assert.match(missingThumbnail.response.headers.get("content-type") ?? "", /^text\/html/);
      assert(missingThumbnail.error);
    } finally {
      assertStatus(
        204,
        await client.DELETE("/users/{user_id}.json", {
          params: { path: { user_id: userId } },
        })
      );
    }
  });

  test("the filename-free download route returns file bytes on success and empty error bodies", async () => {
    const params = { path: { attachment_id: imageAttachmentId } };
    const result = await client.GET("/attachments/download/{attachment_id}.json", {
      params,
      parseAs: "blob",
    });
    assertStatus(200, result);
    const etag = result.response.headers.get("etag");
    assert(etag);
    assertStatus(
      304,
      await client.GET("/attachments/download/{attachment_id}.json", {
        params,
        headers: { "If-None-Match": etag },
        parseAs: "blob",
      })
    );
    assertStatus(
      404,
      await client.GET("/attachments/download/{attachment_id}.json", {
        params: { path: { attachment_id: 999999 } },
        parseAs: "blob",
      })
    );
    const anonymous = createTestClient(undefined, { anonymous: true });
    assertStatus(
      401,
      await anonymous.GET("/attachments/download/{attachment_id}.json", {
        params,
        parseAs: "blob",
      })
    );
  });


});
