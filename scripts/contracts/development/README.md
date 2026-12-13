# Development-rule index

Rules and their enforcement are declared beside the relevant prose in the [English](../../../docs/en-us/development/working-agreements.md) and [Chinese](../../../docs/zh-cn/development/working-agreements.md) development documents. Edit those Markdown sources, then run `pnpm generate` and `pnpm check:dev-rules`.

Rules may be documentation-only. Automated and manual evidence fields are optional. Declared evidence is validated for consistency.

`sections.gen.json` is an ignored, generated index of rule definitions, document sections and rule links. `runners.json` registers the actual commands in required CI jobs. The rule gate validates that registered files and active named tests are selected by those commands.

## Markdown fields

Each definition uses a stable anchor immediately followed by a blockquote. Field names have an English `!` prefix in both languages. The surrounding explanation uses the document's language.

```markdown
<a id="rule-example-rule"></a>

> !rule-id `example-rule`
>
> Describe the behavior this rule requires.
>
> - !check [ci-tests](../../../scripts/ci/development/example.test.mjs)
>   - !case `rejects the documented violation`
```

- `!rule-id` takes one stable, inline-code ID. Define it once per language, in paired development documents. Titles and section positions are extracted automatically.
- `!check` takes a link whose label is a registered runner ID and whose target is the enforcing repository file. Use a relative Markdown link.
- `!case` is a child list item of its `!check` and takes an exact, inline-code active test name. Script checks omit cases.
- `!manual-reason` and `!manual-acceptance` are paragraphs explaining the genuinely manual part and the observable acceptance criterion. Both are required together; a rule can also have automated checks.
- `!evidence` is the Chinese definition's link to its English counterpart. Maintain technical check bindings and manual evidence once, in English. Keep the translated requirement in the surrounding Chinese prose.

A Chinese definition looks like this, beside its localized rule text.

```markdown
<a id="rule-example-rule"></a>

> !rule-id `example-rule`
>
> !evidence [检查与验收依据](../../en-us/development/example.md#rule-example-rule)
```

Other sections can use ordinary links to `#rule-<id>` anchors. The index extracts their locations and validates their targets. Explanatory headings and navigation sections are indexed automatically.

## Editing and review

Run `pnpm generate`, `pnpm check:dev-rules` and the relevant enforcing tests after changing a definition or binding. The checker reads the Markdown sources directly. Its errors identify the source file and line; `--sections` on the checker prints the extracted document index.

Review the changed requirement in both languages and inspect the behavior assertions and representative violation cases. Section digests only check that generated output matches its source. Rule semantics, assertion strength, native-window behavior and external acceptance require the corresponding review or execution evidence.
