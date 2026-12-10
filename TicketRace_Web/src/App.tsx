import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from './auth/AuthContext'
import { RequireAuth, RequireRole } from './auth/guards'
import { Layout } from './components/Layout'
import { ToastProvider } from './components/Toast'
import { AccountPage } from './pages/account/AccountPage'
import { BookingDetailsPage } from './pages/account/BookingDetailsPage'
import { LoginPage } from './pages/auth/LoginPage'
import { RegisterPage } from './pages/auth/RegisterPage'
import { CheckoutPage } from './pages/checkout/CheckoutPage'
import { EventDetailsPage } from './pages/event/EventDetailsPage'
import { EventsPage } from './pages/events/EventsPage'
import { HomePage } from './pages/home/HomePage'
import { NotFoundPage } from './pages/NotFoundPage'
import { OrganizerPage } from './pages/organizer/OrganizerPage'

export function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <Routes>
            <Route element={<Layout />}>
              <Route index element={<HomePage />} />
              <Route path="events" element={<EventsPage />} />
              <Route path="events/:eventId" element={<EventDetailsPage />} />
              <Route path="login" element={<LoginPage />} />
              <Route path="register" element={<RegisterPage />} />
              <Route
                path="checkout"
                element={
                  <RequireRole role="buyer">
                    <CheckoutPage />
                  </RequireRole>
                }
              />
              <Route
                path="account"
                element={
                  <RequireAuth>
                    <AccountPage />
                  </RequireAuth>
                }
              />
              <Route
                path="account/bookings/:orderId"
                element={
                  <RequireRole role="buyer">
                    <BookingDetailsPage />
                  </RequireRole>
                }
              />
              <Route
                path="organizer"
                element={
                  <RequireRole role="organizer">
                    <OrganizerPage />
                  </RequireRole>
                }
              />
              <Route path="*" element={<NotFoundPage />} />
            </Route>
          </Routes>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  )
}
