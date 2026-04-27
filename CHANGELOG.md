# Changelog

## [1.0.0] — 2026-04-27

Initial release.

### What it does

Express proxy service for NZ AML/CFT Customer Due Diligence (CDD) document checking. Built for a NZ conveyancing firm operating as a reporting entity under the AML/CFT Act 2009.

Accepts a multipart submission of identity and address documents, runs them through Claude for compliance analysis, and returns structured JSON. No files are written to disk and no files are retained — all document data is deleted from the Anthropic Files API immediately after analysis.

### Architecture

Documents are uploaded to the **Anthropic Files API** before the Claude call, referenced in message content blocks by `file_id`, then deleted in a `finally` block regardless of outcome. The proxy never stores documents locally — Multer is configured with `memoryStorage`.

Each Claude call is scoped to a single entity. Multi-entity submissions run entity analysis calls in parallel. The top-level `overall_status` is derived across all entity results.

### Multi-entity support

A single submission can include multiple entities (e.g. co-owners on a property transaction). The `entities` field is a JSON array; files are keyed `files[entity_id][]`. Each entity is analysed independently and in parallel.

### Compliance checks (per entity)

| Check | What it does |
|---|---|
| `photo_id_type` | Identifies passport, NZ driver licence, or NZ firearms licence |
| `photo_id_expiry` | Checks expiry against `submitted_at`; flags within 30 days, fails if expired |
| `proof_of_address_type` | Confirms the document displays a residential street address |
| `proof_of_address_recency` | Rejects proof of address older than 3 months |
| `name_consistency` | Cross-checks names across all submitted documents for the entity |
| `missing_documents` | Fails if no photo ID or no compliant proof of address was found |

Manual checks (photo match, PEPs/sanctions screening, source of funds) are always returned in `manual_checks[]` for officer action.

### Supported document types

- Photo ID: Passport (any country), NZ Driver Licence, NZ Firearms Licence
- Proof of address: Utility bill, Bank statement, Government statement (IRD, ACC, MSD, local council)
- File formats: PDF, JPEG, PNG — max 10 MB per file

### Stack

- Node.js / TypeScript, Express, Multer
- `@anthropic-ai/sdk` — Claude Sonnet 4.6 via Files API beta (`files-api-2025-04-14`)
- Containerised — single proxy container, no sidecars
