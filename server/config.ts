import crypto from 'crypto';
import path from 'path';
import dotenv from 'dotenv';

dotenv.config();

const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

export interface AppConfig {
  port: number;
  nodeEnv: string;
  demoAuthEnabled?: boolean;
  serveStaticDist?: boolean;
  schedulerEnabled?: boolean;
  sessionSecret?: string;
  sessionTtlHours?: number;
  sessionIdleMinutes?: number;
  cookieSecure?: 'auto' | 'true' | 'false';
  trustProxy?: boolean;
  allowedOrigins?: string[];
  databasePath: string;
  uploadsDir: string;
  maxUploadBytes: number;
  timezone: string;
  whatsappCloudApiToken: string;
  whatsappPhoneNumberId: string;
  whatsappWebhookVerifyToken: string;
  myOperatorApiKey: string;
  easyHotelApiUrl: string;
  easyHotelApiKey: string;
  aiProvider: string;
  ollamaBaseUrl: string;
  ollamaModel: string;
  aiExtractionTimeoutMs: number;
  aiSequentialInference: boolean;
  ollamaKeepAlive: string;
  sttProvider: string;
  sttServiceUrl: string;
  sttModel: string;
  sttDevice: string;
  sttTimeoutMs: number;
}

export function loadConfig(): AppConfig {
  const maxMb = Number(process.env.MAX_UPLOAD_MB || '15');
  const aiTimeout = Number(process.env.AI_EXTRACTION_TIMEOUT_MS || '60000');
  const sttTimeout = Number(process.env.STT_TIMEOUT_MS || '60000');

  const nodeEnv = process.env.NODE_ENV || 'development';
  const rawDemoAuth = process.env.DEMO_AUTH_ENABLED;
  if (rawDemoAuth !== undefined && rawDemoAuth !== '' && rawDemoAuth !== 'true' && rawDemoAuth !== 'false') {
    throw new Error(`Invalid DEMO_AUTH_ENABLED value "${rawDemoAuth}". Must be "true" or "false".`);
  }
  const demoAuthEnabled =
    rawDemoAuth !== undefined && rawDemoAuth !== ''
      ? rawDemoAuth === 'true'
      : nodeEnv !== 'production';

  const serveStaticDist =
    process.env.SERVE_STATIC_DIST !== undefined
      ? process.env.SERVE_STATIC_DIST === 'true'
      : nodeEnv === 'production';

  const schedulerEnabled = process.env.SCHEDULER_ENABLED !== 'false';
  const sessionSecret = (process.env.SESSION_SECRET || '').trim() || EPHEMERAL_SESSION_SECRET;
  const rawTtlHours = Number(process.env.SESSION_TTL_HOURS || '168');
  const rawIdleMins = Number(process.env.SESSION_IDLE_MINUTES || '480');
  const rawCookieSecure = (process.env.COOKIE_SECURE || 'auto').toLowerCase();
  const cookieSecure: 'auto' | 'true' | 'false' =
    rawCookieSecure === 'true' || rawCookieSecure === 'false' ? rawCookieSecure : 'auto';
  const trustProxy = process.env.TRUST_PROXY === 'true';
  const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    port: Number(process.env.PORT || '4000'),
    nodeEnv,
    demoAuthEnabled,
    serveStaticDist,
    schedulerEnabled,
    sessionSecret,
    sessionTtlHours: Number.isFinite(rawTtlHours) && rawTtlHours > 0 ? rawTtlHours : 168,
    sessionIdleMinutes: Number.isFinite(rawIdleMins) && rawIdleMins > 0 ? rawIdleMins : 480,
    cookieSecure,
    trustProxy,
    allowedOrigins,
    databasePath: path.resolve(process.cwd(), process.env.DATABASE_PATH || './data/morii-operations.sqlite'),
    uploadsDir: path.resolve(process.cwd(), process.env.UPLOADS_DIR || './uploads'),
    maxUploadBytes: (Number.isFinite(maxMb) && maxMb > 0 ? maxMb : 15) * 1024 * 1024,
    timezone: process.env.APP_TIMEZONE || 'Asia/Kolkata',
    whatsappCloudApiToken: process.env.WHATSAPP_CLOUD_API_TOKEN || '',
    whatsappPhoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || '',
    whatsappWebhookVerifyToken: process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '',
    myOperatorApiKey: process.env.MYOPERATOR_API_KEY || '',
    easyHotelApiUrl: process.env.EASY_HOTEL_API_URL || '',
    easyHotelApiKey: process.env.EASY_HOTEL_API_KEY || '',
    aiProvider: process.env.AI_EXTRACTION_PROVIDER || 'ollama',
    ollamaBaseUrl: (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/+$/, ''),
    ollamaModel: process.env.OLLAMA_MODEL || 'qwen3.5:4b',
    aiExtractionTimeoutMs: Number.isFinite(aiTimeout) && aiTimeout > 0 ? aiTimeout : 60000,
    aiSequentialInference: process.env.AI_SEQUENTIAL_INFERENCE !== 'false',
    ollamaKeepAlive: process.env.OLLAMA_KEEP_ALIVE || '2m',
    sttProvider: process.env.STT_PROVIDER || 'faster-whisper',
    sttServiceUrl: (process.env.STT_SERVICE_URL || 'http://127.0.0.1:8765').replace(/\/+$/, ''),
    sttModel: process.env.STT_MODEL || 'small',
    sttDevice: process.env.STT_DEVICE || 'auto',
    sttTimeoutMs: Number.isFinite(sttTimeout) && sttTimeout > 0 ? sttTimeout : 60000,
  };
}

export function validateConfig(config: AppConfig): void {
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
    throw new Error(`Invalid PORT "${config.port}". Must be an integer between 1 and 65535.`);
  }
  if (!config.databasePath || !config.databasePath.trim()) {
    throw new Error('Invalid DATABASE_PATH: must be a non-empty file path.');
  }
  if (!config.uploadsDir || !config.uploadsDir.trim()) {
    throw new Error('Invalid UPLOADS_DIR: must be a non-empty directory path.');
  }
  if (!config.timezone || !config.timezone.trim()) {
    throw new Error('Invalid APP_TIMEZONE: must be specified (e.g., Asia/Kolkata).');
  }
  if (!Number.isFinite(config.maxUploadBytes) || config.maxUploadBytes <= 0) {
    throw new Error('Invalid MAX_UPLOAD_MB: must be greater than 0.');
  }
  try {
    new URL(config.ollamaBaseUrl);
  } catch {
    throw new Error(`Invalid OLLAMA_BASE_URL "${config.ollamaBaseUrl}". Expected a valid http(s) URL.`);
  }
  try {
    new URL(config.sttServiceUrl);
  } catch {
    throw new Error(`Invalid STT_SERVICE_URL "${config.sttServiceUrl}". Expected a valid http(s) URL.`);
  }
  if (config.nodeEnv === 'production' && config.demoAuthEnabled === true) {
    throw new Error(
      'SECURITY ERROR: Refusing to start with DEMO_AUTH_ENABLED=true when NODE_ENV=production. Set DEMO_AUTH_ENABLED=false for production session authentication, or use NODE_ENV=development for local demo mode.'
    );
  }
  if (config.nodeEnv === 'production' && !process.env.SESSION_SECRET) {
    console.warn(
      '[MORII SECURITY WARNING] SESSION_SECRET is not set; using an ephemeral per-process secret. Sessions will be invalidated on restart. Set a 32+ char SESSION_SECRET in .env for production.'
    );
  }
}
