# AML Checker Agent — Product Requirements Document

**Sunny Logic**
Version 1.4 | April 2026 | Confidential

---

| Attribute | Detail |
|---|---|
| Product name | AML Checker Agent |
| Owner | Sunny Logic |
| Version | 1.4 — MVP |
| Status | In design — pre-build |
| Regulatory context | NZ AML/CFT Act 2009, DIA supervision |
| Date | April 2026 |

---

## 1. Purpose and Problem Statement

Conveyancing firms operating as reporting entities under the NZ AML/CFT Act 2009 are required to perform customer due diligence (CDD) on every client before or during the provision of services. In practice, this process is manual, time-consuming, and error-prone — handled by onboarding staff who are not AML specialists, working from checklists, under time pressure.

The AML Checker Agent has one job: receive documents, analyse them, return structured JSON. It does not send emails, notify the OS, trigger downstream steps, or make compliance decisions. Those responsibilities belong to the orchestration layer. Strict separation of concerns is intentional and maintained across all versions.

> **Core principle:** The agent analyses and outputs structured JSON only. Routing, formatting, email delivery, and OS notification are handled by the orchestration layer and are explicitly out of scope for this agent.

> **Regulatory note:** Under the AML/CFT Act, the reporting entity retains ultimate responsibility for CDD outcomes regardless of the tools used. This agent is a decision support tool, not a compliance sign-off mechanism.

---

## 2. Scope

### 2.1 In scope — the agent does this

- Accept document inputs — one or more files per submission, per entity
- Identify document types — passport, NZ driver licence, NZ firearms licence, utility bill, bank statement, government statement
- Extract expiry dates from photo ID — check against submitted_at timestamp, flag if expired or expiring within 30 days
- Extract document dates from proof of address — check within 3-month recency threshold
- Check name consistency across all documents within each entity using pseudonymisation
- Detect missing required documents — flag if photo ID or proof of address absent
- Support multi-entity submissions — co-owners each checked independently
- Return structured JSON — per-check results, flags, overall status, manual check list

### 2.2 Explicitly out of scope — the agent does not do this

- Send emails — that is the orchestration layer's job
- Notify the OS — that is the orchestration layer's job
- Trigger downstream agents or workflows — that is the orchestrator's job
- Store documents or results — stateless, processes in memory only
- Make compliance decisions — the OS makes those
- PEPs and sanctions screening — flagged as manual check in output, v3.0 consideration
- Photo biometric matching — flagged as manual check in output
- Source of funds assessment — flagged as manual check in output
- Company and trust entity types — v2.0
- Orchestration logic — defined separately, this document covers the checker only

---

## 3. AML Check Coverage

Each check below is performed by the agent per entity. Checks marked **Human** are not performed — they appear in the output as explicit items requiring manual completion by the OS.

| Check | What the agent does | Outcome |
|---|---|---|
| Photo ID — document type | Identifies passport, NZ driver licence, NZ firearms licence | Agent |
| Photo ID — expiry date | Extracts expiry date, checks against submitted_at, flags if expired or expiring within 30 days | Agent |
| Proof of address — document type | Identifies utility bill, bank statement, government statement | Agent |
| Proof of address — recency | Extracts document date, flags if older than 3 months | Agent |
| Name consistency | Pseudonymises names within each entity's docs, checks consistency, flags mismatches | Agent |
| Missing documents | Flags if required document types are absent from submission | Agent |
| Name mismatch explanation | Flags variation for OS to assess — agent cannot determine if maiden/married name | Human |
| PEPs and sanctions | Not performed — included in manual checks list in output | Human |
| Source of funds | Not performed — included in manual checks list for higher risk cases | Human |
| Photo match | Not performed — included in manual checks list in output | Human |

---

## 4. API Contract

The agent exposes a single REST endpoint. This contract is stable across versions — the orchestration layer and any A2A caller depends on it. Breaking changes require a versioned release.

### 4.1 Authentication

All requests must include an API key issued by Sunny Logic:

```
X-API-Key: <key>
```

- Static API key, server-to-server — no OAuth, no token exchange
- Keys are issued per caller (n8n instance, orchestrator agent, UI)
- Keys are rotatable without service downtime
- Requests without a valid key return `401 Unauthorized`
- v1.0 issues a single key per client; additional keys issued per caller from v2.0

### 4.2 Input

`POST /v1/analyse`
`Content-Type: multipart/form-data`

| Field | Type | Description |
|---|---|---|
| `submission_id` | string | Unique ID generated by caller — used for correlation |
| `submitted_at` | string | ISO 8601 timestamp — authoritative for all date comparisons |
| `entities[]` | JSON | Array of entity objects — see below |
| `files[entity_id][]` | file | One or more document files per entity — PDF, JPG, PNG accepted |

