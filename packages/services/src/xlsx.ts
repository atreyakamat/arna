// The month's salary as an Excel file. The first sheet is the money, one row per person. The second is the attendance
// behind it, laid out like the sheet Arna keeps by hand: company title, month title, one row per person, one column
// per day (P, WO, HD, A, CL, SL, L, H), then the totals.
// Written directly as an .xlsx (a zip of small XML files) with fflate, so neither app needs a spreadsheet library
// (the common ones pull in packages with open security advisories). Text is stored as inline strings, which Excel
// never evaluates as formulas, so a name that starts with "=" stays plain text.
// Not part of the package's index: each app loads '@arna/services/xlsx' only when someone asks for the file.
import { zipSync, strToU8 } from 'fflate'
import { datesBetween, payPeriodTitle, STATEMENT_RULES, statementDayCode, statementTotals, weekdayLetter, type StatementCode } from '@arna/business-logic'
import type { SalaryMonth } from '@arna/validation'
import { salaryTotals, salaryWarnings, unpaidWhy } from './salarySheet'
import type { MonthlyStatement, StatementPerson } from './types'

export const COMPANY_TITLE = 'ARNA LUXURY LIVING PRIVATE LIMITED'
export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

const FILLS = {
  none: null,
  title: 'FFBDD7EE', // blue
  subtitle: 'FFC6E0B4', // green
  header: 'FFEDEDED',
  group: 'FFD9D9D9',
  absent: 'FFFF9999', // red
  halfDay: 'FFFFEB9C', // yellow
  leave: 'FFFCE4D6', // light orange (CL, SL)
  unpaidLeave: 'FFF8CBAD', // light red
  holiday: 'FFE2EFDA', // light green
} as const
type FillName = keyof typeof FILLS

const CODE_FILL: Record<StatementCode, FillName> = {
  P: 'none', WO: 'none', '': 'none', HD: 'halfDay', A: 'absent', CL: 'leave', SL: 'leave', L: 'unpaidLeave', H: 'holiday',
}

interface Style { bold?: boolean; fill?: FillName; border?: boolean; align?: 'center' | 'left'; wrap?: boolean; money?: boolean }
/** f is a formula; v is then its answer, worked out here, so viewers that do not calculate still show it. */
type Cell = { v: string | number | null; f?: string; s?: Style }
interface Sheet { name: string; rows: Cell[][]; /** Rows whose first cell runs across the whole sheet. */ wide: number[]; widths: [from: number, to: number, width: number][]; lastCol: number; freeze: { col: number; row: number }; headerRow: number }

const esc = (t: string) =>
  // eslint-disable-next-line no-control-regex
  t.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Column number (1 = A) to letters. */
export const colName = (n: number): string => {
  let s = ''
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s
  return s
}

const TOTAL_HEADERS = ['Present Days', 'Weekly Offs', 'Absent Leaves', 'Leaves CL', 'Leaves SL', 'Total Days', 'Working Days Considered']
const FIRST_DAY_COL = 4

