# Security policy / 安全政策

Agenvas publishes development builds. No version is currently designated as a security-supported release. Security fixes are developed against the current main branch; this is not a promise of backports, response time, or production support.

| Version | Security support |
| --- | --- |
| `0.1.0-SNAPSHOT` and earlier development builds | Best-effort fixes on main; no supported release |

## Reporting a vulnerability / 漏洞报告

Use GitHub’s [Report a vulnerability](https://github.com/grayrepo-byte/Agenvas/security/advisories/new) form to send a private report to the maintainers. Do not post exploit steps, credentials, private media, API keys, or other sensitive evidence in a public issue or discussion.

If the form is unavailable, ask the maintainers for a private contact using only a non-sensitive description.

Please include the affected commit/version, deployment mode, expected and observed behavior, reproduction prerequisites, and potential impact in your private report. Do not send live secrets or user media. Use redacted examples. Maintainers should acknowledge receipt privately, coordinate a fix and disclosure timing, and avoid exposing reporters' private evidence.

## Deployment warning / 部署提示

The default Docker Compose deployment configuration uses configured providers, binds to loopback, and serves HTTP for use behind an HTTPS reverse proxy. The separate development configuration explicitly enables Mock. Do not expose either HTTP configuration directly to the internet. Both database and administrator bootstrap secrets are required; the documented command explicitly reads root `.env` with `--env-file .env`, and the example file contains no usable defaults. Older deployments that used the former public fallback values require a coordinated credential rotation before external exposure. A production deployment also requires HTTPS, secure cookies, administrator-controlled setup, private Provider endpoints, backups of both PostgreSQL and media plus encryption keys, and completion of the open security/recovery gates in [the development checklist](docs/DEVELOPMENT-CHECKLIST.md). Mock media and fake-HTTP Provider tests do not establish real-provider safety.
