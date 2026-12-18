import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { TadkaStoreProvider } from './context/TadkaStoreContext';
import { ToastContainer } from './components/brand/ToastContainer';

import { LandingPage } from './pages/LandingPage';
import { CustomerMenuPage } from './pages/customer/CustomerMenuPage';
import { CustomerCartPage } from './pages/customer/CustomerCartPage';
import { CustomerOrdersPage } from './pages/customer/CustomerOrdersPage';

import { KitchenLoginPage } from './pages/kitchen/KitchenLoginPage';
import { KitchenDashboardPage } from './pages/kitchen/KitchenDashboardPage';

import { OwnerLoginPage } from './pages/owner/OwnerLoginPage';
import { OwnerLayout } from './components/owner/OwnerLayout';
import { OwnerOverviewPage } from './pages/owner/OwnerOverviewPage';
import { OwnerOrdersPage } from './pages/owner/OwnerOrdersPage';
import { OwnerMenuPage } from './pages/owner/OwnerMenuPage';
import { OwnerTablesPage } from './pages/owner/OwnerTablesPage';
import { OwnerReceiptsPage } from './pages/owner/OwnerReceiptsPage';
import { OwnerAnalyticsPage } from './pages/owner/OwnerAnalyticsPage';
import { OwnerStaffPage } from './pages/owner/OwnerStaffPage';
import { OwnerSettingsPage } from './pages/owner/OwnerSettingsPage';

export function App() {
  return (
    <TadkaStoreProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<LandingPage />} />

          {/* Customer QR Ordering Experience */}
          <Route path="/menu/:tableToken" element={<CustomerMenuPage />} />
          <Route path="/menu/:tableToken/cart" element={<CustomerCartPage />} />
          <Route path="/menu/:tableToken/orders" element={<CustomerOrdersPage />} />

          {/* Kitchen Display System */}
          <Route path="/kitchen/login" element={<KitchenLoginPage />} />
          <Route path="/kitchen" element={<KitchenDashboardPage />} />

          {/* Restaurant Owner SaaS Dashboard */}
          <Route path="/owner/login" element={<OwnerLoginPage />} />
          <Route path="/owner" element={<OwnerLayout />}>
            <Route index element={<OwnerOverviewPage />} />
            <Route path="orders" element={<OwnerOrdersPage />} />
            <Route path="menu" element={<OwnerMenuPage />} />
            <Route path="tables" element={<OwnerTablesPage />} />
            <Route path="receipts" element={<OwnerReceiptsPage />} />
            <Route path="analytics" element={<OwnerAnalyticsPage />} />
            <Route path="staff" element={<OwnerStaffPage />} />
            <Route path="settings" element={<OwnerSettingsPage />} />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        <ToastContainer />
      </BrowserRouter>
    </TadkaStoreProvider>
  );
}

export default App;
