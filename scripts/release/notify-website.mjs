import { appendFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

export const websiteRepository = "TunneldeDev/Tunnelde-web";
const dispatchUrl = `https://api.github.com/repos/${websiteRepository}/dispatches`;
const tagPattern = /^v\d+\.\d+\.\d+(?:-beta\.[1-9])?$/;
const shaPattern = /^[0-9a-f]{40}$/;

export function buildDispatchPayload({ sourceRepository, sourceSha, tag }) {
  if (!sourceRepository) throw new Error("SOURCE_REPOSITORY is required");
  if (!shaPattern.test(sourceSha ?? ""))
    throw new Error("SOURCE_SHA must be a 40-character lowercase commit SHA");
  if (!tagPattern.test(tag ?? ""))
    throw new Error("RELEASE_TAG must be a stable or beta release tag");
  return {
    event_type: "desktop-release",
    client_payload: {
      source_repo: sourceRepository,
      source_sha: sourceSha,
      tag,
    },
  };
}

async function writeSummary(message) {
  if (process.env.GITHUB_STEP_SUMMARY)
    await appendFile(process.env.GITHUB_STEP_SUMMARY, `${message}\n`);
}

export async function notifyWebsite({
  token,
  sourceRepository,
  sourceSha,
  tag,
  request = globalThis.fetch,
  wait = delay,
  maxAttempts = 3,
} = {}) {
  if (!token) {
    const message =
      "Website dispatch token is not configured. The website schedule remains the release sync fallback.";
    console.warn(`::warning::${message}`);
    await writeSummary(`### Website release notification\n\n${message}`);
    return { sent: false, reason: "missing-token" };
  }

  const payload = buildDispatchPayload({ sourceRepository, sourceSha, tag });
  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await request(dispatchUrl, {
        method: "POST",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "X-GitHub-Api-Version": "2022-11-28",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        signal: globalThis.AbortSignal.timeout(30000),
      });
      if (response.ok) {
        await writeSummary(
          `### Website release notification\n\nDispatched \`${tag}\` to \`${websiteRepository}\`.`,
        );
        return { sent: true, attempts: attempt, payload };
      }
      const details = await response.text();
      lastError = new Error(
        `GitHub repository dispatch failed with HTTP ${response.status}: ${details}`,
      );
      if (response.status < 500 && response.status !== 429) {
        lastError.retryable = false;
        throw lastError;
      }
    } catch (error) {
      lastError = error;
      if (error.retryable === false || attempt === maxAttempts) break;
    }
    await wait(attempt * 1000);
  }
  await writeSummary(
    `### Website release notification\n\nDispatch failed after ${maxAttempts} attempt(s). The website schedule remains the fallback.`,
  );
  throw lastError;
}

if (import.meta.main) {
  await notifyWebsite({
    token: process.env.WEBSITE_DISPATCH_TOKEN,
    sourceRepository: process.env.SOURCE_REPOSITORY,
    sourceSha: process.env.SOURCE_SHA,
    tag: process.env.RELEASE_TAG,
  });
}
