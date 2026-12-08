import { describe, expect, it, vi } from 'vitest';
import {
  AnonymousCredential,
  BlobServiceClient,
  StorageSharedKeyCredential,
} from '@azure/storage-blob';
import {
  ClientCertificateCredential,
  ClientSecretCredential,
  DefaultAzureCredential,
  ManagedIdentityCredential,
  WorkloadIdentityCredential,
} from '@azure/identity';
import { ConfigError, resolveOptions } from '../src/config';
import { createServiceClient, createTokenCredential } from '../src/client';
import { buildBlobName, createUrlMapper, resolveBlobRef } from '../src/paths';
import { createSigner, signModeFor } from '../src/sas';
import { init } from '../src';

const base = {
  account: 'acct',
  containerName: 'media',
  auth: { type: 'accountKey', accountKey: 'a2V5' },
} as const;

describe('resolveOptions', () => {
  it('applies defaults and trims values', () => {
    const o = resolveOptions({ ...base, containerName: '  media ', basePath: '/uploads/' });
    expect(o).toMatchObject({
      containerName: 'media',
      basePath: 'uploads',
      privateContainer: false,
      signedUrlExpiresIn: 900,
      cdnPathIncludesContainer: true,
      createContainerIfNotExists: false,
      containerAccessLevel: 'private',
      bufferSize: 4 * 1024 * 1024,
      maxConcurrency: 5,
    });
  });

  it('strips trailing slashes from service and CDN URLs', () => {
    const o = resolveOptions({
      ...base,
      serviceBaseURL: 'https://acct.blob.core.windows.net///',
      cdnBaseURL: 'https://cdn.example.com/',
    });
    expect(o.serviceBaseURL).toBe('https://acct.blob.core.windows.net');
    expect(o.cdnBaseURL).toBe('https://cdn.example.com');
  });

  it('parses env-style strings for booleans and numbers', () => {
    const o = resolveOptions({
      ...base,
      privateContainer: 'true' as unknown as boolean,
      cdnPathIncludesContainer: 'false' as unknown as boolean,
      signedUrlExpiresIn: '60' as unknown as number,
    });
    expect(o.privateContainer).toBe(true);
    expect(o.cdnPathIncludesContainer).toBe(false);
    expect(o.signedUrlExpiresIn).toBe(60);
  });

  it.each([
    [{ ...base, containerName: '' }, /containerName/],
    [{ ...base, auth: undefined }, /"auth" is required/],
    [{ ...base, auth: { type: 'nope' } }, /Unknown auth type/],
    [{ ...base, auth: { type: 'accountKey', accountKey: ' ' } }, /auth.accountKey/],
    [{ ...base, account: undefined }, /"account" is required/],
    [{ ...base, auth: { type: 'servicePrincipal', tenantId: 't' } }, /auth.clientId, auth.clientSecret/],
    [{ ...base, signedUrlExpiresIn: -1 }, /signedUrlExpiresIn/],
    [{ ...base, cdnBaseURL: 'not a url' }, /cdnBaseURL/],
    [{ ...base, containerAccessLevel: 'public' }, /containerAccessLevel/],
  ])('rejects invalid config %#', (raw, message) => {
    expect(() => resolveOptions(raw)).toThrow(ConfigError);
    expect(() => resolveOptions(raw)).toThrow(message);
  });

  it('allows a connection string without an account name', () => {
    expect(() =>
      resolveOptions({ containerName: 'm', auth: { type: 'connectionString', connectionString: 'x' } })
    ).not.toThrow();
  });
});

describe('buildBlobName', () => {
  const o = resolveOptions({ ...base, basePath: 'uploads' });

  it('joins base path, folder path and file name without stray slashes', () => {
    expect(buildBlobName(o, { hash: 'a_1', ext: '.png' })).toBe('uploads/a_1.png');
    expect(buildBlobName(o, { hash: 'a_1', ext: '.png', path: '/team//x/' })).toBe('uploads/team/x/a_1.png');
  });

  it('never starts with a slash when base path is empty', () => {
    const empty = resolveOptions(base);
    expect(buildBlobName(empty, { hash: 'a_1', ext: '.png' })).toBe('a_1.png');
  });
});

describe('url mapper', () => {
  const root = 'https://acct.blob.core.windows.net';

  it('builds service URLs and reads them back', () => {
    const m = createUrlMapper(resolveOptions(base), root);
    const url = m.publicUrl('media', 'uploads/my file.png');
    expect(url).toBe(`${root}/media/uploads/my%20file.png`);
    expect(m.blobNameFromUrl(`${url}?sv=x`, 'media')).toBe('uploads/my file.png');
  });

  it('uses the CDN with and without the container segment', () => {
    const withC = createUrlMapper(resolveOptions({ ...base, cdnBaseURL: 'https://cdn.x' }), root);
    expect(withC.publicUrl('media', 'a.png')).toBe('https://cdn.x/media/a.png');

    const without = createUrlMapper(
      resolveOptions({ ...base, cdnBaseURL: 'https://cdn.x', cdnPathIncludesContainer: false }),
      root
    );
    expect(without.publicUrl('media', 'a.png')).toBe('https://cdn.x/a.png');
    expect(without.blobNameFromUrl('https://cdn.x/a.png', 'media')).toBe('a.png');
    expect(without.blobNameFromUrl(`${root}/media/a.png`, 'media')).toBe('a.png');
  });

  it('ignores URLs from other hosts', () => {
    const m = createUrlMapper(resolveOptions(base), root);
    expect(m.blobNameFromUrl('/uploads/a.png', 'media')).toBeUndefined();
    expect(m.blobNameFromUrl('https://other.host/media/a.png', 'media')).toBeUndefined();
  });

  it('resolves blob refs from metadata, then URL, then naming rule', () => {
    const o = resolveOptions({ ...base, basePath: 'new-path' });
    const m = createUrlMapper(o, root);
    const meta = { container: 'old', blobName: 'old-path/a.png' };
    expect(resolveBlobRef(o, m, { hash: 'a', ext: '.png', provider_metadata: meta })).toEqual(meta);
    expect(resolveBlobRef(o, m, { hash: 'a', ext: '.png', url: `${root}/media/old-path/a.png` })).toEqual({
      container: 'media',
      blobName: 'old-path/a.png',
    });
    expect(resolveBlobRef(o, m, { hash: 'a', ext: '.png' })).toEqual({
      container: 'media',
      blobName: 'new-path/a.png',
    });
  });
});

