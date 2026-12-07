import assert from "node:assert/strict";
import fs from "node:fs";
import { load } from "js-yaml";
import { createSchemaValidator } from "./src/response-validator.ts";

const { webhooks, components } = load(fs.readFileSync(process.argv[2], "utf8"));
const { events, payloads } = JSON.parse(fs.readFileSync(0, "utf8"));
const pointer = "#/webhooks/eventDelivery/post/requestBody/content/application~1json/schema";
const validate = createSchemaValidator({ webhooks, components });
const { mapping } = components.schemas.webhook_event.discriminator;

const registeredEvents = [...events].sort();
assert.deepEqual(Object.keys(mapping).sort(), registeredEvents);
assert.deepEqual([...new Set(payloads.map(({ type }) => type))].sort(), registeredEvents);
for (const payload of payloads) {
  assert.doesNotThrow(() => validate(pointer, payload), payload.type);
  assert.doesNotThrow(() => validate(mapping[payload.type], payload), payload.type);
}

const issueUpdates = payloads.filter(({ type }) => type === "issue.updated");
assert(issueUpdates.some(({ data }) => data.journal));
assert(issueUpdates.some(({ data }) => !data.journal));
assert.throws(() => validate(pointer, { ...issueUpdates[0], type: "news.updated" }));

console.log(`Webhook payloads match the schema for ${events.length} event types.`);
