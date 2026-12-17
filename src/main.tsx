import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiHealthCheck } from './components/ApiHealthCheck'
import { createBrowserRouter, RouterProvider } from 'react-router'
import { AuthProvider } from './context/AuthContext'
import { App } from './App'
import './styles/global.scss'

const queryClient = new QueryClient()
const router = createBrowserRouter([{
  path: '*',
  element: <AuthProvider><App /></AuthProvider>,
}])

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      {import.meta.env.DEV && <ApiHealthCheck />}
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
)
