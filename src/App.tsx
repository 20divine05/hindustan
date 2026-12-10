import React, { useState, useEffect, useCallback, lazy, Suspense } from 'react';
import { AuthProvider } from './contexts/AuthContext';
import { Navbar } from './components/Navbar';
import { AccessRestrictedScreen } from './components/AccessRestrictedScreen';
import { visitorService } from './services/visitorService';
import type { BusinessSettings, MeasurementSheet, AppVisitor } from './types';
import { dbService } from './services/db';
import {
  DEFAULT_BUSINESS_SETTINGS,
  applyDocumentBranding,
  loadBusinessSettings,
  saveBusinessSettings
} from './utils/businessSettings';
import {
  loadActiveView,
  saveActiveView,
  saveCalcSession,
  clearAllCalculatorSession,
  type AppNavView
} from './utils/sessionDraft';

const CalculatorPage = lazy(() =>
  import('./pages/CalculatorPage').then((m) => ({ default: m.CalculatorPage }))
);
const DashboardPage = lazy(() =>
  import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);
const HistoryPage = lazy(() =>
  import('./pages/HistoryPage').then((m) => ({ default: m.HistoryPage }))
);
const MeasurementSheetsPage = lazy(() =>
  import('./pages/MeasurementSheetsPage').then((m) => ({ default: m.MeasurementSheetsPage }))
);
const AnalyticsPage = lazy(() =>
  import('./pages/AnalyticsPage').then((m) => ({ default: m.AnalyticsPage }))
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);
const AdminDashboardPage = lazy(() =>
  import('./pages/AdminDashboardPage').then((m) => ({ default: m.AdminDashboardPage }))
);
const PublicInvoicePage = lazy(() =>
  import('./components/PublicInvoicePage').then((m) => ({ default: m.PublicInvoicePage }))
);

const PageLoadingFallback: React.FC<{ label?: string }> = ({ label = 'Loading...' }) => (
  <div style={{
    minHeight: '45vh',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '0.65rem',
    color: 'var(--text-muted, #475569)',
    fontSize: '0.88rem',
    fontWeight: 700
  }}>
    <div style={{
      width: '32px',
      height: '32px',
      borderRadius: '50%',
      border: '3px solid rgba(100, 116, 139, 0.2)',
      borderTopColor: 'var(--primary-800, #1e293b)',
      animation: 'spin 0.7s linear infinite'
    }} />
    <span>{label}</span>
  </div>
);

