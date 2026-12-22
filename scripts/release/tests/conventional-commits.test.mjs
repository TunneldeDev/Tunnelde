import assert from "node:assert/strict";
import { test } from "node:test";
import { nextVersion } from "../planning/promotion.mjs";
import { renderRelease, summarizeChanges } from "../metadata/notes.mjs";

const commits = (...messages) =>
  messages.map((message, index) => ({
    sha: (index + 1).toString(16).padStart(40, "0"),
    commit: { message },
  }));

const dependencyUpdate = (number) => `fix(deps): update tauri dependencies (#${number})

This PR contains the following updates.

<details>
<summary>Release Notes</summary>

### tauri-apps/tauri

<blockquote>

refactor!: use closures instead of message passing (<a href="https://github.com/tauri-apps/tauri/commit/1234567">1234567</a>)

BREAKING CHANGE: upstream message passing was removed

</blockquote>
</details>

Co-authored-by: Renovate Bot <29139614+renovate[bot]@users.noreply.github.com>`;

test("quoted Tauri changelogs preserve the minor release selected by product features", () => {
  const changes = commits(
    "feat(rdp): reconnect established desktops after transport loss",
    dependencyUpdate(816),
    dependencyUpdate(823),
  );
  assert.equal(nextVersion("2.13.0", changes), "2.14.0");
  assert.equal(nextVersion("2.13.0", changes.slice(1)), "2.13.1");
  assert.deepEqual(
    summarizeChanges(changes).map((entry) => entry.category),
    ["feat", "fix"],
  );
  const release = renderRelease({
    version: "2.14.0",
    previousVersion: "2.13.0",
    date: "2026-12-22",
    repository: "TunneldeDev/Tunnelde",
    commits: changes,
  });
  assert.doesNotMatch(release.notes, /Breaking changes/);
  assert.match(release.notes, /Fix/);
});

test("body subjects and Markdown examples cannot declare breaking changes", () => {
  const bodies = [
    'Upstream changes\n\nrefactor!: use closures instead of message passing (<a href="url">commit</a>)',
    "Upstream changes\n\nfeat(api)!: remove upstream API",
    "The upstream release explains this marker\nBREAKING CHANGE: remove upstream API",
    "```text\n\nBREAKING CHANGE: remove upstream API\n```",
    "~~~text\n\nBREAKING-CHANGE: remove upstream API\n~~~~",
    "```text\nBREAKING CHANGE: remove upstream API",
    "    BREAKING CHANGE: indented code example",
    "> BREAKING CHANGE: quoted example",
    "> Upstream changes\nBREAKING CHANGE: lazy quote continuation",
    "- BREAKING CHANGE: list example",
    "- Upstream changes\nBREAKING CHANGE: lazy list continuation",
    "`BREAKING CHANGE: inline example`",
    "**BREAKING CHANGE:** emphasized example",
    "### BREAKING CHANGE: heading example",
    "<!--\n\nBREAKING CHANGE: hidden example\n\n-->",
    "<details>\n\nBREAKING CHANGE: HTML example\n\n</details>",
    "<pre>\n\nBREAKING CHANGE: HTML code example\n\n</pre>",
    "<details>\n\nBREAKING CHANGE: unclosed HTML example",
    "Refs: #123\n\n```text\nBREAKING CHANGE: example in a trailer description\n```",
    "BREAKING CHANGE:",
    "BREAKING-CHANGE:   ",
  ];
  for (const body of bodies) {
    const changes = commits(`fix(deps): update parser\n\n${body}`);
    assert.equal(nextVersion("2.13.0", changes), "2.13.1", body);
    assert.equal(summarizeChanges(changes)[0].category, "fix", body);
  }
  const unseparated = commits("fix: update parser\nBREAKING CHANGE: body text");
  assert.equal(nextVersion("2.13.0", unseparated), "2.13.1");
  assert.equal(summarizeChanges(unseparated)[0].category, "fix");
});

test("only a trailing trailer section can declare a breaking change", () => {
  const messages = [
    "fix: update parser\n\nBREAKING CHANGE: example declaration\n\nHere is the rest of this body.",
    "fix: replace parser\n\nRefs: #42\n\nThe upstream release says\nBREAKING CHANGE: example",
    "fix: update parser\n\nBREAKING CHANGE: example declaration\n\nHere is the rest of this body.\n\nRefs: #42",
    "fix: update parser\n\nBREAKING CHANGE: example declaration\n\n> This is a quoted body block.",
    "fix: update parser\n\nBREAKING CHANGE: example declaration\n\n```text\nAn example body block\n```",
    "fix: update parser\n\nBREAKING CHANGE: example declaration\n\n<details>\n\nAn imported changelog\n\n</details>\n\nRefs: #42",
  ];
  for (const message of messages) {
    const changes = commits(message);
    assert.equal(nextVersion("2.13.0", changes), "2.13.1", message);
    assert.equal(summarizeChanges(changes)[0].category, "fix", message);
  }
});

test("real breaking subjects and mixed multiline footers agree in versions and changelogs", () => {
  const messages = [
    "refactor(api)!: replace sessions (#42)",
    "fix: replace sessions\n\nBREAKING CHANGE: remove the legacy API",
    "fix: replace sessions\n\nBREAKING-CHANGE: remove the legacy API",
    "test: remove fixture API\n\nDescribe the migration.\n\nReviewed-by: Maintainer <maintainer@example.com>\nBREAKING CHANGE: remove the legacy API\nUse the session API instead.\n  Existing callers must migrate.\nRefs #42\nCo-authored-by: Contributor <contributor@example.com>",
    "fix: replace sessions\n\nRefs: #42\n\nBREAKING-CHANGE:\n  Remove the legacy API.\n  Use the session API instead.\n\nSigned-off-by: Maintainer <maintainer@example.com>\n",
    "fix: replace sessions\n\nBREAKING CHANGE:\n\n  Remove the legacy API.\n  Use the session API instead.\n\nRefs #42",
    "fix: replace sessions\n\n<details>\n\nBREAKING CHANGE: upstream example\n\n</details>\n\nBREAKING CHANGE: remove our legacy API",
    "fix: replace sessions\n\nAn unmatched ` in the explanation.\n\nBREAKING CHANGE: remove our legacy API",
  ];
  for (const message of messages) {
    for (const text of [message, message.replace(/\n/g, "\r\n")]) {
      const changes = commits("feat: add a feature", text, "fix: restore paste");
      assert.equal(nextVersion("2.13.0", changes), "3.0.0", text);
      assert.equal(nextVersion("0.26.1", changes), "0.27.0", text);
      assert.equal(summarizeChanges(changes)[1].category, "breaking", text);
      const release = renderRelease({
        version: "3.0.0",
        previousVersion: "2.13.0",
        date: "2026-12-22",
        repository: "TunneldeDev/Tunnelde",
        commits: changes,
      });
      assert.match(release.notes, /Breaking changes/);
    }
  }
});

test("ordinary features keep their minor bump and subject metadata", () => {
  const changes = commits("fix: restore paste", "feat(terminal): add split views (#10)");
  assert.equal(nextVersion("2.13.0", changes), "2.14.0");
  assert.equal(nextVersion("0.26.1", changes), "0.27.0");
  const entry = summarizeChanges(changes)[1];
  assert.equal(entry.category, "feat");
  assert.equal(entry.scope, "terminal");
  assert.equal(entry.title, "add split views");
});
