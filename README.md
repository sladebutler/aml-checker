# AML Checker

A TypeScript proxy service for AML document checking with Microsoft Presidio PII redaction. Documents are redacted before being sent to Claude for analysis.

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

All three containers start: `proxy`, `presidio-analyzer`, and `presidio-image-redactor`.

## Test

### Health check

```bash
curl http://localhost:3000/health
```

Expected:

```json
{
  "status": "ok",
  "services": {
    "presidio_analyzer": "ok",
    "presidio_image_redactor": "ok"
  }
}
```

### Submit documents

```bash
curl -X POST http://localhost:3000/v1/analyse \
  -H "X-API-Key: your-key" \
  -F "submission_id=test-001" \
  -F "entity_type=individual" \
  -F 'submitted_at=2026-04-26T00:00:00Z' \
  -F "files[]=@/path/to/passport.pdf" \
  -F "files[]=@/path/to/bank-statement.pdf"
```

## Run without Presidio (passthrough mode)

Set `PRESIDIO_ENABLED=false` in `.env` and start only the proxy:

```bash
# In .env:
# PRESIDIO_ENABLED=false

podman-compose up proxy --build
```

In this mode, files are passed to Claude unredacted. Useful for local development and testing without the Presidio sidecars running.

## Stop

```bash
podman-compose down
```

## API Reference

### Authentication

All requests to `/v1/analyse` require the header:

```
X-API-Key: <your API_KEY value>
```

### POST /v1/analyse

`Content-Type: multipart/form-data`

| Field | Type | Required | Notes |
|---|---|---|---|
| `submission_id` | string | Yes | Unique identifier for this submission |
| `entity_type` | string | Yes | Must be `"individual"` |
| `submitted_at` | string | Yes | ISO 8601 datetime |
| `files[]` | file(s) | Yes | PDF, JPEG, or PNG; max 10MB each |

**Success** — `200 OK`: Raw JSON matching the `AnalysisOutput` schema.

**Errors**:

| HTTP | Error code | Meaning |
|---|---|---|
| 401 | `UNAUTHORIZED` | Missing or invalid API key |
| 400 | `INVALID_INPUT` | Missing required field or invalid `entity_type` |
| 400 | `UNSUPPORTED_DOCUMENT_TYPE` | File type not PDF/JPG/PNG |
| 413 | `FILE_TOO_LARGE` | File exceeds 10MB |
| 422 | `INSUFFICIENT_DOCUMENTS` | No files submitted |
| 500 | `REDACTION_FAILED` | Presidio error — safe to retry |
| 500 | `ANALYSIS_FAILED` | Claude API error or invalid JSON response — safe to retry |
| 503 | `SERVICE_UNAVAILABLE` | Unexpected failure |

### GET /health

Returns `200` always. Check `services` fields for sidecar health.

## Architecture

```
Client → proxy (Express)
           ├── sanitise.ts → presidio-analyzer  (text PDFs)
           │              → presidio-image-redactor (images / scanned PDFs)
           └── analyse.ts  → Claude API (claude-sonnet-4-6)
```

The proxy never writes files to disk — all buffers are handled in memory via Multer's `memoryStorage`.
