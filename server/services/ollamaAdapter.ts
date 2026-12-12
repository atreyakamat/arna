import { z } from 'zod';
import { AppConfig } from '../config';
import { runSequentialInference } from './inferenceQueue';

export const OllamaStructuredSchema = z.object({
  title: z.string().min(1),
  description: z.string().nullable().default(''),
  assignee_name: z.string().nullable(),
  department: z.string().nullable(),
  property_name: z.string().nullable(),
  due_at: z.string().nullable(),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).nullable().default('MEDIUM'),
  evidence_required: z.string().nullable(),
  evidence_type: z
    .enum(['photo', 'video', 'document', 'note', 'none'])
    .nullable()
    .default('note'),
  reviewer_name: z.string().nullable(),
  dependencies: z.string().nullable(),
  additional_instructions: z.string().nullable(),
  missing_fields: z.array(z.string()).default([]),
  clarification_questions: z.array(z.string()).default([]),
});

export type OllamaStructuredOutput = z.infer<typeof OllamaStructuredSchema>;

const OLLAMA_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'title',
    'description',
    'assignee_name',
    'department',
    'property_name',
    'due_at',
    'priority',
    'evidence_required',
    'evidence_type',
    'reviewer_name',
    'dependencies',
    'additional_instructions',
    'missing_fields',
    'clarification_questions',
  ],
  properties: {
    title: { type: 'string' },
    description: { type: ['string', 'null'] },
    assignee_name: { type: ['string', 'null'] },
    department: { type: ['string', 'null'] },
    property_name: { type: ['string', 'null'] },
    due_at: { type: ['string', 'null'] },
    priority: { type: ['string', 'null'], enum: ['LOW', 'MEDIUM', 'HIGH', 'URGENT', null] },
    evidence_required: { type: ['string', 'null'] },
    evidence_type: { type: ['string', 'null'], enum: ['photo', 'video', 'document', 'note', 'none', null] },
    reviewer_name: { type: ['string', 'null'] },
    dependencies: { type: ['string', 'null'] },
    additional_instructions: { type: ['string', 'null'] },
    missing_fields: { type: 'array', items: { type: 'string' } },
    clarification_questions: { type: 'array', items: { type: 'string' } },
  },
};

export interface OllamaHealthResult {
  connected: boolean;
  baseUrl: string;
  configuredProvider: string;
  configuredModel: string;
  modelAvailable: boolean;
  availableModels: string[];
  error: string | null;
}

