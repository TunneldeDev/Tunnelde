import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import yaml from "js-yaml";
import { buildDispatchPayload, notifyWebsite, websiteRepository } from "../notify-website.mjs";

const sourceRepository = "TunneldeDev/Tunnelde";
const sourceSha = "a".repeat(40);
const tag = "v2.16.0-beta.2";

test("builds an exact desktop release dispatch contract", () => {
  assert.deepEqual(buildDispatchPayload({ sourceRepository, sourceSha, tag }), {
    event_type: "desktop-release",
    client_payload: { source_repo: sourceRepository, source_sha: sourceSha, tag },
  });
});

test("skips the optional notification without a token and leaves the schedule fallback", async () => {
  let calls = 0;
  const result = await notifyWebsite({
    sourceRepository,
    sourceSha,
    tag,
    request: () => {
      calls++;
      throw new Error("must not request without a token");
    },
  });
  assert.deepEqual(result, { sent: false, reason: "missing-token" });
  assert.equal(calls, 0);
});

test("posts the dispatch to the website repository", async () => {
  const requests = [];
  const result = await notifyWebsite({
    token: "test-token",
    sourceRepository,
    sourceSha,
    tag,
    request: async (url, init) => {
      requests.push({ url, init });
      return { ok: true, status: 204, text: async () => "" };
    },
  });
  assert.equal(result.sent, true);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, `https://api.github.com/repos/${websiteRepository}/dispatches`);
  assert.equal(requests[0].init.headers.Authorization, "Bearer test-token");
  assert.deepEqual(
    JSON.parse(requests[0].init.body),
    buildDispatchPayload({ sourceRepository, sourceSha, tag }),
  );
});

test("does not retry a permanent repository permission failure", async () => {
  let calls = 0;
  await assert.rejects(
    notifyWebsite({
      token: "test-token",
      sourceRepository,
      sourceSha,
      tag,
      request: async () => {
        calls++;
        return { ok: false, status: 403, text: async () => "forbidden" };
      },
      wait: async () => {
        throw new Error("must not wait after a permanent failure");
      },
    }),
    /HTTP 403: forbidden/,
  );
  assert.equal(calls, 1);
});

test("release workflow sends the notification after the public release is verified", () => {
  const workflow = yaml.load(
    readFileSync(new URL("../../../.github/workflows/release.yml", import.meta.url), "utf8"),
  );
  assert.equal(workflow.on.workflow_call.secrets.WEBSITE_DISPATCH_TOKEN.required, false);
  const updater = workflow.jobs.updater;
  assert.equal(updater.outputs.source_sha, "${{ steps.source.outputs.sha }}");
  assert(updater.steps.some((step) => step.id === "source"));
  const publish = updater.steps.findIndex((step) =>
    step.with?.script?.includes("await publishRelease("),
  );
  const notify = workflow.jobs["notify-web"];
  assert(publish >= 0);
  assert(notify);
  assert.deepEqual(notify.needs, ["prepare", "updater"]);
  assert.equal(notify["continue-on-error"], true);
  const send = notify.steps.find((step) => step.name === "Send release notification");
  assert.equal(send.env.SOURCE_SHA, "${{ needs.updater.outputs.source_sha }}");
  assert.match(send.run, /notify-website\.mjs/);
  assert.match(send.env.WEBSITE_DISPATCH_TOKEN, /secrets\.WEBSITE_DISPATCH_TOKEN/);
});
