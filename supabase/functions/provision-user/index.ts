// Creates an employee/manager account: Auth user (internal login ID + one-time temporary password)
// and its profile. Only an MFA-verified Admin or Super User may call it; there is only ever one Admin, and only the Admin
// can create a Super User (20 Dec 2026), so a Super User creates employees only. Public sign-up is disabled, so this is the ONLY way an account comes to exist.
import { admin, audit, handle, HttpError, loginIdFor, PHONE_RE, profileOut, temporaryPassword } from '../_shared/common.ts';

Deno.serve((req) =>
  handle(req, async (body, caller) => {
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
    const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
    const role = (body.role ?? 'employee') as string;
    if (!fullName || fullName.length > 100) throw new HttpError(400, 'VALIDATION', 'Enter the full name');
    if (!PHONE_RE.test(phone)) throw new HttpError(400, 'VALIDATION', 'Enter a valid +91 phone number');
    if (!['employee', 'admin', 'super_user'].includes(role)) throw new HttpError(400, 'VALIDATION', 'Invalid role');
    if (role === 'admin') throw new HttpError(400, 'VALIDATION', 'There is only one Admin account');
    // 20 Dec 2026 (abuse test): only the Admin adds managers.
    if (role === 'super_user' && caller.role !== 'admin') throw new HttpError(403, 'FORBIDDEN', 'Only the Admin can add a Super User');

    const { data: existing } = await admin.from('profiles').select('id').eq('phone_e164', phone).maybeSingle();
    if (existing) throw new HttpError(409, 'CONFLICT', 'Phone number already registered');

    const password = temporaryPassword();
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email: loginIdFor(phone), password, email_confirm: true,
      user_metadata: { provisioned_by: caller.profileId },
      app_metadata: { arna_provisioned: true }, // only the service role can set this; the DB rejects accounts without it
    });
    if (createErr || !created.user) throw new HttpError(409, 'CONFLICT', 'Could not create the account');

    const { data: profile, error: profErr } = await admin
      .from('profiles')
      .insert({ auth_user_id: created.user.id, phone_e164: phone, full_name: fullName, role, must_change_password: true })
      .select('id, phone_e164, full_name, role, must_change_password, is_active')
      .single();
    if (profErr || !profile) {
      await admin.auth.admin.deleteUser(created.user.id); // never leave an Auth user without a profile
      throw new HttpError(409, 'CONFLICT', 'Could not create the profile');
    }
    await audit(caller.profileId, 'employee.create', profile.id, `Created ${role} account for ${fullName}`);
    return { profile: profileOut(profile), temporaryPassword: password };
  }),
);
