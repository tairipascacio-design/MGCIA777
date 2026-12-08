import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const DATA_DIR = path.resolve(process.cwd(), '.ares-data');
const VAULT_KEY_FILE = path.join(DATA_DIR, '.bot_pro_master.key');
const BOT_PRO_STATE_FILE = path.join(DATA_DIR, 'bot_pro_state.json');

export interface EncryptedSecretBlob {
  algorithm: 'aes-256-gcm';
  ivHex: string;
  authTagHex: string;
  ciphertextHex: string;
  keyFingerprint: string;
  encryptedAt: number;
}

export interface ApiPermissionsPayload {
  canRead: boolean;
  canTrade: boolean;
  canWithdraw: boolean;
}

export interface CredentialValidationResult {
  accepted: boolean;
  httpStatus: number;
  checks: {
    formatValid: boolean;
    tradingPermitted: boolean;
    withdrawBlocked: boolean;
    encryptedAtRest: boolean;
  };
  message: string;
}

export interface StoredCredentialRecord {
  exchange: 'HYPERLIQUID' | 'BINANCE_FUTURES' | 'BYBIT' | 'OKX';
  label: string;
  maskedKey: string;
  permissions: ApiPermissionsPayload;
  encryptedApiKey: EncryptedSecretBlob;
  encryptedApiSecret: EncryptedSecretBlob;
  verifiedAt: number;
}

export interface AlertChannelConfig {
  provider: 'DISCORD' | 'TELEGRAM';
  enabled: boolean;
  notifyOnOpen: boolean;
  notifyOnClose: boolean;
  notifyOnCircuitBreaker: boolean;
  notifyOnApiError: boolean;
  maskedTarget: string;
  encryptedWebhookOrToken?: EncryptedSecretBlob;
  telegramChatId?: string;
  lastTestAt?: number;
  lastTestOk?: boolean;
  lastTestMessage?: string;
}

export interface CommercialLicenseState {
  tier: 'STARTER' | 'PRO' | 'INSTITUTIONAL';
  status: 'ACTIVE' | 'TRIAL' | 'EXPIRED';
  licenseKey: string;
  workerContainerId: string;
  isolatedWorkerStatus: 'RUNNING' | 'PAUSED';
  activatedAt: number;
  paymentProvider: 'STRIPE_WEBHOOK' | 'CRYPTO_PAY' | 'TRIAL';
}

export interface BotProPersistedState {
  credential: StoredCredentialRecord | null;
  alertChannel: AlertChannelConfig;
  license: CommercialLicenseState;
  liveState: {
    mode: 'LIVE';
    engineRunning: boolean;
    dailyStartEquityUsd: number;
    highWaterMarkUsd: number;
    dailyResetDateUtc: string;
    logs: any[];
  };
  updatedAt: number;
}

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function getMasterKeyBuffer(): Buffer {
  const envKey = process.env.ARES_VAULT_MASTER_KEY;
  if (envKey && envKey.trim().length >= 16) {
    return crypto.createHash('sha256').update(envKey.trim()).digest();
  }
  ensureDataDir();
  if (fs.existsSync(VAULT_KEY_FILE)) {
    const raw = fs.readFileSync(VAULT_KEY_FILE, 'utf-8').trim();
    if (/^[0-9a-f]{64}$/i.test(raw)) {
      return Buffer.from(raw, 'hex');
    }
  }
  const generated = crypto.randomBytes(32);
  fs.writeFileSync(VAULT_KEY_FILE, generated.toString('hex'), { mode: 0o600 });
  return generated;
}

export function encryptSecretAes256Gcm(plaintext: string): EncryptedSecretBlob {
  const key = getMasterKeyBuffer();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const keyFingerprint = crypto
    .createHash('sha256')
    .update(plaintext)
    .digest('hex')
    .slice(0, 12);

  return {
    algorithm: 'aes-256-gcm',
    ivHex: iv.toString('hex'),
    authTagHex: authTag.toString('hex'),
    ciphertextHex: encrypted.toString('hex'),
    keyFingerprint,
    encryptedAt: Date.now(),
  };
}

