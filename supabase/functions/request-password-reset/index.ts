// Public (no sign-in): "I forgot my password". Body: { phone: '+91XXXXXXXXXX' }.
// Always answers { ok: true }, whether or not the number exists, so it cannot be used to find out who works here.
// The request goes to the Admin only (see migration 0027). Needs verify_jwt = false because the person cannot sign in.
import { admin, CORS, json, PHONE_RE } from '../_shared/common.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'METHOD_NOT_ALLOWED' });
  let phone = '';
  try {
    const body = await req.json();
    phone = typeof body?.phone === 'string' ? body.phone.trim() : '';
  } catch {
    // fall through: same answer
  }
  if (PHONE_RE.test(phone)) {
    const { error } = await admin.rpc('create_password_reset_request', { p_phone: phone });
    if (error) console.error('request-password-reset failed', error.message); // never log the phone number
  }
  return json(200, { ok: true });
});
