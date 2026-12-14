import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  CalendarCheck,
  CheckSquare,
  ClipboardCheck,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Play,
  Plug,
  RefreshCw,
  Repeat,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { AppState, SimulationStepLog } from './types/database';
import { api, getSavedActiveUserId, saveActiveUserId, setClientAuthContext } from './lib/apiClient';
import { LoginView } from './components/LoginView';
import { DashboardView } from './components/DashboardView';
import { TasksView } from './components/TasksView';
import { EmployeesView } from './components/EmployeesView';
import { AttendanceView } from './components/AttendanceView';
import { VerificationView } from './components/VerificationView';
import { RecurringView } from './components/RecurringView';
import { WhatsAppSimView } from './components/WhatsAppSimView';
import { IntegrationsView } from './components/IntegrationsView';
import { NotificationsAuditView } from './components/NotificationsAuditView';
import { TaskCreationWorkspaceModal } from './components/TaskCreationWorkspaceModal';
import { SimulationModal } from './components/SimulationModal';
import { ConfirmDialog, Modal } from './components/ui';

type NavTab =
  | 'dashboard'
  | 'tasks'
  | 'employees'
  | 'attendance'
  | 'verification'
  | 'recurring'
  | 'integrations'
  | 'whatsapp'
  | 'notifications';

