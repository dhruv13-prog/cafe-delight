import React, { useState } from 'react';
import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import { ChefHat, ExternalLink, Menu, ShieldAlert } from 'lucide-react';
import { useTadkaStore } from '../../context/TadkaStoreContext';
import { OwnerSidebar } from './OwnerSidebar';

export const OwnerLayout: React.FC = () => {
  const { db, isAuthHydrating } = useTadkaStore();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const location = useLocation();

  if (isAuthHydrating) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-stone-50 text-charcoal-950">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-forest-900 border-t-transparent" />
          <p className="text-xs font-semibold text-stone-500">Verifying owner session...</p>
        </div>
      </div>
    );
  }

  if (!db.auth.ownerAuthenticated) {
    if (db.auth.kitchenAuthenticated) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-stone-50 px-4 text-charcoal-950">
          <div className="w-full max-w-md rounded-3xl border border-stone-200 bg-white p-8 text-center shadow-xl">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-50 text-rose-600">
              <ShieldAlert className="h-7 w-7" />
            </div>
            <h1 className="mt-5 font-display text-2xl font-bold text-espresso-950">
              Access Denied
            </h1>
            <p className="mt-2 text-sm text-stone-500">
              Your account has Kitchen Manager permissions and cannot access the Owner Console.
            </p>
            <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
              <Link
                to="/kitchen"
                className="rounded-xl bg-forest-900 px-5 py-2.5 text-xs font-bold text-cream-50 hover:bg-forest-800 transition"
              >
                Return to Kitchen Dashboard
              </Link>
              <Link
                to="/owner/login"
                className="rounded-xl border border-stone-200 bg-white px-5 py-2.5 text-xs font-bold text-charcoal-900 hover:bg-stone-50 transition"
              >
                Owner Login
              </Link>
            </div>
          </div>
        </div>
      );
    }
    return <Navigate to="/owner/login" state={{ from: location.pathname }} replace />;
  }

  return (
    <div className="min-h-screen bg-stone-50 text-charcoal-950 flex">
      <OwnerSidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Admin Header */}
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-stone-200 bg-white/90 px-4 py-3 backdrop-blur-md sm:px-7 no-print">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="rounded-lg border border-stone-200 p-2 text-stone-700 hover:bg-stone-100 lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-forest-800">
                Owner Workspace
              </p>
              <p className="text-sm font-semibold text-charcoal-950">
                {db.settings.name} Management Console
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {db.tables[0] && (
              <Link
                to={`/menu/${encodeURIComponent(db.tables[0].token)}?r=${encodeURIComponent(db.settings.restaurantId)}&t=${encodeURIComponent(db.tables[0].id)}`}
                className="hidden sm:inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-bold text-charcoal-900 hover:border-forest-800"
              >
                Customer Menu <ExternalLink className="h-3.5 w-3.5" />
              </Link>
            )}
            <Link
              to="/kitchen/login"
              className="hidden sm:inline-flex items-center gap-1.5 rounded-xl border border-amber-300/60 bg-amber-50 px-3 py-1.5 text-xs font-bold text-espresso-950 hover:bg-amber-100"
            >
              <ChefHat className="h-3.5 w-3.5 text-amber-700" /> Kitchen KDS
            </Link>
            <Link
              to="/"
              className="hidden md:inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-bold text-charcoal-900 hover:border-forest-800"
            >
              Home
            </Link>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-7">
          <div className="mx-auto max-w-7xl">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
};