function attendanceSheet(statement: MonthlyStatement, name: string): Sheet {
  const dates = datesBetween(statement.month, statement.end)
  const days = dates.length
  const lastCol = FIRST_DAY_COL + days + TOTAL_HEADERS.length - 1
  const rows: Cell[][] = []
  const across: number[] = []
  const wide = (r: number) => across.push(r)

  rows.push([{ v: COMPANY_TITLE, s: { bold: true, fill: 'title', align: 'center' } }]); wide(1)
  rows.push([{ v: `Attendance - ${payPeriodTitle(statement.month, statement.end)}`, s: { bold: true, fill: 'subtitle', align: 'center' } }]); wide(2)
  const head: Style = { bold: true, fill: 'header', border: true, align: 'center', wrap: true }
  rows.push([
    { v: 'Sr. No', s: head }, { v: 'Name of the Employee', s: head }, { v: 'Date', s: head },
    ...dates.map((d) => ({ v: Number(d.slice(8)), s: head })), ...TOTAL_HEADERS.map((h) => ({ v: h, s: head })),
  ])
  rows.push([
    { v: null, s: head }, { v: null, s: head }, { v: 'Days', s: head },
    ...dates.map((d) => ({ v: weekdayLetter(d), s: head })), ...TOTAL_HEADERS.map(() => ({ v: null, s: head })),
  ])

  // one block per workplace, in the order the people come in (workplace name, then person)
  const blocks: { name: string; people: StatementPerson[] }[] = []
  for (const p of statement.people) {
    const name = p.workplaceName ?? 'No workplace'
    const last = blocks.at(-1)
    if (last && last.name === name) last.people.push(p)
    else blocks.push({ name, people: [p] })
  }
  let sr = 0
  const cellStyle: Style = { border: true, align: 'center' }
  for (const b of blocks) {
    rows.push([{ v: b.name, s: { bold: true, fill: 'group', align: 'left' } }]); wide(rows.length)
    for (const p of b.people) {
      sr += 1
      const ctx = {
        today: statement.today,
        started: p.started,
        leftAfter: !p.isActive || p.employmentStatus === 'left' ? p.lastAttended ?? '0000-00-00' : null,
        flexible: p.scheduleMode === 'flexible',
      }
      const codes = p.days.map((d) => statementDayCode(d, ctx))
      const byDate = new Map(p.days.map((d, i) => [d.date, codes[i] as StatementCode]))
      const dayCodes = dates.map((d) => byDate.get(d) ?? '')
      const t = statementTotals(dayCodes, days)
      rows.push([
        { v: sr, s: cellStyle }, { v: p.fullName, s: { border: true, align: 'left' } }, { v: p.jobTitle ?? '', s: { border: true, align: 'left' } },
        ...dayCodes.map((c) => ({ v: c === '' ? null : c, s: { ...cellStyle, fill: CODE_FILL[c] } })),
        ...[t.presentDays, t.weeklyOffs, t.absentLeaves, t.leavesCL, t.leavesSL, t.totalDays, t.workingDaysConsidered]
          .map((v) => ({ v, s: cellStyle })),
      ])
    }
  }
  rows.push([])
  rows.push([{ v: `P Present · WO Weekly off · HD Half day (counts ${STATEMENT_RULES.halfDayPresentValue} present) · A Absent · CL Casual leave · SL Sick leave · L Leave without pay · H Public holiday · blank: not employed that day or the day has not come`, s: { align: 'left' } }]); wide(rows.length)

  return {
    name, rows, wide: across, lastCol, headerRow: 3, freeze: { col: 3, row: 4 },
    widths: [[1, 1, 6], [2, 2, 30], [3, 3, 22], [FIRST_DAY_COL, FIRST_DAY_COL + days - 1, 4.5], [FIRST_DAY_COL + days, lastCol, 11]],
  }
}

const SALARY_HEADERS = ['Sr. No', 'Name of the Employee', 'Employee Code', 'Salary or Hourly Rate (₹)', 'Paid By', 'Present Days', 'Hours Worked', 'Paid Leave', 'Unpaid Days', 'Half Days', 'Why Unpaid',
  'Cut for Unpaid Days (₹)', 'Salary After Cut (₹)', 'Incentives (₹)', 'Penalties (₹)', 'Total to Pay (₹)', 'To Check']
const SALARY_WIDTHS = [6, 28, 11, 14, 9, 9, 9, 9, 9, 9, 24, 13, 14, 12, 12, 14, 44]

