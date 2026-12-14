import { BootstrapPayload } from '../types/database';

const ACTIVE_USER_KEY = 'morii_demo_active_user_id';

let sessionCsrfToken: string | null = null;
let demoAuthActive = false;
let unauthorizedHandler: (() => void) | null = null;

export function setClientAuthContext(opts: {
  csrfToken?: string | null;
  demoAuthEnabled?: boolean;
  onUnauthorized?: () => void;
}): void {
  if (opts.csrfToken !== undefined) sessionCsrfToken = opts.csrfToken;
  if (opts.demoAuthEnabled !== undefined) demoAuthActive = opts.demoAuthEnabled;
  if (opts.onUnauthorized !== undefined) unauthorizedHandler = opts.onUnauthorized;
}

export function getSavedActiveUserId(): string {
  try {
    return localStorage.getItem(ACTIVE_USER_KEY) || 'emp-arpan';
  } catch {
    return 'emp-arpan';
  }
}

export function saveActiveUserId(userId: string): void {
  try {
    localStorage.setItem(ACTIVE_USER_KEY, userId);
  } catch {
    // ignore
  }
}

async function requestJson<T>(
  url: string,
  userId: string,
  options?: RequestInit
): Promise<T> {
  const headers = new Headers(options?.headers || {});
  if (demoAuthActive && userId) {
    headers.set('x-demo-user-id', userId);
  }
  const method = (options?.method || 'GET').toUpperCase();
  if (sessionCsrfToken && method !== 'GET' && method !== 'HEAD') {
    headers.set('x-csrf-token', sessionCsrfToken);
  }
  if (!(options?.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, { ...options, headers, credentials: 'include' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith('/api/auth/') && unauthorizedHandler) {
      unauthorizedHandler();
    }
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export interface AiStatusPayload {
  ok: boolean;
  ollama: {
    connected: boolean;
    baseUrl: string;
    configuredProvider: string;
    configuredModel: string;
    modelAvailable: boolean;
    availableModels: string[];
    error: string | null;
  };
  stt: {
    available: boolean;
    serviceUrl: string;
    configuredModel: string;
    device: string;
    modelCached: boolean;
    fasterWhisperInstalled: boolean;
    error: string | null;
  };
  database?: {
    connected: boolean;
    engine: string;
    migrationCount: number;
  };
  lastInference: {
    provider: string;
    model: string;
    status: string;
    durationMs: number | null;
    fallbackUsed: boolean;
    fallbackReason: string | null;
    timestamp: string | null;
  };
  lastTranscription: {
    provider: string;
    model: string;
    language: string | null;
    status: string;
    durationMs: number | null;
    fallbackUsed: boolean;
    timestamp: string | null;
  };
  resourcePolicy: {
    sequentialInference: boolean;
    timeoutMs: number;
    sttTimeoutMs: number;
  };
}

export const api = {
  bootstrap: (userId: string) => requestJson<BootstrapPayload>('/api/bootstrap', userId),

  getAiStatus: (userId: string) => requestJson<AiStatusPayload>('/api/ai/status', userId),

  extractTask: (
    userId: string,
    payload: {
      text: string;
      inputMode: 'TEXT_INSTRUCTION' | 'VOICE_INSTRUCTION';
      rawTranscript?: string;
      audioDurationSec?: number;
      sttProvider?: string;
      sttModel?: string;
      detectedLanguage?: string | null;
    }
  ) =>
    requestJson<{
      ok: boolean;
      extraction: {
        draft: {
          title: string;
          description: string;
          assigneeId: string | null;
          departmentId: string | null;
          propertyId: string | null;
          dueAt: string | null;
          priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
          evidenceRequired: string;
          evidenceType: 'photo' | 'video' | 'document' | 'note' | 'none';
          isEvidenceMandatory: boolean;
          reviewerId: string | null;
          dependencies: string;
          additionalInstructions: string;
          missingFields: string[];
          clarificationQuestions: string[];
        };
        resolutions: {
          assignee: {
            status: 'RESOLVED' | 'AMBIGUOUS' | 'UNKNOWN' | 'MISSING';
            assigneeId: string | null;
            assigneeName: string | null;
            mentionedAssignee: string | null;
            departmentId: string | null;
            candidates: { id: string; name: string; subtitle?: string; departmentId?: string }[];
            reason: string;
          };
          property: {
            status: 'RESOLVED' | 'AMBIGUOUS' | 'UNKNOWN' | 'MISSING';
            propertyId: string | null;
            propertyName: string | null;
            mentionedProperty: string | null;
            candidates: { id: string; name: string; subtitle?: string }[];
            reason: string;
          };
          deadline: {
            status: 'RESOLVED' | 'AMBIGUOUS' | 'MISSING';
            dueAt: string | null;
            suggestedDueAt: string | null;
            originalExpression: string | null;
            matchedLabel: string;
            reason: string;
          };
        };
        validation: {
          isReadyToConfirm: boolean;
          missingFields: string[];
          ambiguousFields: string[];
          warnings: string[];
          clarificationQuestions: string[];
        };
        metadata: {
          inputMode: 'TEXT_INSTRUCTION' | 'VOICE_INSTRUCTION';
          originalText: string;
          rawTranscript?: string;
          audioDurationSec?: number;
          originalDeadlineExpression: string | null;
          aiProvider: string;
          aiModel: string;
          fallbackUsed: boolean;
          fallbackReason: string | null;
          inferenceDurationMs: number;
          sttProvider?: string;
          sttModel?: string;
          detectedLanguage?: string | null;
          extractedAt: string;
        };
      };
    }>('/api/tasks/extract', userId, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  transcribeAudio: (
    userId: string,
    payload: {
      audioBlob?: Blob;
      fileName?: string;
      browserTranscript?: string;
      durationSec?: number;
    }
  ) => {
    const fd = new FormData();
    if (payload.audioBlob) {
      fd.append('audio', payload.audioBlob, payload.fileName || 'recording.webm');
    }
    if (payload.browserTranscript) fd.append('browserTranscript', payload.browserTranscript);
    if (typeof payload.durationSec === 'number') fd.append('durationSec', String(payload.durationSec));
    return requestJson<{
      ok: boolean;
      transcript: string;
      provider: string;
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
    }>('/api/tasks/transcribe', userId, {
      method: 'POST',
      body: fd,
    });
  },

  confirmTaskDraft: (userId: string, payload: Record<string, unknown>) =>
    requestJson<{ ok: boolean; taskId: string; intakeId: string }>('/api/tasks/confirm-draft', userId, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  createTask: (userId: string, payload: Record<string, unknown>) =>
    requestJson<{ ok: boolean; taskId: string }>('/api/tasks', userId, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateTask: (userId: string, taskId: string, payload: Record<string, unknown>) =>
    requestJson<{ ok: boolean }>(`/api/tasks/${taskId}`, userId, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  transitionTask: (userId: string, taskId: string, payload: Record<string, unknown>) =>
    requestJson<{ ok: boolean }>(`/api/tasks/${taskId}/transition`, userId, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  addTaskComment: (userId: string, taskId: string, comment: string) =>
    requestJson<{ ok: boolean }>(`/api/tasks/${taskId}/comments`, userId, {
      method: 'POST',
      body: JSON.stringify({ comment }),
    }),

  uploadEvidenceFile: (userId: string, taskId: string, file: File, summary?: string) => {
    const fd = new FormData();
    fd.append('file', file);
    if (summary) fd.append('summary', summary);
    return requestJson<{ ok: boolean; evidenceId: string }>(`/api/tasks/${taskId}/evidence`, userId, {
      method: 'POST',
      body: fd,
    });
  },

  attachDemoEvidence: (userId: string, taskId: string, fileName: string, summary: string) =>
    requestJson<{ ok: boolean; evidenceId: string }>(`/api/tasks/${taskId}/evidence`, userId, {
      method: 'POST',
      body: JSON.stringify({ isDemoPlaceholder: 'true', fileName, summary }),
    }),

  verifyTask: (
    userId: string,
    taskId: string,
    decision: 'APPROVED' | 'REJECTED' | 'REOPENED',
    comments: string
  ) =>
    requestJson<{ ok: boolean }>(`/api/tasks/${taskId}/verify`, userId, {
      method: 'POST',
      body: JSON.stringify({ decision, comments }),
    }),

  createEmployee: (userId: string, payload: Record<string, unknown>) =>
    requestJson<{ ok: boolean; id: string }>('/api/employees', userId, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateEmployee: (userId: string, empId: string, payload: Record<string, unknown>) =>
    requestJson<{ ok: boolean }>(`/api/employees/${empId}`, userId, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  checkIn: (userId: string, propertyId: string) =>
    requestJson<{ ok: boolean }>('/api/attendance/check-in', userId, {
      method: 'POST',
      body: JSON.stringify({ propertyId }),
    }),

  checkOut: (userId: string) =>
    requestJson<{ ok: boolean }>('/api/attendance/check-out', userId, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  correctAttendance: (userId: string, recordId: string, payload: Record<string, unknown>) =>
    requestJson<{ ok: boolean }>(`/api/attendance/${recordId}/correct`, userId, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  toggleAttendanceReviewed: (userId: string, recordId: string) =>
    requestJson<{ ok: boolean }>(`/api/attendance/${recordId}/toggle-review`, userId, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  submitDailyReport: (userId: string, payload: Record<string, unknown>) =>
    requestJson<{ ok: boolean }>('/api/reports/daily', userId, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  toggleReportReviewed: (userId: string, reportId: string) =>
    requestJson<{ ok: boolean }>(`/api/reports/${reportId}/toggle-review`, userId, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  submitRR01: (userId: string, instanceId: string, payload: Record<string, unknown>) =>
    requestJson<{ ok: boolean }>(`/api/recurring/rr01/${instanceId}/submit`, userId, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  submitOA01: (userId: string, instanceId: string, payload: Record<string, unknown>) =>
    requestJson<{ ok: boolean }>(`/api/recurring/oa01/${instanceId}/submit`, userId, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  verifyRecurring: (userId: string, instanceId: string, decision: 'APPROVED' | 'REOPENED', comments: string) =>
    requestJson<{ ok: boolean }>(`/api/recurring/${instanceId}/verify`, userId, {
      method: 'POST',
      body: JSON.stringify({ decision, comments }),
    }),

  createProposedTemplate: (userId: string, payload: Record<string, unknown>) =>
    requestJson<{ ok: boolean; id: string }>('/api/recurring/templates/proposed', userId, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  toggleCallCallback: (userId: string, callId: string) =>
    requestJson<{ ok: boolean }>(`/api/recurring/calls/${callId}/toggle-callback`, userId, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  markNotificationRead: (userId: string, notifId: string) =>
    requestJson<{ ok: boolean }>(`/api/notifications/${notifId}/read`, userId, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  runScheduler: (userId: string) =>
    requestJson<{ ok: boolean; recurringCreated: number; notificationsCreated: number }>(
      '/api/scheduler/run',
      userId,
      { method: 'POST', body: JSON.stringify({}) }
    ),

  createWhatsAppTask: (userId: string, payload: Record<string, unknown>) =>
    requestJson<{ ok: boolean; taskId: string }>('/api/whatsapp/create-from-extraction', userId, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  sendWhatsAppCommand: (userId: string, payload: Record<string, unknown>) =>
    requestJson<{ ok: boolean; reply: string; updatedTaskId?: string; nextStatus?: string }>(
      '/api/whatsapp/command',
      userId,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  testIntegration: (userId: string, provider: string) =>
    requestJson<{ ok: boolean; mode: string; message: string }>(
      `/api/integrations/${provider}/test`,
      userId,
      { method: 'POST', body: JSON.stringify({}) }
    ),

  previewCsv: (
    userId: string,
    provider: string,
    csvText: string,
    columnMapping?: Record<string, string>
  ) =>
    requestJson<{
      ok: boolean;
      headers: string[];
      defaultMapping: Record<string, string>;
      totalRows: number;
      previewRows: Record<string, string>[];
      validCount: number;
      errors: { rowNumber: number; field: string; message: string; rawRow: Record<string, string> }[];
      warnings: { rowNumber: number; message: string }[];
    }>(`/api/integrations/${provider}/preview-csv`, userId, {
      method: 'POST',
      body: JSON.stringify({ csvText, columnMapping }),
    }),

  importCsv: (
    userId: string,
    provider: string,
    fileName: string,
    csvText: string,
    columnMapping?: Record<string, string>
  ) =>
    requestJson<{
      ok: boolean;
      result: {
        importId: string;
        provider: string;
        fileName: string;
        totalRows: number;
        importedCount: number;
        duplicateCount: number;
        rejectedCount: number;
        errors: { rowNumber: number; field: string; message: string }[];
        warnings: { rowNumber: number; message: string }[];
        rr01GeneratedId?: string;
      };
    }>(`/api/integrations/${provider}/import-csv`, userId, {
      method: 'POST',
      body: JSON.stringify({ fileName, csvText, columnMapping }),
    }),

  runSimulation: (userId: string) =>
    requestJson<{ ok: boolean; createdTaskId: string; steps: BootstrapPayload['tasks'] extends never ? never : unknown[] }>(
      '/api/simulation/run',
      userId,
      { method: 'POST', body: JSON.stringify({}) }
    ),

  resetDemo: (userId: string) =>
    requestJson<{ ok: boolean }>('/api/demo/reset', userId, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  authStatus: () =>
    requestJson<{
      ok: boolean;
      demoAuthEnabled: boolean;
      bootstrapRequired: boolean;
      authenticated: boolean;
      csrfToken: string | null;
      user: {
        id: string;
        name: string;
        username?: string | null;
        email?: string | null;
        roleCode: 'MANAGEMENT' | 'SUPERVISOR' | 'EMPLOYEE';
        mustChangePassword?: boolean;
      } | null;
    }>('/api/auth/status', ''),

  bootstrapManagement: (payload: { username?: string; email?: string; password: string }) =>
    requestJson<{
      ok: boolean;
      csrfToken: string;
      mustChangePassword: boolean;
      user: { id: string; name: string; roleCode: 'MANAGEMENT' | 'SUPERVISOR' | 'EMPLOYEE' };
    }>('/api/auth/bootstrap-management', '', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (identifier: string, password: string) =>
    requestJson<{
      ok: boolean;
      csrfToken: string;
      mustChangePassword: boolean;
      user: { id: string; name: string; roleCode: 'MANAGEMENT' | 'SUPERVISOR' | 'EMPLOYEE' };
    }>('/api/auth/login', '', {
      method: 'POST',
      body: JSON.stringify({ identifier, password }),
    }),

  logout: () =>
    requestJson<{ ok: boolean }>('/api/auth/logout', '', {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  changePassword: (currentPassword: string, newPassword: string) =>
    requestJson<{ ok: boolean }>('/api/auth/change-password', '', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),

  completePasswordReset: (token: string, newPassword: string) =>
    requestJson<{ ok: boolean }>('/api/auth/complete-reset', '', {
      method: 'POST',
      body: JSON.stringify({ token, newPassword }),
    }),

  adminListUsers: (userId: string) =>
    requestJson<{
      ok: boolean;
      users: {
        id: string;
        name: string;
        username: string | null;
        email: string | null;
        roleId: string;
        privilege: 'MANAGEMENT' | 'SUPERVISOR' | 'EMPLOYEE';
        departmentId: string;
        department: string;
        role: string;
        isActive: boolean;
        mustChangePassword: boolean;
        hasPassword: boolean;
        lastLoginAt: string | null;
        activeSessionCount: number;
      }[];
    }>('/api/admin/users', userId),

  adminCreateUser: (
    userId: string,
    payload: {
      name: string;
      username: string;
      email?: string;
      roleId: string;
      departmentId: string;
      roleTitle: string;
      password?: string;
    }
  ) =>
    requestJson<{ ok: boolean; userId: string }>('/api/admin/users', userId, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminSetUserStatus: (userId: string, targetId: string, isActive: boolean) =>
    requestJson<{ ok: boolean; isActive: boolean; revokedSessions: number }>(
      `/api/admin/users/${targetId}/status`,
      userId,
      { method: 'PATCH', body: JSON.stringify({ isActive }) }
    ),

  adminResetPassword: (userId: string, targetId: string) =>
    requestJson<{ ok: boolean; resetToken: string; expiresAt: string }>(
      `/api/admin/users/${targetId}/reset-password`,
      userId,
      { method: 'POST', body: JSON.stringify({}) }
    ),

  adminRevokeSessions: (userId: string, targetId: string) =>
    requestJson<{ ok: boolean; revokedCount: number }>(
      `/api/admin/users/${targetId}/revoke-sessions`,
      userId,
      { method: 'POST', body: JSON.stringify({}) }
    ),
};