const MainApp: React.FC<{ onNavigateToAdmin?: () => void }> = ({ onNavigateToAdmin }) => {
  const [currentView, setCurrentView] = useState<AppNavView>(() => loadActiveView() || 'calculator');
  const [activeSheet, setActiveSheet] = useState<MeasurementSheet | null>(null);

  useEffect(() => {
    saveActiveView(currentView);
  }, [currentView]);

  // Business settings state
  const [settings, setSettings] = useState<BusinessSettings>(() => loadBusinessSettings());

  useEffect(() => {
    applyDocumentBranding(settings);
  }, [settings]);

  const handleUpdateSettings = (newSettings: BusinessSettings) => {
    const saved = saveBusinessSettings(newSettings);
    setSettings(saved);
  };

  // Purge any legacy demo draft from previous sessions on startup
  useEffect(() => {
    const draft = dbService.loadDraft();
    if (draft?.items?.some((it) => it.woodType === 'Teak Wood Batten' || it.woodType === 'Pine Plank')) {
      dbService.clearDraft();
      clearAllCalculatorSession();
    }
  }, []);

  const handleOpenSheet = (sheet: MeasurementSheet) => {
    dbService.saveDraft(sheet);
    clearAllCalculatorSession();
    saveCalcSession({
      sheetId: sheet.id,
      currentStep: 6,
      roundLogStage: 'entry',
      hasProceededPastStep1: true,
      isSheetPersisted: true,
      scrollY: 0
    });
    setActiveSheet(sheet);
    setCurrentView('calculator');
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleNewSheet = () => {
    dbService.clearDraft();
    clearAllCalculatorSession();
    setActiveSheet(null);
    setCurrentView('calculator');
  };

  return (
    <div className="app-container">
      <Navbar
        currentView={currentView}
        onNavigate={(view) => {
          if (view === 'calculator' && currentView !== 'calculator') {
            // Keep active sheet if set
          }
          setCurrentView(view);
        }}
        onNavigateToAdmin={onNavigateToAdmin}
        activeSheetName={activeSheet?.sheetName}
        businessSettings={settings}
      />

      <main className="main-content">
        <Suspense fallback={<PageLoadingFallback />}>
          {currentView === 'dashboard' && (
            <DashboardPage
              onNewSheet={handleNewSheet}
              onOpenSheet={handleOpenSheet}
              onViewAllSheets={() => setCurrentView('history')}
              businessSettings={settings}
            />
          )}

          {currentView === 'calculator' && (
            <CalculatorPage
              sheetToEdit={activeSheet}
              onSaved={(savedSheet) => {
                setActiveSheet(savedSheet);
              }}
              onNewSheet={() => setActiveSheet(null)}
              businessSettings={settings}
            />
          )}

          {currentView === 'history' && (
            <HistoryPage
              onOpenSheet={handleOpenSheet}
              onNewSheet={handleNewSheet}
              onSheetUpdated={(updatedSheet) => {
                setActiveSheet((prev) => (prev?.id === updatedSheet.id ? updatedSheet : prev));
              }}
              businessSettings={settings}
              onUpdateSettings={handleUpdateSettings}
            />
          )}

          {currentView === 'measurement_sheets' && (
            <MeasurementSheetsPage
              businessSettings={settings}
              onSheetUpdated={(updatedSheet) => {
                setActiveSheet((prev) => (prev?.id === updatedSheet.id ? updatedSheet : prev));
              }}
            />
          )}

          {currentView === 'analytics' && (
            <AnalyticsPage
              onOpenSheet={handleOpenSheet}
              onSheetUpdated={(updatedSheet) => {
                setActiveSheet((prev) => (prev?.id === updatedSheet.id ? updatedSheet : prev));
              }}
              businessSettings={settings}
            />
          )}

          {currentView === 'settings' && (
            <SettingsPage
              settings={settings}
              onUpdateSettings={handleUpdateSettings}
            />
          )}
        </Suspense>
      </main>

      {/* Footer */}
      <footer className="app-footer no-print">
        <div className="app-footer-inner">
          <div className="app-footer-brand">
            <img
              src={settings.logoDataUrl || '/logo-icon-transparent.png'}
              alt="Logo"
              className="app-footer-logo"
            />
            <span>
              {settings.companyName || DEFAULT_BUSINESS_SETTINGS.companyName}
              {settings.sinceBadge ? ` • ${settings.sinceBadge}` : ''}
            </span>
            {onNavigateToAdmin && (
              <a
                href="/admin"
                onClick={(e) => {
                  if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                    e.preventDefault();
                    onNavigateToAdmin();
                  }
                }}
                style={{
                  color: 'var(--text-muted)',
                  fontSize: '0.78rem',
                  textDecoration: 'underline',
                  cursor: 'pointer',
                  marginLeft: '0.5rem'
                }}
              >
                Admin
              </a>
            )}
          </div>
          <div className="app-footer-formula">
            CFT = (L &times; W &times; T &times; Pcs) / 144
          </div>
        </div>
      </footer>
    </div>
  );
};