export function decryptSecretAes256Gcm(blob: EncryptedSecretBlob): string {
  const key = getMasterKeyBuffer();
  const iv = Buffer.from(blob.ivHex, 'hex');
  const authTag = Buffer.from(blob.authTagHex, 'hex');
  const ciphertext = Buffer.from(blob.ciphertextHex, 'hex');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

export function maskSecret(raw: string): string {
  const clean = raw.trim();
  if (clean.length <= 8) return '••••••••';
  return `${clean.slice(0, 4)}••••••${clean.slice(-4)}`;
}

/**
 * Validación obligatoria de seguridad de llaves API:
 * - Exige formato válido.
 * - Exige permiso de Trading habilitado.
 * - RECHAZA AUTOMÁTICAMENTE cualquier llave con permiso de Retiro (Withdraw).
 */
export function validateApiCredentialPermissions(params: {
  apiKey: string;
  apiSecret: string;
  permissions: ApiPermissionsPayload;
}): CredentialValidationResult {
  const apiKey = String(params.apiKey || '').trim();
  const apiSecret = String(params.apiSecret || '').trim();
  const perms = params.permissions || { canRead: false, canTrade: false, canWithdraw: false };

  const formatValid = apiKey.length >= 12 && apiSecret.length >= 12;
  const tradingPermitted = Boolean(perms.canTrade);
  const withdrawBlocked = !Boolean(perms.canWithdraw);

  if (!formatValid) {
    return {
      accepted: false,
      httpStatus: 400,
      checks: {
        formatValid: false,
        tradingPermitted,
        withdrawBlocked,
        encryptedAtRest: false,
      },
      message: 'API Key y API Secret deben tener al menos 12 caracteres válidos.',
    };
  }

  if (!withdrawBlocked) {
    return {
      accepted: false,
      httpStatus: 403,
      checks: {
        formatValid: true,
        tradingPermitted,
        withdrawBlocked: false,
        encryptedAtRest: false,
      },
      message:
        'LLAVE RECHAZADA POR SEGURIDAD: Tiene habilitado el permiso de Retiro (Withdraw). Desactiva retiros en tu exchange antes de vincular.',
    };
  }

  if (!tradingPermitted) {
    return {
      accepted: false,
      httpStatus: 403,
      checks: {
        formatValid: true,
        tradingPermitted: false,
        withdrawBlocked: true,
        encryptedAtRest: false,
      },
      message:
        'Permiso insuficiente: La llave API debe tener habilitado el permiso de Trading de Futuros.',
    };
  }

  return {
    accepted: true,
    httpStatus: 200,
    checks: {
      formatValid: true,
      tradingPermitted: true,
      withdrawBlocked: true,
      encryptedAtRest: true,
    },
    message:
      'Llave verificada y cifrada con AES-256-GCM: Trading activo y Retiros (Withdraw) bloqueados.',
  };
}

export function isAllowedAlertDestination(provider: 'DISCORD' | 'TELEGRAM', target: string): boolean {
  const clean = target.trim();
  if (provider === 'DISCORD') {
    return (
      clean.startsWith('https://discord.com/api/webhooks/') ||
      clean.startsWith('https://discordapp.com/api/webhooks/')
    );
  }
  // Telegram Bot Token format: <digits>:<alphanumeric-_>
  return /^\d{6,15}:[A-Za-z0-9_-]{20,}$/.test(clean);
}

function getTodayUtcDateStr(): string {
  return new Date().toISOString().slice(0, 10);
}

export function createDefaultBotProState(): BotProPersistedState {
  const workerHash = crypto.randomBytes(4).toString('hex');
  return {
    credential: null,
    alertChannel: {
      provider: 'DISCORD',
      enabled: false,
      notifyOnOpen: true,
      notifyOnClose: true,
      notifyOnCircuitBreaker: true,
      notifyOnApiError: true,
      maskedTarget: '',
    },
    license: {
      tier: 'PRO',
      status: 'ACTIVE',
      licenseKey: `ARES-PRO-${workerHash.toUpperCase()}`,
      workerContainerId: `worker-hl-${workerHash}`,
      isolatedWorkerStatus: 'RUNNING',
      activatedAt: Date.now(),
      paymentProvider: 'TRIAL',
    },
    liveState: {
      mode: 'LIVE',
      engineRunning: false,
      dailyStartEquityUsd: 0,
      highWaterMarkUsd: 0,
      dailyResetDateUtc: getTodayUtcDateStr(),
      logs: [
        {
          id: 'boot_live_1',
          timestamp: Date.now(),
          category: 'RECONCILE',
          severity: 'INFO',
          message:
            'Motor Bot Pro inicializado en modo 100% REAL EN VIVO (Hyperliquid L1 + Arbitrum One). Sin simulación Paper.',
        },
      ],
    },
    updatedAt: Date.now(),
  };
}

export function loadBotProState(): BotProPersistedState {
  ensureDataDir();
  if (fs.existsSync(BOT_PRO_STATE_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(BOT_PRO_STATE_FILE, 'utf-8'));
      const fallback = createDefaultBotProState();
      const todayUtc = getTodayUtcDateStr();
      const incomingLive = parsed.liveState || {};
      const liveState = {
        ...fallback.liveState,
        ...incomingLive,
        mode: 'LIVE' as const,
      };
      // Daily reset at 00:00 UTC for daily circuit breaker baseline
      if (liveState.dailyResetDateUtc !== todayUtc) {
        liveState.dailyResetDateUtc = todayUtc;
        liveState.dailyStartEquityUsd = 0;
      }
      return {
        credential: parsed.credential || null,
        alertChannel: { ...fallback.alertChannel, ...(parsed.alertChannel || {}) },
        license: { ...fallback.license, ...(parsed.license || {}) },
        liveState,
        updatedAt: parsed.updatedAt || Date.now(),
      };
    } catch {
      return createDefaultBotProState();
    }
  }
  return createDefaultBotProState();
}

