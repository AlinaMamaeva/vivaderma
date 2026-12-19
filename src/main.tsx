import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiHealthCheck } from './components/ApiHealthCheck'
import { createBrowserRouter, RouterProvider } from 'react-router'
import { AuthProvider } from './context/AuthContext'
import { ReleaseGate } from './context/ReleaseContext'
import { App } from './App'
import { retryQuery } from './services/api/client'
import './styles/global.scss'

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: retryQuery(3) } } })
const router = createBrowserRouter([{
  path: '*',
  element: <ReleaseGate>{publicOnly => publicOnly ? <App /> : <AuthProvider><App /></AuthProvider>}</ReleaseGate>,
}])

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      {import.meta.env.DEV && <ApiHealthCheck />}
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
)
