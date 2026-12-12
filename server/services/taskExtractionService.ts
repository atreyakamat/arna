import crypto from 'crypto';
import Database from 'better-sqlite3';
import { z } from 'zod';
import { AppConfig } from '../config';
import { getIstDateString, nowUtcIso } from '../utils/time';
import { writeAuditLog } from './auditService';
import { recordLlmTelemetry } from './aiStatusService';
import { extractWithOllama } from './ollamaAdapter';
import { ActorContext, HttpError, createTask } from './taskService';

export interface ResolutionCandidate {
  id: string;
  name: string;
  subtitle?: string;
  departmentId?: string;
  departmentName?: string;
}

export interface AssigneeResolution {
  status: 'RESOLVED' | 'AMBIGUOUS' | 'UNKNOWN' | 'MISSING';
  assigneeId: string | null;
  assigneeName: string | null;
  mentionedAssignee: string | null;
  departmentId: string | null;
  departmentName: string | null;
  candidates: ResolutionCandidate[];
  reason: string;
}

export interface PropertyResolution {
  status: 'RESOLVED' | 'AMBIGUOUS' | 'UNKNOWN' | 'MISSING';
  propertyId: string | null;
  propertyName: string | null;
  mentionedProperty: string | null;
  candidates: ResolutionCandidate[];
  reason: string;
}

export interface DeadlineResolution {
  status: 'RESOLVED' | 'AMBIGUOUS' | 'MISSING';
  dueAt: string | null;
  suggestedDueAt: string | null;
  originalExpression: string | null;
  matchedLabel: string;
  reason: string;
}

export const ExtractedDraftSchema = z.object({
  title: z.string().min(1),
  description: z.string(),
  assigneeId: z.string().nullable(),
  departmentId: z.string().nullable(),
  propertyId: z.string().nullable(),
  dueAt: z.string().nullable(),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']),
  evidenceRequired: z.string(),
  evidenceType: z.enum(['photo', 'video', 'document', 'note', 'none']),
  isEvidenceMandatory: z.boolean(),
  reviewerId: z.string().nullable(),
  dependencies: z.string(),
  additionalInstructions: z.string(),
  missingFields: z.array(z.string()),
  clarificationQuestions: z.array(z.string()),
});

export type ExtractedDraftFields = z.infer<typeof ExtractedDraftSchema>;

export interface TaskExtractionResult {
  draft: ExtractedDraftFields;
  resolutions: {
    assignee: AssigneeResolution;
    property: PropertyResolution;
    deadline: DeadlineResolution;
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
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripPossessive(word: string): string {
  return word.replace(/(?:'s|’s)$/i, '').trim();
}

// Damerau-Levenshtein distance for handling common spelling variations (e.g. Bhaviak -> Bhavika)
function damerauLevenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + cost);
      }
    }
  }
  return dp[m][n];
}

function stripReviewerClause(text: string): { mainText: string; reviewerMention: string | null } {
  const match = text.match(
    /\b(?:reviewer|reviewed by|verify by|verified by)\s*[:\-]?\s*([A-Za-z][A-Za-z\s]{1,30})/i
  );
  if (!match) return { mainText: text, reviewerMention: null };
  const mainText = text.replace(match[0], '').trim();
  return { mainText, reviewerMention: match[1].trim() };
}

