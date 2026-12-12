# Consultant harness

The preloaded consulting workspace (clients, MEDDPICC, proposals) lives in [`packages/consultant-harness`](packages/consultant-harness). Quickstart, command reference, and upstream sync notes are in [`packages/consultant-harness/README.md`](packages/consultant-harness/README.md).

Pi loads the harness as `builtin:consultant` with no `-e` flag. The only core registration is `packages/coding-agent/src/extensions/index.ts`.
