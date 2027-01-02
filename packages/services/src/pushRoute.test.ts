import { describe, expect, it } from 'vitest';
import { routeForNotification } from './pushRoute';

describe('where a tapped notification opens', () => {
  it('employees: a new task or a chat message opens Home with that task\'s chat open', () => {
    expect(routeForNotification('employee', 'assigned_item', 'it-1')).toEqual({ path: '/today', params: { item: 'it-1' } });
    expect(routeForNotification('employee', 'item_message', 'it-1')).toEqual({ path: '/today', params: { item: 'it-1' } });
  });
  it('management: a chat message or a finished task opens Tasks with that task\'s chat open', () => {
    expect(routeForNotification('admin', 'item_message', 'it-2')).toEqual({ path: '/work', params: { item: 'it-2' } });
    expect(routeForNotification('super_user', 'assigned_item_done', 'it-2')).toEqual({ path: '/work', params: { item: 'it-2' } });
  });
  it('management: password requests go to the Admin\'s requests screen; others go to Activity', () => {
    expect(routeForNotification('admin', 'password_reset_request', 'r-1')).toEqual({ path: '/more/password-requests' });
    expect(routeForNotification('super_user', 'no_checkin', 'e-1')).toEqual({ path: '/activity' });
    expect(routeForNotification('admin', 'attendance', 'x')).toEqual({ path: '/activity' });
  });
  it('leave, corrections and pay disputes open the screen where they are answered', () => {
    expect(routeForNotification('super_user', 'leave_request', 'l')).toEqual({ path: '/people/leave' });
    expect(routeForNotification('admin', 'correction_request', 'c')).toEqual({ path: '/activity' });
    expect(routeForNotification('admin', 'pay_dispute', 'p')).toEqual({ path: '/salary', params: { tab: 'money' } });
    expect(routeForNotification('employee', 'leave_decision', 'l')).toEqual({ path: '/leave' });
    expect(routeForNotification('employee', 'correction_decision', 'c')).toEqual({ path: '/history' });
  });
  it('anything unknown, missing or malformed falls back to the role\'s home screen, never throws', () => {
    expect(routeForNotification('employee', 'reminder', 'x')).toEqual({ path: '/today' });
    expect(routeForNotification('employee', undefined, undefined)).toEqual({ path: '/today' });
    expect(routeForNotification('admin', undefined, undefined)).toEqual({ path: '/activity' });
    expect(routeForNotification('admin', 'item_message', undefined)).toEqual({ path: '/work' });
    expect(routeForNotification('employee', 42 as never, {} as never)).toEqual({ path: '/today' });
  });
  it('a super user never gets sent to the Admin-only screen', () => {
    expect(routeForNotification('super_user', 'password_reset_request', 'r-1')).toEqual({ path: '/activity' });
  });
  it('approvals (0032): a hand-in opens Tasks for management; changes asked or approval opens the task for the employee', () => {
    expect(routeForNotification('super_user', 'assigned_item_submitted', 'it-3')).toEqual({ path: '/work', params: { item: 'it-3' } });
    expect(routeForNotification('admin', 'assigned_item_submitted', 'it-3')).toEqual({ path: '/work', params: { item: 'it-3' } });
    expect(routeForNotification('employee', 'assigned_item_changes', 'it-3')).toEqual({ path: '/today', params: { item: 'it-3' } });
    expect(routeForNotification('employee', 'assigned_item_approved', 'it-3')).toEqual({ path: '/today', params: { item: 'it-3' } });
  });
  it('photo backup and storage warnings go to Activity, where management sees them', () => {
    expect(routeForNotification('admin', 'photo_backup', 'x')).toEqual({ path: '/activity' });
    expect(routeForNotification('admin', 'storage_warning', undefined)).toEqual({ path: '/activity' });
  });
  it('task follow-ups (0037): the employee opens the task; management opens it from the overdue notice', () => {
    expect(routeForNotification('employee', 'task_followup', 'it-9')).toEqual({ path: '/today', params: { item: 'it-9' } });
    expect(routeForNotification('employee', 'task_followup', undefined)).toEqual({ path: '/today' });
    expect(routeForNotification('super_user', 'task_overdue', 'it-9')).toEqual({ path: '/work', params: { item: 'it-9' } });
    expect(routeForNotification('admin', 'task_overdue', 'it-9')).toEqual({ path: '/work', params: { item: 'it-9' } });
    expect(routeForNotification('admin', 'task_overdue', null)).toEqual({ path: '/work' });
  });
  it('pay (0042): penalties, incentives and decisions open the employee\'s Pay screen; a dispute opens Pay for management', () => {
    expect(routeForNotification('employee', 'pay_penalty', 'p-1')).toEqual({ path: '/pay' });
    expect(routeForNotification('employee', 'pay_decision', 'p-1')).toEqual({ path: '/pay' });
    expect(routeForNotification('employee', 'monthly_due', 'i-1')).toEqual({ path: '/today' });
    expect(routeForNotification('admin', 'pay_dispute', 'p-1')).toEqual({ path: '/salary', params: { tab: 'money' } });
  });
  it('old ticket notices just open the home screen (tickets removed)', () => {
    expect(routeForNotification('employee', 'ticket_message', 't-1')).toEqual({ path: '/today' });
    expect(routeForNotification('admin', 'ticket', 't-1')).toEqual({ path: '/activity' });
  });
});
