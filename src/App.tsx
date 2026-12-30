import { lazy, Suspense, type ReactNode } from 'react'
import { useHostedAI, useStoreAdmin, useHostedCare, usePaymentPreview, useShopPreview, useMessagingPreview, usePhotoPreview, useClinicalPreview, useBookingPreview, useStaffPortal } from './context/ReleaseContext'
import { Navigate, Route, Routes } from 'react-router'
import { ProtectedRoute } from './components/ProtectedRoute'
import { usePublicRelease } from './context/ReleaseContext'
import { policyLinks } from './pages/policyPaths'
import { PageUnavailable, PurchasingUnavailable, SiteInformation } from './pages/SiteInformation'
import { AdminLayout, upcomingAdminSections } from './layouts/AdminLayout'
import { MainLayout } from './layouts/MainLayout'
import { PatientLayout, upcomingPatientSections } from './layouts/PatientLayout'
import { AboutAngura } from './pages/AboutAngura'
import { AuthPage } from './pages/AuthPage'
import { Diplomas } from './pages/Diplomas'
import { Home } from './pages/Home'
import { Partners } from './pages/Partners'
import { RequestPage } from './pages/RequestPage'
import { Treatments } from './pages/Treatments'
import { AdminComingSoon } from './pages/admin/ComingSoon'

const AccountSecurity = lazy(() => import('./pages/account/AccountSecurity').then(({ AccountSecurity }) => ({ default: AccountSecurity })))
const CompleteRegistrationPage = lazy(() => import('./pages/AccountLinkPages').then(({ CompleteRegistrationPage }) => ({ default: CompleteRegistrationPage })))
const ForgotPassword = lazy(() => import('./pages/AccountLinkPages').then(({ ForgotPasswordPage }) => ({ default: ForgotPasswordPage })))
const ResetPassword = lazy(() => import('./pages/AccountLinkPages').then(({ ResetPasswordPage }) => ({ default: ResetPasswordPage })))
const IdentityLink = lazy(() => import('./pages/AccountLinkPages').then(({ IdentityLinkPage }) => ({ default: IdentityLinkPage })))
const MySkincareRoutine = lazy(() => import('./pages/account/ClinicalPages').then((module) => ({ default: module.MySkincareRoutine })))
const TreatmentHistory = lazy(() => import('./pages/account/ClinicalPages').then((module) => ({ default: module.TreatmentHistory })))
const MyAppointments = lazy(() => import('./pages/account/PatientPages').then((module) => ({ default: module.MyAppointments })))
const MyProfile = lazy(() => import('./pages/account/PatientPages').then((module) => ({ default: module.MyProfile })))
const PatientOverview = lazy(() => import('./pages/account/PatientOverview').then((module) => ({ default: module.PatientOverview })))
const BookingPage = lazy(() => import('./pages/BookingPage').then((module) => ({ default: module.BookingPage })))
const AdminAppointments = lazy(() => import('./pages/admin/Appointments').then((module) => ({ default: module.AdminAppointments })))
const AdminCallbacks = lazy(() => import('./pages/admin/Callbacks').then((module) => ({ default: module.AdminCallbacks })))
const AdminMessages = lazy(() => import('./pages/admin/Messages').then((module) => ({ default: module.AdminMessages })))
const BookingDashboard = lazy(() => import('./pages/admin/Overview').then((module) => ({ default: module.BookingDashboard })))
const AdminOverview = lazy(() => import('./pages/admin/Overview').then((module) => ({ default: module.AdminOverview })))
const AdminPatients = lazy(() => import('./pages/admin/Patients').then((module) => ({ default: module.AdminPatients })))
const AdminPatientDetails = lazy(() => import('./pages/admin/PatientDetails').then((module) => ({ default: module.AdminPatientDetails })))
const CreatePatient = lazy(() => import('./pages/admin/PatientDetails').then((module) => ({ default: module.CreatePatient })))
const PaymentResult = lazy(() => import('./pages/PaymentResult').then(({ PaymentResult }) => ({ default: PaymentResult })))
const Checkout = lazy(() => import('./pages/Checkout').then(({ Checkout }) => ({ default: Checkout })))
const AdminPatientMessages = lazy(() => import('./pages/admin/PatientMessages').then(({ AdminPatientMessages }) => ({ default: AdminPatientMessages })))
const MyMessages = lazy(() => import('./pages/account/Messages').then(({ MyMessages }) => ({ default: MyMessages })))
const WritingSettings = lazy(() => import('./pages/admin/WritingSettings').then(({ WritingSettings }) => ({ default: WritingSettings })))
const SmsManagement = lazy(() => import('./pages/admin/SmsManagement').then(({ SmsManagement }) => ({ default: SmsManagement })))
const SmsPreferences = lazy(() => import('./pages/account/SmsPreferences').then(({ SmsPreferences }) => ({ default: SmsPreferences })))
const Notifications = lazy(() => import('./pages/Notifications').then(({ Notifications }) => ({ default: Notifications })))
const AdminOrders = lazy(() => import('./pages/admin/Orders').then(({ AdminOrders }) => ({ default: AdminOrders })))
const MyOrders = lazy(() => import('./pages/account/Orders').then(({ MyOrders }) => ({ default: MyOrders })))
const ShippingSettingsPage = lazy(() => import('./pages/admin/ShippingSettings').then(({ ShippingSettingsPage }) => ({ default: ShippingSettingsPage })))
const CartPage = lazy(() => import('./pages/Cart').then(({ CartPage }) => ({ default: CartPage })))
const Shop = lazy(() => import('./pages/Shop').then((module) => ({ default: module.Shop })))
const ProductPage = lazy(() => import('./pages/Shop').then((module) => ({ default: module.ProductPage })))
const AdminShop = lazy(() => import('./pages/admin/ShopManagement').then((module) => ({ default: module.AdminShop })))
const AdminClinicSchedule = lazy(() => import('./pages/admin/ClinicSchedule').then(({ AdminClinicSchedule }) => ({ default: AdminClinicSchedule })))
const AdminTreatments = lazy(() => import('./pages/admin/TreatmentManagement').then(({ AdminTreatments }) => ({ default: AdminTreatments })))
const DailyRoutine = lazy(() => import('./pages/account/DailyRoutine').then(({ DailyRoutine }) => ({ default: DailyRoutine })))
const MyPatientPhotos = lazy(() => import('./pages/account/PatientPhotos').then(({ MyPatientPhotos }) => ({ default: MyPatientPhotos })))

