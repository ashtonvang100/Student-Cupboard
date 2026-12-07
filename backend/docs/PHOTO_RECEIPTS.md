# Staff photo receipts

These endpoints use the existing staff bearer-token middleware. A submission requires an open scan session owned by the submitting staff member and an area in its saved manifest. Staff with a receipt ID can read its metadata or photo bytes, including after the session closes. The receipt does not represent inventory analysis or a stock update.

## Submit

`POST /api/inventory/photo-receipts` accepts multipart form data and a UUID `Idempotency-Key` header.

| Form field  | Value                                             |
| ----------- | ------------------------------------------------- |
| `sessionId` | One scan session UUID                             |
| `areaId`    | One storage area UUID in that session             |
| `images`    | Repeated file field, 1–5 JPEG, PNG, or WebP files |

Each image may be up to 8 MiB, the images together up to 24 MiB, and the multipart request up to 26 MiB. Image bytes are decoded and validated. The original bytes supplied in the request are preserved.

A new receipt returns `201`. Retrying the same ordered images, session, and area under the same actor and key returns `200` and the original receipt, including after session closure. Changing those inputs under the same key returns `409 IDEMPOTENCY_CONFLICT`. A successful response includes the metadata URL in `Location`.

```json
{
  "data": {
    "id": "<receipt UUID>",
    "sessionId": "<session UUID>",
    "areaId": "<area UUID>",
    "createdAt": "2026-12-07T20:00:00.000Z",
    "photos": [
      {
        "position": 1,
        "contentType": "image/jpeg",
        "size": 122880,
        "sha256": "<64 hexadecimal characters>"
      }
    ]
  }
}
```

## Verify or retrieve

- `GET /api/inventory/photo-receipts/:receiptId` returns the same JSON metadata.
- `GET /api/inventory/photo-receipts/:receiptId/photos/:position` returns the original bytes with their validated image content type. Positions start at 1.
- The responses are marked `Cache-Control: no-store`. Both routes require authorized staff credentials.

## Storage

Migration `0005_photo_receipts` adds `inventory_photo_receipts` and `inventory_receipt_photos`. The receipt references the existing session/area manifest. Each file row references the receipt and stores the original image as PostgreSQL `bytea`, its content type, and its SHA-256 checksum. File size is derived from the stored bytes.

Receipt metadata and every file commit in the same PostgreSQL transaction. A failed write rolls back the entire submission. Retrying after a lost response uses the same actor/key pair, so a committed submission returns its original receipt. There is no separate storage directory or service to configure. PostgreSQL data, backups, and disk use include the photos. Use this bounded workflow with test photos for the demo.
