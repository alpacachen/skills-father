# Competitive analysis

This comparison uses the installed Skills Manager CLI 1.44.0 help and the Vercel Skills 1.5.23 package documentation. Source links identify the projects. The comparison makes no claim about features available only in later releases.

| Product | Workflow observed | Gap worth addressing |
| --- | --- | --- |
| [Skills Manager](https://github.com/xingkongliang/skills-manager) | Registers project workspaces, previews and additively deploys presets, reports actual per-agent deployments, and retargets an installed skill to Git while preserving its identity. The CLI exposes JSON output. | Add a project scope and a deployment preview. Add a way to record or replace the upstream source of an adopted skill. |
| [Vercel Skills](https://github.com/vercel-labs/skills) | Installs to a project by default, supports global installs and non-interactive commands, and can use the user's existing Git, SSH or GitHub CLI authorization for private upstreams. | Add a project-level manifest and a reproducible apply command. Support an authenticated upstream separately from personal cloud backup. |
| Skills Father | Shows the detected agent's local and preset skills, keeps one canonical library, previews package contents and updates, and backs up the library and presets into the user's private repository. | Preserve this workflow while adding project scope. Improve cloud conflict visibility before offering merge or automated conflict resolution. |

## Implementation status

- **Deployment preview.** Changes to an enabled preset include a review of affected agent paths. The current model uses user-level agent directories. Project-scoped workspaces remain a separate design decision.
- **Upstream tracking.** Adopted skills can be connected to a GitHub source. Comparing and applying a version are separate operations.
- **History and conflicts.** The GitHub sync view supports per-file conflict resolution, export, recent events and a review before upload.
- **Automation.** The local desktop client supports inventory, duplicate comparison and expiring plans for mutations. See [CLI examples](workflows.md).
