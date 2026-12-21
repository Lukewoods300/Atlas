# Agent Instructions

## Mission
Maintain Atlas as a local-first browser new-tab workspace. Preserve existing user data, browser compatibility, privacy, and the documented behavior.

## Required reading
1. Read `README.md` for user-facing behavior and setup.
2. Read `docs/AI_CONTEXT.md` for the system model, boundaries, and task workflow.
3. Read the relevant source files and tests before proposing or editing anything. Treat source as authoritative when documentation and implementation disagree, and report the discrepancy.

## Non-negotiable constraints
- Do not introduce a server, account requirement, telemetry, remote data store, or third-party runtime dependency without explicit approval.
- Preserve the local-first behavior and the browser-storage fallback when the native messaging host is unavailable.
- Treat user data as valuable. Preserve existing formats, migration paths, backups, and import/export compatibility.
- Do not silently merge or discard conflicting local/shared data. Preserve the documented conflict and backup behavior.
- Keep Chrome/Brave extension permissions and content-security policy minimal. Explain any requested permission change.
- Do not claim cross-browser sync is conflict-free; documented same-file simultaneous edits are last-write-wins.
- Do not change UI, product behavior, or data formats during a documentation-only task.

## Working procedure
1. Identify the user-visible behavior and data path affected.
2. Trace the full path from UI to storage/native host and back.
3. Inspect related migration, error, conflict, and recovery handling.
4. Make the smallest coherent change; avoid unrelated refactors.
5. Run the narrowest relevant tests, then broader available checks. The native host test command documented in README is `python3 native-host/test_host.py`.
6. Report files changed, checks actually run, results, risks, and any unverified assumptions.

## Safety
Never expose real local paths, browser profile data, extension IDs, personal notes, or exported user data in examples, logs, issues, or commits. Do not overwrite user data to make a test pass. Use fixtures and temporary directories.
