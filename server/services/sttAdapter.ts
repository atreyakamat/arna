import path from 'path';
import { AppConfig } from '../config';
import { hasDangerousExecutableOrScriptSignature } from '../utils/fileValidation';
import { nowUtcIso } from '../utils/time';
import { runSequentialInference } from './inferenceQueue';
import { recordSttTelemetry } from './aiStatusService';

export const ALLOWED_AUDIO_EXTENSIONS = new Set(['.webm', '.wav', '.mp3', '.m4a', '.ogg', '.mp4']);
export const ALLOWED_AUDIO_MIMES = new Set([
  'audio/webm',
  'video/webm',
  'audio/wav',
  'audio/wave',
  'audio/x-wav',
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/ogg',
  'application/ogg',
]);

export interface SttHealthResult {
  available: boolean;
  serviceUrl: string;
  configuredModel: string;
  device: string;
  modelCached: boolean;
  fasterWhisperInstalled: boolean;
  error: string | null;
}

export interface SttTranscriptionResult {
  ok: boolean;
  transcript: string;
  provider: 'faster-whisper' | 'browser-speech-recognition' | 'manual-fallback';
  model: string;
  device: string | null;
  detectedLanguage: string | null;
  durationSec: number;
  durationMs: number;
  fallbackUsed: boolean;
  fallbackReason: string | null;
  requiresManualTranscript: boolean;
  noSpeechDetected: boolean;
  message: string;
}

