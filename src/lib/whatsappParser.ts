import { Employee, Property, TaskPriority } from '../types/database';

export interface ExtractedWhatsAppTask {
  rawMessage: string;
  assigneeId: string;
  assigneeName: string;
  title: string;
  description: string;
  propertyId: string;
  propertyName: string;
  deadlineLabel: string;
  dueAtIso: string;
  evidenceRequired: string;
  priority: TaskPriority;
  confidenceLabel: string;
}

export const SAMPLE_WHATSAPP_MESSAGE =
  'Bhavika, arrange repair of pool lights at Edgewater Bungalows by Friday 4 PM. Send a video when complete.';

function getNextWeekdayAtHour(targetWeekday: number, hour: number, minute: number): string {
  const now = new Date();
  const currentDay = now.getDay();
  let daysAhead = (targetWeekday - currentDay + 7) % 7;
  if (daysAhead === 0) {
    const candidate = new Date(now);
    candidate.setHours(hour, minute, 0, 0);
    if (candidate.getTime() <= now.getTime()) {
      daysAhead = 7;
    }
  }
  const target = new Date(now);
  target.setDate(now.getDate() + daysAhead);
  target.setHours(hour, minute, 0, 0);
  return target.toISOString();
}

function parseDeadline(text: string): { label: string; iso: string } {
  const lower = text.toLowerCase();
  const weekdays: Record<string, number> = {
    sunday: 0,
    monday: 1,
    tuesday: 2,
    wednesday: 3,
    thursday: 4,
    friday: 5,
    saturday: 6,
  };

  let matchedDayName = 'Friday';
  let targetDay = 5;
  let hasExplicitDay = false;

  for (const [dayName, idx] of Object.entries(weekdays)) {
    if (lower.includes(dayName)) {
      matchedDayName = dayName.charAt(0).toUpperCase() + dayName.slice(1);
      targetDay = idx;
      hasExplicitDay = true;
      break;
    }
  }

  let hour = 16;
  let minute = 0;
  let timeLabel = '4:00 PM';

  const timeMatch = text.match(/\b(\d{1,2})(?::(\d{2}))?\s*(AM|PM)\b/i);
  if (timeMatch) {
    let h = parseInt(timeMatch[1], 10);
    const m = timeMatch[2] ? parseInt(timeMatch[2], 10) : 0;
    const meridiem = timeMatch[3].toUpperCase();
    if (meridiem === 'PM' && h < 12) h += 12;
    if (meridiem === 'AM' && h === 12) h = 0;
    hour = h;
    minute = m;
    timeLabel = `${timeMatch[1]}${timeMatch[2] ? ':' + timeMatch[2] : ''} ${meridiem}`;
  }

  if (lower.includes('tomorrow')) {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(hour, minute, 0, 0);
    return { label: `Tomorrow, ${timeLabel}`, iso: d.toISOString() };
  }

  if (lower.includes('today') || lower.includes('eod')) {
    const d = new Date();
    d.setHours(timeMatch ? hour : 18, minute, 0, 0);
    return { label: `Today, ${timeMatch ? timeLabel : '6:00 PM'}`, iso: d.toISOString() };
  }

  if (hasExplicitDay) {
    return {
      label: `${matchedDayName}, ${timeLabel}`,
      iso: getNextWeekdayAtHour(targetDay, hour, minute),
    };
  }

  const fallback = new Date();
  fallback.setDate(fallback.getDate() + 1);
  fallback.setHours(17, 0, 0, 0);
  return { label: 'Tomorrow, 5:00 PM (default)', iso: fallback.toISOString() };
}

function parseEvidence(text: string): string {
  const lower = text.toLowerCase();
  if (lower.includes('video')) return 'Video';
  if (lower.includes('photo') || lower.includes('picture') || lower.includes('image')) return 'Photo';
  if (lower.includes('pdf') || lower.includes('invoice') || lower.includes('quote') || lower.includes('receipt')) {
    return 'Document / PDF';
  }
  if (lower.includes('screenshot')) return 'Screenshot';
  return 'Completion note / Photo';
}

function parseActionTitle(text: string, assigneeName: string, propertyName: string): string {
  const lower = text.toLowerCase();
  if (lower.includes('pool lights') && lower.includes('repair')) {
    return 'Arrange pool light repair';
  }

  let cleaned = text;
  if (assigneeName) {
    cleaned = cleaned.replace(new RegExp(`^\\s*${assigneeName}\\s*[,:-]?\\s*`, 'i'), '');
  }
  if (propertyName && propertyName !== 'Office-Wide') {
    cleaned = cleaned.replace(new RegExp(`\\s*(?:at|for|in)\\s+${propertyName}`, 'i'), '');
  }
  cleaned = cleaned
    .replace(/\s*by\s+(?:today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)[^.]*/i, '')
    .replace(/\s*send\s+(?:a\s+)?(?:video|photo|picture|screenshot|pdf|document)[^.]*/i, '')
    .replace(/[.]+$/g, '')
    .trim();

  if (!cleaned) return 'Follow up on management WhatsApp instruction';
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

export function extractTaskFromWhatsAppMessage(
  message: string,
  employees: Employee[],
  properties: Property[]
): ExtractedWhatsAppTask {
  const lower = message.toLowerCase();

  // Match assignee by first name or full name
  const matchedEmployee =
    employees.find((emp) => {
      const firstName = emp.name.split(' ')[0].toLowerCase();
      return lower.includes(emp.name.toLowerCase()) || (firstName.length >= 3 && lower.includes(firstName));
    }) || employees.find((e) => e.id === 'emp-bhavika') || employees[0];

  // Match property
  const matchedProperty =
    properties.find((prop) => lower.includes(prop.name.toLowerCase())) ||
    properties.find((p) => p.isOfficeWide) ||
    properties[0];

  const deadline = parseDeadline(message);
  const evidenceRequired = parseEvidence(message);
  const title = parseActionTitle(message, matchedEmployee.name, matchedProperty.name);
  const priority: TaskPriority =
    lower.includes('urgent') || lower.includes('asap') || lower.includes('immediately')
      ? 'URGENT'
      : lower.includes('pool') || lower.includes('guest') || lower.includes('repair')
      ? 'HIGH'
      : 'MEDIUM';

  return {
    rawMessage: message.trim(),
    assigneeId: matchedEmployee.id,
    assigneeName: matchedEmployee.name,
    title,
    description: `Extracted from simulated WhatsApp instruction: "${message.trim()}"`,
    propertyId: matchedProperty.id,
    propertyName: matchedProperty.name,
    deadlineLabel: deadline.label,
    dueAtIso: deadline.iso,
    evidenceRequired,
    priority,
    confidenceLabel: 'Simulated AI (Rule-Based Extractor)',
  };
}
