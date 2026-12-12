# Public profile contents

The experimental `profiles.catalogue` and `profiles.read` methods require
`settings.read`, current plugin approval and runtime authorization. Detect support
with `api.describe`. They do not grant write or activation authority.

`profiles.catalogue({})` returns `{version:1,revision,activeId,items}`. Items retain
the native metadata order and 32-item limit. The opaque full-content revision is
separate from the historical metadata-only `profiles.observe` token: do not
interchange them. It detects body changes by old writers and same-content saves
by current writers. `activeId` records the last explicit native selection; it does
not imply equality with current preferences. Selection alone does not change the
content revision.

`profiles.read({id,revision,offset,limit})` returns
`{version:1,id,revision,offset,totalBytes,text,nextOffset}`. Offsets/limits count
UTF-8 bytes; `limit` is 4–65536 and the starting offset must be a character
boundary. Follow `nextOffset` until null, then parse the concatenated text as JSON.
The result has the 11 public `ProfileValues` groups defined by
`src-tauri/src/settings_profiles/content/values.schema.json`. It omits
private provider selections, host-owned `settingsNavigationDepth`, runtime metadata,
separate secret stores and native storage keys. Proxy usernames and configured update URLs are public preferences;
`settings.read` therefore permits reading those saved values.
The public profile v1 value schema is independent of experimental preferences.
Its `general.language` vocabulary is `system`, `zh-CN` and `en-US`. Reading a
native profile with another application locale returns
`profiles.content.invalidContent`. Saving such a public body fails validation.
Native profile controls support every registered application locale. Public
profile validation preserves the stored locale through an explicit rejection.
The generated `contracts/profiles/data/content/values.gen.ts` declaration owns
`ProfileValues` and is exported through the UI SDK contract.

Escaping may shorten a segment so its encoded response stays within 128 KiB.
Each body is limited to 16515072 bytes. Existing native collection and import-file
limits remain unchanged; a large native saved body is not narrowed to the import
limit. Invalid legacy content returns `profiles.content.invalidContent`, without
silent repair. Malformed requests/ranges, absent IDs and changed collections return
`profiles.content.invalidRequest`, `profiles.content.invalidRange`,
`profiles.notFound` and `profiles.conflict`. A conflict requires a fresh catalogue
and an explicit new read; never join segments from different revisions.

Up to four background workers retain capacity until settlement, including after
cancellation. Each page rechecks current grants before/after work. Projection
does not hold the database lock; immutable projections may be cached for 30 seconds,
four entries and 32 MiB. Cache hits still validate the current repository revision
and authorization. No session, filesystem or plugin runtime is started by a read.

The SDK automatically assembles and validates public values:

```js
import { createProfilesClient } from "./sdk/profiles/client.mjs";

const profiles = createProfilesClient(host);
const catalogue = await profiles.catalogue({ signal: viewLifetime.signal });
const item = catalogue.items[0];
if (item) {
  const values = await profiles.read(
    { id: item.id, revision: catalogue.revision },
    { signal: viewLifetime.signal, timeoutMs: 30000 },
  );
  showTheme(values.appearance.theme);
}
```

Use a transport that honors cancellation/deadlines. Current trusted-UI `api.call`
supports them when its third options argument is forwarded; custom or historical
transports need equivalent semantics. Distribute the referenced profile value schema,
profiles modules, runtime observation modules and declarations with the facade.
No Node globals or user Node runtime are required. Results are detached and deeply
frozen. Reads require an owner AbortSignal and a single total deadline (default
30 seconds, configurable 1–120000 ms), at most four unsettled operations per client
and 4096 pages. Cancellation suppresses late results; ignored transport cancellation
delays settlement and retains capacity. Errors stop without automatic retry.

Independent DTOs and the machine schema are mirrored to the SDK. CI validates
actual Rust-produced large Unicode/escaped content against the schema and SDK,
in addition to frozen metadata and stable-core consumers. These methods remain
experimental. [Staged writes and confirmed activation](profile-mutations.md) require
separate write permission; existing native controls and `profiles.observe` retain their contracts.

<a id="rule-profile-content"></a>

> !rule-id `profile-content`
>
> Emit and consume bounded public profile segments without breaking the SDK contract.
>
> - !check [profile-content](../../../../../scripts/ci/contracts/check-profile-content.mjs)
>
> - !check [rust-tests](../../../../../src-tauri/src/settings_profiles/content/tests.rs)
>   - !case `large_public_body_emits_actual_segmented_sdk_interoperability_fixture`
>
> - !check [ci-tests](../../../../../scripts/ci/contracts/profile-content.test.mjs)
>   - !case `public preference schema keeps host navigation depth outside profile values`
>
> - !check [rust-tests](../../../../../src-tauri/src/services/settings/preferences/tests.rs)
>   - !case `public_profile_v1_language_vocabulary_is_independent_of_experimental_preferences`
