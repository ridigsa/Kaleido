import { lazy } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import { useAuth } from './auth.jsx';
import { landingFor } from './roles.js';
import Allowed from './components/Allowed.jsx';
import Layout from './components/Layout.jsx';
import { Loading } from './components/States.jsx';
import CampusMap from './pages/CampusMap.jsx';
import Coupons from './pages/Coupons.jsx';
import ChangePassword from './pages/ChangePassword.jsx';
import EventPage from './pages/EventPage.jsx';
import Events from './pages/Events.jsx';
import Login from './pages/Login.jsx';
import MyPasses from './pages/MyPasses.jsx';
import NotFound from './pages/NotFound.jsx';
import Profile from './pages/Profile.jsx';
import Schedule from './pages/Schedule.jsx';

// Organiser pages load only when opened, so attendees' phones never download them.
const Announcements = lazy(() => import('./pages/Announcements.jsx'));
const AuditLog = lazy(() => import('./pages/AuditLog.jsx'));
const Bookings = lazy(() => import('./pages/Bookings.jsx'));
const Desk = lazy(() => import('./pages/Desk.jsx'));
const Gate = lazy(() => import('./pages/Gate.jsx'));
const Home = lazy(() => import('./pages/Home.jsx'));
const Registrations = lazy(() => import('./pages/Registrations.jsx'));
const Rooms = lazy(() => import('./pages/Rooms.jsx'));
const Statistics = lazy(() => import('./pages/Statistics.jsx'));
const StallProfile = lazy(() => import('./pages/StallProfile.jsx'));
const Stalls = lazy(() => import('./pages/Stalls.jsx'));
const ManageEvent = lazy(() => import('./pages/ManageEvent.jsx'));
const Money = lazy(() => import('./pages/Money.jsx'));
const MyEvents = lazy(() => import('./pages/MyEvents.jsx'));
const Notifications = lazy(() => import('./pages/Notifications.jsx'));
const EventRequests = lazy(() => import('./pages/EventRequests.jsx'));
const RequestBooking = lazy(() => import('./pages/RequestBooking.jsx'));
const Users = lazy(() => import('./pages/Users.jsx'));
const Wallet = lazy(() => import('./pages/Wallet.jsx'));

export default function App() {
  const { status, user } = useAuth();

  if (status === 'loading') {
    return (
      <div className="center">
        <Loading label="Signing you in" />
      </div>
    );
  }
  // Any address works as a deep link: sign in first, then land on it.
  if (status !== 'signed-in') return <Login />;
  // A password someone else chose must be replaced before anything else.
  if (user.mustChangePassword) return <ChangePassword required />;

  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Navigate to={landingFor(user)} replace />} />
        <Route
          path="home"
          element={
            <Allowed permission="dashboard:view">
              <Home />
            </Allowed>
          }
        />
        <Route path="events" element={<Events />} />
        <Route path="events/:id" element={<EventPage />} />
        <Route
          path="schedule"
          element={
            <Allowed permission="event:register">
              <Schedule />
            </Allowed>
          }
        />
        <Route
          path="passes"
          element={
            <Allowed permission="event:register">
              <MyPasses />
            </Allowed>
          }
        />
        <Route path="qr" element={<Navigate to="/passes" replace />} />
        <Route
          path="manage"
          element={
            <Allowed permission="event:manage">
              <MyEvents />
            </Allowed>
          }
        />
        <Route path="manage/new" element={<Navigate to="/requests" replace />} />
        <Route
          path="requests"
          element={
            <Allowed permission="booking:request">
              <EventRequests />
            </Allowed>
          }
        />
        <Route
          path="manage/:id"
          element={
            <Allowed permission="event:manage">
              <ManageEvent />
            </Allowed>
          }
        />
        <Route path="map" element={<CampusMap />} />
        <Route
          path="wallet"
          element={
            <Allowed permission="wallet:use">
              <Wallet />
            </Allowed>
          }
        />
        <Route
          path="coupons"
          element={
            <Allowed permission="coupon:buy">
              <Coupons />
            </Allowed>
          }
        />
        <Route
          path="desk"
          element={
            <Allowed permission="coupon:issue">
              <Desk />
            </Allowed>
          }
        />
        <Route
          path="registrations"
          element={
            <Allowed permission="event:manage">
              <Registrations />
            </Allowed>
          }
        />
        <Route
          path="statistics"
          element={
            <Allowed permission="event:manage">
              <Statistics />
            </Allowed>
          }
        />
        <Route
          path="stall"
          element={
            <Allowed permission="stall:manage">
              <StallProfile />
            </Allowed>
          }
        />
        <Route
          path="stalls"
          element={
            <Allowed permission="stall:read">
              <Stalls />
            </Allowed>
          }
        />
        <Route
          path="notifications"
          element={
            <Allowed permission="notification:read">
              <Notifications />
            </Allowed>
          }
        />
        <Route
          path="announcements"
          element={
            <Allowed permission="announce:manage">
              <Announcements />
            </Allowed>
          }
        />
        <Route
          path="audit"
          element={
            <Allowed permission="audit:read">
              <AuditLog />
            </Allowed>
          }
        />
        <Route
          path="rooms"
          element={
            <Allowed permission="room:manage">
              <Rooms />
            </Allowed>
          }
        />
        <Route
          path="gate"
          element={
            <Allowed permission="checkin:scan">
              <Gate />
            </Allowed>
          }
        />
        <Route
          path="bookings"
          element={
            <Allowed permission="booking:read">
              <Bookings />
            </Allowed>
          }
        />
        <Route
          path="bookings/new"
          element={
            <Allowed permission="booking:request">
              <RequestBooking />
            </Allowed>
          }
        />
        <Route
          path="money"
          element={
            <Allowed permission="money:read">
              <Money />
            </Allowed>
          }
        />
        <Route
          path="users"
          element={
            <Allowed permission="user:manage">
              <Users />
            </Allowed>
          }
        />
        <Route path="profile" element={<Profile />} />
        <Route path="account" element={<Navigate to="/profile" replace />} />
        <Route path="account/password" element={<ChangePassword />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
