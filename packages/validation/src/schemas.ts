import { z } from 'zod';
import { ALLOWED_ATTACHMENT_MIME, APP_ROLES, MAX_ATTACHMENT_BYTES } from '@arna/shared';

/** +91 followed by exactly 10 digits, matching the DB check constraint. */
export const phoneE164Schema = z.string().regex(/^\+91[0-9]{10}$/, 'Enter a valid +91 phone number');

/**
 * Accepts "9876543210", "+91 98765 43210", "91-9876543210", "919876543210", "09876543210" and "0091 98765 43210"
 * (spaces, dashes, brackets are ignored) and normalises to E.164. Anyone typing only the 10 digits is fine: +91 is added.
 */
export function normalisePhone(input: string): string {
  let digits = input.replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return `+91${digits}`;
}

/** "+91 98765 43210" / "09876543210" -> "98765 43210" when it is a full number, otherwise the text as typed. */
export function tidyLocalPhone(input: string): string {
  const e = normalisePhone(input);
  return /^\+91\d{10}$/.test(e) ? `${e.slice(3, 8)} ${e.slice(8)}` : input;
}

export const createEmployeeSchema = z.object({
  fullName: z.string().trim().min(1),
  phone: z.string().transform(normalisePhone).pipe(phoneE164Schema),
  role: z.enum(APP_ROLES).default('employee'),
});

/** What the Admin may change about an existing account. The role stays 'admin' only for the Admin. */
export const accountEditSchema = createEmployeeSchema.extend({ role: z.enum(APP_ROLES) });
export type AccountEdit = z.input<typeof accountEditSchema>;

export const attachmentSchema = z.object({
  mimeType: z.enum(ALLOWED_ATTACHMENT_MIME),
  sizeBytes: z.number().int().positive().max(MAX_ATTACHMENT_BYTES),
});
