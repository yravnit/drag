<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

<!-- BEGIN:project-handoff -->
# Read HANDOFF.md Before Writing Any Code

`HANDOFF.md` in this repo root is the **single source of truth** for this project.
It contains: what has been built, what is planned, database schema, environment variables,
technical constraints, anti-patterns, and ordered next steps.

**Every agent MUST read `HANDOFF.md` at the start of every session.**
<!-- END:project-handoff -->

<!-- BEGIN:update-handoff-rule -->
# Update HANDOFF.md After Every Code Write

Every agent MUST edit and update `HANDOFF.md` in the project root after writing or modifying any code. Keep the documentation in sync with all implemented features, APIs, configurations, and status changes.
<!-- END:update-handoff-rule -->

<!-- BEGIN:verify-rule -->
# Verify After Every Code Write

Every agent MUST run `npm run lint`, `npm run lint:ox`, `tsc --noEmit`, and `npm run build` after writing or modifying any code, and they MUST all pass before reporting done. These are CI-gated; do not skip or defer.
<!-- END:verify-rule -->

<!-- BEGIN:ui-sdk -->
# ui-sdk

This project uses `@ui-sdk/react` and `@ui-sdk/core`.

Before using ui-sdk, follow the `ui-sdk` skill if it's installed (`.agents/skills/ui-sdk/`), and read `node_modules/@ui-sdk/react/docs/llms.txt`.

To build a new component, also search `node_modules/@ui-sdk/react/docs/core.md` by heading, and read `rendering.md` next to it.
<!-- END:ui-sdk -->