**Entity object:**

```json
{
  "entity_id": "owner-1",
  "entity_type": "individual"
}
```

`entity_type` is `individual` only for v1.0. Company and trust types are v2.0.

**Single-entity submissions** pass a single entity in the array. Multi-entity support (co-owners) is in scope for v1.0 schema.

Files are received as a standard multipart upload. The proxy service uploads each file to the Anthropic Files API, retrieving a `file_id` for use in the Claude API call. File IDs are deleted immediately after analysis completes. The caller has no visibility of or dependency on the Files API.

### 4.3 Output — structured JSON

| Field | Description |
|---|---|
| `submission_id` | Echoed from input for correlation |
| `overall_status` | `PASS` \| `FAIL` \| `REVIEW_REQUIRED` — rollup across all entities |
| `entities[]` | Per-entity results — each containing document_inventory, checks, flags |
| `manual_checks[]` | Checks the agent cannot perform — OS must complete before sign-off — applies to all entities |
| `processed_at` | ISO 8601 timestamp of analysis completion |

**Per-entity result object:**

```json
{
  "entity_id": "owner-1",
  "overall_status": "PASS | FAIL | REVIEW_REQUIRED",
  "document_inventory": [
    {
      "filename": "passport.pdf",
      "type_identified": "PASSPORT",
      "status": "PASS | FAIL | FLAG | SKIPPED"
    }
  ],
  "checks": [
    {
      "name": "photo_id_type",
      "status": "PASS | FAIL | FLAG | SKIPPED",
      "detail": "Passport identified"
    }
  ],
  "flags": []
}
```

**Overall status logic (per entity):**
- `FAIL` — any check has status FAIL
- `REVIEW_REQUIRED` — no FAIL but one or more FLAGs
- `PASS` — all checks pass with no flags

**Top-level overall_status:**
- `FAIL` — if any entity is FAIL
- `REVIEW_REQUIRED` — if no FAIL but any entity is REVIEW_REQUIRED
- `PASS` — all entities PASS

### 4.4 Error states

Machine-readable error responses for A2A callers — the orchestrator must handle these without human intervention:

| Code | Status | Meaning |
|---|---|---|
| `401` | `UNAUTHORIZED` | Missing or invalid API key |
| `400` | `INVALID_INPUT` | Missing required field or malformed request |
| `400` | `UNSUPPORTED_DOCUMENT_TYPE` | File type not accepted (e.g. DOCX, XLSX) |
| `413` | `FILE_TOO_LARGE` | Individual file exceeds 10MB limit |
| `422` | `INSUFFICIENT_DOCUMENTS` | Zero files submitted |
| `500` | `ANALYSIS_FAILED` | Claude API error or unexpected failure — safe to retry |
| `503` | `SERVICE_UNAVAILABLE` | Service temporarily unavailable — retry with backoff |

All error responses return a consistent JSON body:

```json
{
  "error": "INVALID_INPUT",
  "message": "submitted_at is required",
  "submission_id": "abc-123"
}
```

### 4.5 Async pattern

Document analysis may take 10–30 seconds depending on file count and size. For A2A callers that cannot hold a connection open:

**Submit:**
`POST /v1/analyse` → returns `202 Accepted` with `job_id`

**Poll:**
`GET /v1/analyse/{job_id}` → returns status (`PENDING` | `COMPLETE` | `FAILED`) and result when complete

**Webhook (v2.0):**
Caller registers a callback URL at submission time. Service POSTs result to callback URL on completion.

Synchronous response (connection held open) is supported for v1.0 — async is v2.0.

> **The agent returns JSON only.** It does not format reports, compose email bodies, or produce human-readable documents. That is the responsibility of the layer consuming this output.

---

## 5. A2A Design

The AML Checker Agent is a callable subagent within a broader onboarding orchestration system. It is a **leaf node** — it receives a task, executes it, and returns a result. It does not call other agents, maintain state between calls, or know what orchestrator is calling it.

```
Orchestrator (Onboarding Agent or n8n workflow)
        ↓  POST /v1/analyse (with API key)
AML Checker Agent
        ↓  returns structured JSON
Orchestrator (handles routing, next steps)
```

Any caller — human-facing UI, n8n workflow, or orchestrator agent — interacts identically. The checker does not behave differently based on caller type.

### 5.1 Stability guarantees

- The API contract is versioned — `v1` in the path
- Breaking changes increment the version — `v2` is a separate endpoint
- `v1` remains available during any `v2` transition period
- The orchestrator can depend on `v1` remaining stable for the duration of the pilot

### 5.2 OpenAPI spec

A full OpenAPI 3.0 spec is generated and published at `/openapi.json` at service launch. Any orchestrator or A2A caller uses this spec as the authoritative contract — not this document.

---