export function App() {
  const [activeUserId, setActiveUserId] = useState<string>(() => getSavedActiveUserId());
  const [authReady, setAuthReady] = useState(false);
  const [demoAuthEnabled, setDemoAuthEnabled] = useState(false);
  const [bootstrapRequired, setBootstrapRequired] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [mustChangePassword, setMustChangePassword] = useState(false);
  const [authUserName, setAuthUserName] = useState<string | undefined>(undefined);
  const [changePwOpen, setChangePwOpen] = useState(false);

  const [state, setState] = useState<AppState | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [createWorkspaceOpen, setCreateWorkspaceOpen] = useState(false);
  const [simModalOpen, setSimModalOpen] = useState(false);
  const [lastSimTaskId, setLastSimTaskId] = useState<string | null>(null);
  const [lastSimSteps, setLastSimSteps] = useState<SimulationStepLog[]>([]);

  const fetchState = useCallback(
    async (userIdOverride?: string) => {
      const uid = userIdOverride || activeUserId;
      try {
        const data = await api.bootstrap(uid);
        setState((prev) => ({
          ...data,
          activeUserId: data.activeUser?.id || uid,
          lastSimulationSteps: prev?.lastSimulationSteps || [],
        }));
        setLoadError(null);
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : 'Unable to reach MORII Operations API.');
      } finally {
        setLoading(false);
      }
    },
    [activeUserId]
  );

  const checkAuthAndLoad = useCallback(async () => {
    setLoading(true);
    try {
      const status = await api.authStatus();
      setDemoAuthEnabled(status.demoAuthEnabled);
      setBootstrapRequired(status.bootstrapRequired);
      setClientAuthContext({
        csrfToken: status.csrfToken,
        demoAuthEnabled: status.demoAuthEnabled,
        onUnauthorized: () => {
          setAuthenticated(false);
          setState(null);
          setClientAuthContext({ csrfToken: null });
        },
      });

      if (status.demoAuthEnabled) {
        setAuthenticated(true);
        setMustChangePassword(false);
        setAuthReady(true);
        await fetchState();
      } else if (status.authenticated && status.user) {
        setAuthenticated(true);
        setMustChangePassword(Boolean(status.user.mustChangePassword));
        setAuthUserName(status.user.name);
        setActiveUserId(status.user.id);
        setAuthReady(true);
        if (!status.user.mustChangePassword) {
          await fetchState(status.user.id);
        } else {
          setLoading(false);
        }
      } else {
        setAuthenticated(false);
        setMustChangePassword(false);
        setState(null);
        setAuthReady(true);
        setLoading(false);
      }
    } catch (err) {
      setAuthReady(true);
      setLoading(false);
      setLoadError(err instanceof Error ? err.message : 'Unable to reach MORII Operations API.');
    }
  }, [fetchState]);

  useEffect(() => {
    checkAuthAndLoad();
  }, [checkAuthAndLoad]);

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    setClientAuthContext({ csrfToken: null });
    setAuthenticated(false);
    setMustChangePassword(false);
    setState(null);
    setActiveTab('dashboard');
    await checkAuthAndLoad();
  };

  const handleSwitchUser = async (newUserId: string) => {
    if (!demoAuthEnabled) return;
    setActiveUserId(newUserId);
    saveActiveUserId(newUserId);
    await fetchState(newUserId);
  };

  const pendingVerificationCount = useMemo(() => {
    if (!state) return 0;
    return (
      state.tasks.filter((t) => t.status === 'SUBMITTED').length +
      state.recurringInstances.filter((r) => r.status === 'SUBMITTED').length
    );
  }, [state]);

  const unreadNotificationCount = useMemo(() => {
    if (!state) return 0;
    return state.notifications.filter((n) => n.channel === 'IN_APP' && !n.isRead).length;
  }, [state]);

  const handleRunSimulation = async () => {
    try {
      const res = await api.runSimulation(activeUserId);
      const steps = res.steps as unknown as SimulationStepLog[];
      setLastSimTaskId(res.createdTaskId);
      setLastSimSteps(steps);
      await fetchState();
      setSimModalOpen(true);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Simulation failed.');
    }
  };

  const handleResetDemoData = async () => {
    try {
      await api.resetDemo(activeUserId);
      setSelectedTaskId(null);
      setLastSimTaskId(null);
      setLastSimSteps([]);
      setResetConfirmOpen(false);
      await fetchState();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Reset failed.');
    }
  };

  const openTaskFromAnywhere = (taskId: string) => {
    setSelectedTaskId(taskId);
    setActiveTab('tasks');
  };

  const navItems: {
    id: NavTab;
    label: string;
    icon: React.ReactNode;
    group: 'CORE' | 'WORKFLOWS';
    badge?: number;
  }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard className="w-4 h-4" />, group: 'CORE' },
    { id: 'tasks', label: 'Tasks', icon: <CheckSquare className="w-4 h-4" />, group: 'CORE' },
    { id: 'employees', label: 'Employees', icon: <Users className="w-4 h-4" />, group: 'CORE' },
    {
      id: 'attendance',
      label: 'Attendance & Reports',
      icon: <CalendarCheck className="w-4 h-4" />,
      group: 'CORE',
    },
    {
      id: 'verification',
      label: 'Verification',
      icon: <ClipboardCheck className="w-4 h-4" />,
      group: 'CORE',
      badge: pendingVerificationCount,
    },
    {
      id: 'recurring',
      label: 'Recurring (RR01 / OA01)',
      icon: <Repeat className="w-4 h-4" />,
      group: 'WORKFLOWS',
    },
    {
      id: 'integrations',
      label: 'Integrations & CSV',
      icon: <Plug className="w-4 h-4" />,
      group: 'WORKFLOWS',
    },
    {
      id: 'whatsapp',
      label: 'WhatsApp Simulator',
      icon: <MessageSquare className="w-4 h-4" />,
      group: 'WORKFLOWS',
    },
    {
      id: 'notifications',
      label: 'Alerts & Audit Log',
      icon: <Bell className="w-4 h-4" />,
      group: 'WORKFLOWS',
      badge: unreadNotificationCount,
    },
  ];

  const userRoleCode = state?.activeUser?.roleCode;
  const visibleNavItems = navItems.filter((item) => {
    if (!demoAuthEnabled && item.id === 'whatsapp') return false;
    if (userRoleCode === 'EMPLOYEE' && (item.id === 'verification' || item.id === 'integrations')) {
      return false;
    }
    return true;
  });

  if (!authReady || (loading && !state)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#FAFAFA] text-xs text-[#5F6670]">
        Loading MORII Operations...
      </div>
    );
  }

  if (!demoAuthEnabled && (!authenticated || mustChangePassword)) {
    return (
      <LoginView
        bootstrapRequired={bootstrapRequired}
        mustChangePasswordOnly={authenticated && mustChangePassword}
        activeUserName={authUserName}
        onAuthenticated={checkAuthAndLoad}
        onLogout={authenticated ? handleLogout : undefined}
      />
    );
  }

  if (loadError && !state) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#FAFAFA] p-6">
        <div className="max-w-md bg-white border border-rose-200 rounded-lg p-5 text-xs space-y-3">
          <h2 className="text-sm font-semibold text-rose-800">Backend API Unavailable</h2>
          <p className="text-[#5F6670]">{loadError}</p>
          <p className="text-[#5F6670]">
            Start the backend + frontend together with <code className="bg-zinc-100 px-1 py-0.5 rounded">npm run dev</code>.
          </p>
          <button
            type="button"
            onClick={() => fetchState()}
            className="px-3 py-1.5 bg-[#2D6A4F] text-white rounded"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  if (!state) return null;

  return (
    <div className="min-h-screen flex flex-col bg-[#FAFAFA] text-[#1C1E21]">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 bg-white border-b border-[#E4E4E7]">
        <div className="max-w-7xl mx-auto px-4 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="lg:hidden p-1.5 rounded-md border border-[#E4E4E7] text-[#1C1E21]"
              aria-label="Toggle navigation"
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-md bg-[#2D6A4F] text-white flex items-center justify-center text-xs font-bold">
                M
              </div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold tracking-tight text-[#1C1E21]">
                  MORII Operations
                </span>
                <span className="hidden sm:inline-block text-[10px] font-medium px-1.5 py-0.5 rounded bg-[#EDF4F0] text-[#1F4E38] border border-[#C5DDD0]">
                  {demoAuthEnabled ? 'DEMO ACCESS · SQLITE LOCAL' : 'LOCAL SQLITE · SESSION AUTH'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {demoAuthEnabled ? (
              <>
                {/* Demo Role Switcher (local dev only) */}
                <div className="hidden md:flex items-center gap-1.5 px-2.5 py-1 bg-zinc-50 border border-[#E4E4E7] rounded-md">
                  <UserCheck className="w-3.5 h-3.5 text-[#2D6A4F]" />
                  <span className="text-[11px] text-[#5F6670]">Demo Role:</span>
                  <select
                    aria-label="Switch active demo user"
                    value={activeUserId}
                    onChange={(e) => handleSwitchUser(e.target.value)}
                    className="text-xs font-medium bg-transparent text-[#1C1E21] focus:outline-none cursor-pointer"
                  >
                    {state.employees.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.name} ({emp.privilege})
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  onClick={handleRunSimulation}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#2D6A4F] rounded-md hover:bg-[#23533D]"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Run Demo Simulation</span>
                  <span className="sm:hidden">Simulate</span>
                </button>

                <button
                  type="button"
                  onClick={() => setResetConfirmOpen(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#1C1E21] bg-white border border-[#E4E4E7] rounded-md hover:bg-zinc-50"
                  title="Reset Demo Data"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-zinc-500" />
                  <span className="hidden sm:inline">Reset Demo Data</span>
                </button>
              </>
            ) : (
              <>
                <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 bg-zinc-50 border border-[#E4E4E7] rounded-md text-xs">
                  <UserCheck className="w-3.5 h-3.5 text-[#2D6A4F]" />
                  <span className="font-medium text-[#1C1E21]">{state.activeUser.name}</span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#EDF4F0] text-[#1F4E38]">
                    {state.activeUser.roleCode}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setChangePwOpen(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#1C1E21] bg-white border border-[#E4E4E7] rounded-md hover:bg-zinc-50"
                  title="Change Password"
                >
                  <KeyRound className="w-3.5 h-3.5 text-zinc-500" />
                  <span className="hidden md:inline">Password</span>
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#1C1E21] bg-white border border-[#E4E4E7] rounded-md hover:bg-zinc-50"
                  title="Sign Out"
                >
                  <LogOut className="w-3.5 h-3.5 text-zinc-500" />
                  <span className="hidden sm:inline">Sign Out</span>
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Main Content Layout */}
      <div className="flex-1 max-w-7xl w-full mx-auto flex">
        <aside className="hidden lg:block w-56 shrink-0 border-r border-[#E4E4E7] bg-white px-3 py-5">
          <SidebarNav items={visibleNavItems} activeTab={activeTab} onSelect={(tab) => setActiveTab(tab)} />
          <div className="mt-8 pt-4 border-t border-[#E4E4E7] px-2 space-y-2">
            <p className="text-[10px] font-semibold text-[#5F6670] uppercase tracking-wider">
              System Status
            </p>
            <div className="text-[11px] flex items-center justify-between text-[#5F6670]">
              <span>Database</span>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#EDF4F0] text-[#1F4E38]">SQLite</span>
            </div>
            {state.integrations.map((int) => (
              <div key={int.provider} className="text-[11px] flex items-center justify-between text-[#5F6670]">
                <span className="truncate">{int.displayName.split(' ')[0]}</span>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-600">
                  {int.mode === 'SIMULATED' ? 'Sim' : int.mode === 'CSV_IMPORT' ? 'CSV' : 'Live'}
                </span>
              </div>
            ))}
          </div>
        </aside>

        {mobileMenuOpen && (
          <div className="fixed inset-0 z-40 lg:hidden flex">
            <div className="w-64 bg-white border-r border-[#E4E4E7] p-4 space-y-4 overflow-y-auto">
              <div className="flex items-center justify-between pb-2 border-b border-[#E4E4E7]">
                <span className="text-sm font-semibold">Navigation</span>
                <button type="button" onClick={() => setMobileMenuOpen(false)}>
                  <X className="w-4 h-4" />
                </button>
              </div>
              {demoAuthEnabled && (
                <div className="space-y-1">
                  <label className="block text-[11px] text-[#5F6670]">Active Demo Role</label>
                  <select
                    value={activeUserId}
                    onChange={(e) => handleSwitchUser(e.target.value)}
                    className="w-full text-xs border border-[#E4E4E7] rounded px-2 py-1.5 bg-white"
                  >
                    {state.employees.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.name} ({emp.privilege})
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <SidebarNav
                items={visibleNavItems}
                activeTab={activeTab}
                onSelect={(tab) => {
                  setActiveTab(tab);
                  setMobileMenuOpen(false);
                }}
              />
            </div>
            <div className="flex-1 bg-black/25" onClick={() => setMobileMenuOpen(false)} />
          </div>
        )}

        <main className="flex-1 min-w-0 p-4 sm:p-6">
          {activeTab === 'dashboard' && (
            <DashboardView
              state={state}
              onSelectTask={(task) => openTaskFromAnywhere(task.id)}
              onNavigate={(tab) => setActiveTab(tab)}
              onRunSimulation={handleRunSimulation}
              onOpenCreateTask={() => setCreateWorkspaceOpen(true)}
            />
          )}

          {activeTab === 'tasks' && (
            <TasksView
              state={state}
              selectedTaskId={selectedTaskId}
              onSelectTaskId={setSelectedTaskId}
              onRefresh={() => fetchState()}
              onOpenWhatsAppSim={() => setActiveTab('whatsapp')}
              onOpenCreateWorkspace={() => setCreateWorkspaceOpen(true)}
            />
          )}

          {activeTab === 'employees' && (
            <EmployeesView state={state} onRefresh={() => fetchState()} />
          )}

          {activeTab === 'attendance' && (
            <AttendanceView state={state} onRefresh={() => fetchState()} />
          )}

          {activeTab === 'verification' && (
            <VerificationView state={state} onRefresh={() => fetchState()} />
          )}

          {activeTab === 'recurring' && (
            <RecurringView
              state={state}
              onRefresh={() => fetchState()}
              onOpenIntegrations={() => setActiveTab('integrations')}
            />
          )}

          {activeTab === 'integrations' && (
            <IntegrationsView
              state={state}
              onRefresh={() => fetchState()}
              onNavigateTab={(tab) => setActiveTab(tab)}
            />
          )}

          {activeTab === 'whatsapp' && (
            <WhatsAppSimView
              state={state}
              onRefresh={() => fetchState()}
              onOpenTask={openTaskFromAnywhere}
            />
          )}

          {activeTab === 'notifications' && (
            <NotificationsAuditView state={state} onRefresh={() => fetchState()} />
          )}
        </main>
      </div>

      <TaskCreationWorkspaceModal
        open={createWorkspaceOpen}
        state={state}
        onClose={() => setCreateWorkspaceOpen(false)}
        onCreated={async () => {
          await fetchState();
        }}
      />

      <SimulationModal
        open={simModalOpen}
        onClose={() => setSimModalOpen(false)}
        steps={lastSimSteps}
        createdTaskId={lastSimTaskId}
        onInspectTask={openTaskFromAnywhere}
        onRerunSimulation={handleRunSimulation}
      />

      <ConfirmDialog
        open={resetConfirmOpen}
        title="Reset Demo Data?"
        message="This restores SQLite demo rows back to the initial demonstration dataset. Uploaded physical files in uploads/ are preserved."
        confirmLabel="Reset Demo Data"
        destructive
        onCancel={() => setResetConfirmOpen(false)}
        onConfirm={handleResetDemoData}
      />

      {changePwOpen && (
        <ChangePasswordModal
          onClose={() => setChangePwOpen(false)}
        />
      )}
    </div>
  );
}

function ChangePasswordModal({ onClose }: { onClose: () => void }) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword !== confirmPassword) {
      setError('New passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      await api.changePassword(currentPassword, newPassword);
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to change password.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title="Change Password" subtitle="Update your account password">
      {done ? (
        <div className="space-y-3 text-xs">
          <div className="p-3 bg-[#EDF4F0] border border-[#C5DDD0] rounded text-[#1F4E38]">
            Password updated successfully. Other active sessions were revoked.
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-[#2D6A4F] text-white rounded-md font-medium"
          >
            Done
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          {error && (
            <div className="p-2.5 bg-rose-50 border border-rose-200 rounded text-rose-800">{error}</div>
          )}
          <div>
            <label className="block font-medium text-[#1C1E21] mb-1">Current Password</label>
            <input
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full px-3 py-2 border border-[#E4E4E7] rounded-md"
            />
          </div>
          <div>
            <label className="block font-medium text-[#1C1E21] mb-1">New Password (min 8 chars)</label>
            <input
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full px-3 py-2 border border-[#E4E4E7] rounded-md"
            />
          </div>
          <div>
            <label className="block font-medium text-[#1C1E21] mb-1">Confirm New Password</label>
            <input
              type="password"
              required
              minLength={8}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full px-3 py-2 border border-[#E4E4E7] rounded-md"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 border border-[#E4E4E7] rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-1.5 bg-[#2D6A4F] text-white rounded-md font-medium disabled:opacity-50"
            >
              {busy ? 'Saving...' : 'Update Password'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

function SidebarNav({
  items,
  activeTab,
  onSelect,
}: {
  items: {
    id: NavTab;
    label: string;
    icon: React.ReactNode;
    group: 'CORE' | 'WORKFLOWS';
    badge?: number;
  }[];
  activeTab: NavTab;
  onSelect: (tab: NavTab) => void;
}) {
  const core = items.filter((i) => i.group === 'CORE');
  const workflows = items.filter((i) => i.group === 'WORKFLOWS');

  const renderItem = (item: (typeof items)[number]) => {
    const active = activeTab === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => onSelect(item.id)}
        className={`w-full flex items-center justify-between px-2.5 py-2 rounded-md text-xs font-medium transition-colors ${
          active
            ? 'bg-[#EDF4F0] text-[#1F4E38]'
            : 'text-[#5F6670] hover:bg-zinc-100 hover:text-[#1C1E21]'
        }`}
      >
        <span className="flex items-center gap-2.5 truncate">
          {item.icon}
          <span className="truncate">{item.label}</span>
        </span>
        {typeof item.badge === 'number' && item.badge > 0 && (
          <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded-full bg-indigo-100 text-indigo-800">
            {item.badge}
          </span>
        )}
      </button>
    );
  };

  return (
    <nav className="space-y-5">
      <div className="space-y-1">
        <p className="px-2.5 text-[10px] font-semibold text-[#5F6670] uppercase tracking-wider mb-1">
          Core Sections
        </p>
        {core.map(renderItem)}
      </div>
      <div className="space-y-1">
        <p className="px-2.5 text-[10px] font-semibold text-[#5F6670] uppercase tracking-wider mb-1">
          Workflows &amp; Integrations
        </p>
        {workflows.map(renderItem)}
      </div>
    </nav>
  );
}

export default App;
