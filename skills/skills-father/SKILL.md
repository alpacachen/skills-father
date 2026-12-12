---
name: skills-father
description: Inspect the user's Skills Father desktop library, organize local agent skills, compare duplicates, move skills between presets, and enable or disable whole presets on installed coding agents.
---

# Skills Father

Run `node scripts/skills-father.cjs` relative to this skill's directory. The desktop app must be open. Commands return JSON. Use `help` for arguments and `agents`, `list` and `presets` for exact IDs and current membership.

- For an inventory or duplicate audit, use `organize`. Each entry combines identical content. Distinguish separate copies from aliases using `copies` and `placements`. Compare variants with `compare <scan-token> <first-id> <second-id>`. Keep unclear versions separate.
- For repository imports, use `inspect <owner/repo>` or a public GitHub directory URL. Use result entry IDs and the returned scan token with `import`. Select one preset per batch. For local adoption, `--enable` also activates the entire preset on its original agents.
- To regroup skills, use `move <preset> <skill>...`. A skill belongs to one preset. All agents with that preset follow changes. Use `create` for a requested new preset, then reload `presets`.
- Use `enable <agent-id> <preset>` or `disable <agent-id> <preset>` for deployment. Review each step against current state before applying the next one.

Mutation commands return a preview. Inspect additions, removals, original paths and indirect readers. Apply an authorized plan with `apply <plan>`. Stop on collisions or an impact outside the user's request. If a plan expires or the input changes, inspect the current state before planning again.

Verify the result with `usage <skill>` and `presets`. A valid link proves deployment. Only a native catalog match confirms discovery. Neither proves invocation in a running conversation. Do not edit the library index, replace links by hand or read the sync credentials.