const PolicyDraft = (import.meta.env.DEV || import.meta.env.MODE === 'policy-preview')
  ? lazy(() => import('./pages/PolicyDrafts').then(({ PolicyDraftPage }) => ({ default: PolicyDraftPage }))) : null

function RouteContent({ children }: { children: ReactNode }) {
  return <Suspense fallback={<p role="status">Loading…</p>}>{children}</Suspense>
}

const informationalRoutes = <>
  <Route index element={<Home />} />
  <Route path="/about" element={<Navigate to="/about-angura" replace />} />
  <Route path="/about-angura" element={<AboutAngura />} />
  <Route path="/diplomas" element={<Diplomas />} />
  <Route path="/our-partners" element={<Partners />} />
  <Route path="/contact" element={<RequestPage />} />
  <Route path="/treatments" element={<Treatments program="all" />} />
  <Route path="/acne-program" element={<Treatments program="acne" />} />
  <Route path="/shop" element={<RouteContent><Shop /></RouteContent>} />
  <Route path="/shop/:slug" element={<RouteContent><ProductPage /></RouteContent>} />
</>

const accessAndBookingRoutes = <>
  <Route path="/login" element={<AuthPage key="login" mode="login" />} />
  <Route path="/register" element={<AuthPage key="register" mode="register" />} />
  <Route path="/complete-registration" element={<RouteContent><CompleteRegistrationPage /></RouteContent>} />
  <Route path="/forgot-password" element={<RouteContent><ForgotPassword /></RouteContent>} />
  <Route path="/reset-password" element={<RouteContent><ResetPassword /></RouteContent>} />
  <Route path="/verify-email" element={<RouteContent><IdentityLink key="verify" /></RouteContent>} />
  <Route path="/accept-invitation" element={<RouteContent><IdentityLink key="invite" invitation /></RouteContent>} />
  <Route path="/book-appointment" element={<RouteContent><BookingPage /></RouteContent>} />
</>

