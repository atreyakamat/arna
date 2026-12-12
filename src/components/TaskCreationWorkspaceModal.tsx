import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  FileEdit,
  Loader2,
  Mic,
  Sparkles,
  Square,
  Type,
  Upload,
} from 'lucide-react';
import { AppState, TaskPriority } from '../types/database';
import { api } from '../lib/apiClient';
import { formatDateTime, toLocalDateTimeInputValue } from '../lib/storage';
import { AiStatusPanel } from './AiStatusPanel';
import { Modal } from './ui';

type CreationMode = 'MANUAL' | 'TEXT_INSTRUCTION' | 'VOICE_INSTRUCTION';
type ExtractionPayload = Awaited<ReturnType<typeof api.extractTask>>['extraction'];

interface TaskCreationWorkspaceModalProps {
  open: boolean;
  initialMode?: CreationMode;
  state: AppState;
  onClose: () => void;
  onCreated: (taskId: string) => Promise<void>;
}

const SAMPLE_INSTRUCTIONS = [
  'Bhavika, inspect all rooms at Edgewater Bungalows tomorrow before 11 AM and upload photographs of maintenance issues.',
  'Assign Neha to call all missed after-hours enquiries by 10 AM tomorrow.',
  'Bhavika should inspect the Edgewater property today.',
  'Ask Alicia to prepare the Instagram campaign by Friday.',
];

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  start: () => void;
  stop: () => void;
}

