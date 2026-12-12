import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Info,
  PhoneCall,
  Plug,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { AppState, IntegrationStatusItem } from '../types/database';
import { api } from '../lib/apiClient';
import { formatDateTime } from '../lib/storage';

interface IntegrationsViewProps {
  state: AppState;
  onRefresh: () => Promise<void>;
  onNavigateTab: (tab: 'recurring' | 'whatsapp') => void;
}

type ImportProvider = 'MYOPERATOR' | 'EASY_HOTEL' | 'ACCOUNTS';

const TARGET_FIELDS: Record<ImportProvider, { key: string; label: string; required?: boolean }[]> = {
  MYOPERATOR: [
    { key: 'externalCallId', label: 'External Call ID', required: true },
    { key: 'callerNumber', label: 'Caller Number', required: true },
    { key: 'callTime', label: 'Call Time (ISO/DateTime)', required: true },
    { key: 'callStatus', label: 'Call Status', required: true },
    { key: 'durationSec', label: 'Duration (sec)' },
    { key: 'propertyHint', label: 'Property Hint' },
    { key: 'notes', label: 'Notes' },
  ],
  EASY_HOTEL: [
    { key: 'bookingRef', label: 'Booking Reference', required: true },
    { key: 'propertyName', label: 'Property Name', required: true },
    { key: 'arrivalDate', label: 'Arrival Date (YYYY-MM-DD)', required: true },
    { key: 'departureDate', label: 'Departure Date (YYYY-MM-DD)', required: true },
    { key: 'bookingStatus', label: 'Booking Status', required: true },
    { key: 'roomCategory', label: 'Room Category' },
    { key: 'guestCount', label: 'Guest Count' },
    { key: 'sourceChannel', label: 'Source Channel' },
  ],
  ACCOUNTS: [
    { key: 'voucherRef', label: 'Voucher Ref', required: true },
    { key: 'entryDate', label: 'Entry Date (YYYY-MM-DD)', required: true },
    { key: 'propertyName', label: 'Property Name' },
    { key: 'category', label: 'Category', required: true },
    { key: 'amountInr', label: 'Amount (INR)' },
    { key: 'status', label: 'Status' },
    { key: 'notes', label: 'Notes' },
  ],
};

