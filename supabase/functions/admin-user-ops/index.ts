// Account operations that need the service role: deactivate/reactivate, reset password, reset MFA.
// Body: { action: 'set_active' | 'reset_password' | 'reset_mfa', id: <profile id>, active?: boolean }
import { admin, audit, handle, HttpError, profileOut, temporaryPassword } from '../_shared/common.ts';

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
      // The password trigger clears the flag when the password changes; a reset must force a new change.
      const { data } = await admin.from('profiles').update({ must_change_password: true }).eq('id', id).select(COLS).single();
      await audit(caller.profileId, 'employee.reset_password', id, `Reset password for ${target.full_name}`);
      await admin.from('password_reset_requests').update({ status: 'done', decided_by: caller.profileId, decided_at: new Date().toISOString() })
        .eq('employee_id', id).eq('status', 'pending');
      return { profile: profileOut(data ?? target), temporaryPassword: password };
    }

    if (action === 'reset_mfa') {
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
