# AI log

Each prompt given to the AI coding assistant during development, with a one-line summary of the work it did. Oldest first.

## 2026-12-27

**Prompt:** Plan migrations

**Work:** Explored how the schema is applied today (one `schema.sql`, loaded by Docker on first start and by `db:reset`) and proposed a plan for numbered, checksummed migrations. No code changed; waiting for approval.

**Prompt:** Approve plan

**Work:** Moved `schema.sql` to `db/migrations/0001_initial.sql`, added a migration runner (`npm run db:migrate`) with checksums, per-file transactions and an advisory lock, rebuilt `db:reset` on it, removed the Docker schema mount, added 9 migration tests and updated the docs.