/** One row per person. Total = salary after the cut + incentives - penalties, left as a formula so the sheet can be checked. */
function salarySheet(salary: SalaryMonth, name: string): Sheet {
  const head: Style = { bold: true, fill: 'header', border: true, align: 'center', wrap: true }
  const mid: Style = { border: true, align: 'center' }
  const text: Style = { border: true, align: 'left', wrap: true }
  const money: Style = { border: true, money: true }
  const rs = (paise: number) => paise / 100
  const state = salary.status === 'final' ? 'final' : 'draft, not final'
  const rows: Cell[][] = [
    [{ v: COMPANY_TITLE, s: { bold: true, fill: 'title', align: 'center' } }],
    [{ v: `Salary Sheet - ${payPeriodTitle(salary.month, salary.end)} (${state})`, s: { bold: true, fill: 'subtitle', align: 'center' } }],
    SALARY_HEADERS.map((h) => ({ v: h, s: head })),
  ]
  const first = rows.length + 1
  salary.lines.forEach((l, i) => {
    const r = first + i
    rows.push([
      { v: i + 1, s: mid }, { v: l.fullName, s: text }, { v: l.employeeCode ?? '', s: mid },
      { v: l.amountPaise === null ? null : rs(l.amountPaise), s: money }, { v: l.basis === null ? 'No pay set' : l.basis === 'monthly' ? 'Month' : 'Hour', s: mid },
      { v: l.daysPresent, s: mid }, { v: Math.round(l.workedMinutes / 6) / 10, s: mid }, { v: l.paidLeaveDays, s: mid }, { v: l.unpaidDays, s: mid }, { v: l.halfDays, s: mid }, { v: unpaidWhy(l), s: text },
      { v: rs(l.deductionPaise), s: money }, { v: rs(l.basePaise), s: money }, { v: rs(l.incentivePaise), s: money }, { v: rs(l.penaltyPaise), s: money },
      { v: rs(l.totalPaise), ...(l.totalPaise === l.basePaise + l.incentivePaise - l.penaltyPaise ? { f: `M${r}+N${r}-O${r}` } : {}), s: { ...money, bold: true } },
      { v: salaryWarnings(l).join('; '), s: text },
    ])
  })
  const last = rows.length
  const t = salaryTotals(salary.lines)
  const sum = (col: string, paise: number): Cell => ({ v: rs(paise), ...(last >= first ? { f: `SUM(${col}${first}:${col}${last})` } : {}), s: { ...money, bold: true, fill: 'group' } })
  const blank: Cell = { v: null, s: { border: true, fill: 'group' } }
  rows.push([blank, { v: 'Total', s: { bold: true, border: true, fill: 'group', align: 'left' } }, ...Array.from({ length: 9 }, () => blank),
    sum('L', t.deductionPaise), sum('M', t.basePaise), sum('N', t.incentivePaise), sum('O', t.penaltyPaise), sum('P', t.totalPaise), blank])
  rows.push([])
  rows.push([{ v: 'Total to pay = salary after the cut + incentives - penalties. A penalty counts only once the employee has signed for it. Arna works out the numbers; it does not pay anyone.', s: { align: 'left' } }])
  return { name, rows, wide: [1, 2, rows.length], lastCol: SALARY_HEADERS.length, headerRow: 3, freeze: { col: 2, row: 3 }, widths: SALARY_WIDTHS.map((w, i) => [i + 1, i + 1, w]) }
}

/** Rupees with two decimals and commas the Indian way (1,20,000.00). */
const MONEY_FORMAT = '[>=10000000]##\\,##\\,##\\,##0.00;[>=100000]##\\,##\\,##0.00;#,##0.00'

/** The whole file: the salary sheet first, then the attendance it came from. Public so it can be tested without a browser. */
export function buildSalaryXlsx(salary: SalaryMonth, statement: MonthlyStatement): Uint8Array {
  return zipSheets([salarySheet(salary, 'Salary'), attendanceSheet(statement, 'Attendance')])
}

