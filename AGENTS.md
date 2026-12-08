# AGENTS.md — StarShots (`stsht/s`)

Standing architecture notes, guardrails, and delivery workflow for AI agents working in this repository.

## Project Overview

- **Stack:** React 19 + Vite 6 multi-page app deployed to Cloudflare Pages.
- **Server runtime:** Root `_worker.js` (Cloudflare Pages advanced mode) handles all `/api/*` routes, auth, rate limiting, Telegram notifications, R2 media streaming, and custom HTML routing/404s.
- **Storage:** Supabase REST API & Storage for operational data/proofs; Cloudflare R2 (`PROOFING_BUCKET`) for `/edit` photo previews & thumbnails.

### Active Surfaces

| Route | Entry / Source | Purpose |
| --- | --- | --- |
| `/` | `index.html` | Private client portal entry |
| `/db` | `db/`, `src/pages/db/` | Main database & operations workspace |
| `/edit` | `edit/`, `src/pages/edit/` | WebGL photo culling/editing workspace (tone curve, WB/eyedropper, skin match, XMP, offline IndexedDB queue) |
| `/inv` | `inv/`, `src/pages/inv/`, `src/pages/invcs/` | Invoice composer & generator |
| `/l` | `l/`, `src/pages/l/` | Delivery link generator |
| `/g` | `g/`, `src/pages/g/` | Client delivery, gallery, print selection, and payment-proof flow |
| `/t` | `t/`, `src/pages/t/` | Standalone reading / recitation page |
| `/mlbb` | `mlbb/`, `src/pages/mlbb/` | Standalone MLBB accounts page |

Note: Legacy `/cull` UI is retired and redirects to `/edit/` in `_worker.js`. Backend routes and tables intentionally remain `/api/cull-*` (`cull_sessions`, `cull_photos`).

## Protected Paths (Do Not Touch Unless Explicitly Requested)

- `/t` (`t/`, `src/pages/t/`)
- `/mlbb` (`mlbb/`, `src/pages/mlbb/`)
- `src/styles/app-base.css` (shared app-wide base tokens, resets, and scroll foundation)
- Do **not** link `manifest.webmanifest` or `pwa-register.js` into `/g`, `/t`, or `/mlbb`. The PWA shell is intentionally scoped to internal workspace routes (`/db`, `/edit`, `/inv`, `/l`) and enforced by `src/utils/pwaManifest.test.js`.

## Architecture Guardrails & Gotchas

### 1. Static Assets Pipeline (`scripts/copy-static.mjs`)
`vite.config.js` sets `publicDir: false`. Every root-level static file (`_worker.js`, `_redirects`, `index.html`, `sw.js`, `manifest.webmanifest`, `pwa-register.js`, icons, logos, etc.) **must** be listed in `scripts/copy-static.mjs` or it will not be copied into `dist/`.

### 2. Workspace Shell vs `/inv` Composer Shell
`src/components/WorkspacePanels.jsx` (used by `/db`, `/l`) and `src/pages/invcs/InvoiceComposer.jsx` (`/inv`) are **deliberately parallel implementations** of the same two-panel canvas (both share design tokens from `src/styles/app-base.css` and scroll utilities from `src/styles/scroll-surface.css`).

- **Do NOT migrate `/inv` onto `WorkspacePanels` as a side change.**
- `src/pages/invcs/inv.css` keys ~50 layout and descendant selectors to `.composer-*`, `.editor-panel`, `.preview-panel`, `.panel-header`, `.mode-switch`, and `.mobile-tabs` (plus mobile `show-preview` state on `.composer-shell`).
- The `/inv` preview panel owns the `documentRef` invoice sheet markup rasterized by `html2canvas`.
- Keep shared shell behaviors (sizing, sticky headers, mobile toggles, scroll chrome) aligned when updating layout primitives. Only migrate `/inv` in a dedicated, visually diffed task.

### 3. Service Worker (`sw.js`) & Offline Cache Safety
- Keep all `/api/*` requests **network-only**, except the explicit `/api/cull-photo-image` cache (`starshots-edit-media-v1`) used for offline `/edit` previews/thumbnails.
- Never cache arbitrary API JSON responses, auth endpoints, or mutations in the service worker.

### 4. Database, Migrations & Payment Semantics
- Root `db-migration*.sql` files are versioned reference scripts; presence in Git does **not** prove they are applied to live Supabase. Verify live schema state before applying DB changes.
- Legacy Subscriptions are retired (`db-migration-part-14.sql`). Never re-apply historical parts 4, 7, 10, or 11.
- Preserve distinct semantics between invoice payment/deposit state, payment-proof review state, and active payment requests.

### 5. Security
- `noindex,nofollow` is a crawler hint, never access control. Enforce authorization server-side in `_worker.js` and Supabase policies.
- Never commit credentials, tokens, or production data.

## Working Discipline & Delivery Workflow

- **Incremental & focused scope:** Change only what the task requires. Do not refactor large files (`_worker.js`, `EditPage.jsx`, `InvoiceComposer.jsx`, etc.) just because they are large; preserve existing API payload shapes, routes, storage keys, CSS class contracts, and copy outside the task scope.
- **Git & PR flow:**
  1. Start from latest `main` and create a feature/fix/chore branch.
  2. Run verification before pushing:
     ```bash
     npm test
     npm run build
     ```
  3. Commit with a clear conventional commit message (`feat(...)`, `fix(...)`, `chore(...)`, etc.), push, and open a PR targeting `main`.
  4. Wait for CI (`test-and-build`) and `Cloudflare Pages` checks to pass before merging and deleting the branch.
  5. Do **not** push directly to `main` unless explicitly asked.
- **Reporting style:** Keep final summaries short, plain-language, and scannable (PR link, merge commit SHA when merged, changed files, test/build/CI results, and any follow-ups/risks).
