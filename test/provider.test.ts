import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { afterAll, describe, expect, it } from 'vitest';
import {
  AccountSASPermissions,
  AccountSASResourceTypes,
  AccountSASServices,
  StorageSharedKeyCredential,
  generateAccountSASQueryParameters,
} from '@azure/storage-blob';
import { init } from '../src';
import {
  ACCOUNT,
  ACCOUNT_KEY,
  CONNECTION_STRING,
  SERVICE_URL,
  adminClient,
  blobExists,
  bufferFile,
  keyOptions,
  readBlob,
  streamFile,
  uniqueContainer,
} from './helpers';

const created: string[] = [];
const container = () => {
  const name = uniqueContainer();
  created.push(name);
  return name;
};

afterAll(async () => {
  await Promise.all(created.map((name) => adminClient().getContainerClient(name).deleteIfExists()));
});

const metaOf = (file: { provider_metadata?: unknown }) =>
  file.provider_metadata as { container: string; blobName: string };

describe('uploads', () => {
  it('uploads a stream with content type, cache control and metadata', async () => {
    const c = container();
    const provider = init(keyOptions(c, { basePath: 'uploads', cacheControl: 'public, max-age=60' }));
    const file = streamFile('hello stream');

    await provider.uploadStream(file);

    expect(metaOf(file)).toEqual({ container: c, blobName: `uploads/${file.hash}.png` });
    expect(file.url).toBe(`${SERVICE_URL}/${c}/uploads/${file.hash}.png`);
    const { content, props } = await readBlob(c, metaOf(file).blobName);
    expect(content).toBe('hello stream');
    expect(props.contentType).toBe('image/png');
    expect(props.cacheControl).toBe('public, max-age=60');
  });

  it('uploads a buffer-only file, as Strapi upload() and other plugins send', async () => {
    const c = container();
    const provider = init(keyOptions(c));
    const file = bufferFile('hello buffer');

    await provider.upload(file);

    expect((await readBlob(c, metaOf(file).blobName)).content).toBe('hello buffer');
  });

  it('accepts a Uint8Array buffer', async () => {
    const c = container();
    const file = bufferFile('x', { buffer: new Uint8Array([104, 105]) });
    await init(keyOptions(c)).upload(file);
    expect((await readBlob(c, metaOf(file).blobName)).content).toBe('hi');
  });

  it('streams a file larger than one block intact', async () => {
    const c = container();
    const provider = init(keyOptions(c, { uploadOptions: { bufferSize: 256 * 1024, maxConcurrency: 3 } }));
    const body = randomBytes(1024 * 1024 + 123);
    const file = streamFile('', { stream: Readable.from(body) });

    await provider.uploadStream(file);

    const downloaded = await adminClient().getContainerClient(c).getBlobClient(metaOf(file).blobName).downloadToBuffer();
    expect(downloaded.equals(body)).toBe(true);
  });

  it('keeps folder paths with spaces readable through the public URL', async () => {
    const c = container();
    const provider = init(keyOptions(c, { containerAccessLevel: 'blob' }));
    const file = streamFile('folder', { path: 'my folder/ünï' });

    await provider.uploadStream(file);

    expect(metaOf(file).blobName).toBe(`my folder/ünï/${file.hash}.png`);
    const res = await fetch(file.url as string);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('folder');
  });

  it('passes actionOptions through to Azure', async () => {
    const c = container();
    const file = streamFile('meta');
    await init(keyOptions(c)).uploadStream(file, {
      metadata: { source: 'strapi' },
      blobHTTPHeaders: { blobContentDisposition: 'inline' },
    });
    const { props } = await readBlob(c, metaOf(file).blobName);
    expect(props.metadata).toEqual({ source: 'strapi' });
    expect(props.contentDisposition).toBe('inline');
  });
});

