import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter } from 'react-router'
import '@fontsource-variable/inter'
import './index.css'
import App from './App'
import ErrorBoundary from './components/ErrorBoundary'
import ThemeChooser from './components/ThemeChooser'
import { ServicesProvider } from './lib/services'
import { SessionProvider } from './lib/session'
import { initTheme } from './lib/theme'
import { installErrorReporting } from './lib/errorReporting'

initTheme()
installErrorReporting()

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: true, refetchInterval: 30_000, refetchIntervalInBackground: false } } })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ServicesProvider>
      <QueryClientProvider client={queryClient}>
        <SessionProvider>
          <BrowserRouter>
            <ErrorBoundary>
              <App />
              <ThemeChooser />
            </ErrorBoundary>
          </BrowserRouter>
        </SessionProvider>
      </QueryClientProvider>
    </ServicesProvider>
  </StrictMode>,
)
