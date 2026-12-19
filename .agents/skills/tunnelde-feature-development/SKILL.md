---
name: tunnelde-feature-development
description: Implement new Tunnelde product behavior across its owning UI, native, plugin, or automation boundary, with contract-aligned tests and acceptance evidence.
---

# Develop a feature

Use this workflow when the requested outcome adds product behavior or a capability.

1. Inspect the working tree and identify the observable outcome, existing behavior, affected
   users, and any persisted or public contracts.
2. Read the [development conventions](../../../docs/en-us/development/working-agreements.md),
   [owning contracts](../tunnelde-development/references/contracts.md), and relevant domain
   documents before choosing the implementation boundary.
3. Trace the normal entry point to the service, state, and resource owner. Account for lifecycle,
   permissions, compatibility consumers, failure recovery, and supported locales.
4. Implement at the responsible boundary. Reuse shared types, controls, services, and validation.
   Update affected translations and the UI surface catalog when the interface changes.
5. Add tests at the owning layer for the requested behavior, representative invalid input, and
   relevant lifecycle or compatibility transitions.
6. Run focused tests, then the checks and acceptance steps selected from
   [verification guidance](../tunnelde-development/references/verification.md). Use `pnpm check`
   and applicable Rust or release tests as required by the repository.
7. Review the final diff against the request and report completed behavior, actual check results,
   and any acceptance that remains unavailable.
