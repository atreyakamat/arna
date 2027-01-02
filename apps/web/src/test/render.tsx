import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { createInMemoryServices, type MemoryOptions, type Services } from '@arna/services'
import App from '../App'
import { ServicesProvider } from '../lib/services'
import { SessionProvider } from '../lib/session'

export function renderApp(opts: MemoryOptions = {}, route = '/') {
  const services: Services = createInMemoryServices({ seed: 'full', requireMfa: true, ...opts })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const utils = render(
    <ServicesProvider value={services}>
      <QueryClientProvider client={client}>
        <SessionProvider>
          <MemoryRouter initialEntries={[route]}>
            <App />
          </MemoryRouter>
        </SessionProvider>
      </QueryClientProvider>
    </ServicesProvider>,
  )
  return { services, client, ...utils }
}

/** Clicks through to a page the way a manager does: the tab first, then the page inside it, or the gear and the line under it. */
const WAY_TO = {
  Attendance: [/^Today/, /^Attendance/], Checklists: ['Tasks', 'Checklists'], 'Work report': ['Tasks', 'Work report'],
  Pay: ['Pay'], Team: ['People', 'Team'], Leave: ['People', 'Leave'], 'Hours by day': ['People', 'Hours by day'],
  'All the numbers': ['People', 'All the numbers'], 'Attendance trends': ['People', 'Attendance trends'],
  Workplaces: ['Settings', /^Workplaces/], Holidays: ['Settings', /^Holidays/], Rules: ['Settings', /^Leave, pay/], 'Audit log': ['Settings', /^Audit log/],
} as const
export async function openPage(user: { click: (el: Element) => Promise<void> }, page: keyof typeof WAY_TO) {
  for (const name of WAY_TO[page]) await user.click(await screen.findByRole('link', { name }))
}
