import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { TaskTimes } from '../components/TaskTimes'
import { ServicesProvider } from '../lib/services'

describe('Task times in the reports', () => {
  it('shows when each task was ticked and which were not done', async () => {
    const rows = [
      { id: '1', employeeId: 'e', fullName: 'Asha', date: '2026-12-29', title: 'Office Cash', kind: 'daily', completedAt: '2026-12-29T17:42:00+05:30' },
      { id: '2', employeeId: 'e', fullName: 'Asha', date: '2026-12-29', title: 'Day Book', kind: 'daily', completedAt: null },
    ]
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ServicesProvider value={{ reports: { taskLog: async () => rows } } as never}>
          <TaskTimes from="2026-12-29" to="2026-12-29" />
        </ServicesProvider>
      </QueryClientProvider>,
    )
    expect(await screen.findByText('Asha: 1 of 2 done')).toBeTruthy()
    expect(screen.getByText(/5:42\s?pm/i)).toBeTruthy()
    expect(screen.getByText('Not done')).toBeTruthy()
  })
})
