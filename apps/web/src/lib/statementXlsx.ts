// The monthly salary statement as an Excel file, laid out like the sheet Arna keeps by hand:
// company title, month title, one row per person, one column per day (P, WO, HD, A, CL, SL, L, H), then the totals.
// Written directly as an .xlsx (a zip of small XML files) with fflate, so the app needs no spreadsheet library
// (the common ones pull in packages with open security advisories). Text is stored as inline strings, which Excel
// never evaluates as formulas, so a name that starts with "=" stays plain text.
import { zipSync, strToU8 } from 'fflate'
import { datesBetween, STATEMENT_RULES, statementDayCode, statementTotals, weekdayLetter, type StatementCode } from '@arna/business-logic'
import type { MonthlyStatement, StatementPerson } from '@arna/services'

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

interface Style { bold?: boolean; fill?: FillName; border?: boolean; align?: 'center' | 'left'; wrap?: boolean }
type Cell = { v: string | number | null; s?: Style }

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

/** Public so the layout can be tested without a browser. */
export function buildStatementXlsx(statement: MonthlyStatement, monthLabel: string): Uint8Array {
  const dates = datesBetween(statement.month, statement.end)
  const days = dates.length
  const lastCol = FIRST_DAY_COL + days + TOTAL_HEADERS.length - 1
  const rows: Cell[][] = []
  const merges: string[] = []
  const wide = (r: number) => merges.push(`A${r}:${colName(lastCol)}${r}`)

  rows.push([{ v: COMPANY_TITLE, s: { bold: true, fill: 'title', align: 'center' } }]); wide(1)
  rows.push([{ v: `Employee Salary Statement - ${monthLabel}`, s: { bold: true, fill: 'subtitle', align: 'center' } }]); wide(2)
  const head: Style = { bold: true, fill: 'header', border: true, align: 'center', wrap: true }
  rows.push([
    { v: 'Sr. No', s: head }, { v: 'Name of the Employee', s: head }, { v: 'Date', s: head },
    ...dates.map((d) => ({ v: Number(d.slice(8, 10)), s: head })), ...TOTAL_HEADERS.map((h) => ({ v: h, s: head })),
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

  // ---- styles (deduplicated) ----
  const fillNames = Object.keys(FILLS) as FillName[]
  const xfKeys: string[] = []
  const xfIndex = (s: Style | undefined): number => {
    const key = JSON.stringify([s?.bold ? 1 : 0, s?.fill ?? 'none', s?.border ? 1 : 0, s?.align ?? '', s?.wrap ? 1 : 0])
    let i = xfKeys.indexOf(key)
    if (i < 0) { xfKeys.push(key); i = xfKeys.length - 1 }
    return i
  }
  xfIndex(undefined)
  const sheetRows = rows.map((r, ri) => {
    const cells = r.map((c, ci) => {
      const ref = `${colName(ci + 1)}${ri + 1}`
      const s = xfIndex(c.s)
      if (c.v === null) return `<c r="${ref}" s="${s}"/>`
      if (typeof c.v === 'number') return `<c r="${ref}" s="${s}"><v>${Number.isFinite(c.v) ? c.v : 0}</v></c>`
      return `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${esc(c.v)}</t></is></c>`
    })
    // merged ranges need a styled cell in every position for the fill to show
    const merge = merges.find((m) => m.startsWith(`A${ri + 1}:`))
    if (merge && r.length === 1 && r[0]) for (let ci = 2; ci <= lastCol; ci++) cells.push(`<c r="${colName(ci)}${ri + 1}" s="${xfIndex(r[0].s)}"/>`)
    const ht = ri === 2 ? ' ht="32" customHeight="1"' : ''
    return `<row r="${ri + 1}"${ht}>${cells.join('')}</row>`
  })

  const fonts = '<fonts count="2"><font><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="10"/><name val="Calibri"/></font></fonts>'
  const fills = `<fills count="${fillNames.length + 1}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${
    fillNames.filter((n) => n !== 'none').map((n) => `<fill><patternFill patternType="solid"><fgColor rgb="${FILLS[n]}"/><bgColor indexed="64"/></patternFill></fill>`).join('')}</fills>`
  const fillId = (n: FillName) => (n === 'none' ? 0 : 1 + fillNames.filter((x) => x !== 'none').indexOf(n) + 1)
  const thin = '<border><left style="thin"><color auto="1"/></left><right style="thin"><color auto="1"/></right><top style="thin"><color auto="1"/></top><bottom style="thin"><color auto="1"/></bottom><diagonal/></border>'
  const borders = `<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>${thin}</borders>`
  const xfs = xfKeys.map((k) => {
    const [bold, fill, border, align, wrap] = JSON.parse(k) as [number, FillName, number, string, number]
    const al = align || wrap ? `<alignment${align ? ` horizontal="${align}"` : ''} vertical="center"${wrap ? ' wrapText="1"' : ''}/>` : ''
    return `<xf numFmtId="0" fontId="${bold}" fillId="${fillId(fill)}" borderId="${border}" xfId="0" applyFont="1" applyFill="1" applyBorder="1"${al ? ' applyAlignment="1">' + al + '</xf>' : '/>'}`
  })
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${fonts}${fills}${borders}<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`

  const cols = `<cols><col min="1" max="1" width="6" customWidth="1"/><col min="2" max="2" width="30" customWidth="1"/><col min="3" max="3" width="22" customWidth="1"/><col min="${FIRST_DAY_COL}" max="${FIRST_DAY_COL + days - 1}" width="4.5" customWidth="1"/><col min="${FIRST_DAY_COL + days}" max="${lastCol}" width="11" customWidth="1"/></cols>`
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${colName(lastCol)}${rows.length}"/><sheetViews><sheetView workbookViewId="0"><pane xSplit="3" ySplit="4" topLeftCell="D5" activePane="bottomRight" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${sheetRows.join('')}</sheetData><mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells><pageMargins left="0.3" right="0.3" top="0.4" bottom="0.4" header="0.2" footer="0.2"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`

  const sheetName = esc(monthLabel.replace(/[[\]:*?/\\]/g, '').slice(0, 31) || 'Statement')
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    'xl/workbook.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'),
    'xl/styles.xml': strToU8(styles),
    'xl/worksheets/sheet1.xml': strToU8(sheet),
  }
  return zipSync(files, { level: 6 })
}

/** A calendar month keeps its short name; any other period has both dates. */
export const statementFileName = (start: string, end: string) =>
  `arna-salary-statement-${start.endsWith('-01') && start.slice(0, 7) === end.slice(0, 7) ? start.slice(0, 7) : `${start}-to-${end}`}.xlsx`
