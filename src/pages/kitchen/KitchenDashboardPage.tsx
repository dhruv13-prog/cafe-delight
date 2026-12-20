import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import {
  BellRing,
  Check,
  ChefHat,
  Clock,
  Columns3,
  Flame,
  LayoutGrid,
  LogOut,
  Maximize2,
  Minimize2,
  PackageX,
  Search,
  ShieldAlert,
  Table2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useTadkaStore } from '../../context/TadkaStoreContext';
import type { Order, OrderStatus, OrderType } from '../../types/domain';
import { formatClockTime, formatCurrency } from '../../utils/formatters';
import { KdsOrderCard } from '../../components/kitchen/KdsOrderCard';
import {
  playNewOrderSound,
  playWaiterCallSound,
  unlockKitchenAudio,
} from '../../utils/kitchenSounds';

const KITCHEN_SOUND_STORAGE_KEY = 'tadka_kitchen_sound_enabled';

type FilterTab = 'active' | OrderStatus;
type ViewMode = 'grid' | 'board';
type DateRangeFilter = 'all' | 'today' | 'yesterday' | '7d';

const BOARD_COLUMNS: { status: OrderStatus; title: string; dotCls: string }[] = [
  { status: 'new', title: '1. New Orders', dotCls: 'bg-rose-500' },
  { status: 'accepted', title: '2. Accepted', dotCls: 'bg-amber-400' },
  { status: 'preparing', title: '3. Preparing', dotCls: 'bg-orange-500' },
  { status: 'ready', title: '4. Ready / Served', dotCls: 'bg-emerald-500' },
];

