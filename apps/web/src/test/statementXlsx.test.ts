import { describe, expect, it } from 'vitest'
import { unzipSync, strFromU8 } from 'fflate'
import type { MonthlyStatement, StatementPerson } from '@arna/services'
import type { StatementDay } from '@arna/business-logic'
import { buildStatementXlsx, colName, COMPANY_TITLE, statementFileName } from '../lib/statementXlsx'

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
const statement = (people: StatementPerson[]): MonthlyStatement => ({ month: MONTH, end: '2026-12-31', today: '2026-12-21', people })

const sheetOf = (bytes: Uint8Array) => strFromU8(unzipSync(bytes)['xl/worksheets/sheet1.xml']!)
const cellText = (xml: string, ref: string) => {
  const m = new RegExp(`<c r="${ref}"[^>]*?(?:/>|>(.*?)</c>)`).exec(xml)
  return m ? (m[1] ?? '').replace(/<[^>]+>/g, '') : null
}

describe('colName', () => {
  it('turns numbers into spreadsheet letters', () => {
    expect([1, 26, 27, 52, 53, 46].map(colName)).toEqual(['A', 'Z', 'AA', 'AZ', 'BA', 'AT'])
  })
})

describe('buildStatementXlsx', () => {
  const ann = person({ fullName: 'Ann Fernandes', workplaceName: 'Morii' }, (d) => (d.date === '2026-12-10' ? day(d.date, { workedMinutes: 200 }) : d.date === '2026-12-11' ? day(d.date, { firstIn: null, workedMinutes: 0 }) : d))
  const bob = person({ fullName: '=HYPERLINK("http://x")', jobTitle: 'Housekeeping - Parra', workplaceName: 'Morii' })
  const cy = person({ fullName: 'Cy <&> "Q"', workplaceName: null })
  const xml = sheetOf(buildStatementXlsx(statement([ann, bob, cy]), 'December 2026'))

  it('is a zip with the parts Excel needs', () => {
    const files = Object.keys(unzipSync(buildStatementXlsx(statement([ann]), 'December 2026')))
    expect(files.sort()).toEqual(['[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml'])
  })
  it('has the company and month titles in the first two rows', () => {
    expect(cellText(xml, 'A1')).toBe(COMPANY_TITLE)
    expect(cellText(xml, 'A2')).toBe('Employee Salary Statement - December 2026')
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
    expect(xml).not.toMatch(/<f>/)
    expect(cellText(xml, 'B7')).toBe('=HYPERLINK(&quot;http://x&quot;)')
    expect(cellText(xml, 'B9')).toBe('Cy &lt;&amp;&gt; &quot;Q&quot;')
  })
  it('colours the codes and freezes the headers', () => {
    expect(xml).toContain('state="frozen"')
    expect(xml).toContain('orientation="landscape"')
    const styles = strFromU8(unzipSync(buildStatementXlsx(statement([ann]), 'December 2026'))['xl/styles.xml']!)
    for (const rgb of ['FFFF9999', 'FFFFEB9C', 'FFBDD7EE', 'FFC6E0B4']) expect(styles).toContain(rgb)
  })
  it('strips characters XML cannot hold', () => {
    const x = sheetOf(buildStatementXlsx(statement([person({ fullName: 'Bad\u0000Name\u0007' })]), 'December 2026'))
    expect(cellText(x, 'B6')).toBe('BadName')
  })
  it('works for an empty month and for 28-day months', () => {
    expect(() => buildStatementXlsx(statement([]), 'December 2026')).not.toThrow()
    const feb: MonthlyStatement = { month: '2026-02-01', end: '2026-02-28', today: '2026-03-05', people: [] }
    expect(sheetOf(buildStatementXlsx(feb, 'February 2026'))).toContain('<mergeCell ref="A1:AL1"/>')
  })
  it('names the file for the month', () => expect(statementFileName('2026-12-01', '2026-12-31')).toBe('arna-salary-statement-2026-12.xlsx'))
  it('a period from the 15th has its days in order across the two months, and both dates in the file name', () => {
    const x = sheetOf(buildStatementXlsx({ month: '2026-12-15', end: '2027-01-14', today: '2027-01-20', people: [] }, '15 Dec 2026 to 14 Jan 2027'))
    const heads = [...x.slice(x.indexOf('<row r="3"'), x.indexOf('<row r="4"')).matchAll(/<v>(\d+)<\/v>/g)].map((m) => Number(m[1]))
    expect(heads).toEqual([15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14])
    expect(statementFileName('2026-12-15', '2027-01-14')).toBe('arna-salary-statement-2026-12-15-to-2027-01-14.xlsx')
  })
})
