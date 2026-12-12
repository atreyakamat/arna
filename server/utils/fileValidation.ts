import path from 'path';

export const ALLOWED_EVIDENCE_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.pdf',
  '.mp4',
  '.mov',
  '.webm',
  '.txt',
]);

export const ALLOWED_EVIDENCE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'text/plain',
]);

const EXTENSION_TO_MIME: Record<string, Set<string>> = {
  '.jpg': new Set(['image/jpeg']),
  '.jpeg': new Set(['image/jpeg']),
  '.png': new Set(['image/png']),
  '.webp': new Set(['image/webp']),
  '.pdf': new Set(['application/pdf']),
  '.mp4': new Set(['video/mp4']),
  '.mov': new Set(['video/quicktime']),
  '.webm': new Set(['video/webm']),
  '.txt': new Set(['text/plain']),
};

export function hasDangerousExecutableOrScriptSignature(buf: Buffer): string | null {
  if (buf.length >= 2 && buf[0] === 0x4d && buf[1] === 0x5a) {
    return 'Windows PE/MZ executable signature detected';
  }
  if (buf.length >= 4 && buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) {
    return 'ELF executable binary signature detected';
  }
  if (
    buf.length >= 4 &&
    ((buf[0] === 0xfe && buf[1] === 0xed && buf[2] === 0xfa && (buf[3] === 0xce || buf[3] === 0xcf)) ||
      ((buf[0] === 0xce || buf[0] === 0xcf) && buf[1] === 0xfa && buf[2] === 0xed && buf[3] === 0xfe) ||
      (buf[0] === 0xca && buf[1] === 0xfe && buf[2] === 0xba && buf[3] === 0xbe))
  ) {
    return 'Mach-O / Java binary signature detected';
  }
  if (buf.length >= 2 && buf[0] === 0x23 && buf[1] === 0x21) {
    return 'Executable shell script (#!) signature detected';
  }
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) {
    return 'ZIP/JAR/APK archive signature detected';
  }
  if (
    buf.length >= 4 &&
    buf[0] === 0xd0 &&
    buf[1] === 0xcf &&
    buf[2] === 0x11 &&
    buf[3] === 0xe0
  ) {
    return 'OLE/MSI binary container signature detected';
  }
  return null;
}

function matchesExpectedMagic(buf: Buffer, ext: string): boolean {
  if (ext === '.jpg' || ext === '.jpeg') {
    return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (ext === '.png') {
    return (
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (ext === '.webp') {
    return (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  if (ext === '.pdf') {
    return buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-';
  }
  if (ext === '.mp4' || ext === '.mov') {
    if (buf.length < 8) return false;
    const box = buf.subarray(4, 8).toString('ascii');
    if (ext === '.mp4') return box === 'ftyp';
    return box === 'ftyp' || box === 'moov' || box === 'mdat' || box === 'wide' || box === 'free';
  }
  if (ext === '.webm') {
    return buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
  }
  if (ext === '.txt') {
    // Must be valid UTF-8 without NUL bytes or active HTML/PHP/script tags
    if (buf.includes(0x00)) return false;
    try {
      const sample = buf.subarray(0, Math.min(buf.length, 65536));
      const decoded = new TextDecoder('utf-8', { fatal: true }).decode(sample).trimStart().toLowerCase();
      if (
        decoded.startsWith('<!doctype html') ||
        decoded.startsWith('<html') ||
        decoded.startsWith('<script') ||
        decoded.startsWith('<?php') ||
        decoded.startsWith('<svg')
      ) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export function validateEvidenceFileContent(params: {
  buffer: Buffer;
  originalName: string;
  declaredMime: string;
  maxBytes: number;
}): { ok: true } | { ok: false; message: string } {
  const { buffer, originalName, declaredMime, maxBytes } = params;
  const ext = path.extname(originalName || '').toLowerCase();
  const baseMime = (declaredMime || '').split(';')[0].trim().toLowerCase();

  if (!ALLOWED_EVIDENCE_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      message: `Unsupported evidence file extension (${originalName}). Allowed: JPG, PNG, WEBP, PDF, MP4, MOV, WEBM, TXT.`,
    };
  }

  const expectedMimes = EXTENSION_TO_MIME[ext];
  if (!ALLOWED_EVIDENCE_MIME_TYPES.has(baseMime) || !expectedMimes?.has(baseMime)) {
    return {
      ok: false,
      message: `Mismatched file extension (${ext}) and MIME type (${baseMime || 'unknown'}).`,
    };
  }

  if (buffer.length === 0) {
    return { ok: false, message: 'Uploaded evidence file cannot be empty (0 bytes).' };
  }
  if (buffer.length > maxBytes) {
    return { ok: false, message: `Evidence file exceeds maximum allowed size (${maxBytes} bytes).` };
  }

  const danger = hasDangerousExecutableOrScriptSignature(buffer);
  if (danger) {
    return {
      ok: false,
      message: `Rejected disallowed file content (${danger}). Executables and archives are prohibited.`,
    };
  }

  if (!matchesExpectedMagic(buffer, ext)) {
    return {
      ok: false,
      message: `File contents do not match declared ${ext.toUpperCase()} (${baseMime}) format.`,
    };
  }

  return { ok: true };
}
