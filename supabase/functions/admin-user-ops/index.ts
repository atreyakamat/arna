// Account operations that need the service role: edit, deactivate/reactivate, delete, reset password, reset MFA.
// Body: { action: 'update' | 'set_active' | 'delete' | 'reset_password' | 'reset_mfa', id: <profile id>, active?, fullName?, phone?, role? }
import { admin, audit, handle, HttpError, loginIdFor, PHONE_RE, profileOut, temporaryPassword } from '../_shared/common.ts';

const MAX_RESETS_PER_MONTH = 5;
const COLS = 'id, auth_user_id, phone_e164, full_name, role, must_change_password, is_active';

Deno.serve((req) =>
  handle(req, async (body, caller) => {
    const id = typeof body.id === 'string' ? body.id : '';
    const action = body.action;
    if (!id) throw new HttpError(400, 'VALIDATION', 'Missing id');
    const { data: target } = await admin.from('profiles').select(COLS).eq('id', id).maybeSingle();
    if (!target) throw new HttpError(404, 'NOT_FOUND', 'Employee not found');
    // Admin and Super Users have the same powers; the one protected account is the Admin (the owner).
    if (target.role === 'admin' && caller.role !== 'admin') {
      throw new HttpError(403, 'FORBIDDEN', 'Only the Admin can change the Admin account');
    }
    // 20 Dec 2026 (abuse test): sign-in level changes to a Super User are the Admin's, so one Super User cannot lock out
    // another or strip their two-step sign-in. Super Users still do these for employees.
    if (target.role !== 'employee' && caller.role !== 'admin' && (action === 'set_active' || action === 'reset_mfa')) {
      throw new HttpError(403, 'FORBIDDEN', 'Only the Admin can do this for a Super User or the Admin');
    }

    // A deleted account keeps its row for past records. Its number starts +910, which no real mobile does.
    if (target.phone_e164.startsWith('+910')) throw new HttpError(400, 'VALIDATION', 'This account was deleted');

    if (action === 'update') {
      if (caller.role !== 'admin') throw new HttpError(403, 'FORBIDDEN', 'Only the Admin can edit an account');
      const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
      const phone = typeof body.phone === 'string' ? body.phone : '';
      const role = body.role;
      if (!fullName || fullName.length > 120) throw new HttpError(400, 'VALIDATION', 'Enter a name');
      if (!PHONE_RE.test(phone) || phone.startsWith('+910')) throw new HttpError(400, 'VALIDATION', 'Enter a 10 digit mobile number');
      if (role !== 'admin' && role !== 'super_user' && role !== 'employee') throw new HttpError(400, 'VALIDATION', 'Choose a role');
      if ((target.role === 'admin') !== (role === 'admin')) {
        throw new HttpError(400, 'VALIDATION', "The Admin's role cannot be changed, and there is only one Admin");
      }
      // the profile goes first: the database lets a sign-in ID change only to the number on its profile (0077)
      const { data, error } = await admin.from('profiles').update({ full_name: fullName, phone_e164: phone, role }).eq('id', id).select(COLS).single();
      if (error?.code === '23505') throw new HttpError(409, 'CONFLICT', 'Phone number already registered');
      if (error || !data) throw new HttpError(500, 'INTERNAL');
      if (phone !== target.phone_e164) {
        const { error: loginError } = await admin.auth.admin.updateUserById(target.auth_user_id, { email: loginIdFor(phone), email_confirm: true });
        if (loginError) {
          // otherwise neither number would sign in
          await admin.from('profiles').update({ full_name: target.full_name, phone_e164: target.phone_e164, role: target.role }).eq('id', id);
          throw new HttpError(500, 'INTERNAL');
        }
      }
      await audit(caller.profileId, 'employee.update_account', id, `Changed the account of ${fullName}${role !== target.role ? ' (role changed)' : ''}${phone !== target.phone_e164 ? ' (number changed)' : ''}`);
      return { profile: profileOut(data) };
    }

    if (action === 'delete') {
      if (caller.role !== 'admin') throw new HttpError(403, 'FORBIDDEN', 'Only the Admin can delete an account');
      if (target.role === 'admin') throw new HttpError(403, 'FORBIDDEN', 'The Admin account cannot be deleted');
      if (target.is_active) throw new HttpError(400, 'VALIDATION', 'Deactivate the account first');
      // The sign-in ID is made from the phone number and cannot be renamed (guard_login_id), and a profile must point
      // at a sign-in. So: give the old record a locked placeholder sign-in, then delete the real one.
      const digits = String(crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000_000).padStart(9, '0');
      const phone = `+910${digits}`;
      const { data: stub, error: stubError } = await admin.auth.admin.createUser({
        email: loginIdFor(phone), password: `${crypto.randomUUID()}-Ka7`, email_confirm: true,
        ban_duration: '876000h', app_metadata: { arna_provisioned: true },
      });
      if (stubError || !stub.user) throw new HttpError(500, 'INTERNAL');
      const { error: moveError } = await admin.from('profiles')
        .update({ auth_user_id: stub.user.id, phone_e164: phone, must_change_password: true }).eq('id', id);
      if (moveError) {
        await admin.auth.admin.deleteUser(stub.user.id);
        throw new HttpError(500, 'INTERNAL');
      }
      const { error: deleteError } = await admin.auth.admin.deleteUser(target.auth_user_id);
      if (deleteError) {
        // never report a deletion that left the old sign-in behind
        await admin.from('profiles').update({ auth_user_id: target.auth_user_id, phone_e164: target.phone_e164, must_change_password: target.must_change_password }).eq('id', id);
        await admin.auth.admin.deleteUser(stub.user.id);
        throw new HttpError(500, 'INTERNAL');
      }
      const cleared = await Promise.all([
        admin.from('employee_details').update({ contact_email: null }).eq('employee_id', id),
        admin.from('employee_workplaces').delete().eq('employee_id', id),
        admin.from('property_managers').delete().eq('employee_id', id),
        admin.from('push_tokens').delete().eq('profile_id', id),
        admin.from('password_reset_requests').update({ status: 'done', decided_by: caller.profileId, decided_at: new Date().toISOString() })
          .eq('employee_id', id).eq('status', 'pending'),
      ]);
      for (const r of cleared) if (r.error) console.error('cleanup after delete failed', r.error.message);
      await audit(caller.profileId, 'employee.delete', id, `Deleted the account of ${target.full_name}`);
      return { profile: profileOut({ ...target, phone_e164: phone }) };
    }

    if (action === 'set_active') {
      const active = body.active === true;
      if (id === caller.profileId && !active) throw new HttpError(400, 'VALIDATION', 'You cannot deactivate yourself');
      const { data, error } = await admin.from('profiles').update({ is_active: active }).eq('id', id).select(COLS).single();
      if (error || !data) throw new HttpError(500, 'INTERNAL');
      // Ban at the Auth layer too, so refresh tokens stop working, not just RLS.
      const { error: banError } = await admin.auth.admin.updateUserById(target.auth_user_id, { ban_duration: active ? 'none' : '876000h' });
      if (banError) {
        // half done would look fine and not be: a reactivated person could not sign in. Put it back and say so.
        await admin.from('profiles').update({ is_active: target.is_active }).eq('id', id);
        throw new HttpError(500, 'INTERNAL');
      }
      await audit(caller.profileId, active ? 'employee.reactivate' : 'employee.deactivate', id,
        `${active ? 'Reactivated' : 'Deactivated'} ${target.full_name}`);
      return { profile: profileOut(data) };
    }

    if (action === 'reset_password') {
      // Only the Admin gives out new codes. Super Users forward the request to the Admin.
      if (caller.role !== 'admin') throw new HttpError(403, 'FORBIDDEN', 'Only the Admin can reset a password');
      // At most 5 resets per person per calendar month (IST): protects against abuse and a leaked screen. Counted from the audit log.
      const ist = new Date(Date.now() + 5.5 * 3600_000);
      const monthStart = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - 5.5 * 3600_000).toISOString();
      const { count } = await admin.from('audit_logs').select('id', { count: 'exact', head: true })
        .eq('action', 'employee.reset_password').eq('entity_id', id).gte('created_at', monthStart);
      if ((count ?? 0) >= MAX_RESETS_PER_MONTH) {
        throw new HttpError(409, 'CONFLICT', `${target.full_name} has already had ${MAX_RESETS_PER_MONTH} password resets this month. Try again next month.`);
      }
      const password = temporaryPassword();
      const { error } = await admin.auth.admin.updateUserById(target.auth_user_id, { password });
      if (error) throw new HttpError(500, 'INTERNAL');
      // The password trigger clears the flag when the password changes; a reset must force a new change. If that cannot be
      // saved, the code is not handed out: it would work as a lasting password.
      const { data, error: flagError } = await admin.from('profiles').update({ must_change_password: true }).eq('id', id).select(COLS).single();
      if (flagError || !data) throw new HttpError(500, 'INTERNAL');
      await audit(caller.profileId, 'employee.reset_password', id, `Reset password for ${target.full_name}`);
      await admin.from('password_reset_requests').update({ status: 'done', decided_by: caller.profileId, decided_at: new Date().toISOString() })
        .eq('employee_id', id).eq('status', 'pending');
      return { profile: profileOut(data), temporaryPassword: password };
    }

    if (action === 'reset_mfa') {
      const { data: factors, error: listError } = await admin.auth.admin.mfa.listFactors({ userId: target.auth_user_id });
      if (listError) throw new HttpError(500, 'INTERNAL');
      for (const f of factors?.factors ?? []) {
        const { error } = await admin.auth.admin.mfa.deleteFactor({ id: f.id, userId: target.auth_user_id });
        if (error) throw new HttpError(500, 'INTERNAL'); // never report a reset that did not happen
      }
      await audit(caller.profileId, 'employee.reset_mfa', id, `Reset two-factor authentication for ${target.full_name}`);
      return { profile: profileOut(target) };
    }

    throw new HttpError(400, 'VALIDATION', 'Unknown action');
  }),
);
