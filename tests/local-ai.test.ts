import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppConfig } from '../server/config';
import { openSqliteConnection } from '../server/db/connection';
import { runMigrations } from '../server/db/migrator';
import { seedDemoData } from '../server/db/seed';
import { createExpressApp } from '../server/app';
import { resetAiTelemetry } from '../server/services/aiStatusService';

let tmpDir: string;
let dbPath: string;
let uploadsDir: string;
let appDb: ReturnType<typeof openSqliteConnection>;
let appServer: http.Server;
let baseUrl: string;
let config: AppConfig;

// Controlled mock servers for Ollama & faster-whisper HTTP endpoints
let mockOllamaServer: http.Server;
let mockOllamaUrl: string;
let ollamaMode:
  | 'OK'
  | 'MODEL_MISSING'
  | 'TIMEOUT'
  | 'INVALID_JSON_RETRY_OK'
  | 'INVALID_JSON_ALWAYS'
  | 'HALLUCINATED_ENTITIES'
  | 'MISSING_DEADLINE' = 'OK';
let ollamaChatCalls = 0;

let mockSttServer: http.Server;
let mockSttUrl: string;
let sttMode: 'OK_EN' | 'OK_IN_EN' | 'OK_NOISY_NO_DEADLINE' | 'NO_SPEECH' = 'OK_EN';

