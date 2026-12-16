# ReproBox: Agent Rules

Project: Chrome MV3 extension records a web bug into a scrubbed `.repro` bundle; Playwright
replays it deterministically with stubbed network; a pruner shrinks it; an exporter emits
`repro.spec.ts`; Verify-Fix checks a patched URL. Full spec: `docs/SPEC.md` (source of truth).

Commands: `pnpm dev | build | test | e2e | lint | typecheck | demo | bench`

## Rules
1. Read the relevant section of `docs/SPEC.md` before starting each milestone.
2. Write tests first for scrubber, normalizers, classifier, and SSRF guard. Keep them green.
3. Never fake an outcome. No hardcoded verdicts, no skipped or weakened tests to go green.
   If something fails, fix it or record it in `PROGRESS.md`.
4. Never invent benchmark numbers. Use only numbers produced by `pnpm bench`.
5. Never log or commit secrets. `.env` is git-ignored; keep `.env.example` current.
6. Unit tests make no network calls. E2E runs only against the local `demo-shop`.
7. TypeScript `strict`. No `any` without a justifying comment. Small functions. Pin exact dependency versions.
8. Verify library APIs against the installed version's types or docs. Do not guess.
9. Schema changes must update `migrate()`, golden fixtures, and docs in the same commit.
10. SSRF guard stays enabled in production config. `ALLOW_PRIVATE_TARGETS` defaults to `false`.
11. After each milestone: run its gate, commit (conventional commits), tag `mN`,
    and update `PROGRESS.md` (done, next, blockers, decisions).
12. If blocked more than 20 minutes on one problem, log it in `PROGRESS.md` and apply the
    scope reduction order in `docs/SPEC.md` Part 14 instead of rabbit-holing.
13. Ask the human only for the human-only steps in `docs/SPEC.md` Part 1.
14. End each milestone report with: what was built, the exact gate output, and what is not done.
15. GitHub account per agent (verify `gh auth status` and commit author before every commit or push):
    - **Antigravity IDE**: commit and push via `Vijaysrimari` (`vijaysrimaris@gmail.com`); switch with `gh auth switch --user Vijaysrimari` if needed and use `user.name=Vijaysrimari` / `user.email=vijaysrimaris@gmail.com`.
    - **Codex agent**: commit and push via `sriram-dev-687`; switch with `gh auth switch --user sriram-dev-687` if needed and set `user.name=sriram-dev-687` (with the matching `sriram-dev-687` GitHub email) instead of committing as `Vijaysrimari`.

Definition of done for any feature: code + tests + a line in `README.md` or `docs/SPEC.md` if
behavior changed + gate output pasted in `PROGRESS.md`.