# Changelog

## 1.0.2

Checked against Strapi 5.65.

- **Fix (private containers):** `getSignedUrl()` now returns URLs it does not own unchanged. Recent Strapi 5 releases sign links found in richtext fields by passing a bare `{ url, hash, ext }` to the provider, and treat a URL as the provider's when it comes back changed. Before this fix, every link in richtext (external sites, relative paths, other containers) was rewritten to a signed URL for a blob that does not exist.
- **New:** `replace()` and `replaceStream()`, which Strapi 5 calls on "Replace media". The new file overwrites the blob in place. The old blob is deleted only if its name changed, and only after the new one is written. Without these, Strapi deletes the old blob first, so a failed upload lost the file.
- Tests: Azurite gets more time to start on slow machines and reports early exits.

## 1.0.0

First release.

- Strapi v5 upload provider for Azure Blob Storage.
- Auth: account key, connection string, SAS token, managed identity, workload identity, service principal (secret or certificate), `DefaultAzureCredential`, custom `TokenCredential`.
- Private containers with read-only signed URLs (service SAS or user delegation SAS).
- CDN / Front Door URLs, with or without the container segment.
- `upload()` accepts buffers and `uploadStream()` accepts streams, per the Strapi provider contract.
- Deleting a blob that no longer exists is not an error. Blobs are found from `provider_metadata`, then the URL, then the naming rule.
- Config is validated at startup with clear error messages.
