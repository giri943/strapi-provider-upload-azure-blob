# Changelog

## 1.0.0

First release.

- Strapi v5 upload provider for Azure Blob Storage.
- Auth: account key, connection string, SAS token, managed identity, workload identity, service principal (secret or certificate), `DefaultAzureCredential`, custom `TokenCredential`.
- Private containers with read-only signed URLs (service SAS or user delegation SAS).
- CDN / Front Door URLs, with or without the container segment.
- `upload()` accepts buffers and `uploadStream()` accepts streams, per the Strapi provider contract.
- Deleting a blob that no longer exists is not an error. Blobs are found from `provider_metadata`, then the URL, then the naming rule.
- Config is validated at startup with clear error messages.
