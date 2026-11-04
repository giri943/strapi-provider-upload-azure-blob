import {
  BlobSASPermissions,
  BlobServiceClient,
  SASProtocol,
  StorageSharedKeyCredential,
  generateBlobSASQueryParameters,
  type UserDelegationKey,
} from '@azure/storage-blob';
import { ConfigError, type ResolvedOptions } from './config';

// Tolerates clock drift between this server and Azure.
const CLOCK_SKEW_MS = 5 * 60 * 1000;
const DELEGATION_KEY_LIFETIME_MS = 24 * 60 * 60 * 1000;

const isTokenCredential = (credential: unknown) =>
  !!credential && typeof (credential as { getToken?: unknown }).getToken === 'function';

export type SignMode = 'sharedKey' | 'userDelegation' | 'staticSas';

export const signModeFor = (client: BlobServiceClient): SignMode => {
  if (client.credential instanceof StorageSharedKeyCredential) return 'sharedKey';
  if (isTokenCredential(client.credential)) return 'userDelegation';
  return 'staticSas';
};

export const createSigner = (client: BlobServiceClient, options: ResolvedOptions) => {
  const mode = signModeFor(client);
  const staticSas = new URL(client.url).search.replace(/^\?/, '');
  let delegation: { key: UserDelegationKey; expiresAt: number } | undefined;
  let pendingDelegation: Promise<UserDelegationKey> | undefined;

  const delegationKey = async (neededUntil: number): Promise<UserDelegationKey> => {
    if (delegation && delegation.expiresAt > neededUntil + CLOCK_SKEW_MS) return delegation.key;
    pendingDelegation ??= (async () => {
      const startsOn = new Date(Date.now() - CLOCK_SKEW_MS);
      const expiresOn = new Date(Math.max(Date.now() + DELEGATION_KEY_LIFETIME_MS, neededUntil + CLOCK_SKEW_MS));
      const key = await client.getUserDelegationKey(startsOn, expiresOn);
      delegation = { key, expiresAt: expiresOn.getTime() };
      return key;
    })().finally(() => {
      pendingDelegation = undefined;
    });
    return pendingDelegation;
  };

  return {
    mode,
    /** Returns a read-only SAS query string (without "?") for one blob. */
    async sasFor(containerName: string, blobName: string): Promise<string> {
      if (mode === 'staticSas') {
        if (!staticSas) {
          throw new ConfigError('privateContainer needs a credential that can sign URLs.');
        }
        return staticSas;
      }

      const expiresOn = new Date(Date.now() + options.signedUrlExpiresIn * 1000);
      const values = {
        containerName,
        blobName,
        permissions: BlobSASPermissions.parse('r'),
        startsOn: new Date(Date.now() - CLOCK_SKEW_MS),
        expiresOn,
        protocol: SASProtocol.HttpsAndHttp,
      };

      if (mode === 'sharedKey') {
        return generateBlobSASQueryParameters(values, client.credential as StorageSharedKeyCredential).toString();
      }
      const key = await delegationKey(expiresOn.getTime());
      return generateBlobSASQueryParameters(values, key, client.accountName).toString();
    },
  };
};
