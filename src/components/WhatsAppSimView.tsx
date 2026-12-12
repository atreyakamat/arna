import React, { useMemo, useState } from 'react';
import { Bot, Check, Info, MessageSquare, Send, Sparkles } from 'lucide-react';
import { AppState, TaskPriority } from '../types/database';
import { api } from '../lib/apiClient';
import {
  ExtractedWhatsAppTask,
  SAMPLE_WHATSAPP_MESSAGE,
  extractTaskFromWhatsAppMessage,
} from '../lib/whatsappParser';
import { formatTimeOnly, toLocalDateTimeInputValue } from '../lib/storage';

interface WhatsAppSimViewProps {
  state: AppState;
  onRefresh: () => Promise<void>;
  onOpenTask: (taskId: string) => void;
}

export function WhatsAppSimView({ state, onRefresh, onOpenTask }: WhatsAppSimViewProps) {
  const [mgmtMessage, setMgmtMessage] = useState(SAMPLE_WHATSAPP_MESSAGE);
  const [extracted, setExtracted] = useState<ExtractedWhatsAppTask | null>(() =>
    extractTaskFromWhatsAppMessage(SAMPLE_WHATSAPP_MESSAGE, state.employees, state.properties)
  );
  const [editDueLocal, setEditDueLocal] = useState(() =>
    extracted ? toLocalDateTimeInputValue(extracted.dueAtIso) : ''
  );
  const [createResult, setCreateResult] = useState<{ ok: boolean; text: string; taskId?: string } | null>(
    null
  );

  const isEmployee = state.activeUser.roleCode === 'EMPLOYEE';
  const [cmdEmployeeId, setCmdEmployeeId] = useState(
    isEmployee ? state.activeUserId : 'emp-bhavika'
  );
  const activeFilterEmployeeId = isEmployee ? state.activeUserId : cmdEmployeeId;
  const employeeTasks = useMemo(
    () =>
      state.tasks.filter(
        (t) =>
          t.assigneeId === activeFilterEmployeeId && t.status !== 'VERIFIED' && t.status !== 'CANCELLED'
      ),
    [state.tasks, activeFilterEmployeeId]
  );
  const [cmdTaskId, setCmdTaskId] = useState<string>('');
  const [cmdInput, setCmdInput] = useState('');
  const [busy, setBusy] = useState(false);

  const handleExtract = () => {
    if (!mgmtMessage.trim()) return;
    const parsed = extractTaskFromWhatsAppMessage(mgmtMessage, state.employees, state.properties);
    setExtracted(parsed);
    setEditDueLocal(toLocalDateTimeInputValue(parsed.dueAtIso));
    setCreateResult(null);
  };

  const handleConfirmCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!extracted) return;
    setBusy(true);
    try {
      const res = await api.createWhatsAppTask(state.activeUserId, {
        rawMessage: extracted.rawMessage,
        title: extracted.title,
        description: extracted.description,
        assigneeId: extracted.assigneeId,
        propertyId: extracted.propertyId,
        dueAt: editDueLocal ? new Date(editDueLocal).toISOString() : extracted.dueAtIso,
        evidenceRequired: extracted.evidenceRequired,
        priority: extracted.priority as TaskPriority,
      });
      await onRefresh();
      setCreateResult({
        ok: true,
        text: `Confirmed and created task ${res.taskId} in SQLite for ${
          state.employees.find((e) => e.id === extracted.assigneeId)?.name
        }.`,
        taskId: res.taskId,
      });
      setCmdEmployeeId(extracted.assigneeId);
      setCmdTaskId(res.taskId);
    } catch (err) {
      setCreateResult({ ok: false, text: err instanceof Error ? err.message : 'Could not create task.' });
    } finally {
      setBusy(false);
    }
  };

  const sendCommand = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const targetId = cmdTaskId || employeeTasks[0]?.id;
    setBusy(true);
    try {
      await api.sendWhatsAppCommand(state.activeUserId, {
        taskId: targetId,
        commandText: trimmed,
      });
      await onRefresh();
      setCmdInput('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-[#1C1E21]">WhatsApp Task &amp; Command Simulator</h2>
        <p className="text-xs text-[#5F6670] mt-0.5">
          Demonstrate natural-language instructions and employee WhatsApp commands persisted to SQLite.
        </p>
      </div>

      <div className="flex items-start gap-2.5 p-3 bg-amber-50/70 border border-amber-200 rounded-lg text-xs text-amber-900">
        <Info className="w-4 h-4 shrink-0 mt-0.5" />
        <p>
          <strong>SIMULATED WHATSAPP &amp; SIMULATED AI:</strong> Official WhatsApp Business Cloud API is{' '}
          <strong>inactive</strong> without credentials, and existing WhatsApp groups are{' '}
          <strong>not connected</strong>. Commands update real tasks in SQLite for demonstration.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="bg-white border border-[#E4E4E7] rounded-lg p-4 space-y-4">
          <div className="flex items-center justify-between border-b border-[#E4E4E7] pb-3">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#2D6A4F]" />
              <h3 className="text-sm font-semibold text-[#1C1E21]">1. Management Message Extractor</h3>
            </div>
            <span className="text-[10px] font-medium px-2 py-0.5 rounded bg-zinc-100 text-zinc-700 border border-zinc-200">
              Simulated AI
            </span>
          </div>

          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <label className="font-medium text-[#1C1E21]">Simulated Management WhatsApp Message</label>
              <button
                type="button"
                onClick={() => {
                  setMgmtMessage(SAMPLE_WHATSAPP_MESSAGE);
                  const parsed = extractTaskFromWhatsAppMessage(
                    SAMPLE_WHATSAPP_MESSAGE,
                    state.employees,
                    state.properties
                  );
                  setExtracted(parsed);
                  setEditDueLocal(toLocalDateTimeInputValue(parsed.dueAtIso));
                }}
                className="text-[11px] text-[#2D6A4F] font-medium hover:underline"
              >
                Load Pool Lights Example
              </button>
            </div>
            <textarea
              rows={3}
              value={mgmtMessage}
              onChange={(e) => setMgmtMessage(e.target.value)}
              className="w-full px-3 py-2 border border-[#E4E4E7] rounded-md text-xs"
            />
            <button
              type="button"
              onClick={handleExtract}
              className="px-3 py-1.5 text-xs font-medium text-[#1F4E38] bg-[#EDF4F0] border border-[#C5DDD0] rounded-md hover:bg-[#E1EEE7]"
            >
              Extract Task Fields (Simulated AI)
            </button>
          </div>

          {extracted && (
            <form
              onSubmit={handleConfirmCreate}
              className="border border-[#C5DDD0] bg-[#EDF4F0]/30 rounded-lg p-3.5 space-y-3 text-xs"
            >
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#1F4E38]">
                  Confirmation Screen — Review &amp; Correct Before Creating
                </span>
                <span className="text-[10px] text-[#5F6670]">{extracted.confidenceLabel}</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-[#5F6670] mb-1">Assignee</label>
                  <select
                    value={extracted.assigneeId}
                    onChange={(e) =>
                      setExtracted({
                        ...extracted,
                        assigneeId: e.target.value,
                        assigneeName:
                          state.employees.find((emp) => emp.id === e.target.value)?.name || '',
                      })
                    }
                    className="w-full px-2.5 py-1.5 bg-white border border-[#E4E4E7] rounded"
                  >
                    {state.employees.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-[#5F6670] mb-1">Property</label>
                  <select
                    value={extracted.propertyId}
                    onChange={(e) =>
                      setExtracted({
                        ...extracted,
                        propertyId: e.target.value,
                        propertyName:
                          state.properties.find((p) => p.id === e.target.value)?.name || '',
                      })
                    }
                    className="w-full px-2.5 py-1.5 bg-white border border-[#E4E4E7] rounded"
                  >
                    {state.properties.map((prop) => (
                      <option key={prop.id} value={prop.id}>
                        {prop.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-[#5F6670] mb-1">Action / Title</label>
                <input
                  type="text"
                  value={extracted.title}
                  onChange={(e) => setExtracted({ ...extracted, title: e.target.value })}
                  className="w-full px-2.5 py-1.5 bg-white border border-[#E4E4E7] rounded"
                  required
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-[#5F6670] mb-1">
                    Deadline ({extracted.deadlineLabel})
                  </label>
                  <input
                    type="datetime-local"
                    value={editDueLocal}
                    onChange={(e) => setEditDueLocal(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-white border border-[#E4E4E7] rounded"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#5F6670] mb-1">
                    Evidence Required
                  </label>
                  <input
                    type="text"
                    value={extracted.evidenceRequired}
                    onChange={(e) => setExtracted({ ...extracted, evidenceRequired: e.target.value })}
                    className="w-full px-2.5 py-1.5 bg-white border border-[#E4E4E7] rounded"
                  />
                </div>
              </div>

              {createResult && (
                <div
                  className={`p-2 rounded border flex items-center justify-between ${
                    createResult.ok
                      ? 'bg-white border-[#C5DDD0] text-[#1F4E38]'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}
                >
                  <span>{createResult.text}</span>
                  {createResult.taskId && (
                    <button
                      type="button"
                      onClick={() => onOpenTask(createResult.taskId!)}
                      className="font-semibold underline ml-2"
                    >
                      View {createResult.taskId}
                    </button>
                  )}
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium text-white bg-[#2D6A4F] rounded-md hover:bg-[#23533D]"
                >
                  <Check className="w-3.5 h-3.5" />
                  Confirm &amp; Create Task
                </button>
              </div>
            </form>
          )}
        </section>

        <section className="bg-white border border-[#E4E4E7] rounded-lg p-4 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between border-b border-[#E4E4E7] pb-3">
              <div className="flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-[#2D6A4F]" />
                <h3 className="text-sm font-semibold text-[#1C1E21]">2. Employee Command Simulator</h3>
              </div>
              <span className="text-[11px] text-[#5F6670]">Updates SQLite tasks</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <div>
                <label className="block text-[11px] text-[#5F6670] mb-1">
                  {isEmployee ? 'Acting As' : 'Filter Tasks By Employee'}
                </label>
                <select
                  value={activeFilterEmployeeId}
                  disabled={isEmployee}
                  onChange={(e) => {
                    setCmdEmployeeId(e.target.value);
                    setCmdTaskId('');
                  }}
                  className="w-full px-2.5 py-1.5 border border-[#E4E4E7] rounded bg-white disabled:bg-[#F4F4F5]"
                >
                  {(isEmployee
                    ? state.employees.filter((e) => e.id === state.activeUserId)
                    : state.employees
                  ).map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#5F6670] mb-1">Target Task</label>
                <select
                  value={cmdTaskId || employeeTasks[0]?.id || ''}
                  onChange={(e) => setCmdTaskId(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-[#E4E4E7] rounded bg-white"
                >
                  {employeeTasks.length === 0 ? (
                    <option value="">No active tasks for employee</option>
                  ) : (
                    employeeTasks.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.id} ({t.status}) — {t.title}
                      </option>
                    ))
                  )}
                </select>
              </div>
            </div>

            <div className="border border-[#E4E4E7] rounded-md bg-[#FAFAFA] p-3 h-64 overflow-y-auto space-y-2.5">
              {state.whatsappMessages.map((msg) => {
                const isBot = msg.direction === 'SYSTEM_BOT' || msg.sender === 'SYSTEM_BOT';
                return (
                  <div key={msg.id} className={`flex flex-col ${isBot ? 'items-start' : 'items-end'}`}>
                    <div
                      className={`max-w-[85%] rounded-lg px-3 py-2 text-xs border ${
                        isBot
                          ? 'bg-white border-[#E4E4E7] text-[#1C1E21]'
                          : 'bg-[#EDF4F0] border-[#C5DDD0] text-[#1F4E38]'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 text-[10px] font-semibold mb-0.5 opacity-80">
                        {isBot && <Bot className="w-3 h-3" />}
                        <span>{msg.senderName}</span>
                        <span>· {formatTimeOnly(msg.timestamp)}</span>
                      </div>
                      <p className="whitespace-pre-line">{msg.body}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap gap-1.5">
              {(['ACCEPT', 'UPDATE', 'DONE', 'BLOCKED', 'HELP'] as const).map((cmd) => (
                <button
                  key={cmd}
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    sendCommand(
                      cmd === 'DONE'
                        ? 'DONE Pool lights repaired and tested (demo evidence attached)'
                        : cmd === 'BLOCKED'
                        ? 'BLOCKED Waiting for waterproof junction box delivery'
                        : cmd === 'UPDATE'
                        ? 'UPDATE Electrician on site replacing fixtures'
                        : cmd
                    )
                  }
                  className="px-2.5 py-1 text-[11px] font-mono font-medium bg-zinc-100 hover:bg-zinc-200 text-[#1C1E21] border border-[#E4E4E7] rounded"
                >
                  {cmd}
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendCommand(cmdInput);
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                value={cmdInput}
                onChange={(e) => setCmdInput(e.target.value)}
                placeholder="Type ACCEPT, UPDATE, DONE <notes>, BLOCKED <reason>, or HELP..."
                className="flex-1 px-3 py-1.5 text-xs border border-[#E4E4E7] rounded-md"
              />
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-[#2D6A4F] rounded-md hover:bg-[#23533D]"
              >
                <Send className="w-3.5 h-3.5" />
                Send
              </button>
            </form>
          </div>
        </section>
      </div>
    </div>
  );
}