describe('credentials', () => {
  it.each([
    [{ type: 'managedIdentity' }, ManagedIdentityCredential],
    [{ type: 'managedIdentity', clientId: 'id' }, ManagedIdentityCredential],
    [{ type: 'workloadIdentity', clientId: 'id', tenantId: 't', tokenFilePath: '/tmp/token' }, WorkloadIdentityCredential],
    [{ type: 'servicePrincipal', tenantId: 't', clientId: 'c', clientSecret: 's' }, ClientSecretCredential],
    [{ type: 'clientCertificate', tenantId: 't', clientId: 'c', certificatePath: '/tmp/c.pem' }, ClientCertificateCredential],
    [{ type: 'defaultAzureCredential' }, DefaultAzureCredential],
  ])('creates the right token credential for %o', (auth, Expected) => {
    // Tests load identity's ESM build while src requires its CJS build, so compare names.
    expect(createTokenCredential(auth as never)?.constructor.name).toBe(Expected.name);
  });

  it('passes a custom token credential through untouched', () => {
    const credential = { getToken: async () => null };
    expect(createTokenCredential({ type: 'tokenCredential', credential })).toBe(credential);
  });

  it('builds clients with the matching credential and sign mode', () => {
    const key = createServiceClient(resolveOptions(base));
    expect(key.credential).toBeInstanceOf(StorageSharedKeyCredential);
    expect(signModeFor(key)).toBe('sharedKey');

    const sas = createServiceClient(resolveOptions({ ...base, auth: { type: 'sasToken', sasToken: '?sv=1&sig=x' } }));
    expect(sas.credential).toBeInstanceOf(AnonymousCredential);
    expect(sas.url).toContain('?sv=1&sig=x');
    expect(signModeFor(sas)).toBe('staticSas');

    const token = createServiceClient(resolveOptions({ ...base, auth: { type: 'managedIdentity' } }));
    expect(signModeFor(token)).toBe('userDelegation');
  });
});

describe('user delegation signing', () => {
  const fakeClient = () => {
    const getUserDelegationKey = vi.fn(async (startsOn: Date, expiresOn: Date) => ({
      signedObjectId: 'oid',
      signedTenantId: 'tid',
      signedStartsOn: startsOn,
      signedExpiresOn: expiresOn,
      signedService: 'b',
      signedVersion: '2025-01-05',
      value: Buffer.from('delegation-key').toString('base64'),
    }));
    const client = {
      url: 'https://acct.blob.core.windows.net/',
      accountName: 'acct',
      credential: { getToken: async () => null },
      getUserDelegationKey,
    } as unknown as BlobServiceClient;
    return { client, getUserDelegationKey };
  };

  it('signs read-only URLs and reuses one delegation key', async () => {
    const { client, getUserDelegationKey } = fakeClient();
    const signer = createSigner(client, resolveOptions({ ...base, signedUrlExpiresIn: 120 }));
    const [a, b] = await Promise.all([signer.sasFor('media', 'a.png'), signer.sasFor('media', 'b.png')]);
    await signer.sasFor('media', 'c.png');

    const params = new URLSearchParams(a);
    expect(params.get('sp')).toBe('r');
    expect(params.get('skoid')).toBe('oid');
    expect(params.get('sr')).toBe('b');
    expect(a).not.toBe(b);
    expect(getUserDelegationKey).toHaveBeenCalledTimes(1);
  });
});

describe('init', () => {
  it('fails fast when private mode has no way to sign', () => {
    expect(() =>
      init({ ...base, auth: { type: 'sasToken', sasToken: ' ' }, privateContainer: true } as never)
    ).toThrow(ConfigError);
  });

  it('implements the Strapi provider contract', () => {
    const provider = init({ ...base });
    for (const method of ['upload', 'uploadStream', 'replace', 'replaceStream', 'delete', 'isPrivate', 'getSignedUrl'] as const) {
      expect(typeof provider[method]).toBe('function');
    }
    expect(provider.isPrivate()).toBe(false);
  });

  it('rejects files with neither stream nor buffer', async () => {
    await expect(init({ ...base }).upload({ hash: 'x', ext: '.png' })).rejects.toThrow(/neither a stream nor a buffer/);
  });
});