describe('delete', () => {
  it('deletes an uploaded file', async () => {
    const c = container();
    const provider = init(keyOptions(c));
    const file = streamFile('bye');
    await provider.uploadStream(file);

    await provider.delete(file);

    expect(await blobExists(c, metaOf(file).blobName)).toBe(false);
  });

  it('does not throw when the blob is already gone', async () => {
    const c = container();
    const provider = init(keyOptions(c));
    const file = streamFile('gone');
    await provider.uploadStream(file);
    await adminClient().getContainerClient(c).getBlobClient(metaOf(file).blobName).delete();

    await expect(provider.delete(file)).resolves.toBeUndefined();
  });

  it('finds the blob from stored metadata after basePath changes', async () => {
    const c = container();
    const file = streamFile('moved');
    await init(keyOptions(c, { basePath: 'old' })).uploadStream(file);

    await init(keyOptions(c, { basePath: 'new' })).delete(file);

    expect(await blobExists(c, `old/${file.hash}.png`)).toBe(false);
  });

  it('falls back to the URL when metadata is missing', async () => {
    const c = container();
    const file = streamFile('url only');
    await init(keyOptions(c, { basePath: 'old' })).uploadStream(file);
    const blobName = metaOf(file).blobName;
    delete file.provider_metadata;

    await init(keyOptions(c, { basePath: 'new' })).delete(file);

    expect(await blobExists(c, blobName)).toBe(false);
  });

  it('resolves CDN URLs back to the blob', async () => {
    const c = container();
    const options = keyOptions(c, { cdnBaseURL: 'https://cdn.example.com/', cdnPathIncludesContainer: false });
    const provider = init(options);
    const file = streamFile('cdn');
    await provider.uploadStream(file);
    expect(file.url).toBe(`https://cdn.example.com/${file.hash}.png`);
    const blobName = metaOf(file).blobName;
    delete file.provider_metadata;

    await provider.delete(file);

    expect(await blobExists(c, blobName)).toBe(false);
  });
});

describe('private containers', () => {
  it('serves files only through signed URLs', async () => {
    const c = container();
    const provider = init(keyOptions(c, { privateContainer: true, signedUrlExpiresIn: 60 }));
    const file = streamFile('secret');
    await provider.uploadStream(file);

    expect(provider.isPrivate()).toBe(true);
    expect((await fetch(file.url as string)).status).not.toBe(200);

    const { url } = await provider.getSignedUrl(file);
    const params = new URL(url).searchParams;
    expect(params.get('sp')).toBe('r');
    const res = await fetch(url);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('secret');
  });

  it('signed URLs cannot write or delete', async () => {
    const c = container();
    const provider = init(keyOptions(c, { privateContainer: true }));
    const file = streamFile('read only');
    await provider.uploadStream(file);
    const { url } = await provider.getSignedUrl(file);

    const res = await fetch(url, { method: 'DELETE' });

    expect(res.status).toBe(403);
    expect(await blobExists(c, metaOf(file).blobName)).toBe(true);
  });
});

describe('other auth methods', () => {
  it('works with a connection string', async () => {
    const c = container();
    const provider = init({
      containerName: c,
      auth: { type: 'connectionString', connectionString: CONNECTION_STRING },
      createContainerIfNotExists: true,
      privateContainer: true,
    });
    const file = bufferFile('conn');
    await provider.upload(file);
    expect(file.url).toBe(`${SERVICE_URL}/${c}/${file.hash}.webp`);

    const signed = await fetch((await provider.getSignedUrl(file)).url);
    expect(await signed.text()).toBe('conn');

    await provider.delete(file);
    expect(await blobExists(c, metaOf(file).blobName)).toBe(false);
  });

  it('works with a SAS token and keeps it out of stored URLs', async () => {
    const c = container();
    await adminClient().createContainer(c);
    const sas = generateAccountSASQueryParameters(
      {
        expiresOn: new Date(Date.now() + 60 * 60 * 1000),
        permissions: AccountSASPermissions.parse('rwdlc'),
        resourceTypes: AccountSASResourceTypes.parse('sco').toString(),
        services: AccountSASServices.parse('b').toString(),
      },
      new StorageSharedKeyCredential(ACCOUNT, ACCOUNT_KEY)
    ).toString();

    const provider = init({
      account: ACCOUNT,
      serviceBaseURL: SERVICE_URL,
      containerName: c,
      auth: { type: 'sasToken', sasToken: `?${sas}` },
      privateContainer: true,
    });
    const file = streamFile('sas');
    await provider.uploadStream(file);

    expect(file.url).not.toContain('sig=');
    const signed = await provider.getSignedUrl(file);
    expect(await (await fetch(signed.url)).text()).toBe('sas');

    await provider.delete(file);
    expect(await blobExists(c, metaOf(file).blobName)).toBe(false);
  });
});

describe('container creation', () => {
  it('creates a public-read container once, even under concurrent uploads', async () => {
    const c = container();
    const provider = init(keyOptions(c, { containerAccessLevel: 'blob' }));
    const files = [streamFile('1'), streamFile('2'), streamFile('3')];

    await Promise.all(files.map((f) => provider.uploadStream(f)));

    const res = await fetch(files[0].url as string);
    expect(res.status).toBe(200);
  });

  it('reports a missing container clearly when creation is off', async () => {
    const provider = init(keyOptions(uniqueContainer(), { createContainerIfNotExists: false }));
    await expect(provider.uploadStream(streamFile('x'))).rejects.toThrow(/ContainerNotFound|does not exist/);
  });
});
