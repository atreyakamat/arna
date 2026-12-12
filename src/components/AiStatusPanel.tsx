import { useCallback, useEffect, useState } from 'react';
import { Cpu, Database, Mic, RefreshCw } from 'lucide-react';
import { AiStatusPayload, api } from '../lib/apiClient';
import { formatDateTime } from '../lib/storage';

export function AiStatusPanel({
  userId,
  compact = false,
}: {
  userId: string;
  compact?: boolean;
}) {
  const [status, setStatus] = useState<AiStatusPayload | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getAiStatus(userId);
      setStatus(res);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    load();
  }, [load]);

  if (!status) {
    return (
      <div className="p-3 bg-zinc-50 border border-[#E4E4E7] rounded-lg text-[11px] text-[#5F6670]">
        Checking local SQLite, Ollama &amp; faster-whisper status...
      </div>
    );
  }

  if (compact) {
    return (
      <div className="p-2.5 bg-zinc-50 border border-[#E4E4E7] rounded-md text-[11px] flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <Database className="w-3.5 h-3.5 text-[#5F6670]" />
            <strong>DB:</strong>{' '}
            {status.database?.connected ? (
              <span className="text-[#2D6A4F] font-medium">SQLite Ready</span>
            ) : (
              <span className="text-rose-700 font-medium">Unavailable</span>
            )}
          </span>
          <span className="inline-flex items-center gap-1">
            <Cpu className="w-3.5 h-3.5 text-[#5F6670]" />
            <strong>LLM:</strong> {status.ollama.configuredModel} (
            {status.ollama.connected && status.ollama.modelAvailable ? (
              <span className="text-[#2D6A4F] font-medium">Ollama Ready</span>
            ) : (
              <span className="text-amber-800 font-medium">
                {status.ollama.connected ? 'Model Missing' : 'Offline — Rules Fallback'}
              </span>
            )}
            )
          </span>
          <span className="inline-flex items-center gap-1">
            <Mic className="w-3.5 h-3.5 text-[#5F6670]" />
            <strong>STT:</strong> faster-whisper {status.stt.configuredModel} (
            {status.stt.available ? (
              <span className="text-[#2D6A4F] font-medium">Ready ({status.stt.device})</span>
            ) : (
              <span className="text-amber-800 font-medium">Unavailable — Browser/Manual Fallback</span>
            )}
            )
          </span>
        </div>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="inline-flex items-center gap-1 text-[#2D6A4F] hover:underline"
        >
          <RefreshCw className="w-3 h-3" />
          Refresh
        </button>
      </div>
    );
  }

  return (
    <section className="bg-white border border-[#E4E4E7] rounded-lg p-4 space-y-3 text-xs">
      <div className="flex items-center justify-between border-b border-[#E4E4E7] pb-2.5">
        <div className="flex items-center gap-2">
          <Cpu className="w-4 h-4 text-[#2D6A4F]" />
          <div>
            <h3 className="text-sm font-semibold text-[#1C1E21]">System, Local AI &amp; Offline Voice Status</h3>
            <p className="text-[11px] text-[#5F6670]">
              Sequential local inference ({status.resourcePolicy.sequentialInference ? 'Enabled' : 'Disabled'}) · Timeout{' '}
              {Math.round(status.resourcePolicy.timeoutMs / 1000)}s
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="inline-flex items-center gap-1 px-2.5 py-1 border border-[#E4E4E7] rounded bg-white hover:bg-zinc-50"
        >
          <RefreshCw className="w-3 h-3" />
          Check Status
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {/* Database Status */}
        <div className="p-3 rounded-md border border-[#E4E4E7] bg-zinc-50/70 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-[#1C1E21]">Database (SQLite)</span>
            <span
              className={`px-2 py-0.5 text-[10px] font-medium rounded border ${
                status.database?.connected
                  ? 'bg-[#EDF4F0] text-[#1F4E38] border-[#C5DDD0]'
                  : 'bg-rose-50 text-rose-800 border-rose-200'
              }`}
            >
              {status.database?.connected ? 'CONNECTED' : 'ERROR'}
            </span>
          </div>
          <p className="text-[11px] text-[#5F6670]">
            Engine: <strong className="text-[#1C1E21]">SQLite (WAL)</strong> · Migrations:{' '}
            <strong>{status.database?.migrationCount ?? 0}</strong>
          </p>
          <p className="text-[11px] text-[#5F6670]">Local persistent task, evidence &amp; audit storage.</p>
        </div>

        {/* Ollama Status */}
        <div className="p-3 rounded-md border border-[#E4E4E7] bg-zinc-50/70 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-[#1C1E21]">Local LLM (Ollama)</span>
            <span
              className={`px-2 py-0.5 text-[10px] font-medium rounded border ${
                status.ollama.connected && status.ollama.modelAvailable
                  ? 'bg-[#EDF4F0] text-[#1F4E38] border-[#C5DDD0]'
                  : 'bg-amber-50 text-amber-800 border-amber-200'
              }`}
            >
              {status.ollama.connected
                ? status.ollama.modelAvailable
                  ? 'CONNECTED & READY'
                  : 'MODEL MISSING'
                : 'OFFLINE (FALLBACK ACTIVE)'}
            </span>
          </div>
          <p className="text-[11px] text-[#5F6670]">
            Connection: <strong className="text-[#1C1E21]">{status.ollama.connected ? 'Connected' : 'Not Connected'}</strong>
          </p>
          <p className="text-[11px] text-[#5F6670]">
            Selected Model: <strong className="text-[#1C1E21]">{status.ollama.configuredModel}</strong> ·
            Available: <strong>{status.ollama.modelAvailable ? 'Yes' : 'No'}</strong>
          </p>
          {status.ollama.error && (
            <p className="text-[11px] text-amber-800">{status.ollama.error}</p>
          )}
        </div>

        {/* Speech-to-Text Status */}
        <div className="p-3 rounded-md border border-[#E4E4E7] bg-zinc-50/70 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-[#1C1E21]">Offline Speech-to-Text (faster-whisper)</span>
            <span
              className={`px-2 py-0.5 text-[10px] font-medium rounded border ${
                status.stt.available
                  ? 'bg-[#EDF4F0] text-[#1F4E38] border-[#C5DDD0]'
                  : 'bg-amber-50 text-amber-800 border-amber-200'
              }`}
            >
              {status.stt.available ? 'READY' : 'UNAVAILABLE (FALLBACK)'}
            </span>
          </div>
          <p className="text-[11px] text-[#5F6670]">
            Selected Model: <strong className="text-[#1C1E21]">{status.stt.configuredModel}</strong> ·
            Device: <strong>{status.stt.device}</strong> · Cached:{' '}
            <strong>{status.stt.modelCached ? 'Yes' : 'No'}</strong>
          </p>
          {status.stt.error && (
            <p className="text-[11px] text-amber-800">{status.stt.error}</p>
          )}
        </div>
      </div>

      {/* Last Inference & Fallback Telemetry */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 p-2.5 bg-zinc-50 border border-[#E4E4E7] rounded-md text-[11px]">
        <div>
          <span className="text-[#5F6670] block">Last Inference Status</span>
          <strong className="text-[#1C1E21]">{status.lastInference.status}</strong>
        </div>
        <div>
          <span className="text-[#5F6670] block">Last Inference Duration</span>
          <strong className="text-[#1C1E21]">
            {status.lastInference.durationMs !== null ? `${status.lastInference.durationMs} ms` : '—'}
          </strong>
        </div>
        <div>
          <span className="text-[#5F6670] block">Fallback Status</span>
          <strong className={status.lastInference.fallbackUsed ? 'text-amber-800' : 'text-[#2D6A4F]'}>
            {status.lastInference.status === 'IDLE'
              ? 'Idle'
              : status.lastInference.fallbackUsed
              ? 'Fallback Rules Used'
              : `Live AI (${status.lastInference.model})`}
          </strong>
        </div>
        <div>
          <span className="text-[#5F6670] block">Last STT Provider</span>
          <strong className="text-[#1C1E21]">
            {status.lastTranscription.provider !== 'none'
              ? `${status.lastTranscription.provider} (${formatDateTime(status.lastTranscription.timestamp)})`
              : 'Idle'}
          </strong>
        </div>
      </div>
    </section>
  );
}
