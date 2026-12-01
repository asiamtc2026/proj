# Younis Melamine — repo rules

- This is Next.js 16. Read the relevant guide in `node_modules/next/dist/docs/` before writing Next code (server actions, route handlers, caching). Heed deprecation notices.
- Dual-mode data layer: Supabase when env present, local JSON demo store otherwise. Business rules live in `lib/domain/` (pure) and are enforced identically in both modes; SQL RPCs mirror them.
- Money: numeric(14,2) PKR. Weighted-average cost at full precision; COGS = round(qty × avg_cost, 2). Dates display DD-MM-YYYY.
- Flat colours only — no gradients, no glassmorphism. Light theme + dark toggle.
- Every posting writes balanced GL lines + an audit row. Posted records are cancelled (with reason), never hard-deleted.
- `ARCHITECTURE.md` is the interface contract between backend and UI. Keep it in sync when interfaces change.
