---
name: tunnelde-bug-fix
description: Diagnose and fix incorrect existing Tunnelde behavior with a reproduced cause, a focused regression test, and verification at the owning boundary.
---

# Fix a defect

Use this workflow when existing behavior violates its contract or fails for a supported use.

1. Inspect the working tree and reproduce the reported behavior. Record the input, state, and
   observable failure, then distinguish it from unrelated baseline failures.
2. Trace the failing path through its normal caller to the state or resource owner. Read the
   [owning contract](../tunnelde-development/references/contracts.md) and relevant product docs.
3. Identify the root cause and the smallest responsible boundary. Check nearby lifecycle,
   concurrency, security, compatibility, and recovery behavior that shares the same cause.
4. Add or strengthen a regression test that fails for the broken behavior and passes for the
   supported behavior. Exercise a representative invalid or edge input when relevant.
5. Apply a narrow fix without bundling unrelated cleanup or new product behavior. Update the
   contract and translations if the investigation shows that documented behavior must change.
6. Run the regression test, related tests, and delivery checks selected from
   [verification guidance](../tunnelde-development/references/verification.md), including
   `pnpm check` and applicable Rust or release tests.
7. Compare the final diff with the original failure and report the cause, fix, checks run, and
   any remaining limits.
