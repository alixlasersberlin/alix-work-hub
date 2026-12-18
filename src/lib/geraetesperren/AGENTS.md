# src/lib/geraetesperren

- Gerätesperren customer mailings record an append-only run report (start, per-customer result, end) in the existing WORM finance audit trail and derive status from it; sending is refused when the start entry cannot be written, so every send stays traceable without a new table.
