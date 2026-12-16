// Account operations that need the service role: deactivate/reactivate, reset password, reset MFA.
// Body: { action: 'set_active' | 'reset_password' | 'reset_mfa', id: <profile id>, active?: boolean }
import { admin, audit, handle, HttpError, profileOut, temporaryPassword } from '../_shared/common.ts';

const COLS = 'id, auth_user_id, phone_e164, full_name, role, must_change_password, is_active';

Deno.serve((req) =>
  handle(req, async (body, caller) => {
    const id = typeof body.id === 'string' ? body.id : '';
    const action = body.action;
    if (!id) throw new HttpError(400, 'VALIDATION', 'Missing id');
    const { data: target } = await admin.from('profiles').select(COLS).eq('id', id).maybeSingle();
    if (!target) throw new HttpError(404, 'NOT_FOUND', 'Employee not found');
    if (target.role !== 'employee' && caller.role !== 'admin') {
      throw new HttpError(403, 'FORBIDDEN', 'Only an admin can change management accounts');
    }

    if (action === 'set_active') {
      const active = body.active === true;
      if (id === caller.profileId && !active) throw new HttpError(400, 'VALIDATION', 'You cannot deactivate yourself');
      const { data, error } = await admin.from('profiles').update({ is_active: active }).eq('id', id).select(COLS).single();
      if (error || !data) throw new HttpError(500, 'INTERNAL');
      // Ban at the Auth layer too, so refresh tokens stop working, not just RLS.
      await admin.auth.admin.updateUserById(target.auth_user_id, { ban_duration: active ? 'none' : '876000h' });
      await audit(caller.profileId, active ? 'employee.reactivate' : 'employee.deactivate', id,
        `${active ? 'Reactivated' : 'Deactivated'} ${target.full_name}`);
      return { profile: profileOut(data) };
    }

    if (action === 'reset_password') {
      const password = temporaryPassword();
      const { error } = await admin.auth.admin.updateUserById(target.auth_user_id, { password });
      if (error) throw new HttpError(500, 'INTERNAL');
      // The password trigger clears the flag when the password changes; a reset must force a new change.
      const { data } = await admin.from('profiles').update({ must_change_password: true }).eq('id', id).select(COLS).single();
      await audit(caller.profileId, 'employee.reset_password', id, `Reset password for ${target.full_name}`);
      return { profile: profileOut(data ?? target), temporaryPassword: password };
    }

    if (action === 'reset_mfa') {
      if (caller.role !== 'admin') throw new HttpError(403, 'FORBIDDEN', 'Only an admin can reset MFA');
      const { data: factors } = await admin.auth.admin.mfa.listFactors({ userId: target.auth_user_id });
      for (const f of factors?.factors ?? []) {
        await admin.auth.admin.mfa.deleteFactor({ id: f.id, userId: target.auth_user_id });
      }
      await audit(caller.profileId, 'employee.reset_mfa', id, `Reset two-factor authentication for ${target.full_name}`);
      return { profile: profileOut(target) };
    }

    throw new HttpError(400, 'VALIDATION', 'Unknown action');
  }),
);