export function App() {
  const [publicInvoiceId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('invoice');
  });

  const [isAdminRoute, setIsAdminRoute] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const path = window.location.pathname.toLowerCase();
    const hash = window.location.hash.toLowerCase();
    const search = window.location.search.toLowerCase();
    return path.startsWith('/admin') || hash.includes('admin') || search.includes('admin');
  });

  const [visitor, setVisitor] = useState<AppVisitor | null>(null);
  const [visitorStatus, setVisitorStatus] = useState<'checking' | 'approved' | 'restricted'>('checking');

  // Detect URL change
  useEffect(() => {
    const handleUrlChange = () => {
      const path = window.location.pathname.toLowerCase();
      const hash = window.location.hash.toLowerCase();
      const search = window.location.search.toLowerCase();
      setIsAdminRoute(path.startsWith('/admin') || hash.includes('admin') || search.includes('admin'));
    };

    window.addEventListener('popstate', handleUrlChange);
    window.addEventListener('hashchange', handleUrlChange);
    return () => {
      window.removeEventListener('popstate', handleUrlChange);
      window.removeEventListener('hashchange', handleUrlChange);
    };
  }, []);

  // Verify visitor on regular routes
  const verifyVisitor = useCallback(async () => {
    try {
      const { visitor: checkedVisitor, isApproved } = await visitorService.checkOrRegisterVisitor();
      setVisitor(checkedVisitor);
      setVisitorStatus(isApproved ? 'approved' : 'restricted');
    } catch (err) {
      console.warn('Visitor verification warning:', err);
      setVisitorStatus('restricted');
    }
  }, []);

  const [initialBiz] = useState<BusinessSettings>(() => loadBusinessSettings());

  useEffect(() => {
    applyDocumentBranding(initialBiz);
  }, [initialBiz]);

  useEffect(() => {
    if (!isAdminRoute && !publicInvoiceId) {
      verifyVisitor();
    }
  }, [isAdminRoute, publicInvoiceId, verifyVisitor]);

  // 0. Public Read-Only Shared Invoice PDF Route (from WhatsApp invoice link)
  if (publicInvoiceId) {
    return (
      <Suspense fallback={<PageLoadingFallback label="Loading..." />}>
        <PublicInvoicePage sheetId={publicInvoiceId} businessSettings={initialBiz} />
      </Suspense>
    );
  }

  const handleNavigateToAdmin = () => {
    window.history.pushState({}, '', '/admin');
    setIsAdminRoute(true);
  };

  const handleBackToApp = () => {
    window.history.pushState({}, '', '/');
    setIsAdminRoute(false);
    verifyVisitor();
  };

  // 1. Dedicated /admin Route (Password Protected)
  if (isAdminRoute) {
    return (
      <Suspense fallback={<PageLoadingFallback label="Loading Admin..." />}>
        <AdminDashboardPage onBackToApp={handleBackToApp} />
      </Suspense>
    );
  }

  // 2. Checking visitor credentials
  if (visitorStatus === 'checking') {
    return (
      <div style={{
        minHeight: '100vh',
        backgroundColor: '#0f172a',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        alignItems: 'center',
        color: '#ffffff',
        fontFamily: 'Inter, system-ui, sans-serif',
        padding: '1.5rem',
        textAlign: 'center'
      }}>
        <div style={{
          width: '46px',
          height: '46px',
          borderRadius: '50%',
          border: '3px solid rgba(255,255,255,0.1)',
          borderTopColor: '#38bdf8',
          animation: 'spin 0.8s linear infinite',
          marginBottom: '1.25rem'
        }} />
        <h2 style={{ fontSize: '1.2rem', fontWeight: 800, margin: '0 0 0.4rem', letterSpacing: '-0.02em' }}>
          {initialBiz.companyName}
        </h2>
        <p style={{ fontSize: '0.84rem', color: '#94a3b8', margin: 0 }}>
          Verifying visitor authorization &amp; credentials...
        </p>
      </div>
    );
  }

  // 3. Visitor status is 'pending' or 'blocked': Show Access Restricted Screen
  if (visitorStatus === 'restricted' || visitor?.status !== 'approved') {
    return (
      <AccessRestrictedScreen
        visitor={visitor}
        onRefresh={verifyVisitor}
        onNavigateToAdmin={handleNavigateToAdmin}
      />
    );
  }

  // 4. Approved: Render full timber calculation app untouched
  return (
    <AuthProvider>
      <MainApp onNavigateToAdmin={handleNavigateToAdmin} />
    </AuthProvider>
  );
}

export default App;
