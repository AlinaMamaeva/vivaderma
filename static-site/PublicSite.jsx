import { useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useLocation, Routes, Route, Navigate } from 'react-router'
import { MainLayout } from '../src/layouts/MainLayout'
import { Home } from '../src/pages/Home'
import { AboutAngura } from '../src/pages/AboutAngura'
import { Diplomas } from '../src/pages/Diplomas'
import { Partners } from '../src/pages/Partners'
import { RequestPage } from '../src/pages/RequestPage'
import { Treatments } from '../src/pages/Treatments'
import { Shop, ProductPage } from '../src/pages/Shop'
import { SiteInformation, PageUnavailable, PurchasingUnavailable } from '../src/pages/SiteInformation'
import { Privacy, Terms } from './Policies'
import '../src/styles/global.scss'

import { treatments } from 'virtual:catalogue'
import { Metadata } from './seo'

export function PublicSite() {
  const path = useLocation().pathname.replace(/\/+$/, '') || '/'
  const client = useState(() => {
    const cache = new QueryClient({defaultOptions:{queries:{retry:false, staleTime:Infinity}}})
    cache.setQueryData(['treatments','page','all'], treatments)
    cache.setQueryData(['treatments','page','acne'], treatments.filter(t => t.category?.acneProgram))
    return cache
  })[0]
  return <QueryClientProvider client={client}>
    <Routes><Route element={<MainLayout />}>
      <Route index element={<Home />} />
      <Route path="/about" element={<Navigate to="/about-angura" replace />} />
      <Route path="/about-angura" element={<AboutAngura />} />
      <Route path="/diplomas" element={<Diplomas />} />
      <Route path="/our-partners" element={<Partners />} />
      <Route path="/contact" element={<RequestPage />} />
      <Route path="/treatments" element={<Treatments program="all" />} />
      <Route path="/acne-program" element={<Treatments program="acne" />} />
      <Route path="/shop" element={<Shop />} />
      <Route path="/shop/:slug" element={<ProductPage />} />
      <Route path="/website-information" element={<SiteInformation />} />
      <Route path="/cart" element={<PurchasingUnavailable />} />
      <Route path="/checkout" element={<PurchasingUnavailable />} />
      <Route path="/privacy-policy" element={<Privacy />} />
      <Route path="/terms-and-conditions" element={<Terms />} />
      <Route path="*" element={<PageUnavailable />} />
    </Route></Routes>
    <Metadata path={path} />
  </QueryClientProvider>
}
