# Repository Guidelines

AI Token Operator is a Node/NestJS backend plus a Next.js/Tailwind dashboard in an npm workspaces monorepo. Use this guide to keep contributions consistent and safe.

## Project Structure & Module Organization
- `apps/backend`: NestJS service. Source lives in `apps/backend/src` (`*.module.ts`, `controllers/`, `services/`), runtime data/logs land in `apps/backend/data`.
- `apps/web`: Next.js App Router UI in `apps/web/app` with shared UI in `apps/web/app/components` and styles in `apps/web/app/globals.css`.
- `packages/shared`: Shared TypeScript utilities/schemas in `packages/shared/src` compiled to `packages/shared/dist`.
- `examples`: Small usage samples or experiments (if present).

## Build, Test, and Development Commands
- `npm install`: installs dependencies and builds `@aicrypto/shared` via `postinstall`.
- `npm run dev:backend`: starts the NestJS API with `ts-node-dev` on port 3001.
- `npm run dev:web`: runs the Next.js dev server on port 3000.
- `npm run build:shared`: builds the shared package only.
- `npm run build`: builds all workspaces.
- `npm run lint`: runs workspace lint (`next lint` for web; backend/shared currently echo “no lint”).

## Coding Style & Naming Conventions
- TypeScript is strict in backend/web/shared; keep types explicit at module boundaries.
- Indentation is 2 spaces in config files; follow the existing style in each file.
- Backend files follow NestJS naming (`*.module.ts`, `*.service.ts`, `*.controller.ts`).
- Web components use PascalCase (e.g., `apps/web/app/components/Dashboard.tsx`).
- No repo-level Prettier config; avoid reformatting unrelated code.

## Testing Guidelines
- No test runner or project tests are configured in this repo yet.
- If you add tests, document the runner and add an npm script; keep naming consistent (e.g., `*.spec.ts`).

## Commit & Pull Request Guidelines
- No Git history is present in this checkout, so no project-specific commit convention is visible.
- Use short, imperative commit messages and mention the impacted workspace(s).
- PRs should describe backend vs. web changes, list new env vars, and include UI screenshots when the dashboard changes.

## Security & Configuration Tips
- Secrets live in `apps/backend/.env`; use `apps/backend/.env.example` as the template.
- Configure `apps/web/.env.local` for `NEXT_PUBLIC_API_BASE`.
- Keep `DRY_RUN=true` unless intentionally executing real trades, and never commit private keys.
