import type { BlockBlobParallelUploadOptions, BlockBlobUploadStreamOptions } from '@azure/storage-blob';
import { createServiceClient } from './client';
import { ConfigError, PACKAGE_NAME, resolveOptions } from './config';
import { buildBlobName, createUrlMapper, resolveBlobRef } from './paths';
import { createSigner } from './sas';
import type { ActionOptions, ProviderOptions, StrapiFile, UploadProvider } from './types';

export type {
  ActionOptions,
  AuthOptions,
  AuthType,
  ContainerAccessLevel,
  ProviderMetadata,
  ProviderOptions,
  StrapiFile,
  UploadProvider,
} from './types';
export { ConfigError } from './config';

const compact = <T extends Record<string, unknown>>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined && v !== '')) as T;

export const init = (providerOptions: ProviderOptions): UploadProvider => {
  const options = resolveOptions(providerOptions);
  const client = createServiceClient(options);
  const mapper = createUrlMapper(options, client.url);
  const signer = createSigner(client, options);
  const container = client.getContainerClient(options.containerName);

  if (options.privateContainer && signer.mode === 'staticSas' && !new URL(client.url).search) {
    throw new ConfigError('privateContainer needs a credential that can sign URLs.');
  }

  let containerReady: Promise<void> | undefined;
  const ensureContainer = () => {
    if (!options.createContainerIfNotExists) return Promise.resolve();
    containerReady ??= container
      .createIfNotExists(options.containerAccessLevel === 'private' ? {} : { access: options.containerAccessLevel })
      .then(
        () => undefined,
        (error: unknown) => {
          containerReady = undefined;
          throw error;
        }
      );
    return containerReady;
  };

  const put = async (file: StrapiFile, actionOptions: ActionOptions = {}) => {
    if (!file.stream && !file.buffer) {
      throw new Error(`[${PACKAGE_NAME}] File "${file.name ?? file.hash}" has neither a stream nor a buffer.`);
    }
    await ensureContainer();

    const blobName = buildBlobName(options, file);
    const blob = container.getBlockBlobClient(blobName);
    const common = compact({
      blobHTTPHeaders: compact({
        blobContentType: file.mime,
        blobCacheControl: options.cacheControl,
        ...actionOptions.blobHTTPHeaders,
      }),
      metadata: actionOptions.metadata,
      tags: actionOptions.tags,
      tier: actionOptions.tier,
    });

    if (file.stream) {
      await blob.uploadStream(
        file.stream,
        options.bufferSize,
        options.maxConcurrency,
        common as BlockBlobUploadStreamOptions
      );
    } else {
      const buffer = Buffer.isBuffer(file.buffer) ? file.buffer : Buffer.from(file.buffer as Uint8Array);
      await blob.uploadData(buffer, {
        ...(common as BlockBlobParallelUploadOptions),
        blockSize: options.bufferSize,
        concurrency: options.maxConcurrency,
      });
    }

    file.url = mapper.publicUrl(options.containerName, blobName);
    file.provider_metadata = {
      ...(file.provider_metadata ?? {}),
      container: options.containerName,
      blobName,
    };
  };

  return {
    upload: (file, actionOptions) => put(file, actionOptions),
    uploadStream: (file, actionOptions) => put(file, actionOptions),

    async delete(file) {
      const ref = resolveBlobRef(options, mapper, file);
      await client
        .getContainerClient(ref.container)
        .getBlobClient(ref.blobName)
        .deleteIfExists({ deleteSnapshots: 'include' });
    },

    isPrivate: () => options.privateContainer,

    async getSignedUrl(file) {
      const ref = resolveBlobRef(options, mapper, file);
      const sas = await signer.sasFor(ref.container, ref.blobName);
      return { url: `${mapper.publicUrl(ref.container, ref.blobName)}?${sas}` };
    },
  };
};