export function resolveAssignee(
  db: Database.Database,
  text: string,
  hintedName?: string | null
): AssigneeResolution {
  const { mainText } = stripReviewerClause(text);
  const searchSource = hintedName ? `${hintedName} ${mainText}` : mainText;
  const cleanedTokens = (searchSource.match(/[A-Za-z][A-Za-z'’]{1,}/g) || []).map((t) =>
    stripPossessive(t).toLowerCase()
  );

  const users = db
    .prepare(
      `SELECT u.id, u.name, u.role_title, u.department_id, d.name as department_name
       FROM users u
       JOIN departments d ON d.id = u.department_id
       WHERE u.is_active = 1`
    )
    .all() as {
      id: string;
      name: string;
      role_title: string;
      department_id: string;
      department_name: string;
    }[];

  const toCandidate = (u: (typeof users)[number]): ResolutionCandidate => ({
    id: u.id,
    name: u.name,
    subtitle: `${u.role_title} · ${u.department_name}`,
    departmentId: u.department_id,
    departmentName: u.department_name,
  });

  // 1. Exact word or possessive match (handles "Bhavika", "Bhavika's")
  const exactMatches = users.filter((u) => {
    const full = u.name.trim().toLowerCase();
    const first = full.split(/\s+/)[0];
    return (
      cleanedTokens.includes(first) ||
      new RegExp(`\\b${escapeRegex(full)}(?:'s|’s)?\\b`, 'i').test(searchSource)
    );
  });

  if (exactMatches.length === 1) {
    const m = exactMatches[0];
    return {
      status: 'RESOLVED',
      assigneeId: m.id,
      assigneeName: m.name,
      mentionedAssignee: hintedName || m.name,
      departmentId: m.department_id,
      departmentName: m.department_name,
      candidates: [toCandidate(m)],
      reason: `Matched employee ${m.name}.`,
    };
  }
  if (exactMatches.length > 1) {
    return {
      status: 'AMBIGUOUS',
      assigneeId: null,
      assigneeName: null,
      mentionedAssignee: hintedName || null,
      departmentId: null,
      departmentName: null,
      candidates: exactMatches.map(toCandidate),
      reason: `Multiple employees matched (${exactMatches.map((m) => m.name).join(', ')}). Please choose one.`,
    };
  }

  // 2. Typo / spelling variation & prefix/department match (e.g., "Bhaviak" -> "Bhavika", "Accounts" -> 3 candidates)
  const stopWords = new Set([
    'assign', 'ask', 'tell', 'have', 'should', 'inspect', 'rooms', 'check', 'call',
    'missed', 'after', 'hours', 'tomorrow', 'today', 'before', 'prepare', 'campaign',
    'friday', 'monday', 'tuesday', 'wednesday', 'thursday', 'saturday', 'sunday',
    'upload', 'photos', 'photographs', 'video', 'send', 'with', 'from', 'that', 'this',
    'property', 'villa', 'bungalow', 'maintenance', 'issues', 'all', 'the', 'and', 'for',
    'enquiries', 'inquiries', 'instagram', 'pool', 'lights', 'repair', 'arrange', 'reconcile',
    'lunch', 'next', 'morning', 'evening', 'calls', 'vendor', 'bills', 'audit', 'invoice', 'invoices',
  ]);
  const candidateTokens = cleanedTokens.filter((t) => t.length >= 3 && !stopWords.has(t));

  const fuzzyMatches = users.filter((u) => {
    const first = u.name.toLowerCase().split(/\s+/)[0];
    const deptWords = u.department_name.toLowerCase().split(/[\s&]+/);
    const roleWords = u.role_title.toLowerCase().split(/[\s&]+/);
    return candidateTokens.some((tok) => {
      if (deptWords.includes(tok) || roleWords.includes(tok)) return true;
      if (first.startsWith(tok) && tok.length >= 3) return true;
      if (first.length >= 4 && Math.abs(tok.length - first.length) <= 2) {
        const dist = damerauLevenshtein(tok, first);
        return dist <= (first.length >= 6 ? 2 : 1);
      }
      return false;
    });
  });

  if (fuzzyMatches.length === 1) {
    const m = fuzzyMatches[0];
    return {
      status: 'RESOLVED',
      assigneeId: m.id,
      assigneeName: m.name,
      mentionedAssignee: hintedName || m.name,
      departmentId: m.department_id,
      departmentName: m.department_name,
      candidates: [toCandidate(m)],
      reason: `Matched ${m.name} (${m.role_title}).`,
    };
  }
  if (fuzzyMatches.length > 1) {
    return {
      status: 'AMBIGUOUS',
      assigneeId: null,
      assigneeName: null,
      mentionedAssignee: hintedName || null,
      departmentId: null,
      departmentName: null,
      candidates: fuzzyMatches.map(toCandidate),
      reason: `Ambiguous assignee reference — matches ${fuzzyMatches.map((m) => m.name).join(', ')}. Please choose one.`,
    };
  }

  // 3. Check if an unrecognized person name was explicitly referenced (e.g. "Assign Rohan to..." or "Rohan, ...")
  const explicitPersonMatch =
    (hintedName && hintedName.trim()) ||
    mainText.match(/^\s*(?:[Aa]ssign|[Aa]sk|[Tt]ell|[Hh]ave)\s+([A-Z][a-z]{2,20})\b/)?.[1] ||
    mainText.match(/^\s*([A-Z][a-z]{2,20})\s*(?:,|should\b|to\b)/)?.[1] ||
    null;

  if (explicitPersonMatch && !stopWords.has(explicitPersonMatch.toLowerCase())) {
    return {
      status: 'UNKNOWN',
      assigneeId: null,
      assigneeName: null,
      mentionedAssignee: explicitPersonMatch,
      departmentId: null,
      departmentName: null,
      candidates: users.map(toCandidate),
      reason: `Unresolved employee "${explicitPersonMatch}". Choose an existing employee from the directory (AI cannot create users).`,
    };
  }

  return {
    status: 'MISSING',
    assigneeId: null,
    assigneeName: null,
    mentionedAssignee: null,
    departmentId: null,
    departmentName: null,
    candidates: [],
    reason: 'No employee identified in the instruction. Please select an assignee.',
  };
}

export function resolveProperty(
  db: Database.Database,
  text: string,
  hintedProperty?: string | null
): PropertyResolution {
  const searchSource = hintedProperty ? `${hintedProperty} ${text}` : text;
  const lower = stripPossessive(searchSource).toLowerCase();

  const props = db
    .prepare('SELECT id, name, code, location_label, is_office_wide FROM properties')
    .all() as { id: string; name: string; code: string; location_label: string; is_office_wide: number }[];

  const toCand = (p: (typeof props)[number]): ResolutionCandidate => ({
    id: p.id,
    name: p.name,
    subtitle: p.location_label,
  });

  // 1. Exact full property name or code match
  const fullMatches = props.filter(
    (p) =>
      lower.includes(p.name.toLowerCase()) ||
      new RegExp(`\\b${escapeRegex(p.code.toLowerCase())}\\b`, 'i').test(lower)
  );
  if (fullMatches.length === 1) {
    const p = fullMatches[0];
    return {
      status: 'RESOLVED',
      propertyId: p.id,
      propertyName: p.name,
      mentionedProperty: hintedProperty || p.name,
      candidates: [toCand(p)],
      reason: `Matched property ${p.name}.`,
    };
  }

  // 2. Alias / possessive / typo variation match (e.g. "Edgewater's", "Edgwater", "Himalayan")
  const tokens = (searchSource.match(/[A-Za-z][A-Za-z'’]{2,}/g) || []).map((t) =>
    stripPossessive(t).toLowerCase()
  );

  const aliasMatches = props.filter((p) => {
    if (p.is_office_wide) return /\boffice[-\s]?wide\b|\bhq\b/i.test(lower);
    const firstWord = p.name.toLowerCase().split(/\s+/)[0];
    if (new RegExp(`\\b${escapeRegex(firstWord)}(?:'s|’s)?\\b`, 'i').test(searchSource)) return true;
    return tokens.some((tok) => firstWord.length >= 5 && damerauLevenshtein(tok, firstWord) <= 2);
  });

  if (aliasMatches.length === 1) {
    const p = aliasMatches[0];
    return {
      status: 'RESOLVED',
      propertyId: p.id,
      propertyName: p.name,
      mentionedProperty: hintedProperty || p.name,
      candidates: [toCand(p)],
      reason: `Matched property ${p.name}.`,
    };
  }
  if (aliasMatches.length > 1) {
    return {
      status: 'AMBIGUOUS',
      propertyId: null,
      propertyName: null,
      mentionedProperty: hintedProperty || null,
      candidates: aliasMatches.map(toCand),
      reason: 'Multiple properties matched. Please choose one.',
    };
  }

  // 3. Unknown location detection (e.g., "at Sunset Villa" or "inspect Sunset Villa")
  const locMatch =
    text.match(
      /\b(?:at|in|for)\s+(?:the\s+)?([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+){0,3})(?:\s+(?:property|villa|bungalow|bungalows|resort|hotel|retreat))?/
    ) ||
    text.match(
      /\b([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+){0,2}\s+(?:Property|Villa|Bungalow|Bungalows|Resort|Hotel|Retreat))\b/
    );
  const candidateLoc = (hintedProperty && hintedProperty.trim()) || locMatch?.[1]?.trim() || null;
  const knownUsers = db.prepare('SELECT name FROM users').all() as { name: string }[];
  const isUserOrDay =
    !candidateLoc ||
    knownUsers.some((u) => u.name.toLowerCase().startsWith(candidateLoc.toLowerCase())) ||
    /^(monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|tomorrow|instagram|office)$/i.test(
      candidateLoc
    );

  if (candidateLoc && !isUserOrDay) {
    return {
      status: 'UNKNOWN',
      propertyId: null,
      propertyName: null,
      mentionedProperty: candidateLoc,
      candidates: props.map(toCand),
      reason: `Unknown property "${candidateLoc}". Select an existing MORII property or Office-Wide.`,
    };
  }

  return {
    status: 'MISSING',
    propertyId: null,
    propertyName: null,
    mentionedProperty: null,
    candidates: props.map(toCand),
    reason: 'No property specified in instruction. Please choose a property or Office-Wide.',
  };
}

export function resolveDeadline(
  text: string,
  hintedDueAt?: string | null,
  referenceDate: Date = new Date()
): DeadlineResolution {
  const lower = text.toLowerCase();

  // Capture original deadline phrase (English or Hinglish) for auditability
  const exprMatch = text.match(
    /\b(?:(?:by|before|on|at|tak)\s+)?(?:(?:next\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|today|tomorrow|yesterday|aaj|kal|parso|\d{4}-\d{2}-\d{2})(?:\s+(?:before\s+lunch|after\s+lunch|(?:at|by|before)?\s*\d{1,2}(?::\d{2})?\s*(?:AM|PM)|(?:subah|shaam|raat|dopahar)?\s*\d{1,2}(?::\d{2})?\s*baje|morning|evening|noon|subah|shaam|dopahar))?|\b(?:before|by|at)\s+\d{1,2}(?::\d{2})?\s*(?:AM|PM)(?:\s+(?:today|tomorrow|aaj|kal))?\b/i
  );
  const originalExpression = exprMatch?.[0]?.trim() || null;

  // Vague time expressions (English + Hinglish) must trigger clarification
  const vagueTimeMatch = text.match(
    /\b(before lunch|after lunch|around lunch|morning|afternoon|evening|eod|end of day|dopahar)\b/i
  );

  let hour: number | null = null;
  let minute = 0;
  let timeLabel = '';

  const amPmMatch = text.match(/\b(\d{1,2})(?::(\d{2}))?\s*(AM|PM)\b/i);
  const bajeMatch = text.match(/\b(?:(subah|shaam|raat|dopahar)\s+)?(\d{1,2})(?::(\d{2}))?\s*baje\b/i);
  if (amPmMatch) {
    let h = parseInt(amPmMatch[1], 10);
    const m = amPmMatch[2] ? parseInt(amPmMatch[2], 10) : 0;
    const mer = amPmMatch[3].toUpperCase();
    if (mer === 'PM' && h < 12) h += 12;
    if (mer === 'AM' && h === 12) h = 0;
    hour = h;
    minute = m;
    timeLabel = `${amPmMatch[1]}${amPmMatch[2] ? ':' + amPmMatch[2] : ''} ${mer}`;
  } else if (bajeMatch) {
    const tod = (bajeMatch[1] || '').toLowerCase();
    let h = parseInt(bajeMatch[2], 10);
    const m = bajeMatch[3] ? parseInt(bajeMatch[3], 10) : 0;
    const isPm = tod === 'shaam' || tod === 'raat' || (tod !== 'subah' && h >= 1 && h <= 7);
    if (isPm && h < 12) h += 12;
    if (tod === 'subah' && h === 12) h = 0;
    hour = h;
    minute = m;
    timeLabel = `${bajeMatch[2]}${bajeMatch[3] ? ':' + bajeMatch[3] : ''} ${isPm ? 'PM' : 'AM'}`;
  } else {
    const h24 = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
    if (h24) {
      hour = parseInt(h24[1], 10);
      minute = parseInt(h24[2], 10);
      timeLabel = `${h24[1]}:${h24[2]}`;
    }
  }

  let targetIstDate: string | null = null;
  let dateLabel = '';

  const isoDateMatch = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (isoDateMatch) {
    targetIstDate = isoDateMatch[1];
    dateLabel = isoDateMatch[1];
  } else if (/\byesterday\b/i.test(lower)) {
    targetIstDate = getIstDateString(-1, referenceDate);
    dateLabel = 'Yesterday';
  } else if (/\b(tomorrow|kal)\b/i.test(lower)) {
    targetIstDate = getIstDateString(1, referenceDate);
    dateLabel = 'Tomorrow';
  } else if (/\bparso\b/i.test(lower)) {
    targetIstDate = getIstDateString(2, referenceDate);
    dateLabel = 'Day after tomorrow';
  } else if (/\b(today|aaj)\b/i.test(lower)) {
    targetIstDate = getIstDateString(0, referenceDate);
    dateLabel = 'Today';
  } else {
    const weekdays: Record<string, number> = {
      sunday: 0,
      monday: 1,
      tuesday: 2,
      wednesday: 3,
      thursday: 4,
      friday: 5,
      saturday: 6,
    };
    for (const [dayName, idx] of Object.entries(weekdays)) {
      const nextMatch = new RegExp(`\\bnext\\s+${dayName}\\b`, 'i').test(lower);
      const plainMatch = new RegExp(`\\b${dayName}\\b`, 'i').test(lower);
      if (nextMatch || plainMatch) {
        const nowIstDay = new Date(`${getIstDateString(0, referenceDate)}T12:00:00+05:30`).getDay();
        let offset = (idx - nowIstDay + 7) % 7;
        if (offset === 0) offset = 7;
        targetIstDate = getIstDateString(offset, referenceDate);
        dateLabel = (nextMatch ? 'Next ' : '') + dayName.charAt(0).toUpperCase() + dayName.slice(1);
        break;
      }
    }
  }

  const buildIstIso = (dateStr: string, h: number, m: number) =>
    new Date(`${dateStr}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+05:30`).toISOString();

  if (vagueTimeMatch) {
    return {
      status: 'AMBIGUOUS',
      dueAt: null,
      suggestedDueAt: targetIstDate ? buildIstIso(targetIstDate, 12, 30) : null,
      originalExpression: originalExpression || vagueTimeMatch[0],
      matchedLabel: `${dateLabel || 'Date'} (${vagueTimeMatch[0]})`,
      reason: `Deadline "${originalExpression || vagueTimeMatch[0]}" is ambiguous — confirm exact IST clock time.`,
    };
  }

  if (targetIstDate && hour !== null) {
    const resolvedIso = buildIstIso(targetIstDate, hour, minute);
    if (new Date(resolvedIso).getTime() < referenceDate.getTime()) {
      return {
        status: 'AMBIGUOUS',
        dueAt: null,
        suggestedDueAt: null,
        originalExpression,
        matchedLabel: `${dateLabel}, ${timeLabel} IST (Past)`,
        reason: `Deadline "${originalExpression || `${dateLabel} ${timeLabel}`}" is in the past. Please confirm a future date and time in IST.`,
      };
    }
    return {
      status: 'RESOLVED',
      dueAt: resolvedIso,
      suggestedDueAt: null,
      originalExpression,
      matchedLabel: `${dateLabel}, ${timeLabel} IST`,
      reason: `Resolved deadline to ${dateLabel} at ${timeLabel} IST.`,
    };
  }

  if (hintedDueAt) {
    const parsedHint = new Date(hintedDueAt);
    if (!Number.isNaN(parsedHint.getTime()) && hour !== null && targetIstDate) {
      if (parsedHint.getTime() < referenceDate.getTime()) {
        return {
          status: 'AMBIGUOUS',
          dueAt: null,
          suggestedDueAt: null,
          originalExpression,
          matchedLabel: `${dateLabel}, ${timeLabel} IST (Past)`,
          reason: `Deadline "${originalExpression || hintedDueAt}" is in the past. Please choose a future deadline.`,
        };
      }
      return {
        status: 'RESOLVED',
        dueAt: parsedHint.toISOString(),
        suggestedDueAt: null,
        originalExpression,
        matchedLabel: `${dateLabel}, ${timeLabel} IST`,
        reason: 'Resolved by LLM & validated in IST.',
      };
    }
  }

  if (targetIstDate && hour === null) {
    return {
      status: 'AMBIGUOUS',
      dueAt: null,
      suggestedDueAt: buildIstIso(targetIstDate, 17, 0),
      originalExpression: originalExpression || dateLabel,
      matchedLabel: `${dateLabel} (time unspecified)`,
      reason: `Date "${dateLabel}" found without a specific time. Please confirm exact deadline time in IST.`,
    };
  }

  if (!targetIstDate && hour !== null) {
    return {
      status: 'AMBIGUOUS',
      dueAt: null,
      suggestedDueAt: buildIstIso(getIstDateString(0, referenceDate), hour, minute),
      originalExpression: originalExpression || timeLabel,
      matchedLabel: `${timeLabel} (date unspecified)`,
      reason: `Time "${timeLabel}" found without a date. Please confirm the deadline date.`,
    };
  }

  return {
    status: 'MISSING',
    dueAt: null,
    suggestedDueAt: null,
    originalExpression: null,
    matchedLabel: 'Not specified',
    reason: 'No deadline mentioned in the instruction. Please select a due date and time.',
  };
}

function resolveReviewer(
  db: Database.Database,
  reviewerMention: string | null,
  assigneeId: string | null
): string | null {
  if (!reviewerMention) return null;
  const lower = stripPossessive(reviewerMention).toLowerCase();
  const supervisors = db
    .prepare(
      `SELECT u.id, u.name FROM users u
       JOIN roles r ON r.id = u.role_id
       WHERE u.is_active = 1 AND r.code IN ('MANAGEMENT', 'SUPERVISOR')`
    )
    .all() as { id: string; name: string }[];

  const match = supervisors.find((s) => {
    const first = s.name.toLowerCase().split(/\s+/)[0];
    return lower.includes(s.name.toLowerCase()) || (first.length >= 2 && lower.includes(first));
  });
  if (!match || match.id === assigneeId) return null;
  return match.id;
}

function cleanActionTitle(
  text: string,
  assigneeName: string | null,
  propertyMention: string | null
): string {
  const { mainText } = stripReviewerClause(text);
  let cleaned = mainText.replace(/^\s*(?:assign|ask|tell|have)\s+/i, '').trim();

  if (assigneeName) {
    const first = assigneeName.split(/\s+/)[0];
    cleaned = cleaned
      .replace(new RegExp(`^\\s*${escapeRegex(assigneeName)}(?:'s|’s)?\\s*(?:,|to|should)?\\s*`, 'i'), '')
      .replace(new RegExp(`^\\s*${escapeRegex(first)}(?:'s|’s)?\\s*(?:,|to|should)?\\s*`, 'i'), '');
  }

  if (propertyMention) {
    cleaned = cleaned.replace(
      new RegExp(`\\s*(?:at|in|for)\\s+(?:the\\s+)?${escapeRegex(propertyMention)}(?:\\s+property)?`, 'i'),
      ''
    );
  }

  cleaned = cleaned
    .replace(/\b(?:the\s+)?edgewater\s+property\b/gi, '')
    .replace(
      /\b(?:by|before|on)\s+(?:(?:next\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|today|tomorrow|\d{4}-\d{2}-\d{2})(?:\s+(?:before\s+lunch|after\s+lunch|(?:at|by|before)?\s*\d{1,2}(?::\d{2})?\s*(?:AM|PM)|morning|evening))?/gi,
      ''
    )
    .replace(/\b(?:today|tomorrow)\s+(?:before|by|at)?\s*\d{1,2}(?::\d{2})?\s*(?:AM|PM)\b/gi, '')
    .replace(/\b(?:today|tomorrow)\b/gi, '')
    .replace(
      /\b(?:and\s+)?(?:upload|send|attach)\s+(?:a\s+)?(?:photographs?|photos?|pictures?|videos?|screenshots?|documents?|pdfs?)[^.]*/gi,
      ''
    )
    .replace(/\s{2,}/g, ' ')
    .replace(/^[,.\-\s]+|[,.\-\s]+$/g, '')
    .trim();

  if (!cleaned) return 'Follow up on management task instruction';
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

export function validateExtractedTask(
  draft: ExtractedDraftFields,
  resolutions: {
    assignee: AssigneeResolution;
    property: PropertyResolution;
    deadline: DeadlineResolution;
  }
): {
  isReadyToConfirm: boolean;
  missingFields: string[];
  ambiguousFields: string[];
  warnings: string[];
  clarificationQuestions: string[];
} {
  const parsed = ExtractedDraftSchema.safeParse(draft);
  const missingFields: string[] = [];
  const ambiguousFields: string[] = [];
  const warnings: string[] = [];
  const clarificationQuestions: string[] = [...draft.clarificationQuestions];

  if (!parsed.success || draft.title.trim().length < 4) {
    missingFields.push('title');
  }

  if (resolutions.assignee.status === 'AMBIGUOUS' || resolutions.assignee.status === 'UNKNOWN') {
    ambiguousFields.push('assigneeId');
    warnings.push(resolutions.assignee.reason);
    clarificationQuestions.push(resolutions.assignee.reason);
  } else if (!draft.assigneeId) {
    missingFields.push('assigneeId');
    warnings.push(resolutions.assignee.reason);
  }

  if (resolutions.property.status === 'UNKNOWN' || resolutions.property.status === 'AMBIGUOUS') {
    ambiguousFields.push('propertyId');
    warnings.push(resolutions.property.reason);
    clarificationQuestions.push(resolutions.property.reason);
  } else if (!draft.propertyId) {
    missingFields.push('propertyId');
    warnings.push(resolutions.property.reason);
  }

  if (resolutions.deadline.status === 'AMBIGUOUS') {
    ambiguousFields.push('dueAt');
    warnings.push(resolutions.deadline.reason);
    clarificationQuestions.push(resolutions.deadline.reason);
  } else if (!draft.dueAt) {
    missingFields.push('dueAt');
    warnings.push(resolutions.deadline.reason);
  }

  return {
    isReadyToConfirm: missingFields.length === 0 && ambiguousFields.length === 0,
    missingFields: Array.from(new Set(missingFields)),
    ambiguousFields: Array.from(new Set(ambiguousFields)),
    warnings: Array.from(new Set(warnings)),
    clarificationQuestions: Array.from(new Set(clarificationQuestions)),
  };
}

export async function extractTaskFromText(
  db: Database.Database,
  text: string,
  config: AppConfig,
  options?: {
    inputMode?: 'TEXT_INSTRUCTION' | 'VOICE_INSTRUCTION';
    rawTranscript?: string;
    audioDurationSec?: number;
    sttProvider?: string;
    sttModel?: string;
    detectedLanguage?: string | null;
  }
): Promise<TaskExtractionResult> {
  const trimmed = text.trim();
  if (trimmed.length < 4) {
    throw new HttpError(400, 'Please enter or record a task instruction (minimum 4 characters).');
  }

  const users = db
    .prepare(
      `SELECT u.name, r.code as role_code FROM users u JOIN roles r ON r.id = u.role_id WHERE u.is_active = 1`
    )
    .all() as { name: string; role_code: string }[];
  const props = db.prepare('SELECT name FROM properties').all() as { name: string }[];

  const nowIst = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Kolkata' }).replace(' ', 'T') + '+05:30';
  const nowWeekday = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    weekday: 'long',
  }).format(new Date());

  // 1. Try local Ollama structured extraction first when configured
  const ollamaRes = await extractWithOllama(config, {
    instructionText: trimmed,
    currentIstDateTime: nowIst,
    currentIstWeekday: nowWeekday,
    employeeNames: users.map((u) => u.name),
    propertyNames: props.map((p) => p.name),
    supervisorNames: users.filter((u) => u.role_code !== 'EMPLOYEE').map((u) => u.name),
  });

  const { reviewerMention } = stripReviewerClause(trimmed);
  const ollamaData = ollamaRes.ok ? ollamaRes.data : null;

  // 2. Always resolve entities & deadlines strictly against SQLite and Asia/Kolkata rules (never trust unverified model guesses)
  const assignee = resolveAssignee(db, trimmed, ollamaData?.assignee_name);
  const property = resolveProperty(db, trimmed, ollamaData?.property_name);
  const deadline = resolveDeadline(trimmed, ollamaData?.due_at);

  const lower = trimmed.toLowerCase();
  let evidenceRequired = ollamaData?.evidence_required || 'None';
  let evidenceType: ExtractedDraftFields['evidenceType'] = ollamaData?.evidence_type || 'none';
  let isEvidenceMandatory = false;

  if (/\bphotograph(s)?\b|\bphoto(s)?\b|\bpicture(s)?\b/i.test(lower)) {
    evidenceRequired = 'Photographs';
    evidenceType = 'photo';
    isEvidenceMandatory = /\b(upload|send|attach|provide|bhej|bhejo|bheje|bhejna)\b/i.test(lower);
  } else if (/\bvideo(s)?\b/i.test(lower)) {
    evidenceRequired = 'Video';
    evidenceType = 'video';
    isEvidenceMandatory = /\b(upload|send|attach|provide|bhej|bhejo|bheje|bhejna)\b/i.test(lower);
  } else if (/\bpdf\b|\binvoice\b|\bquote\b|\bdocument\b/i.test(lower)) {
    evidenceRequired = 'Document / PDF';
    evidenceType = 'document';
    isEvidenceMandatory = /\b(upload|send|attach|provide|bhej|bhejo|bheje|bhejna)\b/i.test(lower);
  } else if (/\bscreenshot\b/i.test(lower)) {
    evidenceRequired = 'Screenshot';
    evidenceType = 'photo';
    isEvidenceMandatory = /\b(upload|send|attach|provide)\b/i.test(lower);
  } else if (!ollamaData?.evidence_required) {
    evidenceRequired = 'None';
    evidenceType = 'none';
  }

  const priority: ExtractedDraftFields['priority'] =
    ollamaData?.priority ||
    (/\b(urgent|asap|immediately|emergency)\b/i.test(lower)
      ? 'URGENT'
      : /\b(repair|maintenance|leak|all rooms|missed|guest|pool)\b/i.test(lower)
      ? 'HIGH'
      : /\b(low priority|whenever|optional)\b/i.test(lower)
      ? 'LOW'
      : 'MEDIUM');

  const depMatch = trimmed.match(/\b(?:depends on|after|once)\s+([^.;]+)/i);
  const dependencies = ollamaData?.dependencies || (depMatch ? depMatch[1].trim() : '');

  const addMatch = trimmed.match(/\b(?:note|additional instructions?)\s*[:\-]\s*([^.]+)/i);
  const additionalInstructions =
    ollamaData?.additional_instructions ||
    (addMatch
      ? addMatch[1].trim()
      : isEvidenceMandatory && /maintenance/i.test(lower)
      ? 'Upload photographs of any maintenance issues discovered.'
      : '');

  const title =
    ollamaData?.title ||
    cleanActionTitle(
      trimmed,
      assignee.mentionedAssignee || assignee.assigneeName,
      property.mentionedProperty || property.propertyName
    );

  const reviewerId = resolveReviewer(
    db,
    ollamaData?.reviewer_name || reviewerMention,
    assignee.assigneeId
  );

  const draft: ExtractedDraftFields = {
    title,
    description:
      ollamaData?.description ||
      `Instruction (${options?.inputMode === 'VOICE_INSTRUCTION' ? 'Voice' : 'Text'}): "${trimmed}"`,
    assigneeId: assignee.assigneeId,
    departmentId: assignee.departmentId,
    propertyId: property.propertyId,
    dueAt: deadline.dueAt,
    priority,
    evidenceRequired,
    evidenceType,
    isEvidenceMandatory,
    reviewerId,
    dependencies,
    additionalInstructions,
    missingFields: ollamaData?.missing_fields || [],
    clarificationQuestions: ollamaData?.clarification_questions || [],
  };

  const validation = validateExtractedTask(draft, { assignee, property, deadline });
  draft.missingFields = validation.missingFields;
  draft.clarificationQuestions = validation.clarificationQuestions;

  const fallbackUsed = !ollamaRes.ok;
  const fallbackReason = ollamaRes.ok ? null : ollamaRes.reason;
  const aiProvider = ollamaRes.ok ? 'ollama' : 'deterministic-rules-fallback';
  const aiModel = ollamaRes.ok ? config.ollamaModel : 'local-rules-v1';

  recordLlmTelemetry({
    provider: aiProvider,
    model: aiModel,
    status: ollamaRes.ok ? 'OLLAMA_SUCCESS' : `FALLBACK_${ollamaRes.code}`,
    durationMs: ollamaRes.durationMs,
    fallbackUsed,
    fallbackReason,
    timestamp: nowUtcIso(),
  });

  return {
    draft,
    resolutions: { assignee, property, deadline },
    validation,
    metadata: {
      inputMode: options?.inputMode || 'TEXT_INSTRUCTION',
      originalText: trimmed,
      rawTranscript: options?.rawTranscript,
      audioDurationSec: options?.audioDurationSec,
      originalDeadlineExpression: deadline.originalExpression,
      aiProvider,
      aiModel,
      fallbackUsed,
      fallbackReason,
      inferenceDurationMs: ollamaRes.durationMs,
      sttProvider: options?.sttProvider,
      sttModel: options?.sttModel,
      detectedLanguage: options?.detectedLanguage,
      extractedAt: nowUtcIso(),
    },
  };
}

export const ConfirmDraftSchema = z.object({
  title: z.string().min(4, 'Task title must be at least 4 characters.'),
  description: z.string().default(''),
  assigneeId: z.string().min(1, 'Please select an assigned employee.'),
  departmentId: z.string().optional(),
  propertyId: z.string().min(1, 'Please select an existing MORII property or Office-Wide.'),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'),
  dueAt: z.string().min(1, 'Please select a valid deadline date and time.'),
  evidenceRequired: z.string().default('None'),
  evidenceType: z.enum(['photo', 'video', 'document', 'note', 'none']).optional().default('note'),
  isEvidenceMandatory: z.boolean().default(false),
  reviewerId: z.string().nullable().optional(),
  dependencies: z.string().optional().default(''),
  additionalInstructions: z.string().optional().default(''),
  inputMode: z.enum(['MANUAL', 'TEXT_INSTRUCTION', 'VOICE_INSTRUCTION']).default('MANUAL'),
  originalText: z.string().optional().default(''),
  rawTranscript: z.string().optional(),
  audioDurationSec: z.number().optional(),
  originalDeadlineExpression: z.string().nullable().optional(),
  clarificationQuestions: z.array(z.string()).optional().default([]),
  extractedJson: z.record(z.string(), z.unknown()).nullable().optional(),
  aiProvider: z.string().optional().default('manual'),
  aiModel: z.string().optional().default('manual'),
  fallbackUsed: z.boolean().optional().default(false),
  fallbackReason: z.string().nullable().optional(),
  inferenceDurationMs: z.number().nullable().optional(),
  sttProvider: z.string().nullable().optional(),
  sttModel: z.string().nullable().optional(),
  detectedLanguage: z.string().nullable().optional(),
});

export function createTaskFromDraft(
  db: Database.Database,
  actor: ActorContext,
  rawInput: unknown
): { taskId: string; intakeId: string } {
  if (actor.roleCode === 'EMPLOYEE') {
    throw new HttpError(403, 'Only Management or Supervisors can create tasks.');
  }

  const parsed = ConfirmDraftSchema.parse(rawInput);

  const assignee = db
    .prepare('SELECT id, department_id FROM users WHERE id = ? AND is_active = 1')
    .get(parsed.assigneeId) as { id: string; department_id: string } | undefined;
  if (!assignee) throw new HttpError(400, 'Selected assignee does not exist.');

  const prop = db.prepare('SELECT id FROM properties WHERE id = ?').get(parsed.propertyId);
  if (!prop) throw new HttpError(400, 'Selected property does not exist.');

  const parsedDue = new Date(parsed.dueAt);
  if (Number.isNaN(parsedDue.getTime())) {
    throw new HttpError(400, 'Invalid deadline date/time.');
  }

  const now = nowUtcIso();
  const intakeId = `intk-${crypto.randomUUID().slice(0, 10)}`;
  const originalText = parsed.originalText.trim() || parsed.title.trim();

  const tx = db.transaction(() => {
    const taskId = createTask(db, actor, {
      title: parsed.title,
      description: parsed.description,
      assigneeId: parsed.assigneeId,
      departmentId: parsed.departmentId || assignee.department_id,
      propertyId: parsed.propertyId,
      priority: parsed.priority,
      dueAt: parsedDue.toISOString(),
      evidenceRequired: parsed.evidenceRequired,
      isEvidenceMandatory: parsed.isEvidenceMandatory,
      reviewerId: parsed.reviewerId || null,
      dependencies: parsed.dependencies,
      additionalInstructions: parsed.additionalInstructions,
      inputMode: parsed.inputMode,
      originalInstruction: parsed.inputMode === 'MANUAL' ? null : originalText,
      originalDeadlineExpression: parsed.originalDeadlineExpression || null,
      sourceChannel: 'WEB',
    });

    db.prepare(
      `INSERT INTO task_intake_records (
        id, task_id, input_mode, original_text, raw_transcript, audio_duration_sec,
        extracted_json, final_confirmed_json, ai_provider, ai_model,
        original_deadline_expression, evidence_type, clarification_questions_json,
        fallback_used, fallback_reason, inference_duration_ms,
        stt_provider, stt_model, detected_language,
        created_by_id, confirmed_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      intakeId,
      taskId,
      parsed.inputMode,
      originalText,
      parsed.rawTranscript || null,
      parsed.audioDurationSec ?? null,
      JSON.stringify(parsed.extractedJson || {}),
      JSON.stringify({
        title: parsed.title,
        assigneeId: parsed.assigneeId,
        propertyId: parsed.propertyId,
        dueAt: parsedDue.toISOString(),
        priority: parsed.priority,
        evidenceRequired: parsed.evidenceRequired,
        evidenceType: parsed.evidenceType,
        reviewerId: parsed.reviewerId || null,
        dependencies: parsed.dependencies,
        additionalInstructions: parsed.additionalInstructions,
      }),
      parsed.aiProvider || (parsed.inputMode === 'MANUAL' ? 'manual' : 'deterministic-rules-fallback'),
      parsed.aiModel || (parsed.inputMode === 'MANUAL' ? 'manual' : 'local-rules-v1'),
      parsed.originalDeadlineExpression || null,
      parsed.evidenceType || 'note',
      JSON.stringify(parsed.clarificationQuestions || []),
      parsed.fallbackUsed ? 1 : 0,
      parsed.fallbackReason || null,
      parsed.inferenceDurationMs ?? null,
      parsed.sttProvider || null,
      parsed.sttModel || null,
      parsed.detectedLanguage || null,
      actor.id,
      now,
      now
    );

    writeAuditLog(db, {
      actorId: actor.id,
      action: 'CONFIRM_TASK_INTAKE',
      entityType: 'TASK',
      entityId: taskId,
      details: {
        intakeId,
        inputMode: parsed.inputMode,
        originalText,
        rawTranscript: parsed.rawTranscript || null,
        aiProvider: parsed.aiProvider,
        aiModel: parsed.aiModel,
        fallbackUsed: parsed.fallbackUsed,
        sttProvider: parsed.sttProvider || null,
        confirmedAt: now,
      },
    });

    return { taskId, intakeId };
  });

  return tx();
}
