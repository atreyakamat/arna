import { z } from 'zod';
import {
  ALLOWED_ATTACHMENT_MIME,
  MAX_ATTACHMENT_BYTES,
} from './rules';
import { APP_ROLES } from './enums';

/** +91 followed by exactly 10 digits, matching the DB check constraint. */
export const phoneE164Schema = z.string().regex(/^\+91[0-9]{10}$/, 'Enter a valid +91 phone number');

/** Accepts "9876543210", "+91 98765 43210", "91-9876543210" and normalises to E.164. */
export function normalisePhone(input: string): string {
  const digits = input.replace(/\D/g, '');
  const ten = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
  return `+91${ten}`;
}

export const createEmployeeSchema = z.object({
  fullName: z.string().trim().min(1),
  phone: z.string().transform(normalisePhone).pipe(phoneE164Schema),
  role: z.enum(APP_ROLES).default('employee'),
});

export const attachmentSchema = z.object({
  mimeType: z.enum(ALLOWED_ATTACHMENT_MIME),
  sizeBytes: z.number().int().positive().max(MAX_ATTACHMENT_BYTES),
});