export function saveBotProState(next: BotProPersistedState): BotProPersistedState {
  ensureDataDir();
  const payload: BotProPersistedState = {
    ...next,
    liveState: {
      ...next.liveState,
      mode: 'LIVE',
      logs: (next.liveState.logs || []).slice(0, 150),
    },
    updatedAt: Date.now(),
  };
  fs.writeFileSync(BOT_PRO_STATE_FILE, JSON.stringify(payload, null, 2), 'utf-8');
  return payload;
}

/**
 * Strips encrypted ciphertexts before sending Bot Pro state to the frontend.
 */
export function sanitizeBotProStateForClient(state: BotProPersistedState) {
  return {
    credential: state.credential
      ? {
          exchange: state.credential.exchange,
          label: state.credential.label,
          maskedKey: state.credential.maskedKey,
          permissions: state.credential.permissions,
          algorithm: state.credential.encryptedApiKey.algorithm,
          keyFingerprint: state.credential.encryptedApiKey.keyFingerprint,
          verifiedAt: state.credential.verifiedAt,
        }
      : null,
    alertChannel: {
      provider: state.alertChannel.provider,
      enabled: state.alertChannel.enabled,
      notifyOnOpen: state.alertChannel.notifyOnOpen,
      notifyOnClose: state.alertChannel.notifyOnClose,
      notifyOnCircuitBreaker: state.alertChannel.notifyOnCircuitBreaker,
      notifyOnApiError: state.alertChannel.notifyOnApiError,
      maskedTarget: state.alertChannel.maskedTarget,
      telegramChatId: state.alertChannel.telegramChatId || '',
      configured: Boolean(state.alertChannel.encryptedWebhookOrToken),
      lastTestAt: state.alertChannel.lastTestAt,
      lastTestOk: state.alertChannel.lastTestOk,
      lastTestMessage: state.alertChannel.lastTestMessage,
    },
    license: state.license,
    liveState: state.liveState,
    updatedAt: state.updatedAt,
  };
}
