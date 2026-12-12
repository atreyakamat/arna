import { useState } from 'react';
import { CheckCircle2, Play, RotateCcw } from 'lucide-react';
import { SimulationStepLog } from '../types/database';
import { formatTimeOnly } from '../lib/storage';
import { Modal, StatusBadge } from './ui';

interface SimulationModalProps {
  open: boolean;
  onClose: () => void;
  steps: SimulationStepLog[];
  createdTaskId: string | null;
  onInspectTask: (taskId: string) => void;
  onRerunSimulation: () => void;
}

export function SimulationModal({
  open,
  onClose,
  steps,
  createdTaskId,
  onInspectTask,
  onRerunSimulation,
}: SimulationModalProps) {
  const [highlightedStep, setHighlightedStep] = useState<number>(steps.length || 11);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Deterministic Demo Simulation Complete"
      subtitle="Executed immediately without external APIs or slow timers. All changes persisted locally."
      maxWidth="max-w-2xl"
    >
      <div className="space-y-4 text-xs">
        <div className="p-3 rounded-md bg-[#EDF4F0] border border-[#C5DDD0] text-[#1F4E38] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <p className="font-semibold">
              Full 11-Step Workflow Simulated {createdTaskId ? `(${createdTaskId} → VERIFIED)` : ''}
            </p>
            <p className="text-[11px] mt-0.5">
              Also verified presence of: 1 overdue task, 1 blocked task, 1 missing daily report, and 1
              task awaiting verification.
            </p>
          </div>
          {createdTaskId && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onInspectTask(createdTaskId);
              }}
              className="px-3 py-1.5 text-xs font-medium text-white bg-[#2D6A4F] rounded hover:bg-[#23533D] whitespace-nowrap self-start sm:self-auto"
            >
              Inspect {createdTaskId}
            </button>
          )}
        </div>

        {/* Optional Presenter Step-Through Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
          <span className="text-[11px] text-[#5F6670]">
            Presenter Step-Through: Step {Math.min(highlightedStep, steps.length)} of {steps.length}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setHighlightedStep(1)}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-[#E4E4E7] rounded bg-white hover:bg-zinc-50"
            >
              <RotateCcw className="w-3 h-3" />
              Replay from Step 1
            </button>
            <button
              type="button"
              onClick={() => setHighlightedStep((s) => Math.min(steps.length, s + 1))}
              disabled={highlightedStep >= steps.length}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-[#1F4E38] bg-[#EDF4F0] border border-[#C5DDD0] rounded disabled:opacity-40"
            >
              <Play className="w-3 h-3" />
              Next Step
            </button>
            <button
              type="button"
              onClick={() => setHighlightedStep(steps.length)}
              className="px-2.5 py-1 text-[11px] font-medium border border-[#E4E4E7] rounded bg-white hover:bg-zinc-50"
            >
              Show All
            </button>
          </div>
        </div>

        <ol className="space-y-2 max-h-80 overflow-y-auto pr-1">
          {steps.map((s) => {
            const visible = s.step <= highlightedStep;
            return (
              <li
                key={s.step}
                className={`p-2.5 rounded-md border transition-opacity ${
                  visible
                    ? 'bg-white border-[#E4E4E7] opacity-100'
                    : 'bg-zinc-50 border-zinc-100 opacity-35'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    <CheckCircle2
                      className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${
                        visible ? 'text-[#2D6A4F]' : 'text-zinc-300'
                      }`}
                    />
                    <div>
                      <p className="font-medium text-[#1C1E21]">
                        {s.step}. {s.title}
                      </p>
                      <p className="text-[11px] text-[#5F6670] mt-0.5">
                        <span className="font-medium text-[#1C1E21]">{s.actor}</span> — {s.detail}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {s.taskStatus && <StatusBadge status={s.taskStatus} />}
                    <span className="text-[10px] text-[#5F6670]">{formatTimeOnly(s.timestamp)}</span>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>

        <div className="flex justify-between items-center pt-3 border-t border-[#E4E4E7]">
          <button
            type="button"
            onClick={() => {
              onRerunSimulation();
              setHighlightedStep(11);
            }}
            className="px-3 py-1.5 text-xs font-medium text-[#1C1E21] bg-white border border-[#E4E4E7] rounded-md hover:bg-zinc-50"
          >
            Run Another Cycle
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-medium text-white bg-[#2D6A4F] rounded-md hover:bg-[#23533D]"
          >
            Done
          </button>
        </div>
      </div>
    </Modal>
  );
}