export async function checkSttHealth(config: AppConfig): Promise<SttHealthResult> {
  try {
    const res = await fetch(`${config.sttServiceUrl}/health`, {
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) {
      return {
        available: false,
        serviceUrl: config.sttServiceUrl,
        configuredModel: config.sttModel,
        device: config.sttDevice,
        modelCached: false,
        fasterWhisperInstalled: false,
        error: `STT service returned HTTP ${res.status}`,
      };
    }
    const data = (await res.json()) as Record<string, unknown>;
    const installed = Boolean(data.fasterWhisperInstalled);
    const cached = Boolean(data.modelCached);
    return {
      available: installed && cached,
      serviceUrl: config.sttServiceUrl,
      configuredModel: String(data.model || config.sttModel),
      device: String(data.device || config.sttDevice),
      modelCached: cached,
      fasterWhisperInstalled: installed,
      error: !installed
        ? 'faster-whisper package is not installed in Python environment.'
        : !cached
        ? `Whisper model "${String(data.model || config.sttModel)}" is not downloaded yet.`
        : null,
    };
  } catch {
    return {
      available: false,
      serviceUrl: config.sttServiceUrl,
      configuredModel: config.sttModel,
      device: config.sttDevice,
      modelCached: false,
      fasterWhisperInstalled: false,
      error: 'Local faster-whisper service is not running on ' + config.sttServiceUrl,
    };
  }
}

export function validateAudioUpload(file: {
  originalname: string;
  mimetype: string;
  size: number;
  buffer?: Buffer;
}, durationSec?: number): { ok: true } | { ok: false; code: string; message: string } {
  const ext = path.extname(file.originalname || '').toLowerCase();
  const baseMime = (file.mimetype || '').split(';')[0].trim().toLowerCase();

  if (!ALLOWED_AUDIO_EXTENSIONS.has(ext) || !ALLOWED_AUDIO_MIMES.has(baseMime)) {
    return {
      ok: false,
      code: 'UNSUPPORTED_AUDIO_FORMAT',
      message: `Unsupported audio format "${file.originalname || baseMime}". Allowed: WEBM, WAV, MP3, M4A, OGG.`,
    };
  }
  if (file.buffer) {
    const danger = hasDangerousExecutableOrScriptSignature(file.buffer);
    if (danger) {
      return {
        ok: false,
        code: 'UNSUPPORTED_AUDIO_FORMAT',
        message: `Rejected disguised executable payload (${danger}).`,
      };
    }
  }
  if (file.size < 128) {
    return {
      ok: false,
      code: 'MALFORMED_AUDIO',
      message: 'Uploaded audio file is empty or malformed (< 128 bytes).',
    };
  }
  if (typeof durationSec === 'number' && durationSec <= 0) {
    return {
      ok: false,
      code: 'INVALID_DURATION',
      message: 'Audio duration must be greater than 0 seconds.',
    };
  }
  return { ok: true };
}

export async function transcribeAudio(
  input: {
    audioBuffer?: Buffer;
    originalName?: string;
    mimeType?: string;
    durationSec?: number;
    browserTranscript?: string;
  },
  config: AppConfig
): Promise<SttTranscriptionResult> {
  const startMs = Date.now();
  const cleanBrowserTranscript = (input.browserTranscript || '').trim();
  const durationSec = Number(input.durationSec || 0);

  // 1. If audio file bytes were uploaded, validate and try local faster-whisper service first
  if (input.audioBuffer) {
    const ext = path.extname(input.originalName || '.webm').toLowerCase() || '.webm';
    const valid = validateAudioUpload(
      {
        originalname: input.originalName || 'recording.webm',
        mimetype: input.mimeType || 'audio/webm',
        size: input.audioBuffer.length,
        buffer: input.audioBuffer,
      },
      input.durationSec
    );
    if (!valid.ok) {
      const durationMs = Date.now() - startMs;
      recordSttTelemetry({
        provider: 'faster-whisper',
        model: config.sttModel,
        language: null,
        status: valid.code,
        durationMs,
        fallbackUsed: false,
        timestamp: nowUtcIso(),
      });
      return {
        ok: false,
        transcript: '',
        provider: 'faster-whisper',
        model: config.sttModel,
        device: null,
        detectedLanguage: null,
        durationSec,
        durationMs,
        fallbackUsed: false,
        fallbackReason: valid.message,
        requiresManualTranscript: true,
        noSpeechDetected: false,
        message: valid.message,
      };
    }

    try {
      const whisperResp = await runSequentialInference(config.aiSequentialInference, async () => {
        const res = await fetch(`${config.sttServiceUrl}/transcribe`, {
          method: 'POST',
          headers: {
            'Content-Type': input.mimeType || 'application/octet-stream',
            'X-Audio-Extension': ext,
          },
          body: new Uint8Array(input.audioBuffer!),
          signal: AbortSignal.timeout(config.sttTimeoutMs),
        });
        const data = (await res.json()) as Record<string, unknown>;
        return { httpStatus: res.status, data };
      });

      const durationMs = Date.now() - startMs;

      if (whisperResp.httpStatus === 200 && whisperResp.data.ok) {
        const transcript = String(whisperResp.data.transcript || '').trim();
        const detectedLanguage = String(whisperResp.data.language || 'en');
        const model = String(whisperResp.data.model || config.sttModel);
        const device = String(whisperResp.data.device || config.sttDevice);

        recordSttTelemetry({
          provider: 'faster-whisper',
          model,
          language: detectedLanguage,
          status: 'WHISPER_SUCCESS',
          durationMs,
          fallbackUsed: false,
          timestamp: nowUtcIso(),
        });

        return {
          ok: true,
          transcript,
          provider: 'faster-whisper',
          model,
          device,
          detectedLanguage,
          durationSec: Number(whisperResp.data.durationSec || durationSec),
          durationMs,
          fallbackUsed: false,
          fallbackReason: null,
          requiresManualTranscript: false,
          noSpeechDetected: false,
          message: `Transcribed locally via faster-whisper (${model}, ${device}, detected language: ${detectedLanguage}).`,
        };
      }

      // Handle explicit no-speech or malformed responses cleanly
      if (whisperResp.data.noSpeechDetected) {
        recordSttTelemetry({
          provider: 'faster-whisper',
          model: config.sttModel,
          language: (whisperResp.data.language as string | null) ?? null,
          status: 'NO_SPEECH_DETECTED',
          durationMs,
          fallbackUsed: false,
          timestamp: nowUtcIso(),
        });
        return {
          ok: false,
          transcript: '',
          provider: 'faster-whisper',
          model: config.sttModel,
          device: (whisperResp.data.device as string | null) ?? null,
          detectedLanguage: (whisperResp.data.language as string | null) ?? null,
          durationSec,
          durationMs,
          fallbackUsed: false,
          fallbackReason: 'No clear speech was detected in the recording.',
          requiresManualTranscript: true,
          noSpeechDetected: true,
          message: 'No speech detected in the audio recording. Please re-record or type the transcript.',
        };
      }

      // Other Whisper failure -> fall back transparently if browser transcript exists, else manual
      const reason = String(whisperResp.data.message || `Whisper service returned HTTP ${whisperResp.httpStatus}`);
      return buildSttFallbackResult(cleanBrowserTranscript, durationSec, startMs, config, reason);
    } catch (err) {
      const reason =
        err instanceof Error && err.name === 'TimeoutError'
          ? `Local Whisper transcription timed out after ${config.sttTimeoutMs}ms.`
          : 'Local faster-whisper transcription service is unavailable.';
      return buildSttFallbackResult(cleanBrowserTranscript, durationSec, startMs, config, reason);
    }
  }

  // 2. No audio binary uploaded (e.g. browser-only fallback or test)
  return buildSttFallbackResult(
    cleanBrowserTranscript,
    durationSec,
    startMs,
    config,
    'Local audio file not provided; using browser/manual transcript fallback.'
  );
}

function buildSttFallbackResult(
  browserTranscript: string,
  durationSec: number,
  startMs: number,
  config: AppConfig,
  reason: string
): SttTranscriptionResult {
  const durationMs = Date.now() - startMs;
  if (browserTranscript) {
    recordSttTelemetry({
      provider: 'browser-speech-recognition',
      model: 'browser-web-speech',
      language: 'en-IN',
      status: 'FALLBACK_BROWSER_STT',
      durationMs,
      fallbackUsed: true,
      timestamp: nowUtcIso(),
    });
    return {
      ok: true,
      transcript: browserTranscript,
      provider: 'browser-speech-recognition',
      model: 'browser-web-speech',
      device: 'browser',
      detectedLanguage: 'en-IN',
      durationSec,
      durationMs,
      fallbackUsed: true,
      fallbackReason: reason,
      requiresManualTranscript: false,
      noSpeechDetected: false,
      message: `Fallback used (${reason}): showing browser SpeechRecognition transcript. Review/edit before extraction.`,
    };
  }

  recordSttTelemetry({
    provider: 'manual-fallback',
    model: config.sttModel,
    language: null,
    status: 'STT_UNAVAILABLE_MANUAL_REQUIRED',
    durationMs,
    fallbackUsed: true,
    timestamp: nowUtcIso(),
  });
  return {
    ok: false,
    transcript: '',
    provider: 'manual-fallback',
    model: config.sttModel,
    device: null,
    detectedLanguage: null,
    durationSec,
    durationMs,
    fallbackUsed: true,
    fallbackReason: reason,
    requiresManualTranscript: true,
    noSpeechDetected: false,
    message: `${reason} Saved audio is NOT treated as transcribed — type or edit the transcript manually.`,
  };
}
