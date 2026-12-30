# Holiday Hotfix Lane Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. No application redesign or live operations.

**Goal:** Prepare a narrow, tested release path for the approved holiday product delta without promoting unfinished staging or reopening ordinary production releases.

**Architecture:** Keep existing required check names and general HOLD. A pinned hotfix admission policy checks exact product blobs against e8eb690, exact master base e7642d7, control-path allowlist, genuine current-run container QA and image identity. A separate owner-dispatched workflow publishes only an immutable candidate and performs isolated QA on its pulled digest; live deployment remains an explicitly approved operator procedure using existing administration, not the probe-only SSH identity.

**Tech Stack:** Python unittest, Git plumbing, existing GitHub Actions, Docker PostgreSQL17, existing Node/Playwright acceptance scripts. No application dependencies.

**Spec:** `docs/holiday-hotfix/RELEASE-STOP.md` plus the owner's approval to prepare the separate hotfix path.

## Global Constraints

- No production/VPS/settings/branch-protection changes, merge or deployment in this preparation.
- Ordinary production publication/deployment remain held; staging path and G4 historical exception unchanged.
- Pinned master base e7642d7d5c10e944975402afbbc82cf3c2018988; pinned holiday product e8eb690221316ab9dea179ed4d1051073156afe5. Schema, dependencies, Dockerfile and prior non-holiday product code unchanged.
- Reader OFF. No live mail or workers in QA. No backup deletion, timer/retry/retention changes.
- No deployment receipts masquerading as staging. CI acceptance is labelled isolated QA.

## Review Focus

- A branch name or self-asserted JSON alone must never authorize admission/publication.
- Head/base/source drift and unexpected executable paths must fail closed.
- Receipt source/tree/image/run/attempt mismatch and skipped required checks must reject.
- QA must exercise the actual immutable image, not a separately rebuilt or mocked app.
- Production backup image pins and probe-only identity must be accounted for before a future live window.

## Task 1: Frozen admission policy

Files: create `deploy/holiday_hotfix/policy.py`, `deploy/holiday_hotfix/test_policy.py`.
Interfaces: `verify_source(git) -> dict`, `verify_qa(record, identity)`, `validate_event(event)`, CLI `source|admit|release`.
- [ ] Write negative and positive tests for exact branch/base, product blob changes, unknown paths, symlink/mode changes, source/run/image receipt binding and failed/skipped CI.
- [ ] Run tests RED before implementing; implement minimal fail-closed verifier; run GREEN.

## Task 2: Actual-image isolated acceptance

Files: create `scripts/holiday-image-qa.mjs`; adapt `scripts/holiday-fullapp-setup.mjs` / browser only for explicit Linux executables and immutable-image fixture.
Interfaces: `HOLIDAY_QA_IMAGE` immutable local image ID or repository@digest; output `qa.json` with source/tree/image/run/attempt, migration/media counts and actual browser checks.
- [ ] Add failing runner contract tests; preserve private fixture guards, no provider access and no app/source changes.
- [ ] Run image QA locally, record cleanup and PASS (no skipped browser scenarios).

## Task 3: CI admission and manual publication

Files: modify `.github/workflows/ci.yml` only for admission/mandatory policy tests; create `.github/workflows/holiday-hotfix.yml` for owner/manual immutable publication+readback QA, no live deployment.
- [ ] Test literal ordinary HOLD and staging conditions unchanged, genuine QA dependency and owner/master/exact-SHA/required-CI conditions.
- [ ] Run all new policy/contract tests plus existing CI/staging contracts. Preserve source classifier result and required check names.
- [ ] Build/test actual image and prepare candidate workflow; no dispatch/publish now.

## Task 4: Operator handoff and review

Files: `docs/holiday-hotfix/HOTFIX-LANE.md`, `OPERATOR-WINDOW.md`, acceptance evidence and ROADMAP.
- [ ] Document bootstrap via normal protected PR, exact head/merge tree linkage and held master jobs. Define manual publication and live approval checkpoints separately.
- [ ] Record real live Compose/env-file paths, probe-only identity and both static backup pins. Preserve originals and replace only exact approved pins during future window, verify independent backup/readback; no new daemon or privileges.
- [ ] One fresh read-only review of the completed diff; fix important findings with tests. Push candidate and create Draft PR, wait for real CI; no merge or deployment.

## Closing checks

Confirm no app/schema/dependency/Dockerfile delta after e8eb690, no settings mutation, no secrets/private fixture files in Git, all executed vs skipped checks labelled accurately. Final report includes SHA, PR/CI, exact remaining live approvals and any blockers.