export const KitchenDashboardPage: React.FC = () => {
  const {
    db,
    isLiveBackend,
    isAuthHydrating,
    isStaffHydrating,
    updateOrderStatus,
    toggleOrderItemPrepared,
    updateOrderEstimatedMinutes,
    toggleOrderPriority,
    acknowledgeWaiterCall,
    resolveWaiterCall,
    resolveAllWaiterCalls,
    toggleMenuItemAvailability,
    logoutKitchen,
  } = useTadkaStore();
  const navigate = useNavigate();

  const [filter, setFilter] = useState<FilterTab>('active');
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [orderTypeFilter, setOrderTypeFilter] = useState<'All' | OrderType>('All');
  const [dateFilter, setDateFilter] = useState<DateRangeFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [stockDrawerOpen, setStockDrawerOpen] = useState(false);
  const [tablesDrawerOpen, setTablesDrawerOpen] = useState(false);
  const [showBatchPrep, setShowBatchPrep] = useState(true);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem(KITCHEN_SOUND_STORAGE_KEY);
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [nowClock, setNowClock] = useState(() => new Date());

  const knownOrderIdsRef = useRef<Set<string> | null>(null);
  const knownWaiterCallIdsRef = useRef<Set<string> | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(KITCHEN_SOUND_STORAGE_KEY, String(soundEnabled));
    } catch {
      // ignore storage failures
    }
  }, [soundEnabled]);

  useEffect(() => {
    if (!db.auth.kitchenAuthenticated || !soundEnabled) return;
    const handleGesture = () => unlockKitchenAudio();
    window.addEventListener('pointerdown', handleGesture, { passive: true });
    window.addEventListener('keydown', handleGesture, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', handleGesture);
      window.removeEventListener('keydown', handleGesture);
    };
  }, [db.auth.kitchenAuthenticated, soundEnabled]);

  useEffect(() => {
    if (!db.auth.kitchenAuthenticated) {
      knownOrderIdsRef.current = null;
      knownWaiterCallIdsRef.current = null;
      return;
    }

    if (knownOrderIdsRef.current === null || knownWaiterCallIdsRef.current === null) {
      if (isAuthHydrating || isStaffHydrating) return;
      knownOrderIdsRef.current = new Set(db.orders.map((o) => o.id));
      knownWaiterCallIdsRef.current = new Set(db.waiterCalls.map((c) => c.id));
      return;
    }

    let hasNewOrder = false;
    for (const order of db.orders) {
      if (!knownOrderIdsRef.current.has(order.id)) {
        knownOrderIdsRef.current.add(order.id);
        if (order.status === 'new') {
          hasNewOrder = true;
        }
      }
    }

    let hasNewWaiterCall = false;
    for (const call of db.waiterCalls) {
      if (!knownWaiterCallIdsRef.current.has(call.id)) {
        knownWaiterCallIdsRef.current.add(call.id);
        if (call.status !== 'resolved') {
          hasNewWaiterCall = true;
        }
      }
    }

    if (!soundEnabled) return;

    if (hasNewOrder) {
      playNewOrderSound();
    }
    if (hasNewWaiterCall) {
      playWaiterCallSound(0.85, hasNewOrder ? 0.5 : 0);
    }
  }, [
    db.auth.kitchenAuthenticated,
    db.orders,
    db.waiterCalls,
    isAuthHydrating,
    isStaffHydrating,
    soundEnabled,
  ]);

  useEffect(() => {
    const id = window.setInterval(() => setNowClock(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const counts = useMemo(() => {
    const map: Record<OrderStatus, number> = {
      new: 0,
      accepted: 0,
      preparing: 0,
      ready: 0,
      served: 0,
      completed: 0,
      cancelled: 0,
    };
    db.orders.forEach((o) => {
      map[o.status] = (map[o.status] ?? 0) + 1;
    });
    return map;
  }, [db.orders]);

  const matchingOrders = useMemo(() => {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const yesterdayStart = todayStart - 86_400_000;
    const sevenDaysStart = todayStart - 7 * 86_400_000;

    return db.orders
      .filter((o) => {
        if (orderTypeFilter !== 'All' && o.orderType !== orderTypeFilter) return false;
        const createdMs = new Date(o.createdAt).getTime();
        if (dateFilter === 'today' && createdMs < todayStart) return false;
        if (dateFilter === 'yesterday' && (createdMs < yesterdayStart || createdMs >= todayStart)) {
          return false;
        }
        if (dateFilter === '7d' && createdMs < sevenDaysStart) return false;

        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase();
          const hasDish = o.items.some((i) => i.name.toLowerCase().includes(q));
          return (
            o.orderNumber.toLowerCase().includes(q) ||
            String(o.tableNumber).includes(q) ||
            o.customerName.toLowerCase().includes(q) ||
            hasDish
          );
        }
        return true;
      })
      .sort((a, b) => {
        const aTerm = a.status === 'completed' || a.status === 'cancelled';
        const bTerm = b.status === 'completed' || b.status === 'cancelled';
        if (!aTerm && !bTerm && a.priority !== b.priority) {
          return a.priority === 'rush' ? -1 : 1;
        }
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });
  }, [db.orders, orderTypeFilter, dateFilter, searchQuery]);

  const filteredOrders = useMemo(() => {
    return matchingOrders.filter((o) => {
      if (filter === 'active') return o.status !== 'completed' && o.status !== 'cancelled';
      return o.status === filter;
    });
  }, [matchingOrders, filter]);

  const batchPrepItems = useMemo(() => {
    const map = new Map<string, number>();
    db.orders
      .filter((o) => o.status === 'new' || o.status === 'accepted' || o.status === 'preparing')
      .forEach((o) => {
        o.items.forEach((i) => {
          if (!i.isPrepared) {
            map.set(i.name, (map.get(i.name) ?? 0) + i.quantity);
          }
        });
      });
    return Array.from(map.entries())
      .map(([name, qty]) => ({ name, qty }))
      .sort((a, b) => b.qty - a.qty);
  }, [db.orders]);

  if (isAuthHydrating) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-charcoal-950 text-cream-50">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-amber-400 border-t-transparent" />
          <p className="text-xs font-semibold text-stone-400">Verifying kitchen session...</p>
        </div>
      </div>
    );
  }

  if (!db.auth.kitchenAuthenticated) {
    if (db.auth.ownerAuthenticated) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-charcoal-950 px-4 text-cream-50">
          <div className="w-full max-w-md rounded-3xl border border-white/10 bg-charcoal-900 p-8 text-center shadow-2xl">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-500/20 text-rose-400">
              <ShieldAlert className="h-7 w-7" />
            </div>
            <h1 className="mt-5 font-display text-2xl font-bold text-cream-50">
              Access Denied
            </h1>
            <p className="mt-2 text-sm text-stone-400">
              Owner accounts cannot access the Kitchen Manager dashboard. Sign in with a Kitchen Manager account.
            </p>
            <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
              <Link
                to="/owner"
                className="rounded-xl bg-amber-gold px-5 py-2.5 text-xs font-bold text-espresso-950 hover:bg-amber-warm transition"
              >
                Return to Owner Dashboard
              </Link>
              <Link
                to="/kitchen/login"
                className="rounded-xl border border-white/15 bg-white/5 px-5 py-2.5 text-xs font-bold text-cream-100 hover:bg-white/10 transition"
              >
                Kitchen Login
              </Link>
            </div>
          </div>
        </div>
      );
    }
    return <Navigate to="/kitchen/login" replace />;
  }

  const selectedOrder: Order | null =
    db.orders.find((o) => o.id === selectedOrderId) ?? null;

  const activeWaiterCalls = db.waiterCalls.filter((c) => c.status !== 'resolved');
  const soldOutCount = db.menuItems.filter((m) => !m.available).length;
  const activeCount = counts.new + counts.accepted + counts.preparing + counts.ready + counts.served;

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
        setIsFullscreen(true);
      } else {
        await document.exitFullscreen();
        setIsFullscreen(false);
      }
    } catch {
      // ignore
    }
  };

  const tabs: { key: FilterTab; label: string; count: number }[] = [
    { key: 'active', label: 'All Active', count: activeCount },
    { key: 'new', label: 'New', count: counts.new },
    { key: 'accepted', label: 'Accepted', count: counts.accepted },
    { key: 'preparing', label: 'Preparing', count: counts.preparing },
    { key: 'ready', label: 'Ready', count: counts.ready },
    { key: 'served', label: 'Served', count: counts.served },
    { key: 'completed', label: 'Completed', count: counts.completed },
    { key: 'cancelled', label: 'Cancelled', count: counts.cancelled },
  ];

  return (
    <div className="min-h-screen bg-charcoal-950 text-cream-50 flex flex-col">
      {/* Top Kitchen Manager Header */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-charcoal-900 px-4 py-3 sm:px-6">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500 text-espresso-950">
              <ChefHat className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-extrabold tracking-tight text-white sm:text-lg">
                  {db.settings.name} — Kitchen Manager
                </h1>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-[11px] font-bold text-emerald-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  {isLiveBackend ? 'REALTIME' : 'LIVE'}
                </span>
              </div>
              <p className="text-xs text-stone-400">
                Accept, prepare, complete orders, manage table occupancy &amp; waiter requests
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="hidden lg:inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-charcoal-950 px-3 py-2 font-mono text-xs font-bold text-amber-300">
              <Clock className="h-3.5 w-3.5" />
              {nowClock.toLocaleTimeString('en-IN', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })}
            </span>

            {/* Grid vs Kanban Board toggle */}
            <div className="inline-flex rounded-xl border border-white/15 bg-charcoal-950 p-1">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                  viewMode === 'grid' ? 'bg-amber-gold text-espresso-950' : 'text-stone-300'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" /> Grid
              </button>
              <button
                type="button"
                onClick={() => setViewMode('board')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                  viewMode === 'board' ? 'bg-amber-gold text-espresso-950' : 'text-stone-300'
                }`}
              >
                <Columns3 className="h-3.5 w-3.5" /> Board
              </button>
            </div>

            <button
              type="button"
              onClick={() => setTablesDrawerOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-charcoal-800 px-3 py-2 text-xs font-bold text-cream-100 hover:bg-charcoal-800/80"
            >
              <Table2 className="h-4 w-4 text-amber-300" />
              <span>Tables ({db.tables.filter((t) => t.status === 'occupied').length}/{db.tables.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setStockDrawerOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-charcoal-800 px-3 py-2 text-xs font-bold text-cream-100 hover:bg-charcoal-800/80"
            >
              <PackageX className="h-4 w-4 text-amber-300" />
              <span>86 / Stock</span>
              {soldOutCount > 0 && (
                <span className="rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-extrabold text-white">
                  {soldOutCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                const next = !soundEnabled;
                setSoundEnabled(next);
                if (next) {
                  unlockKitchenAudio();
                  playNewOrderSound();
                }
              }}
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/15 bg-charcoal-800 text-cream-100 hover:bg-charcoal-800/80"
              title={soundEnabled ? 'Mute Order & Waiter Alerts' : 'Unmute Order & Waiter Alerts'}
            >
              {soundEnabled ? <Volume2 className="h-4 w-4 text-amber-300" /> : <VolumeX className="h-4 w-4 text-stone-400" />}
            </button>

            <button
              type="button"
              onClick={toggleFullscreen}
              className="hidden sm:flex h-9 w-9 items-center justify-center rounded-xl border border-white/15 bg-charcoal-800 text-cream-100 hover:bg-charcoal-800/80"
              title="Toggle Full-Screen Mode"
            >
              {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={async () => {
                await logoutKitchen();
                navigate('/');
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-charcoal-800 px-3 py-2 text-xs font-bold text-stone-200 hover:bg-rose-500/20 hover:text-rose-200 transition"
            >
              <LogOut className="h-3.5 w-3.5" />
              Exit
            </button>
          </div>
        </div>

        {/* Filter, Date, Search & Order-Type Bar */}
        <div className="mx-auto mt-3 flex max-w-[1600px] flex-wrap items-center justify-between gap-3">
          {viewMode === 'grid' ? (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {tabs.map((tab) => {
                const active = filter === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setFilter(tab.key)}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition ${
                      active
                        ? 'bg-white text-charcoal-950 shadow'
                        : 'bg-charcoal-800 text-stone-300 hover:bg-charcoal-800/70'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`rounded-md px-1.5 py-0.5 font-mono text-[11px] ${
                        active
                          ? 'bg-charcoal-950 text-amber-300'
                          : 'bg-charcoal-950/60 text-stone-300'
                      }`}
                    >
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="flex items-center gap-2 text-xs font-semibold text-stone-300">
              <Flame className="h-4 w-4 text-amber-400" />
              <span>Live Kitchen Pipeline — {activeCount} active orders</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search order #, table, dish..."
                className="w-44 sm:w-52 rounded-xl border border-white/15 bg-charcoal-950 py-1.5 pl-8 pr-3 text-xs text-white placeholder:text-stone-500 focus:border-amber-400 focus:outline-none"
              />
            </div>

            <select
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value as DateRangeFilter)}
              className="rounded-xl border border-white/15 bg-charcoal-950 px-3 py-1.5 text-xs font-bold text-cream-100"
            >
              <option value="all">All Dates</option>
              <option value="today">Today</option>
              <option value="yesterday">Yesterday</option>
              <option value="7d">Last 7 Days</option>
            </select>

            <select
              value={orderTypeFilter}
              onChange={(e) => setOrderTypeFilter(e.target.value as 'All' | OrderType)}
              className="rounded-xl border border-white/15 bg-charcoal-950 px-3 py-1.5 text-xs font-bold text-cream-100"
            >
              <option value="All">All Types</option>
              <option value="Dine-In">Dine-In</option>
              <option value="Takeaway">Takeaway</option>
            </select>

            <button
              type="button"
              onClick={() => setShowBatchPrep((b) => !b)}
              className={`rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
                showBatchPrep
                  ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                  : 'border-white/15 bg-charcoal-800 text-stone-300'
              }`}
            >
              Prep Queue ({batchPrepItems.reduce((s, x) => s + x.qty, 0)})
            </button>
          </div>
        </div>
      </header>

      {/* Batch Prep Queue Strip */}
      {showBatchPrep && batchPrepItems.length > 0 && (
        <div className="border-b border-white/10 bg-charcoal-900/70 px-4 py-2.5 sm:px-6">
          <div className="mx-auto flex max-w-[1600px] items-center gap-2.5 overflow-x-auto">
            <span className="shrink-0 text-[11px] font-extrabold uppercase tracking-wider text-amber-300">
              All-Day Prep Queue:
            </span>
            {batchPrepItems.map((item) => (
              <span
                key={item.name}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-white/10 bg-charcoal-950 px-2.5 py-1 text-xs"
              >
                <span className="font-mono font-extrabold text-amber-300">{item.qty}×</span>
                <span className="font-medium text-stone-200">{item.name}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Pending / Acknowledged Table Waiter Alerts Strip */}
      {activeWaiterCalls.length > 0 && (
        <div className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-2.5 sm:px-6">
          <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-amber-300">
              <BellRing className="h-4 w-4 animate-bounce" />
              Waiter &amp; Bill Requests ({activeWaiterCalls.length}):
            </span>
            <button
              type="button"
              onClick={() => void resolveAllWaiterCalls()}
              className="inline-flex items-center gap-1 rounded-full border border-rose-400/40 bg-rose-500/20 px-3 py-1 text-[11px] font-bold text-rose-200 hover:bg-rose-500/30 transition"
            >
              <X className="h-3 w-3" /> Clear All
            </button>
            {activeWaiterCalls.map((call) => (
              <div
                key={call.id}
                className="inline-flex items-center gap-2 rounded-full border border-amber-400/30 bg-charcoal-900 px-3 py-1 text-xs"
              >
                <span className="font-bold text-amber-300">T{call.tableNumber}</span>
                <span className="text-stone-200">{call.reason}</span>
                {call.status === 'pending' && (
                  <button
                    type="button"
                    onClick={() => void acknowledgeWaiterCall(call.id)}
                    className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[11px] font-bold text-amber-200 hover:bg-amber-500/30"
                  >
                    Acknowledge
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void resolveWaiterCall(call.id)}
                  className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[11px] font-bold text-emerald-300 hover:bg-emerald-500/30"
                >
                  <Check className="h-3 w-3" /> Resolve
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Main Workspace: Grid or 4-Column Kanban Board */}
      <main className="mx-auto w-full max-w-[1600px] flex-1 p-4 sm:p-6">
        {viewMode === 'board' ? (
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-4">
            {BOARD_COLUMNS.map((col) => {
              const colOrders = matchingOrders.filter((o) =>
                col.status === 'ready'
                  ? o.status === 'ready' || o.status === 'served'
                  : o.status === col.status,
              );
              return (
                <section
                  key={col.status}
                  className="flex flex-col rounded-2xl border border-white/10 bg-charcoal-900/55 p-3.5"
                >
                  <div className="mb-3 flex items-center justify-between px-1">
                    <div className="flex items-center gap-2">
                      <span className={`h-2.5 w-2.5 rounded-full ${col.dotCls}`} />
                      <h2 className="text-sm font-extrabold text-white">{col.title}</h2>
                    </div>
                    <span className="rounded-md bg-charcoal-950 px-2 py-0.5 font-mono text-xs font-bold text-amber-300">
                      {colOrders.length}
                    </span>
                  </div>

                  <div className="space-y-4">
                    {colOrders.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-white/10 py-10 text-center text-xs text-stone-500">
                        No orders here
                      </div>
                    ) : (
                      colOrders.map((order) => (
                        <KdsOrderCard
                          key={order.id}
                          order={order}
                          currencySymbol={db.settings.currencySymbol}
                          onAdvanceStatus={(id, next, note) => void updateOrderStatus(id, next, note)}
                          onToggleItemPrepared={(id, idx) => void toggleOrderItemPrepared(id, idx)}
                          onTogglePriority={(id) => void toggleOrderPriority(id)}
                          onViewDetails={(o) => setSelectedOrderId(o.id)}
                        />
                      ))
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        ) : filteredOrders.length === 0 ? (
          <div className="mt-12 rounded-3xl border border-dashed border-white/15 bg-charcoal-900/60 p-14 text-center">
            <ChefHat className="mx-auto h-12 w-12 text-stone-600" />
            <h2 className="mt-4 text-xl font-bold text-white">No tickets in this queue</h2>
            <p className="mt-1 text-sm text-stone-400">
              Incoming QR table orders appear here automatically in real time.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {filteredOrders.map((order) => (
              <KdsOrderCard
                key={order.id}
                order={order}
                currencySymbol={db.settings.currencySymbol}
                onAdvanceStatus={(id, next, note) => void updateOrderStatus(id, next, note)}
                onToggleItemPrepared={(id, idx) => void toggleOrderItemPrepared(id, idx)}
                onTogglePriority={(id) => void toggleOrderPriority(id)}
                onViewDetails={(o) => setSelectedOrderId(o.id)}
              />
            ))}
          </div>
        )}
      </main>

      {/* Order Details, History & Full Control Modal */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            onClick={() => setSelectedOrderId(null)}
            className="fixed inset-0 bg-black/75 backdrop-blur-sm"
          />
          <div className="relative z-10 w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-3xl bg-white p-6 text-charcoal-950 shadow-2xl">
            <div className="flex items-start justify-between border-b border-stone-200 pb-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xl font-extrabold text-charcoal-950">
                    {selectedOrder.orderNumber}
                  </span>
                  <span className="rounded-full bg-forest-900 px-2.5 py-0.5 text-xs font-bold text-amber-300">
                    Table {String(selectedOrder.tableNumber).padStart(2, '0')}
                  </span>
                </div>
                <p className="mt-1 text-xs text-stone-500">
                  {selectedOrder.customerName} • {selectedOrder.orderType} •{' '}
                  {formatClockTime(selectedOrder.createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrderId(null)}
                className="rounded-full p-1.5 text-stone-400 hover:bg-stone-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Direct Kitchen Stage Controls */}
            <div className="mt-4">
              <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-stone-500">
                Set Kitchen Status
              </p>
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5">
                {(
                  [
                    { key: 'new', label: 'New' },
                    { key: 'accepted', label: 'Accepted' },
                    { key: 'preparing', label: 'Preparing' },
                    { key: 'ready', label: 'Ready' },
                    { key: 'served', label: 'Served' },
                    { key: 'completed', label: 'Completed' },
                    { key: 'cancelled', label: 'Cancel' },
                  ] as const
                ).map((st) => (
                  <button
                    key={st.key}
                    type="button"
                    onClick={() => void updateOrderStatus(selectedOrder.id, st.key)}
                    className={`rounded-xl py-2 text-xs font-bold transition ${
                      selectedOrder.status === st.key
                        ? st.key === 'cancelled'
                          ? 'bg-rose-600 text-white shadow'
                          : 'bg-charcoal-950 text-amber-300 shadow'
                        : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Prep ETA Adjuster */}
            <div className="mt-4 flex items-center justify-between rounded-xl bg-stone-50 px-3.5 py-2.5 text-xs">
              <span className="font-semibold text-stone-600">
                Estimated Prep Time:{' '}
                <strong className="text-charcoal-950">{selectedOrder.estimatedMinutes} mins</strong>
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    void updateOrderEstimatedMinutes(
                      selectedOrder.id,
                      selectedOrder.estimatedMinutes - 5,
                    )
                  }
                  className="rounded-lg border border-stone-200 bg-white px-2.5 py-1 font-bold hover:bg-stone-100"
                >
                  -5m
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void updateOrderEstimatedMinutes(
                      selectedOrder.id,
                      selectedOrder.estimatedMinutes + 5,
                    )
                  }
                  className="rounded-lg border border-stone-200 bg-white px-2.5 py-1 font-bold hover:bg-stone-100"
                >
                  +5m
                </button>
              </div>
            </div>

            {/* Items Checklist */}
            <div className="mt-4 space-y-2 max-h-56 overflow-y-auto">
              {selectedOrder.items.map((item, idx) => (
                <div
                  key={`${item.menuItemId}-${idx}`}
                  onClick={() => void toggleOrderItemPrepared(selectedOrder.id, idx)}
                  className={`cursor-pointer flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-sm transition ${
                    item.isPrepared
                      ? 'border-emerald-200 bg-emerald-50'
                      : 'border-stone-200 bg-stone-50'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <input
                      type="checkbox"
                      checked={Boolean(item.isPrepared)}
                      onChange={() => {}}
                      className="mt-1 h-4 w-4 rounded text-emerald-600"
                    />
                    <div>
                      <p className={`font-bold ${item.isPrepared ? 'line-through text-stone-500' : ''}`}>
                        {item.quantity}× {item.name}
                      </p>
                      {item.selectedCustomizations.length > 0 && (
                        <p className="text-xs text-forest-800">
                          {item.selectedCustomizations.map((c) => c.label).join(', ')}
                        </p>
                      )}
                      {item.specialInstructions && (
                        <p className="text-xs font-semibold text-amber-800">
                          Note: {item.specialInstructions}
                        </p>
                      )}
                    </div>
                  </div>
                  <span className="font-semibold">
                    {formatCurrency(item.unitPrice * item.quantity, db.settings.currencySymbol)}
                  </span>
                </div>
              ))}
            </div>

            {/* Status History Timeline */}
            {selectedOrder.statusHistory && selectedOrder.statusHistory.length > 0 && (
              <div className="mt-4 rounded-xl border border-stone-200 bg-stone-50 p-3">
                <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-stone-500">
                  Order Status History
                </p>
                <div className="space-y-1.5 text-xs">
                  {selectedOrder.statusHistory.map((h) => (
                    <div key={h.id} className="flex items-center justify-between text-stone-600">
                      <span className="font-semibold capitalize text-charcoal-900">
                        {h.toStatus}
                        {h.note ? ` — ${h.note}` : ''}
                      </span>
                      <span className="font-mono text-[11px] text-stone-400">
                        {formatClockTime(h.createdAt)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="mt-4 flex items-center justify-between border-t border-stone-200 pt-4 text-sm">
              <span className="text-stone-500">
                {selectedOrder.paymentMethod} • {selectedOrder.paymentStatus}
              </span>
              <span className="font-extrabold text-charcoal-950">
                {formatCurrency(selectedOrder.total, db.settings.currencySymbol)}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Table Occupancy & Active Orders Drawer */}
      {tablesDrawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            onClick={() => setTablesDrawerOpen(false)}
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
          />
          <div className="relative z-10 flex h-full w-full max-w-md flex-col bg-charcoal-900 text-cream-50 shadow-2xl border-l border-white/10">
            <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
              <div>
                <h2 className="font-display text-xl font-bold text-white">
                  Table Occupancy &amp; Orders
                </h2>
                <p className="text-xs text-stone-400">
                  Live dining floor status and active tickets per table
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTablesDrawerOpen(false)}
                className="rounded-full p-1.5 text-stone-400 hover:bg-white/10"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {db.tables.length === 0 ? (
                <div className="rounded-xl border border-dashed border-white/10 py-10 text-center text-xs text-stone-400">
                  No tables loaded.
                </div>
              ) : (
                db.tables.map((t) => {
                const tableActiveOrders = db.orders.filter(
                  (o) =>
                    (o.tableId === t.id || o.tableNumber === t.number) &&
                    !['completed', 'cancelled'].includes(o.status),
                );
                return (
                  <div
                    key={t.id}
                    className="rounded-xl border border-white/10 bg-charcoal-950 p-3.5"
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="font-bold text-white">{t.label}</p>
                        <p className="text-[11px] text-stone-400">
                          {t.zone} • {t.capacity} seats
                        </p>
                      </div>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold capitalize ${
                          t.status === 'occupied'
                            ? 'bg-amber-500/20 text-amber-300'
                            : t.status === 'reserved'
                              ? 'bg-indigo-500/20 text-indigo-300'
                              : 'bg-emerald-500/20 text-emerald-300'
                        }`}
                      >
                        {t.status}
                      </span>
                    </div>
                    <div className="mt-2.5 flex items-center justify-between border-t border-white/10 pt-2 text-xs text-stone-300">
                      <span>{tableActiveOrders.length} active order(s)</span>
                      <span className="font-mono font-bold text-amber-300">
                        {formatCurrency(
                          tableActiveOrders.reduce((s, o) => s + o.total, 0),
                          db.settings.currencySymbol,
                        )}
                      </span>
                    </div>
                  </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* 86 / Kitchen Dish Stock Drawer */}
      {stockDrawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            onClick={() => setStockDrawerOpen(false)}
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
          />
          <div className="relative z-10 flex h-full w-full max-w-md flex-col bg-charcoal-900 text-cream-50 shadow-2xl border-l border-white/10">
            <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
              <div>
                <h2 className="font-display text-xl font-bold text-white">
                  Kitchen Stock (86 List)
                </h2>
                <p className="text-xs text-stone-400">
                  Mark sold-out items — customer QR menus update immediately.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStockDrawerOpen(false)}
                className="rounded-full p-1.5 text-stone-400 hover:bg-white/10"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
              {db.menuItems.length === 0 ? (
                <div className="rounded-xl border border-dashed border-white/10 py-10 text-center text-xs text-stone-400">
                  No menu items loaded.
                </div>
              ) : (
                db.menuItems.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-charcoal-950 px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-white">{item.name}</p>
                    <p className="text-[11px] text-stone-400">{item.category}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void toggleMenuItemAvailability(item.id)}
                    className={`shrink-0 rounded-full px-3 py-1 text-xs font-bold transition ${
                      item.available
                        ? 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
                        : 'bg-rose-500/25 text-rose-200 hover:bg-rose-500/35'
                    }`}
                  >
                    {item.available ? 'In Stock' : '86 / Sold Out'}
                  </button>
                </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
