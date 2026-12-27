# Krikbuzz Live — Git Workflow & Release Guide

How commits, branches, tags and releases are managed in this repository.

## 1. Branching model

- `main` is the only long-lived branch and is always releasable.
- Feature/fix work happens on short-lived branches (`feat/…`, `fix/…`,
  `docs/…`, `chore/…`) and merges into `main` through a pull request.
- Never rewrite history on `main` (no `rebase`, `amend`, `reset --hard`, or
  force-push on shared branches). Fix mistakes with new commits.
- Keep commits focused and use conventional commit prefixes:
  `feat:`, `fix:`, `docs:`, `test:`, `chore:`, `refactor:`, `perf:`, `ci:`.

## 2. Commit history

The development history is grouped into phase checkpoints (see `git log`):

| Commit    | Scope                                                                   | Tag                        |
| --------- | ----------------------------------------------------------------------- | -------------------------- |
| `b2a6f04` | Phases 1–3 — foundation/auth/UI, cricket engine + simulator, WebSocket  | `phase-3-complete`         |
| `fa29dd2` | Phases 4–6 — predictions/leaderboard, chat/AI/Ask, polish and QA        | `phase-6-complete`         |
| `2dc36fc` | Phase 7 — deployment, CI/CD, observability, PWA, push, voice, summaries | `phase-7-complete`         |
| `f4bf078` | Phase 7 docs note (local Chromium e2e re-run limitation)                | (contained in the release) |

Phase 1, 2, 4 and 5 did not have separate completion commits, so no individual
checkpoint tags exist for them — the grouped checkpoints above are preserved.

## 3. Tags and releases

- Phase checkpoint tags are **annotated** tags pushed to `origin`:
  `phase-3-complete`, `phase-6-complete`, `phase-7-complete`.
- The release tag `v1.0.0` (annotated) points at the final verified commit and
  is the published GitHub Release.
- Tags are never moved or deleted once pushed. A new release gets a new tag.

```bash
git tag -a v1.0.0 -m "Krikbuzz Live v1.0.0 — Phases 1–7"
git push origin main --tags
```

## 4. GitHub Actions

- `.github/workflows/ci.yml` runs on every push/PR to `main`:
  typecheck, lint, format check, unit/contract/integration tests with
  PostgreSQL 18 + Redis 8 services, server + web builds, dependency audit and a
  Playwright e2e job against the production build. The e2e job uses one worker
  in CI because several specs observe the same live demo match.
- `.github/workflows/release.yml` runs on pushes to `main` and `v*` tags:
  verify, publish container images to GHCR, upload build artifacts, and a
  **manual, environment-protected** deployment job (no automatic deploy).
- A failing required check blocks merge/release. Do not use
  `continue-on-error` to hide failures.

## 5. Secret hygiene

- `.env` is gitignored; `.env.example` holds placeholders only.
- `.gitleaks.toml` allowlists only the deterministic test/CI placeholder JWT
  secrets. Run `gitleaks git .` before publishing or rotating credentials.
- Never commit API keys, VAPID private keys, database/Redis URLs or user data.
- If a real credential is ever committed: stop, rotate the credential, then
  remediate history (e.g. `git filter-repo`) before pushing.

## 6. Release checklist

1. `git status` clean on `main`; `git log --oneline -5` shows the intended HEAD.
2. `npm run typecheck && npm run lint && npm run format:check && npm test`.
3. `npm run build:packages && npm run build:server && npm run build:web`.
4. CI green on the commit being released.
5. Update `CHANGELOG.md` and `docs/FINAL_EVALUATION.md`.
6. Create the annotated release tag and push `main` + tags (never force-push).
7. Verify the remote HEAD matches local HEAD and the release workflow ran.

## 7. Database migrations

- Migrations are additive and committed under `prisma/migrations/`.
- Apply with `npm run db:deploy` (never `migrate reset` in production).
- Take a backup before migrating production (`docs/DISASTER_RECOVERY.md`).
