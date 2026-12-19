import type { DayHours } from '@arna/business-logic'
import { adjustmentCounts, type MonthlyReportRow, type PayAdjustment, type Profile } from '@arna/validation'

/** One person's month on the Performance overview. */
export interface PersonSummary {
  employeeId: string
  name: string
  days: DayHours[]
  present: number
  absent: number
  leave: number
  lateIn: number
  lateOut: number
  shortDays: number
  workedMinutes: number
  overtimeMinutes: number
  openDays: number
  report: MonthlyReportRow | null
  incentivePaise: number
  incentives: number
  penaltyPaise: number
  penalties: number
}

/** Totals for one person over the days loaded (days after today are not counted). */
export function summarise(p: Pick<Profile, 'id' | 'fullName'>, days: DayHours[], today: string, report: MonthlyReportRow | null, adjustments: PayAdjustment[]): PersonSummary {
  const past = days.filter((d) => d.date <= today)
  const counted = adjustments.filter((a) => a.employeeId === p.id && adjustmentCounts(a.status))
  const inc = counted.filter((a) => a.kind === 'incentive')
  const pen = counted.filter((a) => a.kind === 'penalty')
  return {
    employeeId: p.id,
    name: p.fullName,
    days: past,
    present: past.filter((d) => d.firstIn !== null).length,
    absent: past.filter((d) => d.kind === 'working' && d.firstIn === null && d.date < today).length,
    leave: past.filter((d) => d.kind === 'leave').length,
    lateIn: past.filter((d) => d.lateIn).length,
    lateOut: past.filter((d) => d.lateOut).length,
    shortDays: past.filter((d) => d.shortMinutes > 0).length,
    workedMinutes: past.reduce((t, d) => t + d.workedMinutes, 0),
    overtimeMinutes: past.reduce((t, d) => t + d.overtimeMinutes, 0),
    openDays: past.filter((d) => d.openSession && d.date < today).length,
    report,
    incentivePaise: inc.reduce((t, a) => t + a.amountPaise, 0),
    incentives: inc.length,
    penaltyPaise: pen.reduce((t, a) => t + a.amountPaise, 0),
    penalties: pen.length,
  }
}

