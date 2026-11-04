import {
  AnonymousCredential,
  BlobServiceClient,
  StorageSharedKeyCredential,
} from '@azure/storage-blob';
import type { TokenCredential } from '@azure/identity';
import type { ResolvedOptions } from './config';
import type { AuthOptions } from './types';

// Loaded lazily so key, SAS and connection-string setups never import @azure/identity.
const identity = () => require('@azure/identity') as typeof import('@azure/identity');

export const defaultServiceUrl = (options: ResolvedOptions) =>
  options.serviceBaseURL ?? `https://${options.account}.blob.core.windows.net`;

export const createTokenCredential = (auth: AuthOptions): TokenCredential | undefined => {
  switch (auth.type) {
    case 'managedIdentity': {
      const { ManagedIdentityCredential } = identity();
      return auth.clientId ? new ManagedIdentityCredential({ clientId: auth.clientId }) : new ManagedIdentityCredential();
    }
    case 'workloadIdentity': {
      const { WorkloadIdentityCredential } = identity();
      return new WorkloadIdentityCredential({
        clientId: auth.clientId,
        tenantId: auth.tenantId,
        tokenFilePath: auth.tokenFilePath,
      });
    }
    case 'servicePrincipal': {
      const { ClientSecretCredential } = identity();
      return new ClientSecretCredential(auth.tenantId, auth.clientId, auth.clientSecret);
    }
    case 'clientCertificate': {
      const { ClientCertificateCredential } = identity();
      return new ClientCertificateCredential(auth.tenantId, auth.clientId, {
        certificatePath: auth.certificatePath,
        certificatePassword: auth.certificatePassword,
      });
    }
    case 'defaultAzureCredential': {
      const { DefaultAzureCredential } = identity();
      return new DefaultAzureCredential({
        managedIdentityClientId: auth.managedIdentityClientId,
        tenantId: auth.tenantId,
      });
    }
    case 'tokenCredential':
      return auth.credential;
    default:
      return undefined;
  }
};

const withSas = (url: string, sasToken: string) => {
  const token = sasToken.replace(/^\?/, '');
  return `${url}${url.includes('?') ? '&' : '?'}${token}`;
};

export const createServiceClient = (options: ResolvedOptions): BlobServiceClient => {
  const { auth } = options;
  switch (auth.type) {
    case 'connectionString':
      return BlobServiceClient.fromConnectionString(auth.connectionString);
    case 'accountKey':
      return new BlobServiceClient(
        defaultServiceUrl(options),
        new StorageSharedKeyCredential(options.account as string, auth.accountKey)
      );
    case 'sasToken':
      return new BlobServiceClient(withSas(defaultServiceUrl(options), auth.sasToken), new AnonymousCredential());
    default:
      return new BlobServiceClient(defaultServiceUrl(options), createTokenCredential(auth));
  }
};