## 6. Technical Architecture

### 6.1 Model

Claude Sonnet 4.6 (`claude-sonnet-4-6`). Sonnet is the right choice for this task — structured extraction and rule application against document images, not deep reasoning. Opus is overkill and materially more expensive. Haiku is not evaluated; Sonnet is the starting point.

### 6.2 Why Claude reads documents directly

Claude receives document files via the Files API and reads them natively — PDFs, JPGs, and PNGs without prior text extraction. This is preferable to an OCR-first approach because:

- **Visual layout matters** — expiry dates, MRZ lines, document headers, and field positions are positional cues Claude uses for document type identification and field extraction. Text extraction scrambles layout.
- **Image-only documents** — scanned JPGs and photographed documents have no text layer. OCR-first breaks entirely for these.
- **Accuracy** — standard OCR accuracy on blurred or skewed identity document photos drops significantly in real-world conditions. Claude's multimodal reading is materially more reliable.
- **Fewer failure points** — no OCR preprocessing step, no layout reconstruction, no pipeline to maintain.

### 6.3 Skills

The AML checker logic is packaged as a Claude Agent Skill — an `aml-checker.md` file containing NZ AML/CFT rules, document type definitions, check logic, output schema, and edge case handling. The skill is loaded as the system prompt by the proxy service at call time.

Benefits of skill-based packaging:
- Rule updates (e.g. post-IVCOP revision) require only a skill file update, not a code change
- The skill is versioned independently of the service
- The same skill can be loaded by other agents in future
- Compatible with Anthropic Managed Agents Skills API for future migration

### 6.4 Components

| Component | Description |
|---|---|
| Proxy service | Thin REST service. Receives multipart upload, uploads files to Files API, calls Claude API with aml-checker skill as system prompt, deletes file IDs, returns JSON. Hosted on Railway. |
| Anthropic Files API | Temporary file storage during analysis. Files deleted immediately post-analysis by proxy service. |
| Claude API | Document analysis engine. Receives file IDs + submission metadata, applies aml-checker skill rules, returns structured JSON. |
| `aml-checker` skill | `aml-checker.md` containing NZ AML rules, check logic, document type definitions, output schema. Loaded as system prompt. |

### 6.5 Data flow

```
Caller → POST multipart files + metadata to proxy service (Railway)
       → Proxy uploads each file to Anthropic Files API → gets file_ids
       → Proxy calls Claude API (claude-sonnet-4-6)
           — system prompt: aml-checker.md skill
           — user message: submission metadata + file_ids
       → Claude analyses documents via file_ids, returns structured JSON
       → Proxy DELETEs all file_ids from Files API
       → Proxy returns clean JSON to caller
```

No files are written to disk by the proxy at any point. All handling is in-memory.

### 6.6 Hosting

| Service | Hosting | Cost |
|---|---|---|
| Proxy service | Railway — containerised Node.js | ~$7–10 USD/month |
| Claude API | Anthropic-hosted | ~$3/MTok input, $15/MTok output (Sonnet 4.6) |
| Files API | Anthropic-hosted | Included in API pricing |

---

## 7. PII Handling

### 7.1 Regulatory context

The NZ Law Society's Generative AI Guidance (updated February 2026) identifies Privacy Act IPP12 (disclosure outside New Zealand) as relevant to AI tool usage. Lawyers are advised to consider whether client consent is required and to disclose AI tool usage in client engagement terms.

The AML checker operates under the same legal framework as other cloud-hosted tools already in use by conveyancing firms — the key distinction is the materially shorter data exposure window.

### 7.2 MVP approach

- Files uploaded to Anthropic Files API temporarily during analysis — deleted immediately post-analysis by the proxy service, not dependent on caller action
- Anthropic inference logs are subject to Anthropic's data processing terms — confirm zero data retention (ZDR) options before go-live
- Data processing agreement in place with client before go-live — Anthropic named as sub-processor
- Client firm discloses AI-assisted document verification in their client engagement terms

**On inference logs:** The "files deleted immediately" story is accurate for file storage. Inference logs — the API call content — are a separate question governed by Anthropic's enterprise data handling terms. ZDR confirmation is a go-live requirement, not a post-launch consideration.

### 7.3 v2.0 — in-file PII masking

The ideal v2.0 approach is in-file masking before documents reach the Files API:

- Proxy intercepts documents before upload
- Vision-based entity detection identifies name and address regions in each document image
- PII regions are painted over with labelled tokens (`[PERSON_A]`, `[ADDRESS_A]`) directly in the image
- Token mapping held in proxy memory only — never sent to Anthropic
- Claude analyses the masked documents — dates, document type indicators, MRZ lines, and other non-PII fields remain readable
- Proxy rehydrates JSON output with real values before returning to caller
- No PII reaches Anthropic infrastructure at any point

