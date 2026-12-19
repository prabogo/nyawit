# Security Policy

## Supported versions

Security fixes land on the latest commit of the default branch. There are no
maintained release branches.

## Reporting a vulnerability

Do not open a public issue, pull request, or discussion. Report the problem
privately through GitHub's private vulnerability reporting:

<https://github.com/prabogo/nyawit/security/advisories/new>

You can also open the repository's **Security** tab and select **Report a
vulnerability**. Include:

- the affected version or commit
- reproduction steps or a proof of concept
- the impact and any suggested fix

You will receive an acknowledgement, and disclosure will be coordinated once a
fix is available.

## Security model

- Authentication is delegated to an OIDC provider (`AUTH_MODE=oidc`). The
  desktop build (`AUTH_MODE=local`) uses a per-launch token instead of an IdP.
- Every guarded route requires portal group membership (`PORTAL_GROUPS`), not
  just a valid JWT. A blank value falls back to `nyawit-admins`.
- Portal and MCP API tokens are stored as SHA-256 hashes, can be revoked from
  `/dashboard/mcp`, and inherit their creator's membership. They cannot issue
  other tokens.
- Secret-like suite, spec, flow and run env values are encrypted at rest with
  per-suite/per-flow AES-256-GCM DEKs wrapped by `SECRETS_MASTER_KEY` (or an age
  identity), masked as `[REDACTED]` in API responses and the UI, and preserved
  when a masked form is saved back. Set a strong `SECRETS_MASTER_KEY` (generated
  by `scripts/init-env.sh`) and back it up; losing it makes stored secrets
  unrecoverable.
- The runner is the only component with a browser. Its API port is internal and
  authenticated with `RUNNER_TOKEN`; the runner refuses to start without a token
  outside local desktop mode. The token grants arbitrary code execution in the
  runner environment (and portal members can run specs through the API), so keep
  the runner on a private network and treat the token as a secret.
- Spec source paths are allow-listed before becoming filenames.
- Uploads are limited by extension, per-file size, and total quota.
- No GitHub credential, token, webhook, or integration is used.

## Deployment hardening

- Set strong values for `PORTAL_USER_PASSWORD`, `AUTH_SECRET`, `DB_PASSWORD`,
  and `RUNNER_TOKEN` before exposing the stack (`scripts/init-env.sh` generates
  all of them). Rotate `RUNNER_TOKEN` on both API and runner if it is exposed.
- The live-view ports (`LIVE_PORT`, `LIVE_RECORD_PORT`) bind to loopback by
  default. Keep them private, or set `LIVE_VNC_PASSWORD` for shared deployments.
- Serve the portal over TLS and restrict it to trusted networks.
- Keep images and the pinned Playwright version patched.
- Back up the asset volume; uploaded files cannot be regenerated.

## Out of scope

- Vulnerabilities in third-party dependencies that are already fixed upstream.
- Misconfiguration of an externally managed OIDC provider or reverse proxy.
- Denial of service through deliberately unbounded test inputs after the
  documented limits have been raised.