/** A zip with the parts Excel needs for these sheets. */
function zipSheets(sheets: Sheet[]): Uint8Array {
  // ---- styles (deduplicated) ----
  const fillNames = Object.keys(FILLS) as FillName[]
  const xfKeys: string[] = []
  const xfIndex = (s: Style | undefined): number => {
    const key = JSON.stringify([s?.bold ? 1 : 0, s?.fill ?? 'none', s?.border ? 1 : 0, s?.align ?? '', s?.wrap ? 1 : 0, s?.money ? 1 : 0])
    let i = xfKeys.indexOf(key)
    if (i < 0) { xfKeys.push(key); i = xfKeys.length - 1 }
    return i
  }
  xfIndex(undefined)
  const sheetXml = sheets.map(({ rows, wide, widths, lastCol, freeze, headerRow }) => {
    const sheetRows = rows.map((r, ri) => {
      const cells = r.map((c, ci) => {
        const ref = `${colName(ci + 1)}${ri + 1}`
        const s = xfIndex(c.s)
        if (c.v === null) return `<c r="${ref}" s="${s}"/>`
        if (typeof c.v === 'number') return `<c r="${ref}" s="${s}">${c.f ? `<f>${esc(c.f)}</f>` : ''}<v>${Number.isFinite(c.v) ? c.v : 0}</v></c>`
        return `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${esc(c.v)}</t></is></c>`
      })
      // merged ranges need a styled cell in every position for the fill to show
      if (wide.includes(ri + 1) && r.length === 1 && r[0]) for (let ci = 2; ci <= lastCol; ci++) cells.push(`<c r="${colName(ci)}${ri + 1}" s="${xfIndex(r[0].s)}"/>`)
      const ht = ri + 1 === headerRow ? ' ht="42" customHeight="1"' : ''
      return `<row r="${ri + 1}"${ht}>${cells.join('')}</row>`
    })
    const cols = `<cols>${widths.map(([from, to, w]) => `<col min="${from}" max="${to}" width="${w}" customWidth="1"/>`).join('')}</cols>`
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${colName(lastCol)}${rows.length}"/><sheetViews><sheetView workbookViewId="0"><pane xSplit="${freeze.col}" ySplit="${freeze.row}" topLeftCell="${colName(freeze.col + 1)}${freeze.row + 1}" activePane="bottomRight" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${sheetRows.join('')}</sheetData><mergeCells count="${wide.length}">${wide.map((r) => `<mergeCell ref="A${r}:${colName(lastCol)}${r}"/>`).join('')}</mergeCells><pageMargins left="0.3" right="0.3" top="0.4" bottom="0.4" header="0.2" footer="0.2"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`
  })

  const fonts = '<fonts count="2"><font><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="10"/><name val="Calibri"/></font></fonts>'
  const fills = `<fills count="${fillNames.length + 1}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${
    fillNames.filter((n) => n !== 'none').map((n) => `<fill><patternFill patternType="solid"><fgColor rgb="${FILLS[n]}"/><bgColor indexed="64"/></patternFill></fill>`).join('')}</fills>`
  const fillId = (n: FillName) => (n === 'none' ? 0 : 1 + fillNames.filter((x) => x !== 'none').indexOf(n) + 1)
  const thin = '<border><left style="thin"><color auto="1"/></left><right style="thin"><color auto="1"/></right><top style="thin"><color auto="1"/></top><bottom style="thin"><color auto="1"/></bottom><diagonal/></border>'
  const borders = `<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>${thin}</borders>`
  const xfs = xfKeys.map((k) => {
    const [bold, fill, border, align, wrap, money] = JSON.parse(k) as [number, FillName, number, string, number, number]
    const al = align || wrap ? `<alignment${align ? ` horizontal="${align}"` : ''} vertical="center"${wrap ? ' wrapText="1"' : ''}/>` : ''
    return `<xf numFmtId="${money ? 164 : 0}" fontId="${bold}" fillId="${fillId(fill)}" borderId="${border}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"${al ? ' applyAlignment="1">' + al + '</xf>' : '/>'}`
  })
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="${esc(MONEY_FORMAT)}"/></numFmts>${fonts}${fills}${borders}<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`

  const names = sheets.map((x) => esc(x.name))
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' + sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    'xl/workbook.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') + `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    'xl/styles.xml': strToU8(styles),
  }
  sheetXml.forEach((x, i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(x) })
  return zipSync(files, { level: 6 })
}

/** A calendar month keeps its short name; any other period has both dates. */
export const salaryFileName = (s: Pick<SalaryMonth, 'month' | 'end' | 'status'>) =>
  `arna-salary-sheet-${s.month.endsWith('-01') && s.month.slice(0, 7) === s.end.slice(0, 7) ? s.month.slice(0, 7) : `${s.month}-to-${s.end}`}${s.status === 'final' ? '' : '-draft'}.xlsx`
