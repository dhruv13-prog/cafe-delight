import React, { useEffect, useState } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  BellRing,
  CheckCircle2,
  ChefHat,
  Clock,
  Flame,
  Receipt,
  ReceiptText,
  Sparkles,
  UtensilsCrossed,
  XCircle,
} from 'lucide-react';
import { type CustomerQrLookupState, useTadkaStore } from '../../context/TadkaStoreContext';
import type { OrderStatus } from '../../types/domain';
import { formatClockTime, formatCurrency, formatTimeAgo } from '../../utils/formatters';
import { CafeDelightLogo } from '../../components/brand/CafeDelightLogo';
import { WaiterCallModal } from '../../components/customer/WaiterCallModal';
import {
  TableQrValidationView,
  validateTableQr,
} from '../../components/customer/TableQrValidationView';
import { supabaseClient } from '../../services/supabaseClient';

const STAGES: {
  status: OrderStatus;
  label: string;
  desc: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { status: 'new', label: 'New', desc: 'Order received', icon: ReceiptText },
  { status: 'accepted', label: 'Accepted', desc: 'Confirmed by chef', icon: Clock },
  { status: 'preparing', label: 'Preparing', desc: 'Cooking fresh', icon: Flame },
  { status: 'ready', label: 'Ready', desc: 'Plated & ready', icon: ChefHat },
  { status: 'served', label: 'Served', desc: 'On your table', icon: UtensilsCrossed },
  { status: 'completed', label: 'Completed', desc: 'Thank you!', icon: CheckCircle2 },
];

