import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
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
