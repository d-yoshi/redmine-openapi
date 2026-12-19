import { before, after, describe, test } from "node:test";
import assert from "node:assert/strict";

import { client, assertStatus, currentUserId, uploadFile } from "./helpers.js";

describe("News", () => {
  const projectIdentifier = `news-${Date.now()}`;
  let projectId: number;
  let newsId: number;

  before(async () => {
    const projectResponse = await client.POST("/projects.{format}", {
      params: { path: { format: "json" } },
      body: {
        project: {
          name: projectIdentifier,
          identifier: projectIdentifier,
          enabled_module_names: ["news"],
        },
      },
    });
    assertStatus(201, projectResponse);
    projectId = projectResponse.data!.project.id;
  });

  after(async () => {
    if (projectId) {
      const response = await client.DELETE("/projects/{project_id}.{format}", {
        params: { path: { format: "json", project_id: projectId } },
      });
      assertStatus(204, response);
    }
  });

  test("POST /projects/{project_id}/news.json returns 204 without a Location header", async () => {
    const upload = await uploadFile("news-attachment.txt", "file content");
    const response = await client.POST(
      "/projects/{project_id}/news.{format}",
      {
        params: {
          path: { format: "json", project_id: projectIdentifier },
        },
        body: {
          news: {
            title: "news-1",
            summary: "summary-1",
            description: "description-1",
            uploads: [
              {
                token: upload.token,
                filename: "news-attachment.txt",
                description: "attachment",
                content_type: "text/plain",
              },
            ],
          },
        },
      }
    );
    assertStatus(204, response);
    assert.equal(response.response.headers.get("location"), null);

    const listResponse = await client.GET(
      "/projects/{project_id}/news.{format}",
      {
        params: {
          path: { format: "json", project_id: projectIdentifier },
        },
      }
    );
    assertStatus(200, listResponse);
    const news = listResponse.data!.news[0];
    assert(news, "Expected the created news entry in the project's list");
    newsId = news.id;
  });

  test("GET /news/{news_id}.json with all includes", async () => {
    const response = await client.GET("/news/{news_id}.{format}", {
      params: {
        path: { format: "json", news_id: newsId },
        query: {
          include: ["attachments", "comments"],
        },
      },
    });
    assertStatus(200, response);
    assert.strictEqual(
      response.data!.news.attachments?.length,
      1,
      "Expected the uploaded attachment in include=attachments"
    );
    assert.deepStrictEqual(response.data!.news.comments, []);
  });

  test("GET /news/{news_id}.json with include=comments returns the seeded comment", async () => {
    const list = await client.GET("/projects/{project_id}/news.{format}", {
      params: {
        path: { format: "json", project_id: "news-comment-fixture" },
      },
    });
    assertStatus(200, list);
    const news = list.data!.news.find((item) => item.title === "News with a comment");
    assert(news, "Expected the news comment fixture");

    const response = await client.GET("/news/{news_id}.{format}", {
      params: {
        path: { format: "json", news_id: news.id },
        query: { include: ["comments"] },
      },
    });
    assertStatus(200, response);
    const comment = response.data!.news.comments?.find(
      (item) => item.content === "API comment fixture"
    );
    assert(comment, "Expected a populated news comment");
    assert.strictEqual(comment.author.id, await currentUserId());
  });

  test("PUT /news/{news_id}.json", async () => {
    const upload = await uploadFile("news-update-attachment.txt", "updated");
    const response = await client.PUT("/news/{news_id}.{format}", {
      params: {
        path: { format: "json", news_id: newsId },
      },
      body: {
        news: {
          title: "news-1-updated",
          summary: "summary-1-updated",
          description: "description-1-updated",
          uploads: [
            {
              token: upload.token,
              filename: "news-update-attachment.txt",
              description: "update attachment",
              content_type: "text/plain",
            },
          ],
        },
      },
    });
    assertStatus(204, response);

    const readback = await client.GET("/news/{news_id}.{format}", {
      params: {
        path: { format: "json", news_id: newsId },
        query: { include: ["attachments"] },
      },
    });
    assertStatus(200, readback);
    const news = readback.data!.news;
    assert.strictEqual(news.title, "news-1-updated");
    assert.strictEqual(news.summary, "summary-1-updated");
    assert.strictEqual(news.description, "description-1-updated");
    assert(news.attachments?.some((attachment) => attachment.filename === "news-update-attachment.txt"));
  });

  test("empty summaries are present in news lists and omitted from details", async () => {
    const title = "news-with-empty-summary";
    const create = await client.POST("/projects/{project_id}/news.{format}", {
      params: { path: { format: "json", project_id: projectId } },
      body: { news: { title, summary: "", description: "Empty summary fixture" } },
    });
    assertStatus(204, create);

    const projectList = await client.GET("/projects/{project_id}/news.{format}", {
      params: { path: { format: "json", project_id: projectId } },
    });
    assertStatus(200, projectList);
    const news = projectList.data!.news.find((item) => item.title === title);
    assert(news, "Expected the news with an empty summary in the project's list");
    assert.strictEqual(news.summary, "");

    const globalList = await client.GET("/news.{format}", {
      params: { path: { format: "json" }, query: { limit: 100 } },
    });
    assertStatus(200, globalList);
    const globalNews = globalList.data!.news.find((item) => item.id === news.id);
    assert(globalNews, "Expected the news with an empty summary in the global list");
    assert.strictEqual(globalNews.summary, "");

    const detail = await client.GET("/news/{news_id}.{format}", {
      params: { path: { format: "json", news_id: news.id } },
    });
    assertStatus(200, detail);
    assert(!Object.hasOwn(detail.data!.news, "summary"), "Expected a blank summary to be omitted");
  });

  test("GET /news.json with pagination", async () => {
    const response = await client.GET("/news.{format}", {
      params: {
        path: { format: "json" },
        query: { offset: 0, limit: 25 },
      },
    });
    assertStatus(200, response);
  });

  test("GET /projects/{project_id}/news.json with pagination", async () => {
    const response = await client.GET(
      "/projects/{project_id}/news.{format}",
      {
        params: {
          path: { format: "json", project_id: projectIdentifier },
          query: { offset: 0, limit: 25 },
        },
      }
    );
    assertStatus(200, response);
  });

  test("POST /projects/{project_id}/news.json returns 404 for nonexistent project", async () => {
    const response = await client.POST(
      "/projects/{project_id}/news.{format}",
      {
        params: { path: { format: "json", project_id: "nonexistent-project" } },
        body: { news: { title: "missing", description: "missing" } },
      }
    );
    assertStatus(404, response);
  });

  test("POST /projects/{project_id}/news.json returns 422 for invalid data", async () => {
    const response = await client.POST(
      "/projects/{project_id}/news.{format}",
      {
        params: { path: { format: "json", project_id: projectIdentifier } },
        body: { news: { title: "", description: "no title" } },
      }
    );
    assertStatus(422, response);
  });

  test("GET /projects/{project_id}/news.json returns 404 for nonexistent project", async () => {
    const response = await client.GET(
      "/projects/{project_id}/news.{format}",
      {
        params: { path: { format: "json", project_id: "nonexistent-project" } },
      }
    );
    assertStatus(404, response);
  });

  test("GET /news/{news_id}.json returns 404", async () => {
    const response = await client.GET("/news/{news_id}.{format}", {
      params: { path: { format: "json", news_id: 999999 } },
    });
    assertStatus(404, response);
  });

  test("PUT /news/{news_id}.json returns 404", async () => {
    const response = await client.PUT("/news/{news_id}.{format}", {
      params: { path: { format: "json", news_id: 999999 } },
      body: { news: { title: "missing" } },
    });
    assertStatus(404, response);
  });

  test("PUT /news/{news_id}.json returns 422 for invalid data", async () => {
    const response = await client.PUT("/news/{news_id}.{format}", {
      params: { path: { format: "json", news_id: newsId } },
      body: { news: { title: "" } },
    });
    assertStatus(422, response);
  });

  test("DELETE /news/{news_id}.json returns 404", async () => {
    const response = await client.DELETE("/news/{news_id}.{format}", {
      params: { path: { format: "json", news_id: 999999 } },
    });
    assertStatus(404, response);
  });

  test("cleared news summaries are null in lists and omitted from details", async () => {
    const update = await client.PUT("/news/{news_id}.{format}", {
      params: { path: { format: "json", news_id: newsId } },
      body: { news: { summary: null } },
    });
    assertStatus(204, update);
    const list = await client.GET("/news.{format}", {
      params: { path: { format: "json" }, query: { project_id: projectId } },
    });
    assertStatus(200, list);
    const item = list.data!.news.find((n) => n.id === newsId);
    assert(item);
    assert.equal(item.summary, null);
    const detail = await client.GET("/news/{news_id}.{format}", {
      params: { path: { format: "json", news_id: newsId } },
    });
    assertStatus(200, detail);
    assert(!Object.hasOwn(detail.data!.news, "summary"));
  });

  test("news project filtering returns 404 for an unknown project", async () => {
    assertStatus(
      404,
      await client.GET("/news.{format}", {
        params: { path: { format: "json" }, query: { project_id: 999999 } },
      })
    );
  });

  test("PATCH updates a news item", async () => {
    const params = { path: { format: "json" as const, news_id: newsId } };
    const updated = await client.PATCH("/news/{news_id}.{format}", {
      params,
      body: { news: { title: "News via PATCH" } },
    });
    assertStatus(204, updated);
    const current = await client.GET("/news/{news_id}.{format}", { params });
    assertStatus(200, current);
    assert.equal(current.data!.news.title, "News via PATCH");
  });

  test("DELETE /news/{news_id}.json", async () => {
    const response = await client.DELETE("/news/{news_id}.{format}", {
      params: {
        path: { format: "json", news_id: newsId },
      },
    });
    assertStatus(204, response);
  });
});
