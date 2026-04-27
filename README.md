# AML Checker

A TypeScript proxy service for NZ AML/CFT document checking. Documents are uploaded to the Anthropic Files API and passed to Claude for analysis — the proxy never writes files to disk.

## Prerequisites

- [Podman](https://podman.io/getting-started/installation)
- Podman Compose (`pip install podman-compose` or via your package manager)
- An [Anthropic API key](https://console.anthropic.com/)

## Setup

```bash
git clone <repo>
cd aml-checker
cp .env.example .env
# Edit .env — add your ANTHROPIC_API_KEY and a strong API_KEY value
mkdir -p skills
# Place your aml-checker.md skill file in skills/
```

## Run

```bash
podman-compose up --build
```

Starts the proxy container on port 3000.

## Test

### Health check

```bash
curl http://localhost:3000/health
```

Expected:

```json
{ "status": "ok" }
```

### Submit documents

```bash
curl -X POST http://localhost:3000/v1/analyse \
  -H "X-API-Key: your-key" \
  -F "submission_id=test-001" \
  -F 'submitted_at=2026-04-26T00:00:00Z' \
  -F 'entities=[{"entity_id":"p1","entity_type":"individual"}]' \
  -F "files[p1][]=@/path/to/passport.pdf" \
  -F "files[p1][]=@/path/to/bank-statement.pdf"
```

## Stop

```bash
podman-compose down
```

## API Reference

Full machine-readable spec: [`openapi.yaml`](openapi.yaml)

### Authentication

All requests to `/v1/analyse` require the header:

```
X-API-Key: <your API_KEY value>
```

If `API_KEY` is not set in `.env`, authentication is skipped.

### POST /v1/analyse

`Content-Type: multipart/form-data`

| Field | Type | Required | Notes |
|---|---|---|---|
| `submission_id` | string | Yes | Unique identifier for this submission |
| `submitted_at` | string | Yes | ISO 8601 datetime |
| `entities` | JSON string | Yes | Array of `{ entity_id, entity_type }` objects. Only `"individual"` is supported. |
| `files[entity_id][]` | file(s) | Yes | One or more files per entity. PDF, JPEG, or PNG; max 10MB each. |

**Success** — `200 OK`: Raw JSON matching the `AnalysisOutput` schema.

**Errors**:

| HTTP | Error code | Meaning |
|---|---|---|
| 401 | `UNAUTHORIZED` | Missing or invalid API key |
| 400 | `INVALID_INPUT` | Missing required field, malformed `entities`, or unknown `entity_id` in file field |
| 400 | `UNSUPPORTED_DOCUMENT_TYPE` | File type not PDF/JPG/PNG |
| 413 | `FILE_TOO_LARGE` | File exceeds 10MB |
| 422 | `INSUFFICIENT_DOCUMENTS` | No files submitted for an entity |
| 500 | `ANALYSIS_FAILED` | Claude API error or invalid JSON response — safe to retry |

### GET /health

Returns `200 { "status": "ok" }` always.

## Architecture

```
Client → proxy (Express)
           ├── filesApi.ts  → Anthropic Files API  (upload documents)
           ├── analyse.ts   → Claude API (claude-sonnet-4-6)
           └── filesApi.ts  → Anthropic Files API  (delete after analysis)
```

Files are uploaded to the Anthropic Files API before the Claude call, referenced by `file_id` in message content blocks, then deleted in the `finally` block regardless of outcome. Multiple entities in a submission are analysed in parallel.

## ENV vars

| Variable | Default | Notes |
|---|---|---|
| `ANTHROPIC_API_KEY` | — | Required |
| `API_KEY` | — | If set, enables `X-API-Key` authentication |
| `PORT` | `3000` | Proxy listen port |
