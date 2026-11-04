import type { AuthOptions, ContainerAccessLevel, ProviderOptions } from './types';

export const PACKAGE_NAME = 'strapi-provider-upload-azure-blob';

export interface ResolvedOptions {
  account?: string;
  containerName: string;
  auth: AuthOptions;
  serviceBaseURL?: string;
  basePath: string;
  cdnBaseURL?: string;
  cdnPathIncludesContainer: boolean;
  privateContainer: boolean;
  signedUrlExpiresIn: number;
  cacheControl?: string;
  createContainerIfNotExists: boolean;
  containerAccessLevel: ContainerAccessLevel;
  bufferSize: number;
  maxConcurrency: number;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(`[${PACKAGE_NAME}] ${message}`);
    this.name = 'ConfigError';
  }
}

const REQUIRED_AUTH_FIELDS: Record<AuthOptions['type'], string[]> = {
  accountKey: ['accountKey'],
  connectionString: ['connectionString'],
  sasToken: ['sasToken'],
  managedIdentity: [],
  workloadIdentity: [],
  servicePrincipal: ['tenantId', 'clientId', 'clientSecret'],
  clientCertificate: ['tenantId', 'clientId', 'certificatePath'],
  defaultAzureCredential: [],
  tokenCredential: ['credential'],
};

const ACCESS_LEVELS: ContainerAccessLevel[] = ['private', 'blob', 'container'];

const text = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
};

const stripTrailingSlashes = (url?: string) => url?.replace(/\/+$/, '');

const toBool = (value: unknown, fallback: boolean): boolean => {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  return String(value).trim().toLowerCase() === 'true';
};

const toPositiveInt = (value: unknown, fallback: number, field: string): number => {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new ConfigError(`"${field}" must be a positive integer, got "${String(value)}".`);
  }
  return parsed;
};

const assertUrl = (value: string | undefined, field: string) => {
  if (!value) return;
  try {
    new URL(value);
  } catch {
    throw new ConfigError(`"${field}" is not a valid URL: "${value}".`);
  }
};

const resolveAuth = (raw: unknown): AuthOptions => {
  if (!raw || typeof raw !== 'object') {
    throw new ConfigError(
      `"auth" is required, e.g. { type: "accountKey", accountKey: "..." }. Supported types: ${Object.keys(REQUIRED_AUTH_FIELDS).join(', ')}.`
    );
  }
  const auth = { ...(raw as Record<string, unknown>) };
  const type = text(auth.type) as AuthOptions['type'] | undefined;
  if (!type || !(type in REQUIRED_AUTH_FIELDS)) {
    throw new ConfigError(
      `Unknown auth type "${String(auth.type)}". Supported types: ${Object.keys(REQUIRED_AUTH_FIELDS).join(', ')}.`
    );
  }
  auth.type = type;

  for (const [key, value] of Object.entries(auth)) {
    if (typeof value === 'string') auth[key] = text(value);
  }

  const missing = REQUIRED_AUTH_FIELDS[type].filter((field) => !auth[field]);
  if (missing.length) {
    throw new ConfigError(`auth type "${type}" requires: ${missing.map((m) => `auth.${m}`).join(', ')}.`);
  }
  return auth as unknown as AuthOptions;
};

export const resolveOptions = (raw: unknown): ResolvedOptions => {
  if (!raw || typeof raw !== 'object') {
    throw new ConfigError('providerOptions are required.');
  }
  const options = raw as ProviderOptions;

  const containerName = text(options.containerName);
  if (!containerName) throw new ConfigError('"containerName" is required.');

  const auth = resolveAuth(options.auth);
  const account = text(options.account);
  const serviceBaseURL = stripTrailingSlashes(text(options.serviceBaseURL));
  const cdnBaseURL = stripTrailingSlashes(text(options.cdnBaseURL));
  assertUrl(serviceBaseURL, 'serviceBaseURL');
  assertUrl(cdnBaseURL, 'cdnBaseURL');

  if (auth.type !== 'connectionString' && !account && !serviceBaseURL) {
    throw new ConfigError('"account" is required unless "serviceBaseURL" or a connection string is provided.');
  }
  if (auth.type === 'accountKey' && !account) {
    throw new ConfigError('"account" is required with auth type "accountKey".');
  }

  const containerAccessLevel = (text(options.containerAccessLevel) ?? 'private') as ContainerAccessLevel;
  if (!ACCESS_LEVELS.includes(containerAccessLevel)) {
    throw new ConfigError(`"containerAccessLevel" must be one of ${ACCESS_LEVELS.join(', ')}.`);
  }

  return {
    account,
    containerName,
    auth,
    serviceBaseURL,
    basePath: (text(options.basePath) ?? '').replace(/^\/+|\/+$/g, ''),
    cdnBaseURL,
    cdnPathIncludesContainer: toBool(options.cdnPathIncludesContainer, true),
    privateContainer: toBool(options.privateContainer, false),
    signedUrlExpiresIn: toPositiveInt(options.signedUrlExpiresIn, 900, 'signedUrlExpiresIn'),
    cacheControl: text(options.cacheControl),
    createContainerIfNotExists: toBool(options.createContainerIfNotExists, false),
    containerAccessLevel,
    bufferSize: toPositiveInt(options.uploadOptions?.bufferSize, 4 * 1024 * 1024, 'uploadOptions.bufferSize'),
    maxConcurrency: toPositiveInt(options.uploadOptions?.maxConcurrency, 5, 'uploadOptions.maxConcurrency'),
  };
};
