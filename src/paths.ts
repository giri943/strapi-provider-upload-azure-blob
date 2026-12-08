import type { ResolvedOptions } from './config';
import type { ProviderMetadata, StrapiFile } from './types';

export const stripQuery = (url: string) => url.split('?')[0].split('#')[0];

export const stripTrailingSlashes = (url: string) => url.replace(/\/+$/, '');

const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');

const decodePath = (path: string) => path.split('/').map(decodeURIComponent).join('/');

export const buildBlobName = (options: ResolvedOptions, file: StrapiFile): string => {
  const segments = [options.basePath, file.path ?? '', `${file.hash}${file.ext ?? ''}`];
  return segments
    .join('/')
    .split('/')
    .filter((segment) => segment !== '')
    .join('/');
};

export interface UrlMapper {
  /** Public, unsigned URL for a blob, through the CDN when configured. */
  publicUrl(containerName: string, blobName: string): string;
  /** Recovers the blob name from a URL this provider produced, if it matches. */
  blobNameFromUrl(url: string, containerName: string): string | undefined;
}

export const createUrlMapper = (options: ResolvedOptions, serviceRoot: string): UrlMapper => {
  const root = stripTrailingSlashes(stripQuery(serviceRoot));

  const prefixes = (containerName: string) => {
    const containerPrefix = `${root}/${encodeURIComponent(containerName)}/`;
    const list = [containerPrefix];
    if (options.cdnBaseURL) {
      list.unshift(
        options.cdnPathIncludesContainer
          ? `${options.cdnBaseURL}/${encodeURIComponent(containerName)}/`
          : `${options.cdnBaseURL}/`
      );
    }
    return list;
  };

  return {
    publicUrl(containerName, blobName) {
      return `${prefixes(containerName)[0]}${encodePath(blobName)}`;
    },
    blobNameFromUrl(url, containerName) {
      const clean = stripQuery(url);
      for (const prefix of prefixes(containerName)) {
        if (clean.startsWith(prefix) && clean.length > prefix.length) {
          return decodePath(clean.slice(prefix.length));
        }
      }
      return undefined;
    },
  };
};

const isMetadata = (value: unknown): value is ProviderMetadata =>
  !!value &&
  typeof value === 'object' &&
  typeof (value as ProviderMetadata).container === 'string' &&
  typeof (value as ProviderMetadata).blobName === 'string';

/** Finds the blob for a file: stored metadata first, then its URL, then the naming rule. */
export const resolveBlobRef = (
  options: ResolvedOptions,
  mapper: UrlMapper,
  file: StrapiFile
): ProviderMetadata => {
  if (isMetadata(file.provider_metadata)) {
    return { container: file.provider_metadata.container, blobName: file.provider_metadata.blobName };
  }
  const fromUrl = file.url ? mapper.blobNameFromUrl(file.url, options.containerName) : undefined;
  return { container: options.containerName, blobName: fromUrl ?? buildBlobName(options, file) };
};

/**
 * Like resolveBlobRef, but undefined when the file has a URL this provider did not produce.
 * Strapi signs links found in richtext by passing a bare { url, hash, ext } and treats the URL
 * as the provider's only if it comes back changed, so foreign URLs must never map to a blob.
 */
export const ownedBlobRef = (
  options: ResolvedOptions,
  mapper: UrlMapper,
  file: StrapiFile
): ProviderMetadata | undefined => {
  if (isMetadata(file.provider_metadata) || !file.url) return resolveBlobRef(options, mapper, file);
  const fromUrl = mapper.blobNameFromUrl(file.url, options.containerName);
  return fromUrl === undefined ? undefined : { container: options.containerName, blobName: fromUrl };
};