export function App() {
  const booking = useBookingPreview()
  const clinical = useClinicalPreview()
  const ai = useHostedAI()
  const storeAdmin = useStoreAdmin()
  const shop = useShopPreview()
  const payments = usePaymentPreview()
  const hostedCare = useHostedCare()
  const communications = useMessagingPreview()
  const photos = usePhotoPreview()
  const publicOnly = usePublicRelease()
  if (useStaffPortal()) return <Routes>
    <Route path="/login" element={<AuthPage mode="login" />} />
    <Route element={<ProtectedRoute role="ADMIN" />}>
      <Route path="/admin" element={<AdminLayout />}>
        <Route index element={<Navigate replace to="/admin/security" />} />
        <Route path="security" element={<RouteContent><AccountSecurity /></RouteContent>} />
      </Route>
    </Route>
    <Route path="*" element={<Navigate replace to="/login" />} />
  </Routes>
  if (booking) return <Routes>
    <Route element={<ProtectedRoute role="PATIENT" />}>
      <Route path="/account" element={<PatientLayout />}>
        <Route index element={<RouteContent><PatientOverview /></RouteContent>} />
        <Route path="profile" element={<RouteContent><MyProfile /></RouteContent>} />
        <Route path="appointments" element={<RouteContent><MyAppointments /></RouteContent>} />
        {shop && <Route path="orders/:orderId?" element={<RouteContent><MyOrders /></RouteContent>} />}
        {communications && <>
          <Route path="messages" element={<RouteContent><MyMessages /></RouteContent>} />
          <Route path="notifications" element={<RouteContent><Notifications /></RouteContent>} />
          {!hostedCare && <Route path="sms" element={<RouteContent><SmsPreferences /></RouteContent>} />}
        </>}
        {photos && <Route path="photos" element={<Suspense fallback={<p role="status">Loading photos…</p>}><MyPatientPhotos /></Suspense>} />}
        {clinical && <>
          <Route path="treatment-history" element={<RouteContent><TreatmentHistory /></RouteContent>} />
          <Route path="skincare-routine" element={<RouteContent><MySkincareRoutine /></RouteContent>} />
          <Route path="daily-routine" element={<Suspense fallback={<p role="status">Loading tracker…</p>}><DailyRoutine /></Suspense>} />
        </>}
        <Route path="security" element={<RouteContent><AccountSecurity /></RouteContent>} />
      </Route>
    </Route>
    <Route element={<ProtectedRoute role="ADMIN" />}>
      <Route path="/admin" element={<AdminLayout />}>
        <Route index element={<RouteContent><BookingDashboard /></RouteContent>} />
        <Route path="settings/schedule" element={<Suspense fallback={<p role="status">Loading…</p>}><AdminClinicSchedule /></Suspense>} />
        {!payments && <Route path="settings" element={<Navigate replace to="/admin/settings/schedule" />} />}
        {(payments || storeAdmin) && <Route path="settings/shipping" element={<RouteContent><ShippingSettingsPage /></RouteContent>} />}
        {payments && <Route path="settings" element={<Navigate replace to="/admin/settings/shipping" />} />}
        {(ai.text || ai.voice) && <Route path="writing" element={<RouteContent><WritingSettings /></RouteContent>} />}
        {(shop || storeAdmin) && <Route path="shop" element={<RouteContent><AdminShop /></RouteContent>} />}
        {shop && <>
          <Route path="orders" element={<RouteContent><AdminOrders /></RouteContent>} />
        </>}
        {communications && <>
          <Route path="patient-messages/:conversationId?" element={<RouteContent><AdminPatientMessages /></RouteContent>} />
          <Route path="notifications" element={<RouteContent><Notifications /></RouteContent>} />
          {!hostedCare && <Route path="sms" element={<RouteContent><SmsManagement /></RouteContent>} />}
        </>}
        {clinical && <>
          <Route path="patients" element={<RouteContent><AdminPatients /></RouteContent>} />
          <Route path="patients/new" element={<RouteContent><CreatePatient /></RouteContent>} />
          <Route path="patients/:id/:section?" element={<RouteContent><AdminPatientDetails /></RouteContent>} />
        </>}
        <Route path="appointments" element={<RouteContent><AdminAppointments /></RouteContent>} />
        <Route path="security" element={<RouteContent><AccountSecurity /></RouteContent>} />
      </Route>
    </Route>
    <Route element={<MainLayout />}>
      <Route index element={<Navigate replace to="/book-appointment" />} />
      {payments && <>
        <Route path="/checkout" element={<RouteContent><Checkout /></RouteContent>} />
        <Route path="/checkout/payment/:id" element={<RouteContent><PaymentResult /></RouteContent>} />
      </>}
      {shop && <>
        <Route path="/shop" element={<RouteContent><Shop /></RouteContent>} />
        <Route path="/shop/:slug" element={<RouteContent><ProductPage /></RouteContent>} />
        <Route path="/cart" element={<RouteContent><CartPage /></RouteContent>} />
      </>}
      {accessAndBookingRoutes}
      <Route path="*" element={<PageUnavailable />} />
    </Route>
  </Routes>
  if (publicOnly) return <Routes>
    <Route element={<MainLayout />}>
      {informationalRoutes}
      <Route path="/website-information" element={<SiteInformation />} />
      <Route path="/cart" element={<PurchasingUnavailable />} />
      <Route path="/checkout" element={<PurchasingUnavailable />} />
      <Route path="/checkout/payment/:id" element={<PurchasingUnavailable />} />
      <Route path="*" element={<PageUnavailable />} />
    </Route>
  </Routes>
  return (
    <Routes>
      <Route element={<ProtectedRoute role="ADMIN" />}>
        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<RouteContent><AdminOverview /></RouteContent>} />
          <Route path="writing" element={<RouteContent><WritingSettings /></RouteContent>} />
          <Route path="sms" element={<RouteContent><SmsManagement /></RouteContent>} />
          <Route path="appointments" element={<RouteContent><AdminAppointments /></RouteContent>} />
          <Route path="patients" element={<RouteContent><AdminPatients /></RouteContent>} />
          <Route path="patients/new" element={<RouteContent><CreatePatient /></RouteContent>} />
          <Route path="patients/:id/:section?" element={<RouteContent><AdminPatientDetails /></RouteContent>} />
          <Route path="messages" element={<RouteContent><AdminMessages /></RouteContent>} />
          <Route path="patient-messages/:conversationId?" element={<RouteContent><AdminPatientMessages /></RouteContent>} />
          <Route path="security" element={<RouteContent><AccountSecurity /></RouteContent>} />
          <Route path="notifications" element={<RouteContent><Notifications /></RouteContent>} />
          <Route path="shop" element={<RouteContent><AdminShop /></RouteContent>} />
          <Route path="treatments" element={<Suspense fallback={<p role="status">Loading…</p>}><AdminTreatments /></Suspense>} />
          <Route path="orders" element={<RouteContent><AdminOrders /></RouteContent>} />
          <Route path="settings/shipping" element={<RouteContent><ShippingSettingsPage /></RouteContent>} />
          <Route path="settings" element={<Navigate to="/admin/settings/schedule" replace />} />
          <Route path="settings/schedule" element={<Suspense fallback={<p role="status">Loading…</p>}><AdminClinicSchedule /></Suspense>} />
          <Route path="callbacks" element={<RouteContent><AdminCallbacks /></RouteContent>} />
          {upcomingAdminSections.map(({ label, to }) => (
            <Route key={to} path={to} element={<AdminComingSoon title={label} />} />
          ))}
        </Route>
      </Route>
      <Route element={<ProtectedRoute role="PATIENT" />}>
        <Route path="/account" element={<PatientLayout />}>
          <Route index element={<RouteContent><PatientOverview /></RouteContent>} />
          <Route path="orders/:orderId?" element={<RouteContent><MyOrders /></RouteContent>} />
          <Route path="messages" element={<RouteContent><MyMessages /></RouteContent>} />
          <Route path="security" element={<RouteContent><AccountSecurity /></RouteContent>} />
          <Route path="notifications" element={<RouteContent><Notifications /></RouteContent>} />
          <Route path="profile" element={<RouteContent><MyProfile /></RouteContent>} />
          <Route path="sms" element={<RouteContent><SmsPreferences /></RouteContent>} />
          <Route path="appointments" element={<RouteContent><MyAppointments /></RouteContent>} />
          <Route path="treatment-history" element={<RouteContent><TreatmentHistory /></RouteContent>} />
          <Route path="skincare-routine" element={<RouteContent><MySkincareRoutine /></RouteContent>} />
          <Route path="daily-routine" element={<Suspense fallback={<p role="status">Loading tracker…</p>}><DailyRoutine /></Suspense>} />
          <Route path="photos" element={<Suspense fallback={<p role="status">Loading photos…</p>}><MyPatientPhotos /></Suspense>} />
          {upcomingPatientSections.map(({ label, to }) => (
            <Route key={to} path={to} element={<AdminComingSoon title={label} />} />
          ))}
        </Route>
      </Route>
      <Route element={<MainLayout />}>
        {informationalRoutes}
        {accessAndBookingRoutes}
        <Route path="/checkout/payment/:id" element={<RouteContent><PaymentResult /></RouteContent>} />
        <Route path="/checkout" element={<RouteContent><Checkout /></RouteContent>} />
        <Route path="/cart" element={<RouteContent><CartPage /></RouteContent>} />
        {PolicyDraft && policyLinks.map(({ to }) => <Route key={to} path={to} element={<RouteContent><PolicyDraft /></RouteContent>} />)}
        <Route path="*" element={<PageUnavailable />} />
      </Route>
    </Routes>
  )
}