async function apiJson(method: string, route: string, userId: string, body?: unknown) {
  const headers: Record<string, string> = { 'x-demo-user-id': userId };
  let rawBody: BodyInit | undefined;
  if (body instanceof FormData) {
    rawBody = body;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    rawBody = JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${route}`, { method, headers, body: rawBody });
  const json = (await res.json()) as Record<string, unknown>;
  return { status: res.status, json };
}

describe('MORII Local AI (Ollama) & Offline Voice (faster-whisper) Tests', () => {
  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'morii-ai-test-'));
    dbPath = path.join(tmpDir, 'morii-ai.sqlite');
    uploadsDir = path.join(tmpDir, 'uploads');

    // Start mock Ollama server
    mockOllamaServer = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        res.setHeader('Content-Type', 'application/json');
        if (req.url === '/api/tags') {
          if (ollamaMode === 'MODEL_MISSING') {
            res.end(JSON.stringify({ models: [{ name: 'llama3:8b' }] }));
            return;
          }
          res.end(JSON.stringify({ models: [{ name: 'qwen3.5:4b' }] }));
          return;
        }

        if (req.url === '/api/chat') {
          ollamaChatCalls++;
          if (ollamaMode === 'TIMEOUT') {
            setTimeout(() => {
              if (!res.writableEnded) res.end(JSON.stringify({ message: { content: '{}' } }));
            }, 1500);
            return;
          }

          if (ollamaMode === 'INVALID_JSON_ALWAYS') {
            res.end(JSON.stringify({ message: { content: 'not valid json {' } }));
            return;
          }

          if (ollamaMode === 'INVALID_JSON_RETRY_OK' && ollamaChatCalls === 1) {
            res.end(JSON.stringify({ message: { content: '{broken json' } }));
            return;
          }

          const payload =
            ollamaMode === 'HALLUCINATED_ENTITIES'
              ? {
                  title: 'Inspect mysterious chalet',
                  description: 'Inspect fake property',
                  assignee_name: 'Ghost Employee',
                  department: 'Imaginary Dept',
                  property_name: 'Atlantis Resort',
                  due_at: null,
                  priority: 'MEDIUM',
                  evidence_required: 'None',
                  evidence_type: 'none',
                  reviewer_name: null,
                  dependencies: '',
                  additional_instructions: '',
                  missing_fields: ['assignee_name', 'property_name', 'due_at'],
                  clarification_questions: ['Which existing employee and property?'],
                }
              : ollamaMode === 'MISSING_DEADLINE'
              ? {
                  title: 'Clean reception glass',
                  description: 'Clean reception glass at Edgewater Bungalows',
                  assignee_name: 'Bhavika',
                  department: 'Front Office & Operations',
                  property_name: 'Edgewater Bungalows',
                  due_at: null,
                  priority: 'MEDIUM',
                  evidence_required: 'None',
                  evidence_type: 'none',
                  reviewer_name: null,
                  dependencies: '',
                  additional_instructions: '',
                  missing_fields: ['due_at'],
                  clarification_questions: ['What is the deadline?'],
                }
              : {
                  title: 'Inspect Edgewater Bungalows rooms',
                  description: 'Inspect Edgewater tomorrow at 11 AM',
                  assignee_name: 'Bhavika',
                  department: 'Front Office & Operations',
                  property_name: 'Edgewater Bungalows',
                  due_at: '2026-12-11T11:00:00+05:30',
                  priority: 'HIGH',
                  evidence_required: 'Photographs',
                  evidence_type: 'photo',
                  reviewer_name: null,
                  dependencies: '',
                  additional_instructions: '',
                  missing_fields: [],
                  clarification_questions: [],
                };

          res.end(JSON.stringify({ message: { content: JSON.stringify(payload) } }));
          return;
        }

        res.statusCode = 404;
        res.end('{}');
      });
    });

    await new Promise<void>((resolve) => {
      mockOllamaServer.listen(0, '127.0.0.1', () => {
        const addr = mockOllamaServer.address() as { port: number };
        mockOllamaUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    // Start mock faster-whisper STT server
    mockSttServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        res.setHeader('Content-Type', 'application/json');
        if (req.url === '/health') {
          res.end(
            JSON.stringify({
              ok: true,
              fasterWhisperInstalled: true,
              model: 'small',
              device: 'cpu',
              modelCached: true,
            })
          );
          return;
        }
        if (req.url === '/transcribe') {
          if (sttMode === 'NO_SPEECH') {
            res.statusCode = 422;
            res.end(
              JSON.stringify({
                ok: false,
                noSpeechDetected: true,
                language: 'en',
                durationSec: 3.1,
                model: 'small',
                device: 'cpu',
              })
            );
            return;
          }
          const transcript =
            sttMode === 'OK_IN_EN'
              ? 'Bhaviak kindly check the Edgewater villa geyser today by 5:30 PM'
              : sttMode === 'OK_NOISY_NO_DEADLINE'
              ? 'Bhavika check garden pathway lights at River View'
              : 'Neha call missed calls by 10 AM tomorrow';

          res.end(
            JSON.stringify({
              ok: true,
              transcript,
              language: 'en',
              languageProbability: 0.98,
              durationSec: 4.2,
              noSpeechDetected: false,
              model: 'small',
              device: 'cpu',
            })
          );
          return;
        }
        res.statusCode = 404;
        res.end('{}');
      });
    });

    await new Promise<void>((resolve) => {
      mockSttServer.listen(0, '127.0.0.1', () => {
        const addr = mockSttServer.address() as { port: number };
        mockSttUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    config = {
      port: 0,
      nodeEnv: 'test',
      databasePath: dbPath,
      uploadsDir,
      maxUploadBytes: 5 * 1024 * 1024,
      timezone: 'Asia/Kolkata',
      whatsappCloudApiToken: '',
      whatsappPhoneNumberId: '',
      whatsappWebhookVerifyToken: '',
      myOperatorApiKey: '',
      easyHotelApiUrl: '',
      easyHotelApiKey: '',
      aiProvider: 'ollama',
      ollamaBaseUrl: mockOllamaUrl,
      ollamaModel: 'qwen3.5:4b',
      aiExtractionTimeoutMs: 400,
      aiSequentialInference: true,
      ollamaKeepAlive: '0',
      sttProvider: 'faster-whisper',
      sttServiceUrl: mockSttUrl,
      sttModel: 'small',
      sttDevice: 'cpu',
      sttTimeoutMs: 1000,
    };

    appDb = openSqliteConnection(dbPath);
    const applied = runMigrations(appDb);
    expect(applied).toContain('004_ai_intake_telemetry.sql');
    seedDemoData(appDb, config);
    resetAiTelemetry();

    const app = createExpressApp(appDb, config);
    await new Promise<void>((resolve) => {
      appServer = app.listen(0, '127.0.0.1', () => {
        const addr = appServer.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => appServer.close(() => resolve()));
    await new Promise<void>((resolve) => mockOllamaServer.close(() => resolve()));
    await new Promise<void>((resolve) => mockSttServer.close(() => resolve()));
    appDb.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('A. Text extraction: handles spelling variations, possessives, IST ambiguity, unknown/ambiguous entities, and no-evidence tasks', async () => {
    // Disable live Ollama temporarily to test deterministic parser directly across all Section 8A edge cases
    config.aiProvider = 'local-rules';
    try {

    // 1. Bhavika typo + possessive ("Bhaviak's" -> Bhavika, Edgewater -> Edgewater Bungalows, tomorrow at 11 AM)
    const r1 = await apiJson('POST', '/api/tasks/extract', 'emp-arpan', {
      text: "Bhaviak's task: inspect Edgewater tomorrow at 11 AM.",
      inputMode: 'TEXT_INSTRUCTION',
    });
    expect(r1.status).toBe(200);
    const ext1 = r1.json.extraction as Record<string, unknown>;
    expect((ext1.draft as Record<string, unknown>).assigneeId).toBe('emp-bhavika');
    expect((ext1.draft as Record<string, unknown>).propertyId).toBe('prop-edgewater');
    expect((ext1.draft as Record<string, unknown>).dueAt).toBeTruthy();
    expect((ext1.draft as Record<string, unknown>).evidenceRequired).toBe('None');
    expect((ext1.draft as Record<string, unknown>).isEvidenceMandatory).toBe(false);

    // 2. Neha missed calls by 10 AM tomorrow
    const r2 = await apiJson('POST', '/api/tasks/extract', 'emp-arpan', {
      text: 'Neha to call missed calls by 10 AM tomorrow at Office-Wide.',
      inputMode: 'TEXT_INSTRUCTION',
    });
    expect((r2.json.extraction as Record<string, unknown>).draft).toMatchObject({
      assigneeId: 'emp-neha',
      propertyId: 'prop-office',
    });

    // 3. Alicia Instagram campaign by Friday before lunch (ambiguous IST time -> clarification!)
    const r3 = await apiJson('POST', '/api/tasks/extract', 'emp-arpan', {
      text: 'Alicia to prepare an Instagram campaign by Friday before lunch.',
      inputMode: 'TEXT_INSTRUCTION',
    });
    const ext3 = r3.json.extraction as Record<string, unknown>;
    expect((ext3.draft as Record<string, unknown>).assigneeId).toBe('emp-alicia');
    expect((ext3.draft as Record<string, unknown>).dueAt).toBeNull();
    expect(((ext3.resolutions as Record<string, unknown>).deadline as Record<string, unknown>).status).toBe('AMBIGUOUS');
    expect(((ext3.resolutions as Record<string, unknown>).deadline as Record<string, unknown>).originalExpression).toContain(
      'before lunch'
    );

    // 4. Task without a deadline
    const r4 = await apiJson('POST', '/api/tasks/extract', 'emp-arpan', {
      text: 'Bhavika inspect lobby glass at Edgewater Bungalows.',
      inputMode: 'TEXT_INSTRUCTION',
    });
    const val4 = (r4.json.extraction as Record<string, unknown>).validation as Record<string, unknown>;
    expect(val4.missingFields as string[]).toContain('dueAt');

    // 5. Unknown employee ("Assign Rohan...") -> unresolved employee warning, never creates user
    const r5 = await apiJson('POST', '/api/tasks/extract', 'emp-arpan', {
      text: 'Assign Rohan to inspect River View tomorrow at 3 PM.',
      inputMode: 'TEXT_INSTRUCTION',
    });
    const res5 = ((r5.json.extraction as Record<string, unknown>).resolutions as Record<string, unknown>)
      .assignee as Record<string, unknown>;
    expect(res5.status).toBe('UNKNOWN');
    expect(res5.mentionedAssignee).toBe('Rohan');

    // 6. Ambiguous employee ("Accounts" matches Gunja, Surendra, Admin Lead)
    const r6 = await apiJson('POST', '/api/tasks/extract', 'emp-arpan', {
      text: 'Assign Accounts to reconcile vendor ledger today by 5:30 PM at Office-Wide.',
      inputMode: 'TEXT_INSTRUCTION',
    });
    const res6 = ((r6.json.extraction as Record<string, unknown>).resolutions as Record<string, unknown>)
      .assignee as Record<string, unknown>;
    expect(res6.status).toBe('AMBIGUOUS');
    expect((res6.candidates as unknown[]).length).toBeGreaterThan(1);

    // 7. Unknown property ("at Sunset Villa") -> warning, never invents property
    const r7 = await apiJson('POST', '/api/tasks/extract', 'emp-arpan', {
      text: 'Bhavika, inspect Sunset Villa next Monday at 11 AM.',
      inputMode: 'TEXT_INSTRUCTION',
    });
    const prop7 = ((r7.json.extraction as Record<string, unknown>).resolutions as Record<string, unknown>)
      .property as Record<string, unknown>;
    expect(prop7.status).toBe('UNKNOWN');
    expect(prop7.mentionedProperty).toBe('Sunset Villa');
    } finally {
      config.aiProvider = 'ollama';
    }
  });

  it('B. Voice: handles English, Indian English, noisy/no-deadline audio, no-speech, malformed audio, and STT service unavailable', async () => {
    const validAudio = new Blob([Buffer.alloc(512, 1)], { type: 'audio/webm' });

    // 1. English Whisper transcription
    sttMode = 'OK_EN';
    const fd1 = new FormData();
    fd1.append('audio', validAudio, 'en.webm');
    fd1.append('durationSec', '4');
    const t1 = await apiJson('POST', '/api/tasks/transcribe', 'emp-arpan', fd1);
    expect(t1.status).toBe(200);
    expect(t1.json.ok).toBe(true);
    expect(t1.json.provider).toBe('faster-whisper');
    expect(t1.json.detectedLanguage).toBe('en');

    // 2. Indian English pronunciation + spelling variation -> extract resolves Bhavika & Edgewater & 5:30 PM IST
    sttMode = 'OK_IN_EN';
    const fd2 = new FormData();
    fd2.append('audio', validAudio, 'in-en.webm');
    fd2.append('durationSec', '5');
    const t2 = await apiJson('POST', '/api/tasks/transcribe', 'emp-arpan', fd2);
    expect(t2.json.ok).toBe(true);
    const ex2 = await apiJson('POST', '/api/tasks/extract', 'emp-arpan', {
      text: String(t2.json.transcript),
      inputMode: 'VOICE_INSTRUCTION',
      rawTranscript: String(t2.json.transcript),
      audioDurationSec: 5,
      sttProvider: String(t2.json.provider),
      sttModel: String(t2.json.model),
      detectedLanguage: String(t2.json.detectedLanguage),
    });
    expect((ex2.json.extraction as Record<string, unknown>).draft).toMatchObject({
      assigneeId: 'emp-bhavika',
      propertyId: 'prop-edgewater',
    });

    // 3 & 4. Noisy recording with no deadline -> highlights missing deadline
    sttMode = 'OK_NOISY_NO_DEADLINE';
    const fd3 = new FormData();
    fd3.append('audio', validAudio, 'noisy.webm');
    fd3.append('durationSec', '3');
    const t3 = await apiJson('POST', '/api/tasks/transcribe', 'emp-arpan', fd3);
    const ex3 = await apiJson('POST', '/api/tasks/extract', 'emp-arpan', {
      text: String(t3.json.transcript),
      inputMode: 'VOICE_INSTRUCTION',
    });
    expect(
      ((ex3.json.extraction as Record<string, unknown>).validation as Record<string, unknown>)
        .missingFields as string[]
    ).toContain('dueAt');

    // 5. Audio with no speech -> ok: false, noSpeechDetected: true
    sttMode = 'NO_SPEECH';
    const fd4 = new FormData();
    fd4.append('audio', validAudio, 'silence.webm');
    fd4.append('durationSec', '3');
    const t4 = await apiJson('POST', '/api/tasks/transcribe', 'emp-arpan', fd4);
    expect(t4.json.ok).toBe(false);
    expect(t4.json.noSpeechDetected).toBe(true);

    // 6. Unsupported or malformed audio -> 400
    const badFd = new FormData();
    badFd.append('audio', new Blob(['tiny'], { type: 'application/octet-stream' }), 'bad.exe');
    badFd.append('durationSec', '1');
    const tBad = await apiJson('POST', '/api/tasks/transcribe', 'emp-arpan', badFd);
    expect(tBad.status).toBe(400);
    expect(tBad.json.ok).toBe(false);

    // 7. Local STT service unavailable -> clear fallback, never treats saved audio as transcribed
    const savedUrl = config.sttServiceUrl;
    config.sttServiceUrl = 'http://127.0.0.1:59999';
    const fdDown = new FormData();
    fdDown.append('audio', validAudio, 'down.webm');
    fdDown.append('durationSec', '4');
    const tDown = await apiJson('POST', '/api/tasks/transcribe', 'emp-arpan', fdDown);
    expect(tDown.json.ok).toBe(false);
    expect(tDown.json.fallbackUsed).toBe(true);
    expect(tDown.json.requiresManualTranscript).toBe(true);
    config.sttServiceUrl = savedUrl;
  });

  it('C & D. LLM (Ollama) scenarios, retry, hallucination rejection, AI status, and confirmation audit integrity', async () => {
    const beforeCount = (
      (await apiJson('GET', '/api/bootstrap', 'emp-arpan')).json.tasks as unknown[]
    ).length;

    // 1. Ollama healthy + structured extraction
    ollamaMode = 'OK';
    ollamaChatCalls = 0;
    const okRes = await apiJson('POST', '/api/tasks/extract', 'emp-arpan', {
      text: 'Bhavika, inspect Edgewater Bungalows tomorrow at 11 AM and upload photos.',
      inputMode: 'TEXT_INSTRUCTION',
    });
    const okExt = okRes.json.extraction as Record<string, unknown>;
    expect((okExt.metadata as Record<string, unknown>).aiProvider).toBe('ollama');
    expect((okExt.metadata as Record<string, unknown>).fallbackUsed).toBe(false);

    // 2. Invalid JSON -> controlled single retry recovers cleanly
    ollamaMode = 'INVALID_JSON_RETRY_OK';
    ollamaChatCalls = 0;
    const retryRes = await apiJson('POST', '/api/tasks/extract', 'emp-arpan', {
      text: 'Bhavika inspect Edgewater tomorrow at 11 AM',
      inputMode: 'TEXT_INSTRUCTION',
    });
    expect(ollamaChatCalls).toBe(2);
    expect(((retryRes.json.extraction as Record<string, unknown>).metadata as Record<string, unknown>).aiProvider).toBe(
      'ollama'
    );

    // 3. Invalid JSON on retry too -> transparent fallback
    ollamaMode = 'INVALID_JSON_ALWAYS';
    const failJsonRes = await apiJson('POST', '/api/tasks/extract', 'emp-arpan', {
      text: 'Bhavika inspect Edgewater tomorrow at 11 AM',
      inputMode: 'TEXT_INSTRUCTION',
    });
    expect(((failJsonRes.json.extraction as Record<string, unknown>).metadata as Record<string, unknown>).fallbackUsed).toBe(
      true
    );

    // 4. Model missing -> transparent fallback
    ollamaMode = 'MODEL_MISSING';
    const missRes = await apiJson('POST', '/api/tasks/extract', 'emp-arpan', {
      text: 'Bhavika inspect Edgewater tomorrow at 11 AM',
      inputMode: 'TEXT_INSTRUCTION',
    });
    expect(((missRes.json.extraction as Record<string, unknown>).metadata as Record<string, unknown>).fallbackReason).toContain(
      'not pulled locally'
    );

    // 5. Timeout -> transparent fallback
    ollamaMode = 'TIMEOUT';
    const toRes = await apiJson('POST', '/api/tasks/extract', 'emp-arpan', {
      text: 'Bhavika inspect Edgewater tomorrow at 11 AM',
      inputMode: 'TEXT_INSTRUCTION',
    });
    expect(((toRes.json.extraction as Record<string, unknown>).metadata as Record<string, unknown>).fallbackReason).toContain(
      'timed out'
    );

    // 6. Hallucinated employee & property from LLM -> blocked by SQLite entity resolution!
    ollamaMode = 'HALLUCINATED_ENTITIES';
    const halRes = await apiJson('POST', '/api/tasks/extract', 'emp-arpan', {
      text: 'Ghost Employee inspect Atlantis Resort',
      inputMode: 'TEXT_INSTRUCTION',
    });
    const halDraft = (halRes.json.extraction as Record<string, unknown>).draft as Record<string, unknown>;
    expect(halDraft.assigneeId).toBeNull();
    expect(halDraft.propertyId).toBeNull();

    // 7. Ollama unreachable -> fallback + /api/ai/status shows disconnected
    const savedOllamaUrl = config.ollamaBaseUrl;
    config.ollamaBaseUrl = 'http://127.0.0.1:59998';
    const unavailRes = await apiJson('POST', '/api/tasks/extract', 'emp-arpan', {
      text: 'Bhavika inspect Edgewater tomorrow at 11 AM',
      inputMode: 'TEXT_INSTRUCTION',
    });
    expect(((unavailRes.json.extraction as Record<string, unknown>).metadata as Record<string, unknown>).fallbackUsed).toBe(
      true
    );
    const statusRes = await apiJson('GET', '/api/ai/status', 'emp-arpan');
    expect((statusRes.json.ollama as Record<string, unknown>).connected).toBe(false);
    expect((statusRes.json.lastInference as Record<string, unknown>).fallbackUsed).toBe(true);
    config.ollamaBaseUrl = savedOllamaUrl;
    ollamaMode = 'OK';

    // D. Confirmation: NO task saved prior to confirm-draft!
    const midCount = (
      (await apiJson('GET', '/api/bootstrap', 'emp-arpan')).json.tasks as unknown[]
    ).length;
    expect(midCount).toBe(beforeCount);

    // Confirm edited draft and verify original instruction, transcript, provider & model persist in audit trail
    const confirm = await apiJson('POST', '/api/tasks/confirm-draft', 'emp-arpan', {
      title: 'Confirmed Edited Title',
      description: 'Confirmed description',
      assigneeId: 'emp-bhavika',
      propertyId: 'prop-edgewater',
      priority: 'HIGH',
      dueAt: '2026-12-11T11:00:00+05:30',
      evidenceRequired: 'Photographs',
      evidenceType: 'photo',
      isEvidenceMandatory: true,
      inputMode: 'VOICE_INSTRUCTION',
      originalText: 'Bhavika inspect Edgewater tomorrow at 11 AM (edited)',
      rawTranscript: 'Bhaviak inspect Edgewater tomorrow at 11 AM',
      originalDeadlineExpression: 'tomorrow at 11 AM',
      aiProvider: 'ollama',
      aiModel: 'qwen3.5:4b',
      fallbackUsed: false,
      sttProvider: 'faster-whisper',
      sttModel: 'small',
      detectedLanguage: 'en',
    });
    expect(confirm.status).toBe(201);

    const afterBoot = await apiJson('GET', '/api/bootstrap', 'emp-arpan');
    const savedTask = (afterBoot.json.tasks as Record<string, unknown>[]).find(
      (t) => t.id === confirm.json.taskId
    )!;
    expect(savedTask.title).toBe('Confirmed Edited Title');
    expect(savedTask.originalDeadlineExpression).toBe('tomorrow at 11 AM');
    const intake = savedTask.intakeRecord as Record<string, unknown>;
    expect(intake.rawTranscript).toBe('Bhaviak inspect Edgewater tomorrow at 11 AM');
    expect(intake.aiProvider).toBe('ollama');
    expect(intake.aiModel).toBe('qwen3.5:4b');
    expect(intake.sttProvider).toBe('faster-whisper');
  });
});
