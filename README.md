# VTechUK

Vardren on Google Cloud. This repository holds the new system design and the reusable parts of the Vardren code base that the rebuild keeps.

## Contents

| Path | What is in it |
| --- | --- |
| `docs/design/system-design.md` | System design: palette, shells, data model, Google Cloud architecture, decisions and phases. |
| `docs/auth/` | Identity Platform stage 1 notes and the Google Cloud steps for dev. |
| `docs/reuse/` | Architecture decision records carried over from the previous repository. |
| `src/domain/` | Pure business rules (pay calculation, attendance, workflows, documents). No I/O. Copied from the previous repository. |
| `src/config/brand.ts` | The one brand: name, palette, module colours and status colours. |
| `src/config/roles.ts`, `jurisdictions.ts` | Role and capability definitions, jurisdiction rules. |
| `src/styles/tokens.css` | Design tokens. Components use semantic tokens only. |
| `tests/` | Unit tests for brand drift, design tokens, pay calculation and document integrity. |

## Status

Seed only. The application shell (Next.js on Cloud Run), the Cloud SQL schema and the Identity Platform wiring are not built yet. Decisions that gate that work are listed in `docs/design/system-design.md` section 12.

## Rules

- Tenant isolation is mandatory. Never trust an organisation id, role or permission sent by the browser.
- Colour comes only from `brand.ts` and `tokens.css`. Yellow is never text on white; grey is never text.
- Never add a service account key file. Use Application Default Credentials and Workload Identity Federation.
- Never run tests against a hosted project. Dev only.
- User-facing text is British English.
