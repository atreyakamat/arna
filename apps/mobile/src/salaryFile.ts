import type { PayPeriod } from '@arna/business-logic';
import type { SalaryMonth } from '@arna/validation';
import { ServiceError, type MonthlyStatement } from '@arna/services';

/**
 * Makes the month's salary sheet (the same Excel file the web makes) and saves it in a folder the person picks.
 * Returns the file's name, or null when they closed the folder picker.
 *
 * expo-file-system comes with the expo package, so it is in the installed app already, and it is not listed in
 * package.json on purpose: listing it would count as a native change and ask everyone for a new APK.
 */
export async function saveSalarySheet(salary: SalaryMonth, attendance: MonthlyStatement, period: PayPeriod): Promise<string | null> {
  const { buildSalaryXlsx, salaryFileName, XLSX_MIME } = await import('@arna/services/xlsx');
  const bytes = buildSalaryXlsx(salary, attendance, period);
  const name = salaryFileName(period, salary);
  const files = await import('expo-file-system').catch(() => null);
  if (!files?.Directory) throw new ServiceError('VALIDATION', 'This phone needs the newest Arna app to save files. The web dashboard has the same download.');
  let folder;
  try {
    folder = await files.Directory.pickDirectoryAsync();
  } catch (e) {
    if (/cancel/i.test(String(e))) return null;
    throw new ServiceError('VALIDATION', 'The folder could not be opened. Please try again and choose another one.');
  }
  try {
    const file = folder.createFile(name, XLSX_MIME);
    await file.write(bytes);
  } catch {
    throw new ServiceError('VALIDATION', 'The file could not be saved in that folder. Choose another one, for example Documents.');
  }
  return name;
}