export async function checkOllamaHealth(config: AppConfig): Promise<OllamaHealthResult> {
  if (config.aiProvider !== 'ollama') {
    return {
      connected: false,
      baseUrl: config.ollamaBaseUrl,
      configuredProvider: config.aiProvider,
      configuredModel: config.ollamaModel,
      modelAvailable: false,
      availableModels: [],
      error: `AI_EXTRACTION_PROVIDER is set to "${config.aiProvider}" (Ollama disabled).`,
    };
  }

  try {
    const res = await fetch(`${config.ollamaBaseUrl}/api/tags`, {
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) {
      return {
        connected: false,
        baseUrl: config.ollamaBaseUrl,
        configuredProvider: config.aiProvider,
        configuredModel: config.ollamaModel,
        modelAvailable: false,
        availableModels: [],
        error: `Ollama responded with HTTP ${res.status}`,
      };
    }
    const data = (await res.json()) as { models?: { name: string }[] };
    const models = (data.models || []).map((m) => m.name);
    const modelAvailable = models.some(
      (m) => m === config.ollamaModel || m.startsWith(`${config.ollamaModel}:`)
    );
    return {
      connected: true,
      baseUrl: config.ollamaBaseUrl,
      configuredProvider: config.aiProvider,
      configuredModel: config.ollamaModel,
      modelAvailable,
      availableModels: models,
      error: modelAvailable
        ? null
        : `Ollama is running, but model "${config.ollamaModel}" is not pulled locally.`,
    };
  } catch {
    return {
      connected: false,
      baseUrl: config.ollamaBaseUrl,
      configuredProvider: config.aiProvider,
      configuredModel: config.ollamaModel,
      modelAvailable: false,
      availableModels: [],
      error: `Ollama is not running or unreachable at ${config.ollamaBaseUrl}.`,
    };
  }
}

export interface OllamaCallResult {
  ok: true;
  data: OllamaStructuredOutput;
  durationMs: number;
  retried: boolean;
}

export interface OllamaCallFailure {
  ok: false;
  code: 'OLLAMA_DISABLED' | 'OLLAMA_UNAVAILABLE' | 'MODEL_MISSING' | 'TIMEOUT' | 'INVALID_OUTPUT';
  reason: string;
  durationMs: number;
}

export async function extractWithOllama(
  config: AppConfig,
  context: {
    instructionText: string;
    currentIstDateTime: string;
    currentIstWeekday: string;
    employeeNames: string[];
    propertyNames: string[];
    supervisorNames: string[];
  }
): Promise<OllamaCallResult | OllamaCallFailure> {
  const startMs = Date.now();
  if (config.aiProvider !== 'ollama') {
    return {
      ok: false,
      code: 'OLLAMA_DISABLED',
      reason: `Provider set to "${config.aiProvider}" instead of Ollama.`,
      durationMs: Date.now() - startMs,
    };
  }

  const health = await checkOllamaHealth(config);
  if (!health.connected) {
    return {
      ok: false,
      code: 'OLLAMA_UNAVAILABLE',
      reason: health.error || 'Ollama runtime unavailable.',
      durationMs: Date.now() - startMs,
    };
  }
  if (!health.modelAvailable) {
    return {
      ok: false,
      code: 'MODEL_MISSING',
      reason: health.error || `Model ${config.ollamaModel} not installed.`,
      durationMs: Date.now() - startMs,
    };
  }

  const systemPrompt = [
    'You are an internal hospitality task extraction engine for MORII Operations.',
    `Current server date/time in Asia/Kolkata (IST): ${context.currentIstDateTime} (${context.currentIstWeekday}).`,
    `Known employees: ${context.employeeNames.join(', ')}.`,
    `Known properties: ${context.propertyNames.join(', ')}.`,
    `Known supervisors/reviewers: ${context.supervisorNames.join(', ')}.`,
    'STRICT RULES:',
    '1. Extract ONLY information explicitly present in the instruction.',
    '2. NEVER invent a deadline, employee, or property. Return null when missing.',
    '3. If a deadline is ambiguous (e.g. "Friday before lunch", "today" with no time, "by Friday" with no time), set due_at to null and add "due_at" to missing_fields plus a clear question in clarification_questions.',
    '4. When a date and exact time ARE unambiguous, convert due_at to an ISO-8601 timestamp with +05:30 offset (Asia/Kolkata).',
    '5. Preserve any ambiguous employee or property reference as-is in assignee_name or property_name so backend entity resolution can inspect it.',
    '6. Return reviewer_name as null unless explicitly stated in the instruction.',
    '7. Output strict JSON matching the schema.',
  ].join('\n');

  const callChat = async (messages: { role: string; content: string }[]) => {
    const res = await fetch(`${config.ollamaBaseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: config.ollamaModel,
        stream: false,
        think: false,
        format: OLLAMA_JSON_SCHEMA,
        options: { temperature: 0 },
        keep_alive: config.ollamaKeepAlive,
        messages,
      }),
      signal: AbortSignal.timeout(config.aiExtractionTimeoutMs),
    });

    if (!res.ok) {
      throw new Error(`Ollama API error HTTP ${res.status}`);
    }
    const payload = (await res.json()) as { message?: { content?: string } };
    return payload.message?.content || '';
  };

  try {
    return await runSequentialInference(config.aiSequentialInference, async () => {
      const messages = [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: `Extract task JSON from instruction:\n"""${context.instructionText}"""` },
      ];

      let rawContent = await callChat(messages);
      let firstParsed: unknown;
      let validationError = '';

      try {
        firstParsed = JSON.parse(rawContent);
        const zodRes = OllamaStructuredSchema.safeParse(firstParsed);
        if (zodRes.success) {
          return {
            ok: true,
            data: zodRes.data,
            durationMs: Date.now() - startMs,
            retried: false,
          };
        }
        validationError = zodRes.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
      } catch (parseErr) {
        validationError = parseErr instanceof Error ? parseErr.message : 'Invalid JSON';
      }

      // Controlled single retry on parse/schema failure
      const retryMessages = [
        ...messages,
        { role: 'assistant', content: rawContent },
        {
          role: 'user',
          content: `Your previous response failed JSON schema validation (${validationError}). Return ONLY valid JSON matching the exact schema.`,
        },
      ];
      rawContent = await callChat(retryMessages);

      try {
        const secondParsed = JSON.parse(rawContent);
        const zodRetry = OllamaStructuredSchema.safeParse(secondParsed);
        if (zodRetry.success) {
          return {
            ok: true,
            data: zodRetry.data,
            durationMs: Date.now() - startMs,
            retried: true,
          };
        }
        return {
          ok: false,
          code: 'INVALID_OUTPUT',
          reason: `Ollama schema validation failed after retry: ${zodRetry.error.issues.map((i) => i.message).join('; ')}`,
          durationMs: Date.now() - startMs,
        };
      } catch {
        return {
          ok: false,
          code: 'INVALID_OUTPUT',
          reason: 'Ollama returned invalid JSON after controlled retry.',
          durationMs: Date.now() - startMs,
        };
      }
    });
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === 'TimeoutError';
    return {
      ok: false,
      code: isTimeout ? 'TIMEOUT' : 'OLLAMA_UNAVAILABLE',
      reason: isTimeout
        ? `Ollama extraction timed out after ${config.aiExtractionTimeoutMs}ms.`
        : err instanceof Error
        ? err.message
        : 'Ollama request failed.',
      durationMs: Date.now() - startMs,
    };
  }
}
