# Search API Documentation

The SoroWill Search API lets authenticated users and beneficiaries query wills, audit events, and verification records with structured query syntax and filters.

## Endpoint

`GET /api/v1/search`

## Query Syntax

| Parameter | Type | Description |
| --- | --- | --- |
| `q` | string | Free-text search across will title, identifier, and beneficiary alias. Supports quoted phrases (e.g. `"family trust"`). |
| `status` | string | Filter by will lifecycle state (`draft`, `active`, `claimable`, `claimed`). |
| `role` | string | Filter by caller relationship (`owner`, `beneficiary`, `guardian`). |
| `from` / `to` | ISO 8601 | Inclusive UTC timestamp range filter. |
| `limit` / `cursor` | integer / string | Cursor-based pagination controls (default `limit=20`, max `100`). |

## Examples

```bash
curl -s "https://app.sorowill.example/api/v1/search?q=trust&status=active&limit=10" \
  -H "Authorization: Bearer <token>"
```

```json
{
  "items": [
    {
      "willId": "will-001",
      "title": "Primary Family Trust",
      "status": "active",
      "updatedAt": "2026-12-18T10:00:00.000Z"
    }
  ],
  "nextCursor": null
}
```