This approach is architecturally sound but requires purpose-built image masking capability — no off-the-shelf open source tool handles identity document layouts reliably enough for production use. Building this properly is the v2.0 priority.

---

## 8. Onboarding Agent — Relationship and Scope

The AML Checker is a stateless subagent. It is called by an orchestration layer that manages the broader onboarding workflow. For the pilot, that orchestration layer may be an n8n workflow or a simple script.

A dedicated **Onboarding Agent** — a stateful, long-running agent built on Anthropic Managed Agents — is the appropriate v2.0 orchestration layer. It would:

- Trigger on new matter creation in the practice management system
- Track document submission status across hours or days
- Chase clients for missing or expired documents
- Call the AML Checker when documents are ready
- Interpret results and route accordingly
- Notify OS, update the practice management system, escalate failures

The AML Checker's API contract is stable regardless of what calls it — n8n, a script, or a Managed Agent orchestrator. The checker does not need to change when the orchestration layer evolves.

The Onboarding Agent is a separate PRD and a separate build.

---

## 9. Build Phases

| Phase | Timeline | Scope |
|---|---|---|
| v1.0 MVP | Now | Proxy service on Railway, Files API integration, Claude API, aml-checker skill, individual clients, single and multi-entity schema, API key auth, synchronous response, DPA in place |
| v2.0 | 4–6 weeks post MVP | Async pattern with job_id polling, webhook callbacks, in-file PII masking, company and trust entity types, Onboarding Agent (Managed Agent) |
| v3.0 | Post validation | Live PEPs/sanctions API integration, OpenAPI spec published, multi-client key management, practice management system webhook integration |

---

## 10. Risks and Mitigations

| Risk | Likelihood / Impact | Mitigation |
|---|---|---|
| Claude misreads an expiry date | Low / High | OS sign-off mandatory on every submission. All agent outputs are inputs to human decision, not final determinations. |
| PII in Anthropic inference logs | Low / Medium | Confirm ZDR options with Anthropic before go-live. DPA covers the inference window. In-file masking in v2.0 eliminates residual risk. |
| Files API residency window | Low / Low | Files deleted immediately post-analysis by proxy. Deletion enforced by proxy — not dependent on caller. |
| API key compromised | Low / High | Keys are rotatable without service downtime. Single key per client limits blast radius. |
| API contract broken by service update | Low / High | Contract is versioned. v1 path remains stable. Breaking changes require v2 with transition period. |
| Claude API disruption | Low / High | Proxy returns 503 with retry guidance. Orchestrator handles retry with backoff. |
| IVCOP rule changes post-build | Medium / Medium | Check logic is in the skill file, not the service code. Rule updates require skill revision only. |
| NZ Law Society guidance tightens on AI and PII | Low / Medium | Architecture already designed for in-file masking upgrade. DPA and client disclosure in place from day one. |

---

## 11. Success Metrics — Pilot

| Metric | Target |
|---|---|
| Expiry date extraction accuracy | 100% across pilot submissions |
| Document type identification accuracy | 95%+ |
| Name consistency accuracy | 95%+ |
| JSON output validity | 100% — no malformed responses |
| Average analysis time per submission | Under 30 seconds (synchronous) |
| Files API cleanup | 100% — zero files persisting post-analysis |
| Error state handling | All defined error codes returned correctly — verified by orchestrator integration test |

---

## 12. Open Questions

- What is the expected volume of submissions per month? Determines API cost projections.
- What document formats will clients submit — PDF only, or also JPG/PNG scans?
- Does the client firm have a designated AML compliance officer who needs to sign off, or is OS sufficient?
- What is Anthropic's current ZDR offering for inference logs — confirm before go-live.
- Are co-owner submissions in scope for the initial pilot, or single-entity only?

---

## 13. Next Steps

1. Confirm API contract — agree input/output structure before build starts
2. Confirm document formats in scope — PDF, JPG, PNG
3. Confirm whether co-owner (multi-entity) submissions are in scope for pilot
4. Confirm Anthropic ZDR terms for inference logs
5. Draft data processing agreement — client as controller, Sunny Logic as processor, Anthropic as sub-processor
6. Confirm client disclosure wording for engagement terms
7. Build proxy service on Railway — Docker container, single route, Files API integration, Claude API call
8. Load aml-checker skill as system prompt
9. Run 5 test submissions with consented documents to validate accuracy
10. Hand endpoint URL and API key to orchestration layer for integration
11. Go live — 4-week pilot with weekly check-ins

---

> This document defines the AML Checker Agent only. The Onboarding Agent, orchestration layer, email delivery, OS notification, and practice management system integration are defined separately.
>
> The checker is a stateless subagent. Its contract is its API input and output. Everything else is someone else's concern.