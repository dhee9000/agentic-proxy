# web/panel (vendored Management Center)

This directory is a `git subtree` of
https://github.com/router-for-me/Cli-Proxy-API-Management-Center (squashed).
agentic-proxy changes live alongside upstream code; keep them in
`src/features/quota/pooled/`, `src/services/api/agenticQuota.ts`, and small
hooks in the pages so upstream pulls stay cheap.

Pull upstream panel updates:

```bash
git subtree pull --prefix web/panel https://github.com/router-for-me/Cli-Proxy-API-Management-Center.git main --squash
```

Build the embedded asset (from repo root): `make panel`. Dev loop:
`cd web/panel && bun run dev`, then log in with the proxy URL
(`http://127.0.0.1:8317`) and management key; the panel talks to the backend
directly, so no Vite proxy config is required.
