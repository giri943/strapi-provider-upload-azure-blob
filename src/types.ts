import type { TokenCredential } from '@azure/identity';
import type { Readable } from 'node:stream';

export type AuthOptions =
  | { type: 'accountKey'; accountKey: string }
  | { type: 'connectionString'; connectionString: string }
  | { type: 'sasToken'; sasToken: string }
  | { type: 'managedIdentity'; clientId?: string }
  | { type: 'workloadIdentity'; clientId?: string; tenantId?: string; tokenFilePath?: string }
  | { type: 'servicePrincipal'; tenantId: string; clientId: string; clientSecret: string }
  | {
      type: 'clientCertificate';
      tenantId: string;
      clientId: string;
      certificatePath: string;
      certificatePassword?: string;
    }
  | { type: 'defaultAzureCredential'; managedIdentityClientId?: string; tenantId?: string }
  | { type: 'tokenCredential'; credential: TokenCredential };

export type AuthType = AuthOptions['type'];

export type ContainerAccessLevel = 'private' | 'blob' | 'container';

export interface ProviderOptions {
  /** Storage account name. Optional when a connection string or serviceBaseURL identifies it. */
  account?: string;
  containerName: string;
  auth: AuthOptions;
  /** Defaults to https://<account>.blob.core.windows.net. Set for Azurite, sovereign clouds or private endpoints. */
  serviceBaseURL?: string;
  /** Folder prefix for every blob, e.g. "uploads". Empty by default. */
  basePath?: string;
  /** Public host that fronts the storage account, e.g. Azure Front Door. */
  cdnBaseURL?: string;
  /** Whether CDN URLs keep the container segment. Default true. */
  cdnPathIncludesContainer?: boolean;
  /** Serve files through short-lived signed URLs instead of public URLs. */
  privateContainer?: boolean;
  /** Lifetime of signed URLs in seconds. Default 900. */
  signedUrlExpiresIn?: number;
  /** Cache-Control header stored on every blob. */
  cacheControl?: string;
  createContainerIfNotExists?: boolean;
  /** Access level used only when the container is created by this provider. Default "private". */
  containerAccessLevel?: ContainerAccessLevel;
  uploadOptions?: {
    /** Block size in bytes for streamed uploads. Default 4 MiB. */
    bufferSize?: number;
    /** Parallel block uploads. Default 5. */
    maxConcurrency?: number;
  };
}

/** The subset of Strapi's file object this provider reads and writes. */
export interface StrapiFile {
  name?: string;
  hash: string;
  ext?: string;
  mime?: string;
  path?: string | null;
  size?: number;
  url?: string;
  buffer?: Buffer | Uint8Array;
  stream?: Readable;
  provider_metadata?: Record<string, unknown> | null;
  [key: string]: unknown;
}

export interface ProviderMetadata {
  container: string;
  blobName: string;
}

/** Optional per-call options passed through from Strapi's actionOptions. */
export interface ActionOptions {
  blobHTTPHeaders?: Record<string, string>;
  metadata?: Record<string, string>;
  tags?: Record<string, string>;
  tier?: string;
}

export interface UploadProvider {
  upload(file: StrapiFile, options?: ActionOptions): Promise<void>;
  uploadStream(file: StrapiFile, options?: ActionOptions): Promise<void>;
  /** Writes the new file, then removes the old blob if its name differs. Strapi 5 calls this on "Replace media". */
  replace(file: StrapiFile, oldFile: StrapiFile): Promise<void>;
  replaceStream(file: StrapiFile, oldFile: StrapiFile): Promise<void>;
  delete(file: StrapiFile): Promise<void>;
  isPrivate(): boolean;
  getSignedUrl(file: StrapiFile): Promise<{ url: string }>;
}
