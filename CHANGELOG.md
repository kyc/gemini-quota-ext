# Changelog

All notable changes to this project will be documented in this file.

## [0.1.0] - 2026-11-28

### Added

- Chrome Manifest V3 extension displaying Gemini weekly and 5-hour quota usage in the popup.
- Same-origin GraphQL fetching via content script with 15s request timeout, 60s cross-tab freshness cache, and `/u/<n>/` multi-account path support.
- Active/non-discarded tab prioritized refresh forwarding in the background service worker (first response stops fan-out to avoid redundant requests and storage races).
- Distinct status handling for expired persisted query signatures (HTTP 404), missing `getUsageInfo` (`no-data`), non-JSON/malformed responses, and partial GraphQL errors while preserving the last valid snapshot on transient failures.
- Refined popup UI with light/dark theme support, semantic threshold coloring (`<70%` / `70–89%` / `>=90%`), IEEE-754-safe ceiling percentages, local timezone reset countdowns, and `prefers-reduced-motion` support.
- Unit tests (`tests/usage.spec.ts`), Playwright real-extension E2E tests (`tests/extension.spec.ts`), and version-checked release packaging (`pnpm package`).
