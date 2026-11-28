export type ProgressCallback = (
  stage: string,
  status: string,
  detail?: string | null,
  metadata?: Record<string, unknown>,
) => void;

export interface IdentityStore {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  delete?(key: string): Promise<void>;
  clear?(): Promise<void>;
  unlock?(userId: string, password: string): Promise<{ migrated: boolean; version: number }>;
  lock?(userId: string): void;
  isUnlocked?(userId: string): boolean;
  hasIdentity?(userId: string): Promise<boolean>;
  exportEncryptedBackup?(userId: string): Promise<string>;
  importEncryptedBackup?(userId: string, backup: string, password: string): Promise<{ imported: number; version: number }>;
}

export interface ApiRequestOptions {
  method?: string;
  body?: string;
  headers?: Record<string, string>;
}

export type ApiRequest = (path: string, options?: ApiRequestOptions) => Promise<any>;

export interface EncryptedEnvelope {
  protocol_version: '2.0';
  suite_id: 'pqc';
  message_id: string;
  [field: string]: unknown;
}

export interface EncryptedAttachment {
  ciphertext: Uint8Array;
  descriptor: {
    version: '2.0';
    cipher: 'aes-256-gcm';
    key_b64: string;
    nonce_b64: string;
  };
}

export interface QuantxPqcSdk {
  readonly suiteId: 'pqc';
  registerIdentity(userId: string, onProgress?: ProgressCallback): Promise<string>;
  encryptMessage(input: {
    threadId: string;
    senderUserId: string;
    recipientUserId: string;
    plaintext: string;
    onProgress?: ProgressCallback;
  }): Promise<EncryptedEnvelope>;
  decryptMessage(input: {
    threadId: string;
    envelope: EncryptedEnvelope;
    userId: string;
    senderUserId: string;
    recipientUserId: string;
    onProgress?: ProgressCallback;
  }): Promise<string>;
  safetyNumber(userId: string, peerUserId: string): Promise<string>;
  trustContactIdentity(userId: string, peerUserId: string, verifiedNumber: string): Promise<void>;
  encryptAttachmentBytes(bytes: Uint8Array): Promise<EncryptedAttachment>;
  decryptAttachmentBytes(ciphertext: Uint8Array, descriptor: EncryptedAttachment['descriptor']): Promise<Uint8Array>;
  getIdentity(userId: string): Promise<unknown>;
}

export interface LocalWalkthroughState {
  userId: string | null;
  expiresAt: number;
  trace: Record<string, unknown> | null;
}

export interface PqcSuite {
  id: 'pqc';
  label: string;
  kex: 'ml-kem-768';
  signature: 'ml-dsa-65';
  keygen(): Promise<{ publicKey: Uint8Array; secretKey: Uint8Array }>;
  signingKeygen(): Promise<{ publicKey: Uint8Array; secretKey: Uint8Array }>;
  encapsulate(publicKey: Uint8Array): Promise<{ cipherText: Uint8Array; sharedSecret: Uint8Array }>;
  decapsulate(cipherText: Uint8Array, secretKey: Uint8Array): Promise<Uint8Array>;
  sign(message: Uint8Array, secretKey: Uint8Array): Promise<Uint8Array>;
  verify(signature: Uint8Array, message: Uint8Array, publicKey: Uint8Array): Promise<boolean>;
}

export function createMemoryIdentityStore(): IdentityStore;
export function createIdentityStore(options?: { databaseName?: string }): IdentityStore;
export function createQuantxPqcSdk(options: {
  apiRequest: ApiRequest;
  store?: IdentityStore;
  suiteId?: 'pqc';
}): QuantxPqcSdk;
export function encryptAttachment(bytes: Uint8Array): Promise<EncryptedAttachment>;
export function decryptAttachment(ciphertext: Uint8Array, descriptor: EncryptedAttachment['descriptor']): Promise<Uint8Array>;
export function toBase64(bytes: Uint8Array): string;
export function fromBase64(value: string): Uint8Array;
export function getSuite(id: 'pqc'): PqcSuite;
export const suites: Readonly<Record<'pqc', PqcSuite>>;
export function startLocalWalkthrough(userId: string): void;
export function clearLocalWalkthrough(): void;
export function isLocalWalkthroughActive(userId: string): boolean;
export function subscribeLocalWalkthrough(listener: (state: LocalWalkthroughState) => void): () => void;
