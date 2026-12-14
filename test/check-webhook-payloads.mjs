import assert from "node:assert/strict";
import fs from "node:fs";
import { load } from "js-yaml";
import { createSchemaValidator } from "./src/response-validator.ts";

const { webhooks, components } = load(fs.readFileSync(process.argv[2], "utf8"));
const { events, payloads } = JSON.parse(fs.readFileSync(0, "utf8"));
const pointer = "#/webhooks/eventDelivery/post/requestBody/content/application~1json/schema";
const validate = createSchemaValidator({ webhooks, components });
const { mapping } = components.schemas.webhook_event.discriminator;
const restOnlyFields = {
  issue: {
    spent_hours: 0,
    total_spent_hours: 0,
    changesets: [],
    children: [],
    attachments: [],
    relations: [],
    journals: [],
    watchers: [],
    allowed_statuses: [],
  },
  news: { attachments: [], comments: [] },
  version: { estimated_hours: 0, spent_hours: 0 },
  wiki_page: { attachments: [] },
};

const registeredEvents = [...events].sort();
assert.deepEqual(Object.keys(mapping).sort(), registeredEvents);
assert.deepEqual([...new Set(payloads.map(({ type }) => type))].sort(), registeredEvents);
for (const payload of payloads) {
  assert.doesNotThrow(() => validate(pointer, payload), payload.type);
  assert.doesNotThrow(() => validate(mapping[payload.type], payload), payload.type);

  const [resource] = payload.type.split(".");
  for (const [field, value] of Object.entries(restOnlyFields[resource] ?? {})) {
    const data = { ...payload.data, [resource]: { ...payload.data[resource], [field]: value } };
    assert.throws(() => validate(pointer, { ...payload, data }), `${payload.type} must omit ${resource}.${field}`);
  }
}

const issueUpdates = payloads.filter(({ type }) => type === "issue.updated");
assert(issueUpdates.some(({ data }) => data.journal));
assert(issueUpdates.some(({ data }) => !data.journal));
assert.throws(() => validate(pointer, { ...issueUpdates[0], type: "news.updated" }));

console.log(`Webhook payloads match the schema for ${events.length} event types.`);
