import React from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { AppProvider } from './contexts/AppContext';
import { LoginPage } from './pages/LoginPage';
import { VerifyPage } from './pages/VerifyPage';
import { DashboardPage } from './pages/DashboardPage';
import { LetterListPage } from './pages/LetterListPage';
import { CreateLetterPage } from './pages/CreateLetterPage';
import { LetterDetailPage } from './pages/LetterDetailPage';
import { WorkflowPage } from './pages/WorkflowPage';
import { CalendarPage } from './pages/CalendarPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { SettingsPage } from './pages/SettingsPage';
import { AdminUsersPage, UserDetailPage } from './pages/AdminUsersPage';
import { AdminUnitsPage, UnitDetailPage } from './pages/AdminUnitsPage';
import { AdminKbomPage, KbomDetailPage, MemberDetailPage } from './pages/AdminKbomPage';
import { AdminTemplatesPage, TemplateDetailPage } from './pages/AdminTemplatesPage';
import { AuditLogPage } from './pages/AuditLogPage';

const RequireAuth: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
};

const AppRoutes: React.FC = () => {
  const { user } = useAuth();

  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/dashboard" replace /> : <LoginPage />} />
      <Route path="/verifikasi" element={<VerifyPage />} />
      <Route path="/verifikasi/:token" element={<VerifyPage />} />

      <Route path="/dashboard" element={<RequireAuth><DashboardPage /></RequireAuth>} />
      <Route path="/antrian" element={<RequireAuth><LetterListPage mode="antrian" /></RequireAuth>} />
      <Route path="/buat" element={<RequireAuth><CreateLetterPage /></RequireAuth>} />
      <Route path="/draft" element={<RequireAuth><LetterListPage mode="draft" /></RequireAuth>} />
      <Route path="/riwayat" element={<RequireAuth><LetterListPage mode="riwayat" /></RequireAuth>} />
      <Route path="/arsip" element={<RequireAuth><LetterListPage mode="arsip" /></RequireAuth>} />
      <Route path="/surat/:id" element={<RequireAuth><LetterDetailPage /></RequireAuth>} />
      <Route path="/workflow" element={<RequireAuth><WorkflowPage /></RequireAuth>} />
      <Route path="/kalender" element={<RequireAuth><CalendarPage /></RequireAuth>} />
      <Route path="/notifikasi" element={<RequireAuth><NotificationsPage /></RequireAuth>} />
      <Route path="/pengaturan" element={<RequireAuth><SettingsPage /></RequireAuth>} />

      <Route path="/pengguna" element={<RequireAuth><AdminUsersPage /></RequireAuth>} />
      <Route path="/pengguna/:id" element={<RequireAuth><UserDetailPage /></RequireAuth>} />
      <Route path="/unit" element={<RequireAuth><AdminUnitsPage /></RequireAuth>} />
      <Route path="/unit/:id" element={<RequireAuth><UnitDetailPage /></RequireAuth>} />
      <Route path="/kbom" element={<RequireAuth><AdminKbomPage /></RequireAuth>} />
      <Route path="/kbom/:id" element={<RequireAuth><KbomDetailPage /></RequireAuth>} />
      <Route path="/kbom/:id/anggota/:memberId" element={<RequireAuth><MemberDetailPage /></RequireAuth>} />
      <Route path="/template" element={<RequireAuth><AdminTemplatesPage /></RequireAuth>} />
      <Route path="/template/:id" element={<RequireAuth><TemplateDetailPage /></RequireAuth>} />
      <Route path="/audit-log" element={<RequireAuth><AuditLogPage /></RequireAuth>} />

      <Route path="*" element={<Navigate to={user ? '/dashboard' : '/login'} replace />} />
    </Routes>
  );
};

export default function App() {
  return (
    <HashRouter>
      <AuthProvider>
        <AppProvider>
          <AppRoutes />
        </AppProvider>
      </AuthProvider>
    </HashRouter>
  );
}