export function IntegrationsView({ state, onRefresh, onNavigateTab }: IntegrationsViewProps) {
  const [subTab, setSubTab] = useState<'CENTRE' | 'MYOPERATOR' | 'EASY_HOTEL' | 'ACCOUNTS'>('CENTRE');
  const [provider, setProvider] = useState<ImportProvider>('MYOPERATOR');
  const [fileName, setFileName] = useState('myoperator-sample.csv');
  const [csvText, setCsvText] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<{
    totalRows: number;
    previewRows: Record<string, string>[];
    validCount: number;
    errors: { rowNumber: number; field: string; message: string }[];
    warnings: { rowNumber: number; message: string }[];
  } | null>(null);
  const [importResult, setImportResult] = useState<{
    importId: string;
    totalRows: number;
    importedCount: number;
    duplicateCount: number;
    rejectedCount: number;
    rr01GeneratedId?: string;
  } | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const easyHotelStats = useMemo(() => {
    const total = state.easyHotelBookings.length;
    const confirmed = state.easyHotelBookings.filter((b) => b.booking_status === 'CONFIRMED').length;
    const checkedIn = state.easyHotelBookings.filter((b) => b.booking_status === 'CHECKED_IN').length;
    const pending = state.easyHotelBookings.filter((b) => b.booking_status === 'PENDING').length;
    return { total, confirmed, checkedIn, pending };
  }, [state.easyHotelBookings]);

  const handleTestConnection = async (prov: IntegrationStatusItem['provider']) => {
    setBusy(true);
    try {
      const res = await api.testIntegration(state.activeUserId, prov);
      setStatusMsg({ type: 'ok', text: `${prov}: ${res.message} (Mode: ${res.mode})` });
      await onRefresh();
    } catch (err) {
      setStatusMsg({ type: 'err', text: err instanceof Error ? err.message : 'Test failed' });
    } finally {
      setBusy(false);
    }
  };

  const handleLoadSampleCsv = async (targetProv: ImportProvider) => {
    setBusy(true);
    setImportResult(null);
    try {
      const res = await fetch(`/api/integrations/samples/${targetProv}`);
      const text = await res.text();
      setProvider(targetProv);
      setFileName(`${targetProv.toLowerCase()}-sample.csv`);
      setCsvText(text);
      const prev = await api.previewCsv(state.activeUserId, targetProv, text);
      setHeaders(prev.headers);
      setMapping(prev.defaultMapping);
      setPreview(prev);
      setStatusMsg({ type: 'ok', text: `Loaded sample CSV for ${targetProv} (${prev.totalRows} rows).` });
    } catch (err) {
      setStatusMsg({ type: 'err', text: err instanceof Error ? err.message : 'Could not load sample CSV.' });
    } finally {
      setBusy(false);
    }
  };

  const handleUploadFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setImportResult(null);
    const reader = new FileReader();
    reader.onload = async () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      setCsvText(text);
      try {
        const prev = await api.previewCsv(state.activeUserId, provider, text);
        setHeaders(prev.headers);
        setMapping(prev.defaultMapping);
        setPreview(prev);
        setStatusMsg(null);
      } catch (err) {
        setStatusMsg({ type: 'err', text: err instanceof Error ? err.message : 'Preview failed' });
      }
    };
    reader.readAsText(file);
  };

  const handleRevalidateMapping = async (nextMapping: Record<string, string>) => {
    setMapping(nextMapping);
    if (!csvText.trim()) return;
    try {
      const prev = await api.previewCsv(state.activeUserId, provider, csvText, nextMapping);
      setHeaders(prev.headers);
      setPreview(prev);
    } catch (err) {
      setStatusMsg({ type: 'err', text: err instanceof Error ? err.message : 'Validation failed' });
    }
  };

  const handleConfirmImport = async () => {
    if (!csvText.trim()) {
      setStatusMsg({ type: 'err', text: 'Upload or load a CSV first.' });
      return;
    }
    setBusy(true);
    try {
      const res = await api.importCsv(state.activeUserId, provider, fileName, csvText, mapping);
      setImportResult(res.result);
      setStatusMsg({
        type: 'ok',
        text: `Import complete: ${res.result.importedCount} imported, ${res.result.duplicateCount} duplicate(s) skipped, ${res.result.rejectedCount} rejected.`,
      });
      await onRefresh();
    } catch (err) {
      setStatusMsg({ type: 'err', text: err instanceof Error ? err.message : 'Import failed' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[#1C1E21]">Integration Centre &amp; CSV Imports</h2>
          <p className="text-xs text-[#5F6670] mt-0.5">
            Local adapters for WhatsApp, MyOperator, Easy Hotel Software, and Accounts CSV imports.
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5 text-xs">
          {(
            [
              ['CENTRE', 'Connections & Import'],
              ['MYOPERATOR', `MyOperator (${state.myOperatorCalls.length})`],
              ['EASY_HOTEL', `Easy Hotel (${state.easyHotelBookings.length})`],
              ['ACCOUNTS', `Accounts (${state.accountsEntries.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`px-3 py-1.5 rounded-md border font-medium ${
                subTab === id
                  ? 'bg-[#EDF4F0] text-[#1F4E38] border-[#C5DDD0]'
                  : 'bg-white text-[#5F6670] border-[#E4E4E7] hover:bg-zinc-50'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Explicit Honesty Notice */}
      <div className="flex items-start gap-2.5 p-3 bg-zinc-50 border border-[#E4E4E7] rounded-lg text-xs text-[#5F6670]">
        <Info className="w-4 h-4 shrink-0 mt-0.5 text-zinc-500" />
        <p>
          <strong>Integration Transparency:</strong> WhatsApp, MyOperator, Easy Hotel Software, and Accounts
          are running via <strong>local simulators or structured CSV imports</strong>. Live vendor APIs remain
          inactive until official credentials and documentation are configured.
        </p>
      </div>

      {statusMsg && (
        <div
          className={`p-3 rounded-md border text-xs ${
            statusMsg.type === 'ok'
              ? 'bg-[#EDF4F0] border-[#C5DDD0] text-[#1F4E38]'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {statusMsg.text}
        </div>
      )}

      {subTab === 'CENTRE' && (
        <div className="space-y-6">
          {/* Adapter Status Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {state.integrations.map((int) => (
              <div key={int.provider} className="bg-white border border-[#E4E4E7] rounded-lg p-4 space-y-3 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Plug className="w-4 h-4 text-[#2D6A4F]" />
                    <div>
                      <h3 className="text-sm font-semibold text-[#1C1E21]">{int.displayName}</h3>
                      <p className="text-[11px] text-[#5F6670]">{int.configurationStatus}</p>
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 text-[10px] font-medium rounded border whitespace-nowrap ${
                      int.connectionStatus === 'CONNECTED'
                        ? 'bg-[#EDF4F0] text-[#1F4E38] border-[#C5DDD0]'
                        : 'bg-zinc-100 text-zinc-700 border-zinc-200'
                    }`}
                  >
                    {int.mode} · {int.connectionStatus}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-zinc-50 border border-[#E4E4E7] rounded p-2.5 text-[11px]">
                  <div>
                    <span className="text-[#5F6670] block">Imported</span>
                    <strong className="text-[#1C1E21]">{int.importedRecordCount}</strong>
                  </div>
                  <div>
                    <span className="text-[#5F6670] block">Errors</span>
                    <strong className={int.errorCount > 0 ? 'text-rose-700' : 'text-[#1C1E21]'}>
                      {int.errorCount}
                    </strong>
                  </div>
                  <div>
                    <span className="text-[#5F6670] block">Last Attempt</span>
                    <strong className="text-[#1C1E21]">{formatDateTime(int.lastAttemptedSync)}</strong>
                  </div>
                  <div>
                    <span className="text-[#5F6670] block">Last Sync</span>
                    <strong className="text-[#1C1E21]">{formatDateTime(int.lastSuccessfulSync)}</strong>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleTestConnection(int.provider)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 border border-[#E4E4E7] rounded bg-white hover:bg-zinc-50 font-medium"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Test Connection
                  </button>

                  {int.provider === 'WHATSAPP' ? (
                    <button
                      type="button"
                      onClick={() => onNavigateTab('whatsapp')}
                      className="text-[#2D6A4F] font-medium hover:underline"
                    >
                      Open WhatsApp Simulator →
                    </button>
                  ) : (
                    <div className="flex items-center gap-3">
                      <a
                        href={`/api/integrations/samples/${int.provider}`}
                        className="inline-flex items-center gap-1 text-[#5F6670] hover:text-[#1C1E21]"
                      >
                        <Download className="w-3 h-3" />
                        Sample CSV
                      </a>
                      <button
                        type="button"
                        onClick={() => handleLoadSampleCsv(int.provider as ImportProvider)}
                        className="text-[#2D6A4F] font-medium hover:underline"
                      >
                        Load into Importer →
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Reusable 9-Step CSV Import Workflow */}
          <section className="bg-white border border-[#E4E4E7] rounded-lg p-5 space-y-4 text-xs">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-[#E4E4E7] pb-3">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-[#2D6A4F]" />
                <div>
                  <h3 className="text-sm font-semibold text-[#1C1E21]">CSV Import Workflow</h3>
                  <p className="text-[11px] text-[#5F6670]">
                    Select source → Upload CSV → Preview &amp; Map Columns → Validate → Confirm Import (duplicate-safe).
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
              <div>
                <label className="block font-medium text-[#1C1E21] mb-1">1. Source Application</label>
                <select
                  aria-label="Select import source"
                  value={provider}
                  onChange={(e) => {
                    const p = e.target.value as ImportProvider;
                    setProvider(p);
                    setPreview(null);
                    setImportResult(null);
                  }}
                  className="w-full px-2.5 py-1.5 border border-[#E4E4E7] rounded-md bg-white"
                >
                  <option value="MYOPERATOR">MyOperator (Call Logs → RR01)</option>
                  <option value="EASY_HOTEL">Easy Hotel Software (Bookings)</option>
                  <option value="ACCOUNTS">Accounts &amp; Finance (CSV Placeholder)</option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-[#1C1E21] mb-1">2. Upload CSV File</label>
                <label className="flex items-center justify-center gap-1.5 px-3 py-1.5 border border-[#E4E4E7] rounded-md bg-zinc-50 hover:bg-zinc-100 cursor-pointer">
                  <Upload className="w-3.5 h-3.5 text-zinc-600" />
                  <span className="truncate">{csvText ? fileName : 'Choose .csv file'}</span>
                  <input type="file" accept=".csv,text/csv" className="hidden" onChange={handleUploadFile} />
                </label>
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => handleLoadSampleCsv(provider)}
                  className="flex-1 px-3 py-1.5 font-medium text-[#1F4E38] bg-[#EDF4F0] border border-[#C5DDD0] rounded-md hover:bg-[#E1EEE7]"
                >
                  Load Sample CSV
                </button>
                <a
                  href={`/api/integrations/samples/${provider}`}
                  className="inline-flex items-center gap-1 px-3 py-1.5 border border-[#E4E4E7] rounded-md bg-white hover:bg-zinc-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download
                </a>
              </div>
            </div>

            {/* Raw CSV paste option for quick testing */}
            <div>
              <label className="block font-medium text-[#1C1E21] mb-1">Or Paste CSV Content</label>
              <textarea
                rows={3}
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                placeholder="Paste CSV rows here and click Validate & Preview..."
                className="w-full px-3 py-2 font-mono text-[11px] border border-[#E4E4E7] rounded-md"
              />
              <div className="mt-2 flex justify-end">
                <button
                  type="button"
                  disabled={!csvText.trim() || busy}
                  onClick={() => handleRevalidateMapping(mapping)}
                  className="px-3 py-1.5 font-medium border border-[#E4E4E7] rounded-md bg-white hover:bg-zinc-50 disabled:opacity-40"
                >
                  3. Preview &amp; Validate Rows
                </button>
              </div>
            </div>

            {/* Column Mapping + Preview + Errors */}
            {preview && (
              <div className="space-y-4 border-t border-[#E4E4E7] pt-4">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {/* Column Mapping */}
                  <div className="border border-[#E4E4E7] rounded-md p-3 space-y-2">
                    <p className="font-semibold text-[#1C1E21]">4. Column Mapping</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {TARGET_FIELDS[provider].map((f) => (
                        <div key={f.key}>
                          <label className="block text-[11px] text-[#5F6670] mb-0.5">
                            {f.label} {f.required ? '*' : ''}
                          </label>
                          <select
                            value={mapping[f.key] || ''}
                            onChange={(e) =>
                              handleRevalidateMapping({ ...mapping, [f.key]: e.target.value })
                            }
                            className="w-full px-2 py-1 text-[11px] border border-[#E4E4E7] rounded bg-white"
                          >
                            <option value="">(Unmapped)</option>
                            {headers.map((h) => (
                              <option key={h} value={h}>
                                {h}
                              </option>
                            ))}
                          </select>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Validation Summary */}
                  <div className="border border-[#E4E4E7] rounded-md p-3 space-y-2">
                    <p className="font-semibold text-[#1C1E21]">5. Validation Summary</p>
                    <div className="flex flex-wrap gap-3">
                      <span className="px-2 py-1 rounded bg-zinc-100">Total: {preview.totalRows}</span>
                      <span className="px-2 py-1 rounded bg-[#EDF4F0] text-[#1F4E38]">
                        Valid: {preview.validCount}
                      </span>
                      <span
                        className={`px-2 py-1 rounded ${
                          preview.errors.length > 0
                            ? 'bg-rose-50 text-rose-800 border border-rose-200'
                            : 'bg-zinc-100 text-zinc-600'
                        }`}
                      >
                        Errors: {preview.errors.length}
                      </span>
                      <span className="px-2 py-1 rounded bg-amber-50 text-amber-800">
                        Warnings: {preview.warnings.length}
                      </span>
                    </div>

                    {preview.errors.length > 0 && (
                      <div className="max-h-28 overflow-y-auto bg-rose-50 border border-rose-200 rounded p-2 space-y-1 text-[11px] text-rose-800">
                        {preview.errors.map((err, i) => (
                          <p key={i}>
                            Row {err.rowNumber} ({err.field}): {err.message}
                          </p>
                        ))}
                      </div>
                    )}

                    {preview.warnings.length > 0 && (
                      <div className="max-h-24 overflow-y-auto bg-amber-50 border border-amber-200 rounded p-2 space-y-1 text-[11px] text-amber-900">
                        {preview.warnings.map((w, i) => (
                          <p key={i}>
                            Row {w.rowNumber}: {w.message}
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Preview Table */}
                {preview.previewRows.length > 0 && (
                  <div className="overflow-x-auto border border-[#E4E4E7] rounded-md">
                    <table className="w-full text-left border-collapse text-[11px]">
                      <thead>
                        <tr className="bg-zinc-50 border-b border-[#E4E4E7]">
                          {headers.map((h) => (
                            <th key={h} className="py-2 px-3 font-medium text-[#5F6670]">
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F0F0F2]">
                        {preview.previewRows.slice(0, 5).map((row, idx) => (
                          <tr key={idx}>
                            {headers.map((h) => (
                              <td key={h} className="py-1.5 px-3 text-[#1C1E21] whitespace-nowrap">
                                {row[h]}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-[#5F6670]">
                    Invalid rows are rejected &amp; logged (never silently discarded). Existing IDs are skipped as duplicates.
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleConfirmImport}
                    className="inline-flex items-center gap-1.5 px-4 py-2 font-medium text-white bg-[#2D6A4F] rounded-md hover:bg-[#23533D]"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    6. Confirm Import into SQLite
                  </button>
                </div>
              </div>
            )}

            {importResult && (
              <div className="p-3 rounded-md bg-[#EDF4F0] border border-[#C5DDD0] text-[#1F4E38] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <strong>Import {importResult.importId}:</strong> {importResult.importedCount} imported ·{' '}
                  {importResult.duplicateCount} duplicate(s) skipped · {importResult.rejectedCount} rejected.
                  {importResult.rr01GeneratedId && (
                    <span className="ml-2">
                      Updated RR01 checklist (
                      <button
                        type="button"
                        onClick={() => onNavigateTab('recurring')}
                        className="underline font-semibold"
                      >
                        Open RR01 →
                      </button>
                      )
                    </span>
                  )}
                </div>
                {importResult.rejectedCount > 0 && (
                  <a
                    href={`/api/integrations/imports/${importResult.importId}/errors.csv?userId=${encodeURIComponent(state.activeUserId)}`}
                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-[#C5DDD0] rounded text-[11px] font-medium"
                  >
                    <Download className="w-3 h-3" />
                    Download Error Report CSV
                  </a>
                )}
              </div>
            )}
          </section>

          {/* Import History */}
          <section className="bg-white border border-[#E4E4E7] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E4E4E7] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#1C1E21]">Import History</h3>
              <span className="text-[11px] text-[#5F6670]">{state.integrationImports.length} run(s)</span>
            </div>
            {state.integrationImports.length === 0 ? (
              <p className="p-4 text-xs text-[#5F6670]">No CSV imports executed yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#E4E4E7] bg-zinc-50/60 text-[11px] text-[#5F6670] uppercase">
                      <th className="py-2 px-4">Provider</th>
                      <th className="py-2 px-4">File</th>
                      <th className="py-2 px-4">Imported</th>
                      <th className="py-2 px-4">Duplicates</th>
                      <th className="py-2 px-4">Rejected</th>
                      <th className="py-2 px-4">Timestamp</th>
                      <th className="py-2 px-4 text-right">Error Report</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0F0F2]">
                    {state.integrationImports.map((imp) => (
                      <tr key={imp.id}>
                        <td className="py-2 px-4 font-medium">{imp.provider}</td>
                        <td className="py-2 px-4 text-[#5F6670]">{imp.fileName}</td>
                        <td className="py-2 px-4 text-[#2D6A4F] font-medium">{imp.importedCount}</td>
                        <td className="py-2 px-4">{imp.duplicateCount}</td>
                        <td className="py-2 px-4 text-rose-700">{imp.rejectedCount}</td>
                        <td className="py-2 px-4 text-[#5F6670]">{formatDateTime(imp.createdAt)}</td>
                        <td className="py-2 px-4 text-right">
                          {imp.rejectedCount > 0 ? (
                            <a
                              href={`/api/integrations/imports/${imp.id}/errors.csv?userId=${encodeURIComponent(state.activeUserId)}`}
                              className="inline-flex items-center gap-1 text-[11px] text-rose-700 hover:underline"
                            >
                              <Download className="w-3 h-3" />
                              Errors CSV
                            </a>
                          ) : (
                            <span className="text-[11px] text-[#5F6670]">None</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {subTab === 'MYOPERATOR' && (
        <section className="bg-white border border-[#E4E4E7] rounded-lg overflow-hidden">
          <div className="p-4 border-b border-[#E4E4E7] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <PhoneCall className="w-4 h-4 text-[#2D6A4F]" />
              <div>
                <h3 className="text-sm font-semibold text-[#1C1E21]">Imported MyOperator Call Logs</h3>
                <p className="text-[11px] text-[#5F6670]">
                  Missed after-hours calls automatically link to today&apos;s RR01 Reservations callback checklist.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('recurring')}
              className="px-3 py-1.5 text-xs font-medium text-[#1F4E38] bg-[#EDF4F0] border border-[#C5DDD0] rounded-md"
            >
              Open RR01 Checklist →
            </button>
          </div>

          {state.myOperatorCalls.length === 0 ? (
            <div className="p-6 text-center text-xs text-[#5F6670] space-y-2">
              <p>No MyOperator call logs imported yet.</p>
              <button
                type="button"
                onClick={() => {
                  setSubTab('CENTRE');
                  handleLoadSampleCsv('MYOPERATOR');
                }}
                className="px-3 py-1.5 font-medium text-white bg-[#2D6A4F] rounded-md"
              >
                Import Sample MyOperator CSV
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#E4E4E7] bg-zinc-50/60 text-[11px] text-[#5F6670] uppercase">
                    <th className="py-2.5 px-4">Call ID</th>
                    <th className="py-2.5 px-4">Caller</th>
                    <th className="py-2.5 px-4">Call Time (IST)</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4">After Hours</th>
                    <th className="py-2.5 px-4">Property Hint</th>
                    <th className="py-2.5 px-4">Callback</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0F0F2]">
                  {state.myOperatorCalls.map((c) => (
                    <tr key={c.id}>
                      <td className="py-2.5 px-4 font-mono text-[11px]">{c.external_call_id}</td>
                      <td className="py-2.5 px-4">{c.caller_number}</td>
                      <td className="py-2.5 px-4 text-[#5F6670]">{formatDateTime(c.call_time)}</td>
                      <td className="py-2.5 px-4">
                        <span
                          className={`px-2 py-0.5 text-[10px] font-medium rounded border ${
                            c.call_status === 'MISSED'
                              ? 'bg-rose-50 text-rose-800 border-rose-200'
                              : 'bg-[#EDF4F0] text-[#1F4E38] border-[#C5DDD0]'
                          }`}
                        >
                          {c.call_status}
                        </span>
                      </td>
                      <td className="py-2.5 px-4">
                        {c.is_after_hours ? (
                          <span className="text-amber-800 font-medium">Yes</span>
                        ) : (
                          <span className="text-[#5F6670]">Business hrs</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-[#5F6670]">{c.property_hint || '—'}</td>
                      <td className="py-2.5 px-4">
                        {c.linked_rr01_id ? (
                          <button
                            type="button"
                            onClick={async () => {
                              await api.toggleCallCallback(state.activeUserId, c.id);
                              await onRefresh();
                            }}
                            className={`px-2 py-0.5 text-[11px] rounded border ${
                              c.callback_completed
                                ? 'bg-[#EDF4F0] text-[#1F4E38] border-[#C5DDD0]'
                                : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}
                          >
                            {c.callback_completed ? 'Called Back ✓' : 'Mark Called Back'}
                          </button>
                        ) : (
                          <span className="text-[11px] text-[#5F6670]">Not required</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {subTab === 'EASY_HOTEL' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <MiniStat label="Imported Bookings (Dummy)" value={easyHotelStats.total} />
            <MiniStat label="Confirmed" value={easyHotelStats.confirmed} />
            <MiniStat label="Checked In" value={easyHotelStats.checkedIn} />
            <MiniStat label="Pending" value={easyHotelStats.pending} />
          </div>

          <section className="bg-white border border-[#E4E4E7] rounded-lg overflow-hidden">
            <div className="p-4 border-b border-[#E4E4E7] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-[#2D6A4F]" />
                <div>
                  <h3 className="text-sm font-semibold text-[#1C1E21]">
                    Easy Hotel Operational Booking Summary (Fictional CSV Data)
                  </h3>
                  <p className="text-[11px] text-[#5F6670]">
                    Normalized operational fields only — no guest payment or sensitive PII stored.
                  </p>
                </div>
              </div>
            </div>

            {state.easyHotelBookings.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#5F6670] space-y-2">
                <p>No Easy Hotel CSV bookings imported yet.</p>
                <button
                  type="button"
                  onClick={() => {
                    setSubTab('CENTRE');
                    handleLoadSampleCsv('EASY_HOTEL');
                  }}
                  className="px-3 py-1.5 font-medium text-white bg-[#2D6A4F] rounded-md"
                >
                  Import Sample Easy Hotel CSV
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#E4E4E7] bg-zinc-50/60 text-[11px] text-[#5F6670] uppercase">
                      <th className="py-2.5 px-4">Booking Ref</th>
                      <th className="py-2.5 px-4">Property</th>
                      <th className="py-2.5 px-4">Arrival</th>
                      <th className="py-2.5 px-4">Departure</th>
                      <th className="py-2.5 px-4">Status</th>
                      <th className="py-2.5 px-4">Room / Guests</th>
                      <th className="py-2.5 px-4">Channel</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0F0F2]">
                    {state.easyHotelBookings.map((b) => (
                      <tr key={b.id}>
                        <td className="py-2.5 px-4 font-mono text-[11px]">{b.booking_ref}</td>
                        <td className="py-2.5 px-4 font-medium">{b.property_name}</td>
                        <td className="py-2.5 px-4 text-[#5F6670]">{b.arrival_date}</td>
                        <td className="py-2.5 px-4 text-[#5F6670]">{b.departure_date}</td>
                        <td className="py-2.5 px-4">
                          <span className="px-2 py-0.5 text-[10px] font-medium rounded border bg-zinc-50 border-zinc-200">
                            {b.booking_status}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-[#5F6670]">
                          {b.room_category || 'Room'} ({b.guest_count})
                        </td>
                        <td className="py-2.5 px-4 text-[#5F6670]">{b.source_channel || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {subTab === 'ACCOUNTS' && (
        <section className="bg-white border border-[#E4E4E7] rounded-lg overflow-hidden">
          <div className="p-4 border-b border-[#E4E4E7] flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div className="text-xs">
              <h3 className="text-sm font-semibold text-[#1C1E21]">
                Accounts &amp; Finance Tool (Structured CSV Placeholder Only)
              </h3>
              <p className="text-[#5F6670] mt-0.5">
                MORII Operations never automates payments, changes payment destinations, or approves financial
                transactions.
              </p>
            </div>
          </div>

          {state.accountsEntries.length === 0 ? (
            <div className="p-6 text-center text-xs text-[#5F6670] space-y-2">
              <p>No accounting CSV entries imported yet.</p>
              <button
                type="button"
                onClick={() => {
                  setSubTab('CENTRE');
                  handleLoadSampleCsv('ACCOUNTS');
                }}
                className="px-3 py-1.5 font-medium text-white bg-[#2D6A4F] rounded-md"
              >
                Import Sample Accounts CSV
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#E4E4E7] bg-zinc-50/60 text-[11px] text-[#5F6670] uppercase">
                    <th className="py-2.5 px-4">Voucher Ref</th>
                    <th className="py-2.5 px-4">Date</th>
                    <th className="py-2.5 px-4">Property</th>
                    <th className="py-2.5 px-4">Category</th>
                    <th className="py-2.5 px-4 text-right">Amount (INR)</th>
                    <th className="py-2.5 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0F0F2]">
                  {state.accountsEntries.map((a) => (
                    <tr key={a.id}>
                      <td className="py-2.5 px-4 font-mono text-[11px]">{a.voucher_ref}</td>
                      <td className="py-2.5 px-4 text-[#5F6670]">{a.entry_date}</td>
                      <td className="py-2.5 px-4">{a.property_name}</td>
                      <td className="py-2.5 px-4">{a.category}</td>
                      <td className="py-2.5 px-4 text-right font-medium">₹{a.amount_inr.toLocaleString('en-IN')}</td>
                      <td className="py-2.5 px-4 text-[#5F6670]">{a.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: number }) {
  return (
    <div className="bg-white border border-[#E4E4E7] rounded-lg p-3">
      <p className="text-[11px] text-[#5F6670]">{label}</p>
      <p className="text-lg font-semibold text-[#1C1E21] mt-1">{value}</p>
    </div>
  );
}
