import { describe, expect, it } from 'vitest'
import { unzipSync, strFromU8 } from 'fflate'
import type { MonthlyStatement, StatementPerson } from './types'
import { payPeriod, type PayPeriod, type StatementDay } from '@arna/business-logic'
import type { SalaryLine, SalaryMonth } from '@arna/validation'
import { buildSalaryXlsx, colName, COMPANY_TITLE, salaryFileName } from './xlsx'

const MONTH = '2026-12-01'
const dates = Array.from({ length: 31 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`)
const wd = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay() // 0 = Sunday
const day = (date: string, over: Partial<StatementDay> = {}): StatementDay => ({
  date, kind: wd(date) === 0 ? 'off' : 'working', leaveType: null, leavePaid: null, paidMinutes: wd(date) === 0 ? 0 : 480,
  workedMinutes: wd(date) === 0 ? 0 : 480, firstIn: wd(date) === 0 ? null : `${date}T04:00:00Z`, openSession: false, ...over,
})
const person = (over: Partial<StatementPerson>, tweak: (d: StatementDay) => StatementDay = (d) => d): StatementPerson => ({
  employeeId: over.fullName ?? 'x', fullName: 'X', employeeCode: null, jobTitle: 'Accounts', workplaceName: 'Office', started: '2026-01-01',
  employmentStatus: 'working', scheduleMode: 'fixed', isActive: true, lastAttended: '2026-12-21', days: dates.map((d) => tweak(day(d))), ...over,
})
const statement = (people: StatementPerson[]): MonthlyStatement => ({ month: MONTH, today: '2026-12-21', people })

const line = (over: Partial<SalaryLine>): SalaryLine => ({
  employeeId: over.fullName ?? 'x', fullName: 'X', employeeCode: 'E-001', basis: 'monthly', amountPaise: 3_100_000, dayBasis: 31, daysPresent: 26, absentDays: 0, paidLeaveDays: 0, unpaidLeaveDays: 0,
  unpaidDays: 0, halfDays: 0, lateDays: 0, workedMinutes: 12_480, overtimeMinutes: 0, openSessions: 0, missingRateDays: 0, rateChanges: 0, deductionPaise: 0, basePaise: 3_100_000,
  incentivePaise: 0, incentives: 0, penaltyPaise: 0, penalties: 0, pendingPenalties: 0, totalPaise: 3_100_000, ...over,
})
const salary = (lines: SalaryLine[] = [], over: Partial<SalaryMonth> = {}): SalaryMonth => ({ month: MONTH, status: 'draft', finalisedAt: null, finalisedByName: null, reopenedAt: null, reopenReason: null, lines, ...over } as SalaryMonth)
const buildStatementXlsx = (st: MonthlyStatement, period: PayPeriod) => buildSalaryXlsx(salary(), st, period)

const sheetOf = (bytes: Uint8Array, n = 2) => strFromU8(unzipSync(bytes)[`xl/worksheets/sheet${n}.xml`]!)
const cellText = (xml: string, ref: string) => {
  const m = new RegExp(`<c r="${ref}"[^>]*?(?:/>|>(.*?)</c>)`).exec(xml)
  return m ? (m[1] ?? '').replace(/<[^>]+>/g, '') : null
}

describe('colName', () => {
  it('turns numbers into spreadsheet letters', () => {
    expect([1, 26, 27, 52, 53, 46].map(colName)).toEqual(['A', 'Z', 'AA', 'AZ', 'BA', 'AT'])
  })
})

describe('the attendance behind it, on the second sheet', () => {
  const ann = person({ fullName: 'Ann Fernandes', workplaceName: 'Morii' }, (d) => (d.date === '2026-12-10' ? day(d.date, { workedMinutes: 200 }) : d.date === '2026-12-11' ? day(d.date, { firstIn: null, workedMinutes: 0 }) : d))
  const bob = person({ fullName: '=HYPERLINK("http://x")', jobTitle: 'Housekeeping - Parra', workplaceName: 'Morii' })
  const cy = person({ fullName: 'Cy <&> "Q"', workplaceName: null })
  const xml = sheetOf(buildStatementXlsx(statement([ann, bob, cy]), payPeriod('2026-12', 1)))

  it('is a zip with the parts Excel needs', () => {
    const files = Object.keys(unzipSync(buildStatementXlsx(statement([ann]), payPeriod('2026-12', 1))))
    expect(files.sort()).toEqual(['[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml'])
  })
  it('has the company and month titles in the first two rows', () => {
    expect(cellText(xml, 'A1')).toBe(COMPANY_TITLE)
    expect(cellText(xml, 'A2')).toBe('Attendance - December 2026')
    expect(xml).toContain('<mergeCell ref="A1:AO1"/>')
  })
  it('has the headers: dates 1 to 31, weekday letters (1 Dec 2026 is a Tuesday), and the totals headers', () => {
    expect(cellText(xml, 'A3')).toBe('Sr. No')
    expect(cellText(xml, 'B3')).toBe('Name of the Employee')
    expect(cellText(xml, 'D3')).toBe('1')
    expect(cellText(xml, 'AH3')).toBe('31')
    expect(cellText(xml, 'C4')).toBe('Days')
    expect(cellText(xml, 'D4')).toBe('T')
    expect(cellText(xml, 'AI3')).toBe('Present Days')
    expect(cellText(xml, 'AO3')).toBe('Working Days Considered')
  })
  it('groups people in blocks under the workplace name, numbering them 1, 2, 3', () => {
    expect(cellText(xml, 'A5')).toBe('Morii')
    expect(cellText(xml, 'A6')).toBe('1')
    expect(cellText(xml, 'B6')).toBe('Ann Fernandes')
    expect(cellText(xml, 'A7')).toBe('2')
    expect(cellText(xml, 'C7')).toBe('Housekeeping - Parra')
    expect(cellText(xml, 'A8')).toBe('No workplace')
    expect(cellText(xml, 'A9')).toBe('3')
  })
  it('writes the day codes: present, weekly off (Sundays), half day, absent, and blank days after today', () => {
    expect(cellText(xml, 'D6')).toBe('P') // Tue 1 Dec
    expect(cellText(xml, 'I6')).toBe('WO') // Sun 6 Dec
    expect(cellText(xml, 'M6')).toBe('HD') // Thu 10 Dec: 200 of 480 minutes
    expect(cellText(xml, 'N6')).toBe('A') // Fri 11 Dec: no check-in
    expect(cellText(xml, 'X6')).toBe('P') // Mon 21 Dec (today)
    expect(cellText(xml, 'Y6')).toBe('') // Tue 22 Dec: not come yet
  })
  it('adds up each person: 21 working days make 17 present plus a half day', () => {
    // 1..21 Dec: 18 non-Sundays... Sundays are 6, 13, 20 -> 3 offs; 18 working days; one absent, one half day
    expect(cellText(xml, 'AI6')).toBe('16.5') // 18 - 1 absent - 1 half day + 0.5
    expect(cellText(xml, 'AJ6')).toBe('3')
    expect(cellText(xml, 'AK6')).toBe('1.5') // absent 1 + half 0.5
    expect(cellText(xml, 'AN6')).toBe('31')
    expect(cellText(xml, 'AO6')).toBe('19.5')
  })
  it('keeps names that look like formulas, markup or quotes as plain text', () => {
    expect(xml).toContain('t="inlineStr"')
    expect(xml).not.toMatch(/<f>/) // no formula anywhere on this sheet
    expect(cellText(xml, 'B7')).toBe('=HYPERLINK(&quot;http://x&quot;)')
    expect(cellText(xml, 'B9')).toBe('Cy &lt;&amp;&gt; &quot;Q&quot;')
  })
  it('colours the codes and freezes the headers', () => {
    expect(xml).toContain('state="frozen"')
    expect(xml).toContain('orientation="landscape"')
    const styles = strFromU8(unzipSync(buildStatementXlsx(statement([ann]), payPeriod('2026-12', 1)))['xl/styles.xml']!)
    for (const rgb of ['FFFF9999', 'FFFFEB9C', 'FFBDD7EE', 'FFC6E0B4']) expect(styles).toContain(rgb)
  })
  it('strips characters XML cannot hold', () => {
    const x = sheetOf(buildStatementXlsx(statement([person({ fullName: 'Bad\u0000Name\u0007' })]), payPeriod('2026-12', 1)))
    expect(cellText(x, 'B6')).toBe('BadName')
  })
  it('works for an empty month and for 28-day months', () => {
    expect(() => buildStatementXlsx(statement([]), payPeriod('2026-12', 1))).not.toThrow()
    const feb: MonthlyStatement = { month: '2026-02-01', today: '2026-03-05', people: [] }
    expect(sheetOf(buildStatementXlsx(feb, payPeriod('2026-02', 1)))).toContain('<mergeCell ref="A1:AL1"/>')
  })
})

describe('the salary sheet, first in the file', () => {
  const ann = line({ fullName: 'Ann', absentDays: 1, unpaidDays: 1, halfDays: 1, deductionPaise: 150_000, basePaise: 2_950_000, incentivePaise: 50_000, penaltyPaise: 20_000, totalPaise: 2_980_000 })
  const bob = line({ fullName: '=1+1', basis: null, amountPaise: null, basePaise: 0, totalPaise: 0, pendingPenalties: 2, openSessions: 1 })
  const bytes = buildSalaryXlsx(salary([ann, bob]), statement([]), payPeriod('2026-12', 1))
  const xml = sheetOf(bytes, 1)

  it('opens on the salaries, with the attendance on the next sheet', () => {
    expect(strFromU8(unzipSync(bytes)['xl/workbook.xml']!)).toMatch(/name="Salary" sheetId="1".*name="Attendance" sheetId="2"/)
    expect(cellText(xml, 'A2')).toBe('Salary Sheet - December 2026 (draft, not final)')
  })
  it('has one row per person: present, paid leave, unpaid and why, incentives, penalties, total', () => {
    expect([cellText(xml, 'B4'), cellText(xml, 'D4'), cellText(xml, 'F4'), cellText(xml, 'H4'), cellText(xml, 'I4'), cellText(xml, 'J4'), cellText(xml, 'K4')])
      .toEqual(['Ann', '31000', '26', '0', '1', '1', '1 absent, 1 half day'])
    expect([cellText(xml, 'L4'), cellText(xml, 'M4'), cellText(xml, 'N4'), cellText(xml, 'O4')]).toEqual(['1500', '29500', '500', '200'])
  })
  it('the total is a formula that carries its answer, and so is the bottom line', () => {
    expect(xml).toContain('<f>M4+N4-O4</f><v>29800</v>')
    expect(xml).toContain('<f>SUM(P4:P5)</f><v>29800</v>')
  })
  it('writes no formula where the stored numbers do not add up, so the sheet never changes a total', () => {
    const odd = sheetOf(buildSalaryXlsx(salary([line({ totalPaise: 1 })]), statement([]), payPeriod('2026-12', 1)), 1)
    expect(odd).not.toContain('<f>M4+N4-O4</f>')
    expect(odd).toMatch(/<c r="P4"[^>]*><v>0.01<\/v>/)
  })
  it('says what to fix, and a name that looks like a formula stays text', () => {
    expect(cellText(xml, 'Q5')).toBe('No pay set (nothing to pay); 1 check-in never checked out (counted 0); 2 penalties not signed (not counted)')
    expect(cellText(xml, 'B5')).toBe('=1+1')
    expect(cellText(xml, 'E5')).toBe('No pay set')
  })
  it('is named for the month, and says draft until the month is finalised', () => {
    expect(salaryFileName(payPeriod('2026-12', 1), salary())).toBe('arna-salary-sheet-2026-12-draft.xlsx')
    expect(salaryFileName(payPeriod('2026-12', 1), salary([], { status: 'final' }))).toBe('arna-salary-sheet-2026-12.xlsx')
  })
  it('takes a period from the 15th to the 14th as it is', () => {
    const p = payPeriod('2026-12', 15)
    const b = buildSalaryXlsx(salary([ann]), { ...statement([]), people: [] }, p)
    expect(cellText(sheetOf(b, 1), 'A2')).toBe('Salary Sheet - 15 Dec 2026 to 14 Jan 2027 (draft, not final)')
    const att = sheetOf(b, 2)
    expect([cellText(att, 'D3'), cellText(att, 'T3'), cellText(att, 'U3'), cellText(att, 'AH3')]).toEqual(['15', '31', '1', '14'])
    expect(salaryFileName(p, salary())).toBe('arna-salary-sheet-2026-12-15-to-2027-01-14-draft.xlsx')
  })
  it('an empty month still opens', () => expect(sheetOf(buildSalaryXlsx(salary(), statement([]), payPeriod('2026-12', 1)), 1)).not.toContain('SUM('))
})
