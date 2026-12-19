import { describe, expect, it } from 'vitest';
import { checkReportFile, dailyReportInputSchema, REPORT_MAX_BYTES, REPORT_MAX_FILES, reportFileExtension } from './domain';

describe('SOW 6.1 daily report input', () => {
  it('needs the work done; issues and remarks are optional and trimmed', () => {
    expect(dailyReportInputSchema.parse({ workDone: '  Cleaned the shop  ' })).toEqual({ workDone: 'Cleaned the shop', issues: null, remarks: null });
    expect(dailyReportInputSchema.parse({ workDone: 'x', issues: ' Fan broken ', remarks: '' }).issues).toBe('Fan broken');
  });
  it('refuses empty, blank and over-long text', () => {
    expect(() => dailyReportInputSchema.parse({ workDone: '' })).toThrow(/what you got done/i);
    expect(() => dailyReportInputSchema.parse({ workDone: '    ' })).toThrow();
    expect(() => dailyReportInputSchema.parse({})).toThrow();
    expect(() => dailyReportInputSchema.parse({ workDone: 'a'.repeat(2001) })).toThrow(/2000/);
    expect(() => dailyReportInputSchema.parse({ workDone: 'ok', issues: 'a'.repeat(1001) })).toThrow(/1000/);
    expect(() => dailyReportInputSchema.parse({ workDone: 'ok', remarks: 'a'.repeat(1001) })).toThrow(/1000/);
    expect(dailyReportInputSchema.parse({ workDone: 'a'.repeat(2000) }).workDone).toHaveLength(2000);
  });
});

describe('SOW 6.1 attachment rules: 5 files, 10 MB, JPG/JPEG/PNG/PDF', () => {
  it('the limits are the SOW numbers', () => {
    expect(REPORT_MAX_FILES).toBe(5);
    expect(REPORT_MAX_BYTES).toBe(10 * 1024 * 1024);
  });
  it('accepts JPG, JPEG, PNG and PDF up to exactly 10 MB', () => {
    for (const t of ['image/jpeg', 'image/jpg', 'image/png', 'application/pdf', 'IMAGE/PNG']) expect(checkReportFile({ size: 1000, contentType: t })).toBeNull();
    expect(checkReportFile({ size: REPORT_MAX_BYTES, contentType: 'application/pdf' })).toBeNull();
    expect(checkReportFile({ size: 1, contentType: 'image/png' })).toBeNull();
  });
  it('refuses empty, too big and unsupported files with a plain reason', () => {
    expect(checkReportFile({ size: REPORT_MAX_BYTES + 1, contentType: 'application/pdf' })).toMatch(/10 MB/);
    expect(checkReportFile({ size: 0, contentType: 'image/png' })).toMatch(/empty/i);
    expect(checkReportFile({ size: -5, contentType: 'image/png' })).toMatch(/empty/i);
    expect(checkReportFile({ size: 1.5, contentType: 'image/png' })).toMatch(/empty/i);
    for (const t of ['image/gif', 'image/webp', 'text/plain', 'application/zip', 'video/mp4', '', 'application/pdf; x=1']) {
      expect(checkReportFile({ size: 1000, contentType: t })).toMatch(/JPG, PNG or PDF/);
    }
  });
  it('maps types to the extension used in storage', () => {
    expect(reportFileExtension('image/jpeg')).toBe('jpg');
    expect(reportFileExtension('image/jpg')).toBe('jpg');
    expect(reportFileExtension('image/png')).toBe('png');
    expect(reportFileExtension('application/pdf')).toBe('pdf');
    expect(reportFileExtension('image/gif')).toBeNull();
  });
});