export function TaskCreationWorkspaceModal({
  open,
  initialMode = 'MANUAL',
  state,
  onClose,
  onCreated,
}: TaskCreationWorkspaceModalProps) {
  const [mode, setMode] = useState<CreationMode>(initialMode);
  const [busy, setBusy] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Manual / Shared Draft Fields
  const [draftTitle, setDraftTitle] = useState('');
  const [draftDesc, setDraftDesc] = useState('');
  const [draftAssigneeId, setDraftAssigneeId] = useState(state.employees[2]?.id || state.employees[0]?.id || '');
  const [draftDeptId, setDraftDeptId] = useState(state.employees[2]?.departmentId || state.departments[0]?.id || '');
  const [draftPropId, setDraftPropId] = useState(state.properties[0]?.id || '');
  const [draftPriority, setDraftPriority] = useState<TaskPriority>('MEDIUM');
  const [draftDueLocal, setDraftDueLocal] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(17, 0, 0, 0);
    return toLocalDateTimeInputValue(d.toISOString());
  });
  const [draftEvidenceReq, setDraftEvidenceReq] = useState('Completion note');
  const [draftEvidenceType, setDraftEvidenceType] = useState<'photo' | 'video' | 'document' | 'note' | 'none'>('note');
  const [draftEvidenceMandatory, setDraftEvidenceMandatory] = useState(false);
  const [draftReviewerId, setDraftReviewerId] = useState<string>('');
  const [draftDependencies, setDraftDependencies] = useState('');
  const [draftAdditionalInstr, setDraftAdditionalInstr] = useState('');

  // Text & Voice instruction state
  const [textInstruction, setTextInstruction] = useState('');
  const [extraction, setExtraction] = useState<ExtractionPayload | null>(null);

  // Voice recording & Whisper STT state
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [audioFileName, setAudioFileName] = useState('recording.webm');
  const [rawTranscript, setRawTranscript] = useState('');
  const [transcript, setTranscript] = useState('');
  const [sttInfo, setSttInfo] = useState<{
    provider: string;
    model: string;
    language: string | null;
    fallbackUsed: boolean;
    message: string;
  } | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const speechRecRef = useRef<BrowserSpeechRecognition | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);

  const supervisors = useMemo(
    () => state.employees.filter((e) => e.privilege === 'MANAGEMENT' || e.privilege === 'SUPERVISOR'),
    [state.employees]
  );

  useEffect(() => {
    if (!open) {
      cleanupAudio();
      return;
    }
    setMode(initialMode);
    setError(null);
  }, [open, initialMode]);

  useEffect(() => {
    return () => cleanupAudio();
  }, []);

  const cleanupAudio = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    try {
      speechRecRef.current?.stop();
    } catch {
      // ignore
    }
    try {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
    } catch {
      // ignore
    }
    mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    mediaStreamRef.current = null;
  };

  if (!open) return null;

  const populateDraftFromExtraction = (ext: ExtractionPayload) => {
    setExtraction(ext);
    setDraftTitle(ext.draft.title || '');
    setDraftDesc(ext.draft.description || '');
    setDraftAssigneeId(ext.draft.assigneeId || '');
    setDraftDeptId(ext.draft.departmentId || '');
    setDraftPropId(ext.draft.propertyId || '');
    setDraftPriority(ext.draft.priority || 'MEDIUM');
    setDraftDueLocal(ext.draft.dueAt ? toLocalDateTimeInputValue(ext.draft.dueAt) : '');
    setDraftEvidenceReq(ext.draft.evidenceRequired || 'None');
    setDraftEvidenceType(ext.draft.evidenceType || 'note');
    setDraftEvidenceMandatory(Boolean(ext.draft.isEvidenceMandatory));
    setDraftReviewerId(ext.draft.reviewerId || '');
    setDraftDependencies(ext.draft.dependencies || '');
    setDraftAdditionalInstr(ext.draft.additionalInstructions || '');
  };

  const handleExtractFromText = async (
    instructionText: string,
    inputMode: 'TEXT_INSTRUCTION' | 'VOICE_INSTRUCTION'
  ) => {
    setError(null);
    if (!instructionText.trim() || instructionText.trim().length < 4) {
      setError('Please enter or transcribe a task instruction before extracting.');
      return;
    }
    setExtracting(true);
    setBusy(true);
    try {
      const res = await api.extractTask(state.activeUserId, {
        text: instructionText.trim(),
        inputMode,
        rawTranscript: inputMode === 'VOICE_INSTRUCTION' ? rawTranscript || instructionText.trim() : undefined,
        audioDurationSec: inputMode === 'VOICE_INSTRUCTION' ? recordSeconds : undefined,
        sttProvider: inputMode === 'VOICE_INSTRUCTION' ? sttInfo?.provider : undefined,
        sttModel: inputMode === 'VOICE_INSTRUCTION' ? sttInfo?.model : undefined,
        detectedLanguage: inputMode === 'VOICE_INSTRUCTION' ? sttInfo?.language : undefined,
      });
      populateDraftFromExtraction(res.extraction);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to extract task fields.');
    } finally {
      setExtracting(false);
      setBusy(false);
    }
  };

  const sendAudioToStt = async (blob: Blob | undefined, name: string, durationSec: number, browserText: string) => {
    setTranscribing(true);
    setError(null);
    try {
      const res = await api.transcribeAudio(state.activeUserId, {
        audioBlob: blob,
        fileName: name,
        browserTranscript: browserText,
        durationSec,
      });
      if (res.transcript) {
        setRawTranscript((prev) => prev || res.transcript);
        setTranscript(res.transcript);
      }
      setSttInfo({
        provider: res.provider,
        model: res.model,
        language: res.detectedLanguage,
        fallbackUsed: res.fallbackUsed,
        message: res.message,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Audio transcription failed.');
    } finally {
      setTranscribing(false);
    }
  };

  const handleStartRecording = async () => {
    setError(null);
    setSttInfo(null);
    setExtraction(null);
    setRecordSeconds(0);
    setAudioBlob(null);
    chunksRef.current = [];
    if (audioUrl) {
      URL.revokeObjectURL(audioUrl);
      setAudioUrl(null);
    }

    // Optional Browser SpeechRecognition (fallback aid only)
    const w = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRecognition;
      webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
    };
    const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (SpeechRec) {
      try {
        const sr = new SpeechRec();
        sr.continuous = true;
        sr.interimResults = true;
        sr.lang = 'en-IN';
        sr.onresult = (ev) => {
          let combined = '';
          for (let i = 0; i < ev.results.length; i++) {
            combined += ev.results[i][0].transcript + ' ';
          }
          const clean = combined.trim();
          setRawTranscript(clean);
          setTranscript(clean);
        };
        sr.onerror = () => {
          // handled silently; local Whisper / manual fallback will handle transcription
        };
        sr.start();
        speechRecRef.current = sr;
      } catch {
        // ignore
      }
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setIsRecording(true);
      timerRef.current = window.setInterval(() => setRecordSeconds((s) => s + 1), 1000);
      setSttInfo({
        provider: 'manual-fallback',
        model: 'none',
        language: null,
        fallbackUsed: true,
        message: 'Microphone hardware not detected — timer running in fallback mode; upload audio or enter transcript below.',
      });
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      const recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        const url = URL.createObjectURL(blob);
        setAudioUrl(url);
        setAudioBlob(blob);
        setAudioFileName('recording.webm');
        stream.getTracks().forEach((t) => t.stop());
      };
      recorder.start();
      mediaRecorderRef.current = recorder;
      setIsRecording(true);
      timerRef.current = window.setInterval(() => setRecordSeconds((s) => s + 1), 1000);
    } catch {
      setIsRecording(true);
      timerRef.current = window.setInterval(() => setRecordSeconds((s) => s + 1), 1000);
      setSttInfo({
        provider: 'manual-fallback',
        model: 'none',
        language: null,
        fallbackUsed: true,
        message: 'Microphone permission denied or unavailable — stop recording and upload audio or type transcript below.',
      });
    }
  };

  const handleStopRecording = async () => {
    setIsRecording(false);
    const capturedDuration = Math.max(1, recordSeconds);
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    try {
      speechRecRef.current?.stop();
    } catch {
      // ignore
    }
    try {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
    } catch {
      // ignore
    }

    // Small tick so MediaRecorder onstop populates audioBlob if available
    setTimeout(() => {
      void sendAudioToStt(audioBlob || undefined, audioFileName, capturedDuration, transcript);
    }, 150);
  };

  const handleUploadAudioFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    setAudioUrl(URL.createObjectURL(file));
    setAudioBlob(file);
    setAudioFileName(file.name);
    setRecordSeconds(5);
    await sendAudioToStt(file, file.name, 5, transcript);
  };

  const handleAssigneeSelect = (empId: string) => {
    setDraftAssigneeId(empId);
    const emp = state.employees.find((e) => e.id === empId);
    if (emp?.departmentId) setDraftDeptId(emp.departmentId);
  };

  const handleConfirmSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!draftTitle.trim() || draftTitle.trim().length < 4) {
      setError('Task title is required (minimum 4 characters).');
      return;
    }
    if (!draftAssigneeId) {
      setError('Please select an assigned employee.');
      return;
    }
    if (!draftPropId) {
      setError('Please select an existing MORII property or Office-Wide.');
      return;
    }
    if (!draftDueLocal) {
      setError('Please specify a valid deadline date and time.');
      return;
    }

    setBusy(true);
    try {
      const dueIso = new Date(draftDueLocal).toISOString();
      if (mode === 'MANUAL') {
        const res = await api.createTask(state.activeUserId, {
          title: draftTitle.trim(),
          description: draftDesc.trim() || 'No additional description provided.',
          assigneeId: draftAssigneeId,
          departmentId: draftDeptId || undefined,
          propertyId: draftPropId,
          priority: draftPriority,
          dueAt: dueIso,
          evidenceRequired: draftEvidenceReq.trim() || 'Completion note',
          isEvidenceMandatory: draftEvidenceMandatory,
          reviewerId: draftReviewerId || null,
          dependencies: draftDependencies.trim(),
          additionalInstructions: draftAdditionalInstr.trim(),
        });
        await onCreated(res.taskId);
      } else {
        const res = await api.confirmTaskDraft(state.activeUserId, {
          title: draftTitle.trim(),
          description: draftDesc.trim(),
          assigneeId: draftAssigneeId,
          departmentId: draftDeptId || undefined,
          propertyId: draftPropId,
          priority: draftPriority,
          dueAt: dueIso,
          evidenceRequired: draftEvidenceReq.trim() || 'None',
          evidenceType: draftEvidenceType,
          isEvidenceMandatory: draftEvidenceMandatory,
          reviewerId: draftReviewerId || null,
          dependencies: draftDependencies.trim(),
          additionalInstructions: draftAdditionalInstr.trim(),
          inputMode: mode,
          originalText: mode === 'VOICE_INSTRUCTION' ? transcript.trim() : textInstruction.trim(),
          rawTranscript: mode === 'VOICE_INSTRUCTION' ? rawTranscript || transcript.trim() : undefined,
          audioDurationSec: mode === 'VOICE_INSTRUCTION' ? recordSeconds : undefined,
          originalDeadlineExpression: extraction?.metadata.originalDeadlineExpression || null,
          clarificationQuestions: extraction?.validation.clarificationQuestions || [],
          extractedJson: extraction?.draft || {},
          aiProvider: extraction?.metadata.aiProvider || 'deterministic-rules-fallback',
          aiModel: extraction?.metadata.aiModel || 'local-rules-v1',
          fallbackUsed: extraction?.metadata.fallbackUsed ?? false,
          fallbackReason: extraction?.metadata.fallbackReason || null,
          inferenceDurationMs: extraction?.metadata.inferenceDurationMs ?? null,
          sttProvider: extraction?.metadata.sttProvider || sttInfo?.provider || null,
          sttModel: extraction?.metadata.sttModel || sttInfo?.model || null,
          detectedLanguage: extraction?.metadata.detectedLanguage || sttInfo?.language || null,
        });
        await onCreated(res.taskId);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save task.');
    } finally {
      setBusy(false);
    }
  };

  const showDraftForm = mode === 'MANUAL' || Boolean(extraction);

  const missingAssignee = extraction && !draftAssigneeId;
  const ambiguousAssignee =
    (extraction?.resolutions.assignee.status === 'AMBIGUOUS' ||
      extraction?.resolutions.assignee.status === 'UNKNOWN') &&
    !draftAssigneeId;
  const missingProperty = extraction && !draftPropId;
  const unknownProperty = extraction?.resolutions.property.status === 'UNKNOWN' && !draftPropId;
  const missingDeadline = extraction && !draftDueLocal;

  const formatTimer = (sec: number) =>
    `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Create Task"
      subtitle="Primary MORII task workspace: Manual Entry, Natural-Language Text, or Offline Voice-to-Task."
      maxWidth="max-w-3xl"
    >
      <div className="space-y-4 text-xs">
        <AiStatusPanel userId={state.activeUserId} compact />

        {/* 3 Mode Selector Tabs */}
        <div className="grid grid-cols-3 gap-2 p-1 bg-zinc-100 rounded-lg border border-[#E4E4E7]">
          <button
            type="button"
            onClick={() => {
              setMode('MANUAL');
              setExtraction(null);
              setError(null);
            }}
            className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-md font-medium transition-colors ${
              mode === 'MANUAL'
                ? 'bg-white text-[#1C1E21] shadow-xs border border-[#E4E4E7]'
                : 'text-[#5F6670] hover:text-[#1C1E21]'
            }`}
          >
            <FileEdit className="w-3.5 h-3.5" />
            <span>Manual Entry</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setMode('TEXT_INSTRUCTION');
              setExtraction(null);
              setError(null);
            }}
            className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-md font-medium transition-colors ${
              mode === 'TEXT_INSTRUCTION'
                ? 'bg-white text-[#1C1E21] shadow-xs border border-[#E4E4E7]'
                : 'text-[#5F6670] hover:text-[#1C1E21]'
            }`}
          >
            <Type className="w-3.5 h-3.5" />
            <span>Type Instruction</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setMode('VOICE_INSTRUCTION');
              setExtraction(null);
              setError(null);
            }}
            className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-md font-medium transition-colors ${
              mode === 'VOICE_INSTRUCTION'
                ? 'bg-white text-[#1C1E21] shadow-xs border border-[#E4E4E7]'
                : 'text-[#5F6670] hover:text-[#1C1E21]'
            }`}
          >
            <Mic className="w-3.5 h-3.5" />
            <span>Speak Instruction</span>
          </button>
        </div>

        {error && (
          <div className="p-2.5 text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-md">
            {error}
          </div>
        )}

        {/* Mode 2: Type Instruction */}
        {mode === 'TEXT_INSTRUCTION' && (
          <div className="p-3.5 bg-zinc-50 border border-[#E4E4E7] rounded-lg space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="font-semibold text-[#1C1E21]">Natural-Language Task Instruction</label>
              <span className="text-[10px] px-2 py-0.5 rounded bg-white border border-[#E4E4E7] text-[#5F6670]">
                Draft only — requires confirmation before save
              </span>
            </div>

            <textarea
              rows={3}
              value={textInstruction}
              onChange={(e) => setTextInstruction(e.target.value)}
              placeholder='e.g., "Bhavika, inspect all rooms at Edgewater Bungalows tomorrow before 11 AM and upload photographs of maintenance issues."'
              className="w-full px-3 py-2 bg-white border border-[#E4E4E7] rounded-md"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {SAMPLE_INSTRUCTIONS.map((sample, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setTextInstruction(sample)}
                    className="px-2 py-1 text-[11px] bg-white border border-[#E4E4E7] rounded hover:bg-zinc-100 text-[#5F6670]"
                  >
                    Example {idx + 1}
                  </button>
                ))}
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleExtractFromText(textInstruction, 'TEXT_INSTRUCTION')}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 font-medium text-white bg-[#2D6A4F] rounded-md hover:bg-[#23533D]"
              >
                {extracting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Extracting...
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    Extract Draft
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {/* Mode 3: Speak Instruction */}
        {mode === 'VOICE_INSTRUCTION' && (
          <div className="p-3.5 bg-zinc-50 border border-[#E4E4E7] rounded-lg space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-[#1C1E21]">Offline Voice-to-Task (faster-whisper + Fallback)</span>
              <span className="text-[11px] font-mono text-[#5F6670]">
                {isRecording ? `Recording · ${formatTimer(recordSeconds)}` : `Duration: ${formatTimer(recordSeconds)}`}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!isRecording ? (
                <button
                  type="button"
                  onClick={handleStartRecording}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 font-medium text-white bg-[#2D6A4F] rounded-md hover:bg-[#23533D]"
                >
                  <Mic className="w-3.5 h-3.5" />
                  Start Recording
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleStopRecording}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 font-medium text-white bg-rose-700 rounded-md hover:bg-rose-800"
                >
                  <Square className="w-3.5 h-3.5" />
                  Stop Recording
                </button>
              )}

              <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] bg-white border border-[#E4E4E7] rounded-md hover:bg-zinc-100 cursor-pointer">
                <Upload className="w-3.5 h-3.5 text-zinc-600" />
                Upload Audio (.wav/.webm/.mp3)
                <input type="file" accept="audio/*,.webm,.wav,.mp3,.m4a,.ogg" className="hidden" onChange={handleUploadAudioFile} />
              </label>

              {audioBlob && (
                <button
                  type="button"
                  disabled={transcribing}
                  onClick={() => sendAudioToStt(audioBlob, audioFileName, Math.max(1, recordSeconds), transcript)}
                  className="px-2.5 py-1.5 text-[11px] font-medium text-[#1F4E38] bg-[#EDF4F0] border border-[#C5DDD0] rounded-md"
                >
                  Re-Transcribe with Whisper
                </button>
              )}
            </div>

            {audioUrl && (
              <div className="p-2 bg-white border border-[#E4E4E7] rounded-md">
                <p className="text-[11px] text-[#5F6670] mb-1">Playback recorded/uploaded audio ({audioFileName}):</p>
                <audio controls src={audioUrl} className="w-full h-8" />
              </div>
            )}

            {transcribing && (
              <div className="flex items-center gap-2 p-2 bg-white border border-[#E4E4E7] rounded text-[11px] text-[#1C1E21]">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2D6A4F]" />
                Transcribing audio via local speech-to-text service...
              </div>
            )}

            {sttInfo && (
              <div
                className={`p-2 rounded border text-[11px] ${
                  sttInfo.fallbackUsed
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : 'bg-[#EDF4F0] border-[#C5DDD0] text-[#1F4E38]'
                }`}
              >
                <strong>
                  Source: {sttInfo.provider} ({sttInfo.model})
                  {sttInfo.language ? ` · Language: ${sttInfo.language}` : ''}
                </strong>
                <p className="mt-0.5">{sttInfo.message}</p>
              </div>
            )}

            <div>
              <label className="block font-medium text-[#1C1E21] mb-1">
                Transcript (Editable before LLM extraction)
              </label>
              <textarea
                rows={3}
                value={transcript}
                onChange={(e) => setTranscript(e.target.value)}
                placeholder="Speak into your microphone, upload an audio file, or edit the transcript here..."
                className="w-full px-3 py-2 bg-white border border-[#E4E4E7] rounded-md"
              />
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                disabled={busy || transcribing}
                onClick={() => handleExtractFromText(transcript, 'VOICE_INSTRUCTION')}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 font-medium text-white bg-[#2D6A4F] rounded-md hover:bg-[#23533D]"
              >
                {extracting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Extracting...
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    Extract Draft from Transcript
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {/* Draft Review & Confirmation Screen */}
        {showDraftForm && (
          <form onSubmit={handleConfirmSave} className="space-y-3 border-t border-[#E4E4E7] pt-3">
            {extraction && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#1F4E38]">
                    Draft Review — Edit &amp; Confirm Before Creating Task
                  </span>
                  <span
                    className={`text-[10px] px-2 py-0.5 rounded border ${
                      extraction.metadata.fallbackUsed
                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                        : 'bg-[#EDF4F0] text-[#1F4E38] border-[#C5DDD0]'
                    }`}
                  >
                    {extraction.metadata.fallbackUsed
                      ? `Fallback: ${extraction.metadata.aiProvider}`
                      : `AI: ${extraction.metadata.aiProvider} (${extraction.metadata.aiModel})`}{' '}
                    · {extraction.metadata.inferenceDurationMs} ms
                  </span>
                </div>

                {extraction.metadata.fallbackUsed && extraction.metadata.fallbackReason && (
                  <div className="p-2 rounded bg-zinc-50 border border-[#E4E4E7] text-[11px] text-[#5F6670]">
                    <strong>Fallback Notice:</strong> {extraction.metadata.fallbackReason} Deterministic rule
                    parser generated this draft.
                  </div>
                )}

                {extraction.metadata.originalDeadlineExpression && (
                  <p className="text-[11px] text-[#5F6670]">
                    Original Deadline Expression:{' '}
                    <strong className="text-[#1C1E21]">
                      &ldquo;{extraction.metadata.originalDeadlineExpression}&rdquo;
                    </strong>
                  </p>
                )}

                {extraction.validation.warnings.length > 0 && (
                  <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-md space-y-1 text-amber-900">
                    <p className="font-semibold flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5" /> Clarification Needed Before Confirmation
                    </p>
                    {extraction.validation.warnings.map((w, idx) => (
                      <p key={idx} className="text-[11px]">
                        • {w}
                      </p>
                    ))}
                  </div>
                )}

                {ambiguousAssignee && extraction.resolutions.assignee.candidates.length > 0 && (
                  <div className="p-2.5 bg-amber-50/70 border border-amber-200 rounded-md space-y-1.5">
                    <p className="text-[11px] font-semibold text-amber-900">
                      Select an existing employee from directory:
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {extraction.resolutions.assignee.candidates.slice(0, 6).map((cand) => (
                        <button
                          key={cand.id}
                          type="button"
                          onClick={() => handleAssigneeSelect(cand.id)}
                          className="px-2.5 py-1 text-[11px] bg-white border border-amber-300 rounded hover:bg-amber-100 font-medium"
                        >
                          {cand.name} ({cand.subtitle})
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {missingDeadline && extraction.resolutions.deadline.suggestedDueAt && (
                  <div className="p-2 bg-amber-50/70 border border-amber-200 rounded flex items-center justify-between gap-2">
                    <span className="text-[11px] text-amber-900">
                      Time was unspecified ({extraction.resolutions.deadline.matchedLabel}). Suggested:{' '}
                      <strong>{formatDateTime(extraction.resolutions.deadline.suggestedDueAt)}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setDraftDueLocal(
                          toLocalDateTimeInputValue(extraction.resolutions.deadline.suggestedDueAt!)
                        )
                      }
                      className="px-2 py-1 text-[11px] bg-white border border-amber-300 rounded font-medium"
                    >
                      Use Suggested Time
                    </button>
                  </div>
                )}
              </div>
            )}

            <div>
              <label className="block font-medium text-[#1C1E21] mb-1">Task Title *</label>
              <input
                type="text"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                placeholder="Concise task title..."
                className="w-full px-3 py-1.5 border border-[#E4E4E7] rounded-md"
                required
              />
            </div>

            <div>
              <label className="block font-medium text-[#1C1E21] mb-1">Description</label>
              <textarea
                rows={2}
                value={draftDesc}
                onChange={(e) => setDraftDesc(e.target.value)}
                placeholder="Instructions or checklist..."
                className="w-full px-3 py-1.5 border border-[#E4E4E7] rounded-md"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-medium text-[#1C1E21] mb-1">
                  Assignee * {missingAssignee && <span className="text-rose-700">(Select)</span>}
                </label>
                <select
                  aria-label="Draft assignee"
                  value={draftAssigneeId}
                  onChange={(e) => handleAssigneeSelect(e.target.value)}
                  className={`w-full px-2.5 py-1.5 border rounded-md bg-white ${
                    missingAssignee ? 'border-amber-400 bg-amber-50/40' : 'border-[#E4E4E7]'
                  }`}
                  required
                >
                  <option value="">-- Choose Employee --</option>
                  {state.employees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.name} — {emp.role}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-medium text-[#1C1E21] mb-1">Department</label>
                <select
                  aria-label="Draft department"
                  value={draftDeptId}
                  onChange={(e) => setDraftDeptId(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-[#E4E4E7] rounded-md bg-white"
                >
                  {state.departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-medium text-[#1C1E21] mb-1">
                  Property * {(missingProperty || unknownProperty) && <span className="text-rose-700">(Confirm)</span>}
                </label>
                <select
                  aria-label="Draft property"
                  value={draftPropId}
                  onChange={(e) => setDraftPropId(e.target.value)}
                  className={`w-full px-2.5 py-1.5 border rounded-md bg-white ${
                    missingProperty || unknownProperty
                      ? 'border-amber-400 bg-amber-50/40'
                      : 'border-[#E4E4E7]'
                  }`}
                  required
                >
                  <option value="">-- Choose Property --</option>
                  {state.properties.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-medium text-[#1C1E21] mb-1">
                  Deadline (IST) * {missingDeadline && <span className="text-rose-700">(Required)</span>}
                </label>
                <input
                  aria-label="Draft deadline"
                  type="datetime-local"
                  value={draftDueLocal}
                  onChange={(e) => setDraftDueLocal(e.target.value)}
                  className={`w-full px-2.5 py-1.5 border rounded-md ${
                    missingDeadline ? 'border-amber-400 bg-amber-50/40' : 'border-[#E4E4E7]'
                  }`}
                  required
                />
              </div>

              <div>
                <label className="block font-medium text-[#1C1E21] mb-1">Priority</label>
                <select
                  value={draftPriority}
                  onChange={(e) => setDraftPriority(e.target.value as TaskPriority)}
                  className="w-full px-2.5 py-1.5 border border-[#E4E4E7] rounded-md bg-white"
                >
                  <option value="LOW">LOW</option>
                  <option value="MEDIUM">MEDIUM</option>
                  <option value="HIGH">HIGH</option>
                  <option value="URGENT">URGENT</option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-[#1C1E21] mb-1">Reviewer (Optional)</label>
                <select
                  value={draftReviewerId}
                  onChange={(e) => setDraftReviewerId(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-[#E4E4E7] rounded-md bg-white"
                >
                  <option value="">Unassigned</option>
                  {supervisors
                    .filter((s) => s.id !== draftAssigneeId)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.role})
                      </option>
                    ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <div>
                <label className="block font-medium text-[#1C1E21] mb-1">Evidence Requirement</label>
                <input
                  type="text"
                  value={draftEvidenceReq}
                  onChange={(e) => setDraftEvidenceReq(e.target.value)}
                  className="w-full px-3 py-1.5 border border-[#E4E4E7] rounded-md"
                />
              </div>
              <label className="flex items-center gap-2 pb-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draftEvidenceMandatory}
                  onChange={(e) => setDraftEvidenceMandatory(e.target.checked)}
                  className="accent-[#2D6A4F]"
                />
                <span>Evidence mandatory before submission</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-[#1C1E21] mb-1">Dependencies (Optional)</label>
                <input
                  type="text"
                  value={draftDependencies}
                  onChange={(e) => setDraftDependencies(e.target.value)}
                  placeholder="e.g., After guest check-out"
                  className="w-full px-3 py-1.5 border border-[#E4E4E7] rounded-md"
                />
              </div>
              <div>
                <label className="block font-medium text-[#1C1E21] mb-1">
                  Additional Instructions (Optional)
                </label>
                <input
                  type="text"
                  value={draftAdditionalInstr}
                  onChange={(e) => setDraftAdditionalInstr(e.target.value)}
                  placeholder="Any special notes..."
                  className="w-full px-3 py-1.5 border border-[#E4E4E7] rounded-md"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-[#E4E4E7]">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 border border-[#E4E4E7] rounded-md bg-white hover:bg-zinc-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 font-medium text-white bg-[#2D6A4F] rounded-md hover:bg-[#23533D]"
              >
                <Check className="w-3.5 h-3.5" />
                {mode === 'MANUAL' ? 'Create Task' : 'Confirm & Create Task'}
              </button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}