export const CustomerOrdersPage: React.FC = () => {
  const { tableToken = '' } = useParams();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const {
    db,
    isLiveBackend,
    resolveAndLoadCustomerQr,
    refreshCustomerOrders,
    requestWaiter,
  } = useTadkaStore();

  const [waiterOpen, setWaiterOpen] = useState(false);
  const [qrState, setQrState] = useState<CustomerQrLookupState>(() =>
    isLiveBackend ? { status: 'loading' } : validateTableQr(db, tableToken, searchParams),
  );

  const queryR = searchParams.get('r');
  const queryT = searchParams.get('t');

  useEffect(() => {
    let cancelled = false;
    if (!isLiveBackend) {
      setQrState(validateTableQr(db, tableToken, searchParams));
      return;
    }
    setQrState({ status: 'loading' });
    void resolveAndLoadCustomerQr(tableToken, queryR, queryT).then((res) => {
      if (!cancelled) setQrState(res);
    });
    return () => {
      cancelled = true;
    };
  }, [isLiveBackend, tableToken, queryR, queryT, resolveAndLoadCustomerQr]);

  // Realtime live order status updates for this table QR session
  const qrSessionId = qrState.status === 'valid' ? qrState.table.qrSessionId : undefined;
  useEffect(() => {
    if (!isLiveBackend || qrState.status !== 'valid') return;
    // Fast 5s polling ensures immediate live updates even without Render broadcast relays
    const poll = window.setInterval(() => {
      void refreshCustomerOrders(tableToken);
    }, 5000);

    if (!supabaseClient || !qrSessionId) {
      return () => window.clearInterval(poll);
    }

    const ch = supabaseClient
      .channel(`qr-table:${qrSessionId}`)
      .on('broadcast', { event: 'order:updated' }, () => {
        void refreshCustomerOrders(tableToken);
      })
      .subscribe();

    return () => {
      window.clearInterval(poll);
      void supabaseClient?.removeChannel(ch);
    };
  }, [isLiveBackend, qrState.status, qrSessionId, tableToken, refreshCustomerOrders]);

  if (qrState.status === 'loading') {
    return (
      <div className="min-h-screen bg-cream-50 flex flex-col items-center justify-center p-6">
        <div className="h-9 w-9 animate-spin rounded-full border-4 border-forest-800 border-t-transparent" />
        <p className="mt-3 text-xs font-semibold text-stone-500">Loading your table orders...</p>
      </div>
    );
  }

  if (qrState.status === 'error') {
    return (
      <div className="min-h-screen bg-cream-50 flex flex-col items-center justify-center p-6 text-center">
        <div className="w-full max-w-md rounded-3xl border border-stone-200 bg-white p-8 shadow-xl">
          <h1 className="font-display text-2xl font-bold text-espresso-950">Unable to Load Orders</h1>
          <p className="mt-2 text-sm text-stone-500">{qrState.message}</p>
          <button
            type="button"
            onClick={() => {
              setQrState({ status: 'loading' });
              void resolveAndLoadCustomerQr(tableToken, queryR, queryT).then(setQrState);
            }}
            className="mt-6 rounded-xl bg-forest-900 px-5 py-2.5 text-xs font-bold text-cream-50 hover:bg-forest-800 transition"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (qrState.status === 'invalid') {
    return <TableQrValidationView reason="invalid" restaurantName={db.settings.name} />;
  }

  if (qrState.status === 'inactive') {
    return (
      <TableQrValidationView
        reason="inactive"
        restaurantName={db.settings.name}
        tableLabel={qrState.table?.label}
      />
    );
  }

  const tableInfo = qrState.table;
  const tableNumber = tableInfo.number;
  const formattedTableNum = String(tableNumber).padStart(2, '0');

  const tableOrders = db.orders.filter(
    (o) => o.tableToken === tableToken || o.tableId === tableInfo.id,
  );
  const activeOrders = tableOrders.filter(
    (o) => o.status !== 'completed' && o.status !== 'cancelled',
  );
  const pastOrders = tableOrders.filter(
    (o) => o.status === 'completed' || o.status === 'cancelled',
  );

  return (
    <div className="min-h-screen bg-cream-50 text-charcoal-950 pb-20">
      <header className="sticky top-0 z-30 border-b border-stone-200/80 bg-cream-50/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3.5 sm:px-6">
          <Link
            to={`/menu/${tableToken}${location.search}`}
            className="inline-flex items-center gap-2 rounded-full border border-stone-200 bg-white px-3.5 py-1.5 text-xs font-bold text-charcoal-900 hover:border-forest-800"
          >
            <ArrowLeft className="h-4 w-4" /> Menu
          </Link>
          <CafeDelightLogo variant="dark" compact name={db.settings.name} />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                void requestWaiter(tableToken, 'Customer requested table bill', 'bill')
              }
              className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-forest-900/20 bg-white px-3 py-1.5 text-xs font-bold text-forest-900 hover:bg-forest-900/5"
            >
              <Receipt className="h-3.5 w-3.5" /> Request Bill
            </button>
            <button
              type="button"
              onClick={() => setWaiterOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-amber-gold px-3.5 py-1.5 text-xs font-bold text-espresso-950"
            >
              <BellRing className="h-3.5 w-3.5" /> Call Waiter
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 pt-8 sm:px-6 space-y-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-forest-900/10 px-3 py-1 text-xs font-bold text-forest-900">
              {db.settings.name} • Table {formattedTableNum} Live Tracker
            </span>
            <h1 className="mt-2 font-display text-3xl font-bold text-espresso-950">
              Order Status &amp; History
            </h1>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() =>
                void requestWaiter(tableToken, 'Customer requested table bill', 'bill')
              }
              className="sm:hidden inline-flex items-center gap-1.5 rounded-full border border-forest-900/25 bg-white px-3.5 py-1.5 text-xs font-bold text-forest-900"
            >
              <Receipt className="h-3.5 w-3.5" /> Request Bill
            </button>
            <Link
              to={`/menu/${tableToken}${location.search}`}
              className="text-xs font-semibold text-forest-800 underline hover:text-forest-950"
            >
              + Add more dishes
            </Link>
          </div>
        </div>

        {/* Active Orders */}
        {activeOrders.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-stone-300 bg-white p-10 text-center">
            <UtensilsCrossed className="mx-auto h-10 w-10 text-stone-300" />
            <h2 className="mt-3 font-display text-xl font-bold text-espresso-950">
              No active orders on Table {formattedTableNum}
            </h2>
            <p className="mt-1 text-sm text-stone-500">
              Order straight from the menu — live kitchen progress will appear here automatically.
            </p>
            <Link
              to={`/menu/${tableToken}${location.search}`}
              className="mt-5 inline-flex items-center gap-2 rounded-full bg-forest-900 px-6 py-2.5 text-xs font-bold text-cream-50"
            >
              Order Something Delicious
            </Link>
          </div>
        ) : (
          <div className="space-y-6">
            {activeOrders.map((order) => {
              const currentIdx = Math.max(
                0,
                STAGES.findIndex((s) => s.status === order.status),
              );
              return (
                <div
                  key={order.id}
                  className="overflow-hidden rounded-3xl border border-amber-200/80 bg-white shadow-lg"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 bg-espresso-950 px-6 py-4 text-cream-50">
                    <div>
                      <div className="flex items-center gap-2.5">
                        <span className="font-mono text-lg font-bold text-amber-300">
                          {order.orderNumber}
                        </span>
                        <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold">
                          Table {String(order.tableNumber).padStart(2, '0')} • {order.orderType}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-cream-200/70">
                        Placed {formatTimeAgo(order.createdAt)} ({formatClockTime(order.createdAt)}) • Est. {order.estimatedMinutes}m
                      </p>
                    </div>
                    <div className="text-right">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-400 px-3 py-1 text-xs font-extrabold text-espresso-950 uppercase">
                        <Sparkles className="h-3.5 w-3.5" />
                        {STAGES[currentIdx]?.label ?? order.status}
                      </span>
                    </div>
                  </div>

                  {/* 6-Stage Progress Stepper */}
                  <div className="px-4 sm:px-6 py-6">
                    <div className="grid grid-cols-6 gap-1 sm:gap-2">
                      {STAGES.map((stage, idx) => {
                        const Icon = stage.icon;
                        const done = idx <= currentIdx;
                        const active = idx === currentIdx;
                        return (
                          <div key={stage.status} className="relative flex flex-col items-center text-center">
                            {idx > 0 && (
                              <div
                                className={`absolute top-4 sm:top-5 -left-1/2 h-0.5 w-full -z-0 ${
                                  idx <= currentIdx ? 'bg-forest-800' : 'bg-stone-200'
                                }`}
                              />
                            )}
                            <div
                              className={`relative z-10 flex h-8 w-8 sm:h-10 sm:w-10 items-center justify-center rounded-full border-2 transition ${
                                active
                                  ? 'border-amber-500 bg-amber-400 text-espresso-950 shadow-md shadow-amber-400/30 scale-110'
                                  : done
                                    ? 'border-forest-800 bg-forest-900 text-cream-50'
                                    : 'border-stone-200 bg-white text-stone-400'
                              }`}
                            >
                              <Icon className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                            </div>
                            <span
                              className={`mt-2 text-[10px] sm:text-xs font-bold ${
                                done ? 'text-espresso-950' : 'text-stone-400'
                              }`}
                            >
                              {stage.label}
                            </span>
                            <span className="hidden md:block text-[10px] text-stone-400">
                              {stage.desc}
                            </span>
                          </div>
                        );
                      })}
                    </div>

                    {/* Items List */}
                    <div className="mt-6 rounded-2xl bg-cream-50 p-4 space-y-2">
                      {order.items.map((item, idx) => (
                        <div key={`${item.menuItemId}-${idx}`} className="flex justify-between text-sm">
                          <div>
                            <span className="font-bold text-forest-900">{item.quantity}×</span>{' '}
                            <span className="font-medium text-charcoal-950">{item.name}</span>
                            {item.selectedCustomizations.length > 0 && (
                              <span className="block text-xs text-stone-500 pl-5">
                                {item.selectedCustomizations.map((c) => c.label).join(', ')}
                              </span>
                            )}
                          </div>
                          <span className="font-semibold text-charcoal-900">
                            {formatCurrency(item.unitPrice * item.quantity, db.settings.currencySymbol)}
                          </span>
                        </div>
                      ))}
                      {order.discountAmount > 0 && (
                        <div className="border-t border-stone-200 pt-2 flex justify-between text-xs font-semibold text-emerald-700">
                          <span>Loyalty Coupon Discount</span>
                          <span>-{formatCurrency(order.discountAmount, db.settings.currencySymbol)}</span>
                        </div>
                      )}
                      <div className="border-t border-stone-200 pt-2.5 flex justify-between text-sm font-extrabold text-espresso-950">
                        <span>Total ({order.paymentMethod} • {order.paymentStatus})</span>
                        <span>{formatCurrency(order.total, db.settings.currencySymbol)}</span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Order History */}
        {pastOrders.length > 0 && (
          <section className="space-y-3">
            <h2 className="font-display text-xl font-bold text-espresso-950">
              Order History
            </h2>
            <div className="space-y-3">
              {pastOrders.map((order) => (
                <div
                  key={order.id}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-stone-200 bg-white px-5 py-4"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-bold text-forest-900">
                        {order.orderNumber}
                      </span>
                      {order.status === 'cancelled' ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-0.5 text-[11px] font-bold text-rose-800">
                          <XCircle className="h-3 w-3" /> Cancelled
                        </span>
                      ) : (
                        <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                          Completed
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-stone-500">
                      {order.items.map((i) => `${i.quantity}× ${i.name}`).join(' • ')}
                    </p>
                    {order.cancellationReason && (
                      <p className="mt-1 text-xs text-rose-700">
                        Reason: {order.cancellationReason}
                      </p>
                    )}
                    {order.status === 'completed' && order.earnedCoupon && (
                      <p className="mt-1 text-xs font-semibold text-emerald-700">
                        Next-Order Reward: {order.earnedCoupon.discountPercent}% OFF (min{' '}
                        {formatCurrency(order.earnedCoupon.minOrderAmount, db.settings.currencySymbol)})
                      </p>
                    )}
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-extrabold text-charcoal-950">
                      {formatCurrency(order.total, db.settings.currencySymbol)}
                    </p>
                    <p className="text-[11px] text-stone-400">{formatTimeAgo(order.createdAt)}</p>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>

      <WaiterCallModal
        open={waiterOpen}
        tableNumber={tableNumber}
        onClose={() => setWaiterOpen(false)}
        onSubmit={(reason, reqType) => void requestWaiter(tableToken, reason, reqType)}
      />
    </div>
  );
};
