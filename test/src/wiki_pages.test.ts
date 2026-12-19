import { before, after, describe, test } from "node:test";
import assert from "node:assert/strict";

import { client, assertStatus, createTestClient, createTestUser, fixtureRoleId, uploadFile } from "./helpers.js";

describe("Wiki Pages", () => {
  const projectIdentifier = `wiki-${Date.now()}`;
  let projectId: number;

  before(async () => {
    const projectResponse = await client.POST("/projects.{format}", {
      params: { path: { format: "json" } },
      body: {
        project: {
          name: projectIdentifier,
          identifier: projectIdentifier,
          enabled_module_names: ["wiki"],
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

  test("PUT /projects/{project_id}/wiki/{wiki_page_title}.json (create)", async () => {
    const upload = await uploadFile("wiki-attachment.txt", "file content");
    const response = await client.PUT(
      "/projects/{project_id}/wiki/{wiki_page_title}.{format}",
      {
        params: {
          path: {
            format: "json",
            project_id: projectIdentifier,
            wiki_page_title: "TestPage",
          },
          query: { include: ["attachments"] },
        },
        body: {
          wiki_page: {
            text: "Wiki page content from API",
            comments: "Initial creation",
            uploads: [
              {
                token: upload.token,
                filename: "wiki-attachment.txt",
                description: "attachment",
                content_type: "text/plain",
              },
            ],
          },
        },
      }
    );
    assertStatus(201, response);
    assert.strictEqual(response.data!.wiki_page.version, 1);
    assert.strictEqual(response.data!.wiki_page.text, "Wiki page content from API");
    assert.strictEqual(response.data!.wiki_page.comments, "Initial creation");
    assert(!Object.hasOwn(response.data!.wiki_page, "parent"));
    assert.deepEqual(response.data?.wiki_page.attachments?.map((file) => file.id), [upload.id]);
  });

  test("PUT /projects/{project_id}/wiki/{wiki_page_title}.json (create with parent)", async () => {
    const response = await client.PUT(
      "/projects/{project_id}/wiki/{wiki_page_title}.{format}",
      {
        params: {
          path: {
            format: "json",
            project_id: projectIdentifier,
            wiki_page_title: "ChildPage",
          },
        },
        body: {
          wiki_page: {
            text: "Child page content",
            comments: "Child page creation",
            parent_title: "TestPage",
          },
        },
      }
    );
    assertStatus(201, response);
    assert.deepStrictEqual(response.data!.wiki_page.parent, { title: "TestPage" });
  });

  test("PUT /projects/{project_id}/wiki/{wiki_page_title}.json (update)", async () => {
    const response = await client.PUT(
      "/projects/{project_id}/wiki/{wiki_page_title}.{format}",
      {
        params: {
          path: {
            format: "json",
            project_id: projectIdentifier,
            wiki_page_title: "TestPage",
          },
        },
        body: {
          wiki_page: {
            text: "Updated wiki page content",
            comments: "Updated via API",
          },
        },
      }
    );
    assertStatus(204, response);
  });

  test("GET /projects/{project_id}/wiki/{wiki_page_title}.json with include=attachments", async () => {
    const response = await client.GET(
      "/projects/{project_id}/wiki/{wiki_page_title}.{format}",
      {
        params: {
          path: {
            format: "json",
            project_id: projectIdentifier,
            wiki_page_title: "TestPage",
          },
          query: {
            include: ["attachments"],
          },
        },
      }
    );
    assertStatus(200, response);

    const wikiPage = response.data!.wiki_page;
    assert.strictEqual(wikiPage.version, 2);
    assert.strictEqual(wikiPage.text, "Updated wiki page content");
    assert.strictEqual(wikiPage.comments, "Updated via API");
    assert(wikiPage.attachments?.some((attachment) => attachment.filename === "wiki-attachment.txt"));
  });

  test("GET /projects/{project_id}/wiki/{wiki_page_title}/{version_id}.json", async () => {
    const response = await client.GET(
      "/projects/{project_id}/wiki/{wiki_page_title}/{version_id}.{format}",
      {
        params: {
          path: {
            format: "json",
            project_id: projectIdentifier,
            wiki_page_title: "TestPage",
            version_id: 1,
          },
          query: {
            include: ["attachments"],
          },
        },
      }
    );
    assertStatus(200, response);
    assert.strictEqual(response.data!.wiki_page.version, 1);
    assert.strictEqual(response.data!.wiki_page.text, "Wiki page content from API");
    assert.strictEqual(response.data!.wiki_page.comments, "Initial creation");
  });

  test("PUT /projects/{project_id}/wiki/{wiki_page_title}.json returns 409 on version conflict", async () => {
    const response = await client.PUT(
      "/projects/{project_id}/wiki/{wiki_page_title}.{format}",
      {
        params: {
          path: {
            format: "json",
            project_id: projectIdentifier,
            wiki_page_title: "TestPage",
          },
        },
        body: {
          wiki_page: {
            text: "Conflict attempt",
            version: 1,
          },
        },
      }
    );
    assertStatus(409, response);
  });

  test("deleted_attachment_ids requires the Wiki Delete attachments permission", async (t) => {
    const path = { format: "json", project_id: projectIdentifier, wiki_page_title: "TestPage" } as const;
    const readPage = async () => {
      const response = await client.GET("/projects/{project_id}/wiki/{wiki_page_title}.{format}", {
        params: { path, query: { include: ["attachments"] } },
      });
      assertStatus(200, response);
      assert(response.data);
      return response.data.wiki_page;
    };
    const attachment = (await readPage()).attachments?.[0];
    assert(attachment, "Expected the wiki page to have an attachment");

    const editorId = await createTestUser("wiki-editor");
    t.after(async () => {
      assertStatus(204, await client.DELETE("/users/{user_id}.{format}", {
        params: { path: { format: "json", user_id: editorId } },
      }));
    });
    const editor = await client.GET("/users/{user_id}.{format}", {
      params: { path: { format: "json", user_id: editorId } },
    });
    assertStatus(200, editor);
    assert(editor.data);
    assertStatus(201, await client.POST("/projects/{project_id}/memberships.{format}", {
      params: { path: { format: "json", project_id: projectId } },
      body: { membership: { user_id: editorId, role_ids: [await fixtureRoleId("API wiki editor")] } },
    }));

    const updatePage = (api: typeof client, text: string) =>
      api.PUT("/projects/{project_id}/wiki/{wiki_page_title}.{format}", {
        params: { path },
        body: {
          wiki_page: { text, deleted_attachment_ids: [attachment.id] },
        },
      });

    const editedText = "Wiki text updated without attachment deletion permission";
    assertStatus(204, await updatePage(createTestClient(editor.data.user.login), editedText));
    const retained = await readPage();
    assert.equal(retained.text, editedText);
    assert(
      retained.attachments?.some((file) => file.id === attachment.id),
      "Expected the attachment to remain after the editor's update"
    );

    assertStatus(204, await updatePage(client, "Updated wiki page content"));
    assert.deepEqual((await readPage()).attachments, [], "Expected the attachment to be deleted");
  });

  test("renaming without a redirect makes the old title return 404", async () => {
    const createResponse = await client.PUT(
      "/projects/{project_id}/wiki/{wiki_page_title}.{format}",
      {
        params: {
          path: {
            format: "json",
            project_id: projectIdentifier,
            wiki_page_title: "RenameSource",
          },
        },
        body: { wiki_page: { text: "Page to be renamed" } },
      }
    );
    assertStatus(201, createResponse);

    const renameResponse = await client.PUT(
      "/projects/{project_id}/wiki/{wiki_page_title}.{format}",
      {
        params: {
          path: {
            format: "json",
            project_id: projectIdentifier,
            wiki_page_title: "RenameSource",
          },
        },
        body: {
          wiki_page: {
            text: "Page to be renamed",
            title: "RenameTarget",
            redirect_existing_links: "0",
          },
        },
      }
    );
    assertStatus(204, renameResponse);

    const newTitleResponse = await client.GET(
      "/projects/{project_id}/wiki/{wiki_page_title}.{format}",
      {
        params: {
          path: {
            format: "json",
            project_id: projectIdentifier,
            wiki_page_title: "RenameTarget",
          },
        },
      }
    );
    assertStatus(200, newTitleResponse);
    assert.strictEqual(newTitleResponse.data!.wiki_page.title, "RenameTarget");

    const oldTitleResponse = await client.GET(
      "/projects/{project_id}/wiki/{wiki_page_title}.{format}",
      {
        params: {
          path: {
            format: "json",
            project_id: projectIdentifier,
            wiki_page_title: "RenameSource",
          },
        },
      }
    );
    assertStatus(404, oldTitleResponse);
  });

  test("old wiki titles return 302 for reads and DELETE without deleting the page", async () => {
    const path = {
      format: "json" as const,
      project_id: projectIdentifier,
      wiki_page_title: "RedirectSource",
    };
    const text = "Page retained behind an old-title redirect";
    const created = await client.PUT("/projects/{project_id}/wiki/{wiki_page_title}.{format}", {
      params: { path },
      body: { wiki_page: { text, is_start_page: true } },
    });
    assertStatus(201, created);
    const renamed = await client.PUT("/projects/{project_id}/wiki/{wiki_page_title}.{format}", {
      params: { path },
      body: {
        wiki_page: {
          text,
          title: "RedirectTarget",
          redirect_existing_links: "1",
          is_start_page: false,
        },
      },
    });
    assertStatus(204, renamed);

    const requests = [
      {
        request: () =>
          client.GET("/projects/{project_id}/wiki/{wiki_page_title}.{format}", {
            params: { path, query: { version: 1, include: ["attachments"] } },
          }),
        suffix: "",
      },
      {
        request: () =>
          client.GET("/projects/{project_id}/wiki/{wiki_page_title}/{version_id}.{format}", {
            params: { path: { ...path, version_id: 1 } },
          }),
        suffix: "/1",
      },
      {
        request: () =>
          client.GET("/projects/{project_id}/wiki.{format}", {
            params: { path: { format: "json", project_id: projectIdentifier }, query: { version: 1 } },
          }),
        suffix: "",
      },
      {
        request: () =>
          client.DELETE("/projects/{project_id}/wiki/{wiki_page_title}.{format}", {
            params: { path },
          }),
        suffix: "",
      },
    ];
    for (const { request, suffix } of requests) {
      const result = await request();
      assertStatus(302, result);
      const location = result.response.headers.get("location");
      assert(location, "Expected a Location header on the Wiki redirect");
      const target = new URL(location, result.response.url);
      assert.equal(
        target.pathname,
        `/projects/${projectIdentifier}/wiki/RedirectTarget${suffix}`
      );
      assert.equal(target.search, "");
    }
    const current = await client.GET("/projects/{project_id}/wiki/{wiki_page_title}.{format}", {
      params: { path: { ...path, wiki_page_title: "RedirectTarget" } },
    });
    assertStatus(200, current);
    assert.equal(current.data!.wiki_page.title, "RedirectTarget");
    assert.equal(current.data!.wiki_page.text, text);
  });

  test("GET redirects and PUT updates the page after a cross-project wiki move", async () => {
    const route = "/projects/{project_id}/wiki/{wiki_page_title}.{format}";
    const oldPath = { format: "json" as const, project_id: "wiki-move-source", wiki_page_title: "MovedPage" };
    const currentPath = { ...oldPath, project_id: "wiki-move-target" };

    const previous = await client.GET(route, { params: { path: oldPath } });
    assertStatus(302, previous);
    const location = previous.response.headers.get("location");
    assert(location, "Expected a Location header on the Wiki redirect");
    assert.equal(
      new URL(location, previous.response.url).pathname,
      `/projects/${currentPath.project_id}/wiki/${currentPath.wiki_page_title}`
    );

    const beforeUpdate = await client.GET(route, { params: { path: currentPath } });
    assertStatus(200, beforeUpdate);
    assert.equal(beforeUpdate.data!.wiki_page.text, "Original wiki content");

    const text = "Updated through the previous project URL";
    const updated = await client.PUT(route, {
      params: { path: oldPath },
      body: { wiki_page: { text } },
    });
    assertStatus(204, updated);

    const afterUpdate = await client.GET(route, { params: { path: currentPath } });
    assertStatus(200, afterUpdate);
    assert.equal(afterUpdate.data!.wiki_page.text, text);
  });

  test("PUT /projects/{project_id}/wiki/{wiki_page_title}.json (set start page)", async () => {
    const response = await client.PUT(
      "/projects/{project_id}/wiki/{wiki_page_title}.{format}",
      {
        params: {
          path: {
            format: "json",
            project_id: projectIdentifier,
            wiki_page_title: "TestPage",
          },
        },
        body: {
          wiki_page: { text: "Updated wiki page content", is_start_page: true },
        },
      }
    );
    assertStatus(204, response);
    const start = await client.GET("/projects/{project_id}/wiki.{format}", {
      params: {
        path: { format: "json", project_id: projectIdentifier },
        query: { include: ["attachments"] },
      },
    });
    assertStatus(200, start);
    assert.equal(start.data!.wiki_page.title, "TestPage");
    assert.equal(start.data!.wiki_page.text, "Updated wiki page content");
  });

  test("GET /projects/{project_id}/wiki/index.json", async () => {
    const response = await client.GET(
      "/projects/{project_id}/wiki/index.{format}",
      {
        params: {
          path: {
            format: "json",
            project_id: projectIdentifier,
          },
        },
      }
    );
    assertStatus(200, response);

    const pages = response.data!.wiki_pages;
    assert(pages.length > 0, "Expected the created wiki pages to be listed");
    const child = pages.find((page) => page.title === "ChildPage");
    assert(child, "Expected the created child page in the wiki index");
    assert.deepStrictEqual(child.parent, { title: "TestPage" });
  });

  test("GET /projects/{project_id}/wiki/index.json returns 404 for nonexistent project", async () => {
    const response = await client.GET(
      "/projects/{project_id}/wiki/index.{format}",
      {
        params: { path: { format: "json", project_id: "nonexistent-project" } },
      }
    );
    assertStatus(404, response);
  });

  test("GET /projects/{project_id}/wiki/{wiki_page_title}.json returns 404 for nonexistent page", async () => {
    const response = await client.GET(
      "/projects/{project_id}/wiki/{wiki_page_title}.{format}",
      {
        params: {
          path: {
            format: "json",
            project_id: projectIdentifier,
            wiki_page_title: "NoSuchPage",
          },
        },
      }
    );
    assertStatus(404, response);
  });

  test("GET /projects/{project_id}/wiki/{wiki_page_title}/{version_id}.json returns 404 for nonexistent version", async () => {
    const response = await client.GET(
      "/projects/{project_id}/wiki/{wiki_page_title}/{version_id}.{format}",
      {
        params: {
          path: {
            format: "json",
            project_id: projectIdentifier,
            wiki_page_title: "TestPage",
            version_id: 999,
          },
        },
      }
    );
    assertStatus(404, response);
  });

  test("PUT /projects/{project_id}/wiki/{wiki_page_title}.json returns 404 for nonexistent project", async () => {
    const response = await client.PUT(
      "/projects/{project_id}/wiki/{wiki_page_title}.{format}",
      {
        params: {
          path: {
            format: "json",
            project_id: "nonexistent-project",
            wiki_page_title: "TestPage",
          },
        },
        body: { wiki_page: { text: "missing" } },
      }
    );
    assertStatus(404, response);
  });

  test("PUT /projects/{project_id}/wiki/{wiki_page_title}.json returns 422 for invalid data", async () => {
    const response = await client.PUT(
      "/projects/{project_id}/wiki/{wiki_page_title}.{format}",
      {
        params: {
          path: {
            format: "json",
            project_id: projectIdentifier,
            wiki_page_title: "InvalidPage",
          },
        },
        body: {
          wiki_page: { text: "content", parent_title: "NoSuchParent" },
        },
      }
    );
    assertStatus(422, response);
  });

  test("DELETE /projects/{project_id}/wiki/{wiki_page_title}.json returns 404 for nonexistent page", async () => {
    const response = await client.DELETE(
      "/projects/{project_id}/wiki/{wiki_page_title}.{format}",
      {
        params: {
          path: {
            format: "json",
            project_id: projectIdentifier,
            wiki_page_title: "NoSuchPage",
          },
        },
      }
    );
    assertStatus(404, response);
  });

  test("the start-page route returns 404 for an unknown project", async () => {
    assertStatus(
      404,
      await client.GET("/projects/{project_id}/wiki.{format}", {
        params: { path: { format: "json", project_id: "missing-project" } },
      })
    );
  });

  test("the version query selects historical content", async () => {
    const result = await client.GET("/projects/{project_id}/wiki/{wiki_page_title}.{format}", {
      params: {
        path: { format: "json", project_id: projectIdentifier, wiki_page_title: "TestPage" },
        query: { version: 1 },
      },
    });
    assertStatus(200, result);
    assert.equal(result.data!.wiki_page.version, 1);
    const start = await client.GET("/projects/{project_id}/wiki.{format}", {
      params: { path: { format: "json", project_id: projectIdentifier }, query: { version: 1 } },
    });
    assertStatus(200, start);
    assert.equal(start.data!.wiki_page.version, 1);
  });

  test("unchanged wiki text does not conflict with a stale content version", async () => {
    const current = await client.GET("/projects/{project_id}/wiki/{wiki_page_title}.{format}", {
      params: {
        path: { format: "json", project_id: projectIdentifier, wiki_page_title: "TestPage" },
      },
    });
    assertStatus(200, current);
    const result = await client.PUT("/projects/{project_id}/wiki/{wiki_page_title}.{format}", {
      params: {
        path: { format: "json", project_id: projectIdentifier, wiki_page_title: "TestPage" },
      },
      body: { wiki_page: { text: current.data!.wiki_page.text, version: 0 } },
    });
    assertStatus(204, result);
  });

  test("wiki updates preserve the parent on omission and remove it with an empty parent_title", async () => {
    const params = { path: { format: "json" as const, project_id: projectIdentifier, wiki_page_title: "ChildPage" } };
    for (const [parentTitle, expectedParent] of [[undefined, { title: "TestPage" }], ["", undefined]] as const) {
      const response = await client.PUT("/projects/{project_id}/wiki/{wiki_page_title}.{format}", {
        params,
        body: { wiki_page: { text: "Child page content", parent_title: parentTitle } },
      });
      assertStatus(204, response);
      const page = await client.GET("/projects/{project_id}/wiki/{wiki_page_title}.{format}", { params });
      assertStatus(200, page);
      assert.deepEqual(page.data!.wiki_page.parent, expectedParent);
    }
  });

  test("DELETE /projects/{project_id}/wiki/{wiki_page_title}.json", async () => {
    const response = await client.DELETE(
      "/projects/{project_id}/wiki/{wiki_page_title}.{format}",
      {
        params: {
          path: {
            format: "json",
            project_id: projectIdentifier,
            wiki_page_title: "ChildPage",
          },
        },
      }
    );
    assertStatus(204, response);
  });
  test("PATCH creates and updates wiki content", async () => {
    const params = {
      path: {
        format: "json" as const,
        project_id: projectIdentifier,
        wiki_page_title: "PatchPage",
      },
    };
    const created = await client.PATCH("/projects/{project_id}/wiki/{wiki_page_title}.{format}", {
      params: { ...params, query: { include: ["attachments"] } },
      body: {
        wiki_page: {
          text: "Content created via PATCH",
          uploads: [{ token: "missing" }],
        },
      },
    });
    assertStatus(201, created);
    assert.equal(created.data!.wiki_page.text, "Content created via PATCH");
    assert.deepEqual(created.data?.wiki_page.attachments, []);
    const location = created.response.headers.get("location");
    assert(location);
    assert(new URL(location, created.response.url).pathname.endsWith(`/projects/${projectIdentifier}/wiki/PatchPage`));
    const updated = await client.PATCH("/projects/{project_id}/wiki/{wiki_page_title}.{format}", {
      params,
      body: { wiki_page: { text: "Content updated via PATCH" } },
    });
    assertStatus(204, updated);
    const current = await client.GET("/projects/{project_id}/wiki/{wiki_page_title}.{format}", {
      params,
    });
    assertStatus(200, current);
    assert.equal(current.data!.wiki_page.text, "Content updated via PATCH");
  });

});
