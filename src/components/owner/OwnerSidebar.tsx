import React from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  BarChart3,
  LayoutDashboard,
  LogOut,
  QrCode,
  Receipt,
  Settings,
  ShoppingBag,
  Users,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { TadkaLogo } from '../brand/TadkaLogo';
import { CafeDelightLogo } from '../brand/CafeDelightLogo';
import { useTadkaStore } from '../../context/TadkaStoreContext';

interface OwnerSidebarProps {
  open: boolean;
  onClose: () => void;
}

const NAV_ITEMS = [
  { to: '/owner', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/owner/orders', label: 'Orders', icon: ShoppingBag, end: false },
  { to: '/owner/menu', label: 'Menu Management', icon: UtensilsCrossed, end: false },
  { to: '/owner/tables', label: 'Tables & QR Codes', icon: QrCode, end: false },
  { to: '/owner/receipts', label: 'Billing & Receipts', icon: Receipt, end: false },
  { to: '/owner/analytics', label: 'Analytics', icon: BarChart3, end: false },
  { to: '/owner/staff', label: 'Staff & Managers', icon: Users, end: false },
  { to: '/owner/settings', label: 'Settings', icon: Settings, end: false },
];

export const OwnerSidebar: React.FC<OwnerSidebarProps> = ({ open, onClose }) => {
  const { db, logoutOwner } = useTadkaStore();
  const navigate = useNavigate();

  const content = (
    <div className="flex h-full flex-col justify-between bg-white border-r border-stone-200 w-64">
      <div>
        <div className="flex items-center justify-between border-b border-stone-100 px-5 py-4">
          <TadkaLogo variant="dark" size="sm" showTagline />
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-stone-400 hover:bg-stone-100 lg:hidden"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="px-4 py-4">
          <div className="rounded-2xl border border-forest-800/15 bg-forest-900/5 p-3">
            <CafeDelightLogo variant="dark" compact name={db.settings.name} />
            <p className="mt-1.5 text-[11px] font-medium text-forest-800/80 truncate">
              {db.settings.address}
            </p>
          </div>
        </div>

        <nav className="space-y-1 px-3">
          {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              onClick={onClose}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition ${
                  isActive
                    ? 'bg-forest-900 text-cream-50 shadow-sm'
                    : 'text-stone-600 hover:bg-stone-100 hover:text-charcoal-950'
                }`
              }
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>
      </div>

      <div className="border-t border-stone-100 p-4 space-y-2">
        <button
          type="button"
          onClick={async () => {
            await logoutOwner();
            navigate('/');
          }}
          className="flex w-full items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-xs font-bold text-rose-700 hover:bg-rose-50 transition"
        >
          <LogOut className="h-4 w-4" /> Sign Out Owner
        </button>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block shrink-0">{content}</aside>
      {open && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div onClick={onClose} className="fixed inset-0 bg-black/40 backdrop-blur-xs" />
          <div className="relative z-10 h-full">{content}</div>
        </div>
      )}
    </>
  );
};

