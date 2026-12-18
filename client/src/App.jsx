import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import Sidebar from './components/Sidebar';
import ProtectedRoute from './components/ProtectedRoute';
import InboxPage from './pages/InboxPage';
import BroadcastPage from './pages/BroadcastPage';
import SettingsPage from './pages/SettingsPage';
import DashboardPage from './pages/DashboardPage';
import PipelinePage from './pages/PipelinePage';
import CustomersPage from './pages/CustomersPage';
import AutoResponderPage from './pages/AutoResponderPage';
import ChatTemplatesPage from './pages/ChatTemplatesPage';
import WaTemplatesPage from './pages/WaTemplatesPage';
import AiChatbotPage from './pages/AiChatbotPage';
import KnowledgePage from './pages/KnowledgePage';
import ConnectionsPage from './pages/ConnectionsPage';
import BillingPage from './pages/BillingPage';
import { DepositDialog } from './components/BillingLock';
import AssistantPanel from './components/AssistantPanel';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import LandingPage from './pages/LandingPage';
import ImpersonationBanner from './components/ImpersonationBanner';
import AnnouncementBanner from './components/AnnouncementBanner';
import socket from './services/socket';
import api from './services/api';
import { playNotificationSound } from './utils/notificationSound';
import { notifyNewMessage } from './utils/desktopNotifications';

// The platform admin panel and the password-link page load on demand, so the
// customer bundle does not carry them.
const OpsApp = lazy(() => import('./ops/OpsApp'));
const ResetPasswordPage = lazy(() => import('./pages/ResetPasswordPage'));

function RouteFallback() {
  return <div style={{ padding: 32, color: 'var(--text-muted)', fontSize: 14 }}>Loading…</div>;
}

function AuthenticatedShell() {
  const [devices, setDevices] = useState([]);
  const [activeDeviceId, setActiveDeviceId] = useState(null);
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isAssistantOpen, setIsAssistantOpen] = useState(false);
  const closeAssistant = useCallback(() => setIsAssistantOpen(false), []);
  const location = useLocation();

  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth <= 768);
      if (window.innerWidth > 768) {
        setIsSidebarOpen(false);
      }
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    if (isMobile) {
      setIsSidebarOpen(false);
    }
  }, [location.pathname, isMobile]);

  const toggleSidebar = () => setIsSidebarOpen(!isSidebarOpen);
  const toggleSidebarCollapse = () => setIsSidebarCollapsed(!isSidebarCollapsed);

  useEffect(() => {
    const fetchList = async () => {
      try {
        const response = await api.get('/device/list');
        setDevices(response.data);
      } catch (error) {
        console.error('Error fetching devices:', error);
      }
    };

    fetchList();

    if (!socket.connected) {
      socket.connect();
    }

    socket.on('device_list_updated', (list) => {
      setDevices(list);
    });

    socket.on('device_status', ({ deviceId, state }) => {
      if (state) {
        setDevices(prev => prev.map(d => d.id === deviceId ? state : d));
      }
    });

    return () => {
      socket.off('device_list_updated');
      socket.off('device_status');
    };
  }, []);

  useEffect(() => {
    const handleNewMessage = ({ message }) => {
      if (!message || message.fromMe) return;
      playNotificationSound();
      notifyNewMessage({
        title: message.contactName || 'New WhatsApp message',
        body: message.body || (message.hasMedia ? 'Sent an attachment' : 'New message'),
        tag: message.chatId,
        onClick: () => { window.location.href = `/inbox?chatId=${encodeURIComponent(message.chatId)}`; }
      });
    };

    socket.on('new_message', handleNewMessage);

    return () => {
      socket.off('new_message', handleNewMessage);
    };
  }, []);

  return (
    <div className="app-container">
      {isMobile && (
        <div
          className={`sidebar-overlay ${isSidebarOpen ? 'open' : ''}`}
          onClick={() => setIsSidebarOpen(false)}
        />
      )}
      <Sidebar
        devices={devices}
        activeDeviceId={activeDeviceId}
        isMobile={isMobile}
        isOpen={isSidebarOpen}
        onClose={() => setIsSidebarOpen(false)}
        isCollapsed={isSidebarCollapsed && !isMobile}
        onToggleCollapse={toggleSidebarCollapse}
        onAskAi={() => setIsAssistantOpen(true)}
      />
      <AssistantPanel open={isAssistantOpen} onClose={closeAssistant} />
      <DepositDialog />
      <main className="main-content">
        <ImpersonationBanner />
        <AnnouncementBanner />
        <div className="main-routes">
          <Routes>
            <Route path="/" element={<Navigate to="/dashboard" replace />} />
            <Route path="/dashboard" element={<DashboardPage devices={devices} isMobile={isMobile} toggleSidebar={toggleSidebar} />} />
            <Route path="/inbox" element={<InboxPage devices={devices} activeDeviceId={activeDeviceId} setActiveDeviceId={setActiveDeviceId} isMobile={isMobile} toggleSidebar={toggleSidebar} />} />
            <Route path="/broadcast" element={<BroadcastPage devices={devices} activeDeviceId={activeDeviceId} setActiveDeviceId={setActiveDeviceId} isMobile={isMobile} toggleSidebar={toggleSidebar} />} />
            <Route path="/customers" element={<CustomersPage devices={devices} activeDeviceId={activeDeviceId} setActiveDeviceId={setActiveDeviceId} isMobile={isMobile} toggleSidebar={toggleSidebar} />} />
            <Route path="/pipelines" element={<PipelinePage devices={devices} activeDeviceId={activeDeviceId} setActiveDeviceId={setActiveDeviceId} isMobile={isMobile} toggleSidebar={toggleSidebar} />} />
            <Route path="/wa-templates" element={<WaTemplatesPage devices={devices} activeDeviceId={activeDeviceId} setActiveDeviceId={setActiveDeviceId} isMobile={isMobile} toggleSidebar={toggleSidebar} />} />
            <Route path="/chat-templates" element={<ChatTemplatesPage devices={devices} isMobile={isMobile} toggleSidebar={toggleSidebar} />} />
            <Route path="/auto-responder" element={<AutoResponderPage devices={devices} isMobile={isMobile} toggleSidebar={toggleSidebar} />} />
            <Route path="/ai-chatbot" element={<AiChatbotPage devices={devices} isMobile={isMobile} toggleSidebar={toggleSidebar} />} />
            <Route path="/agents" element={<Navigate to="/ai-chatbot" replace />} />
            <Route path="/knowledge" element={<KnowledgePage devices={devices} isMobile={isMobile} toggleSidebar={toggleSidebar} />} />
            <Route path="/connections" element={<ConnectionsPage devices={devices} isMobile={isMobile} toggleSidebar={toggleSidebar} />} />
            <Route path="/settings" element={<SettingsPage devices={devices} isMobile={isMobile} toggleSidebar={toggleSidebar} />} />
            <Route path="/billing" element={<BillingPage isMobile={isMobile} toggleSidebar={toggleSidebar} />} />
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
        </div>
      </main>
    </div>
  );
}

function App() {
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/reset-password" element={<Suspense fallback={<RouteFallback />}><ResetPasswordPage /></Suspense>} />
      <Route
        path="/ops/*"
        element={
          <ProtectedRoute>
            <Suspense fallback={<RouteFallback />}>
              <OpsApp />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/*"
        element={
          <ProtectedRoute>
            <AuthenticatedShell />
          </ProtectedRoute>
        }
      />
    </Routes>
  );
}

export default App;
