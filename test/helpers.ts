import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { BlobServiceClient, StorageSharedKeyCredential } from '@azure/storage-blob';
import { AZURITE_PORT } from './azurite.setup';
import type { ProviderOptions, StrapiFile } from '../src';

// Azurite's published development credentials, not a secret.
export const ACCOUNT = 'devstoreaccount1';
export const ACCOUNT_KEY =
  'Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==';
export const SERVICE_URL = `http://127.0.0.1:${AZURITE_PORT}/${ACCOUNT}`;
export const CONNECTION_STRING = `DefaultEndpointsProtocol=http;AccountName=${ACCOUNT};AccountKey=${ACCOUNT_KEY};BlobEndpoint=${SERVICE_URL};`;

export const adminClient = () =>
  new BlobServiceClient(SERVICE_URL, new StorageSharedKeyCredential(ACCOUNT, ACCOUNT_KEY));

export const uniqueContainer = () => `test-${randomUUID().slice(0, 8)}`;

export const keyOptions = (containerName: string, extra: Partial<ProviderOptions> = {}): ProviderOptions => ({
  account: ACCOUNT,
  containerName,
  serviceBaseURL: SERVICE_URL,
  auth: { type: 'accountKey', accountKey: ACCOUNT_KEY },
  createContainerIfNotExists: true,
  ...extra,
});

export const streamFile = (body: string | Buffer, extra: Partial<StrapiFile> = {}): StrapiFile => ({
  name: 'photo.png',
  hash: `photo_${randomUUID().slice(0, 8)}`,
  ext: '.png',
  mime: 'image/png',
  stream: Readable.from(Buffer.from(body)),
  ...extra,
});

export const bufferFile = (body: string | Buffer, extra: Partial<StrapiFile> = {}): StrapiFile => ({
  name: 'photo.webp',
  hash: `photo_${randomUUID().slice(0, 8)}`,
  ext: '.webp',
  mime: 'image/webp',
  buffer: Buffer.from(body),
  ...extra,
});

export const blobExists = (containerName: string, blobName: string) =>
  adminClient().getContainerClient(containerName).getBlobClient(blobName).exists();

export const readBlob = async (containerName: string, blobName: string) => {
  const blob = adminClient().getContainerClient(containerName).getBlobClient(blobName);
  const [content, props] = await Promise.all([blob.downloadToBuffer(), blob.getProperties()]);
  return { content: content.toString(), props };
};
