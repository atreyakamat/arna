import type { ChecklistRecurrence } from '@arna/validation'

export const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function describeRecurrence(r: ChecklistRecurrence): string {
  switch (r.kind) {
    case 'daily': return 'Every working day'
    case 'weekdays': return `On ${[...r.days].sort((a, b) => a - b).map((d) => DAY_NAMES[d]).join(', ')}`
    case 'weekly': return `Every ${DAY_NAMES[r.day]}`
    case 'monthly': return `Monthly on day ${r.day}${r.day > 28 ? ' (last day of shorter months)' : ''}, reminders from 7 days before`
    case 'as_required': return 'As required: sent to people when needed'
  }
}
