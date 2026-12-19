import { ServiceError, type ServiceErrorCode } from '@arna/services'

const MESSAGES: Record<ServiceErrorCode, string> = {
  UNAUTHENTICATED: 'Please sign in again.',
  INVALID_CREDENTIALS: 'Phone number or password is incorrect.',
  PASSWORD_CHANGE_REQUIRED: 'You must change your password first.',
  MFA_REQUIRED: 'Two-factor verification is required.',
  FORBIDDEN: "You don't have permission to do that.",
  NOT_FOUND: 'That item no longer exists.',
  VALIDATION: 'Please check the details and try again.',
  CONFLICT: 'That already exists.',
  UNAVAILABLE: 'Something went wrong. Please try again.',
  OFFLINE: 'No internet connection. Try again when you are back online.',
}

export function errorMessage(e: unknown): string {
  if (e instanceof ServiceError) {
    // Validation errors from the service layer carry a specific, user-safe message.
    const own = e.message !== e.code && (e.code === 'VALIDATION' || e.code === 'CONFLICT' || e.code === 'FORBIDDEN')
    return own ? e.message : MESSAGES[e.code]
  }
  return 'Something went wrong. Please try again.'
}
