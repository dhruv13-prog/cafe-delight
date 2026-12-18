import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowUpRight,
  IndianRupee,
  ShoppingBag,
  Table2,
  Users,
} from 'lucide-react';
import { useTadkaStore } from '../../context/TadkaStoreContext';
import { directStaff } from '../../services/supabaseDirect';
import type { OwnerAnalyticsResponse } from '../../types/domain';
import { formatClockTime, formatCurrency } from '../../utils/formatters';

export const OwnerOverviewPage: React.FC = () => {
  const { db, isLiveBackend, fetchOwnerAnalytics } = useTadkaStore();
  const [liveAnalytics, setLiveAnalytics] = useState<OwnerAnalyticsResponse | null>(null);

  useEffect(() => {
    if (!isLiveBackend) return;
    void fetchOwnerAnalytics('daily').then((res) => {
      if (res) setLiveAnalytics(res);
    });
  }, [isLiveBackend, fetchOwnerAnalytics, db.orders]);

  const fallbackAnalytics = useMemo(
    () => directStaff.computeAnalyticsFromOrders(db.orders, 'daily'),
    [db.orders],
  );
  const analytics = liveAnalytics ?? fallbackAnalytics;

  const totalRevenue = analytics.summary.totalRevenue;
  const totalOrders = analytics.summary.totalOrders;
  const activeOrdersCount = analytics.summary.activeOrders;
  const occupiedTables = db.tables.filter((t) => t.status === 'occupied').length;

  const chartSeries = useMemo(() => {
    return analytics.series.map((s) => ({
      day: s.label,
      revenue: s.revenue,
      orders: s.orders,
    }));
  }, [analytics.series]);

  const popularMenuItems = useMemo(() => {
    const counts = new Map<string, number>();
    db.orders
      .filter((o) => o.status !== 'cancelled')
      .forEach((o) =>
        o.items.forEach((i) => {
          counts.set(i.menuItemId, (counts.get(i.menuItemId) ?? 0) + i.quantity);
        }),
      );
    return [...db.menuItems]
      .filter((item) => (counts.get(item.id) ?? 0) > 0)
      .sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0))
      .slice(0, 5)
      .map((item) => ({
        ...item,
        soldCount: counts.get(item.id) ?? 0,
      }));
  }, [db.menuItems, db.orders]);

  const kpis = [
    {
      label: 'Total Revenue',
      value: formatCurrency(totalRevenue, db.settings.currencySymbol),
      trend: `${analytics.summary.completedOrders} completed • ${analytics.summary.cancelledOrders} cancelled`,
      icon: IndianRupee,
      accent: 'bg-forest-900 text-amber-300',
    },
    {
      label: 'Total Orders',
      value: String(totalOrders),
      trend: `${activeOrdersCount} active in kitchen`,
      icon: ShoppingBag,
      accent: 'bg-amber-500/15 text-amber-700',
    },
    {
      label: 'Avg Order Value',
      value: formatCurrency(analytics.summary.avgOrderValue, db.settings.currencySymbol),
      trend: totalOrders > 0 ? 'Calculated from persisted orders' : 'No orders recorded yet',
      icon: Users,
      accent: 'bg-emerald-500/15 text-emerald-800',
    },
    {
      label: 'Active Tables',
      value: `${occupiedTables} / ${db.tables.length}`,
      trend: `${db.tables.filter((t) => t.status === 'available').length} tables available`,
      icon: Table2,
      accent: 'bg-stone-900 text-white',
    },
  ];

  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-espresso-950">
            Executive Overview
          </h1>
          <p className="mt-1 text-sm text-stone-500">
            Real-time operational snapshot for {db.settings.name}.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <Link
            to="/owner/tables"
            className="rounded-xl border border-stone-200 bg-white px-4 py-2 text-xs font-bold text-charcoal-900 hover:border-forest-800"
          >
            Manage Table QRs
          </Link>
          <Link
            to="/owner/orders"
            className="inline-flex items-center gap-1.5 rounded-xl bg-forest-900 px-4 py-2 text-xs font-bold text-cream-50 hover:bg-forest-800"
          >
            View All Orders <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div
              key={kpi.label}
              className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-stone-500">{kpi.label}</span>
                <div className={`flex h-9 w-9 items-center justify-center rounded-xl ${kpi.accent}`}>
                  <Icon className="h-4 w-4" />
                </div>
              </div>
              <p className="mt-3 text-2xl font-extrabold text-charcoal-950">{kpi.value}</p>
              <p className="mt-1 text-xs font-medium text-forest-800">{kpi.trend}</p>
            </div>
          );
        })}
      </div>

      {/* Charts Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs lg:col-span-7">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="font-bold text-charcoal-950">Hourly Revenue Curve</h2>
              <p className="text-xs text-stone-500">Today&apos;s dine-in &amp; takeaway revenue flow</p>
            </div>
            <span className="rounded-full bg-forest-900/10 px-3 py-1 text-xs font-bold text-forest-900">
              {isLiveBackend ? 'Database Live' : 'Offline'}
            </span>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartSeries}>
                <defs>
                  <linearGradient id="forestGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#184535" stopOpacity={0.32} />
                    <stop offset="95%" stopColor="#184535" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" vertical={false} />
                <XAxis dataKey="day" tick={{ fontSize: 12, fill: '#78716c' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 12, fill: '#78716c' }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    borderRadius: '12px',
                    border: '1px solid #e7e5e4',
                    fontSize: '12px',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="revenue"
                  stroke="#113226"
                  strokeWidth={2.5}
                  fill="url(#forestGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs lg:col-span-5">
          <div className="mb-4">
            <h2 className="font-bold text-charcoal-950">Orders Volume</h2>
            <p className="text-xs text-stone-500">Ticket throughput by service window</p>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartSeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" vertical={false} />
                <XAxis dataKey="day" tick={{ fontSize: 12, fill: '#78716c' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 12, fill: '#78716c' }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    borderRadius: '12px',
                    border: '1px solid #e7e5e4',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="orders" fill="#e59a2d" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Recent Transactions + Popular Menu Items */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs lg:col-span-7">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-bold text-charcoal-950">Recent Transactions</h2>
            <Link to="/owner/orders" className="text-xs font-bold text-forest-800 hover:underline">
              See all →
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-stone-100 text-xs uppercase text-stone-400">
                  <th className="pb-2.5 font-semibold">Order</th>
                  <th className="pb-2.5 font-semibold">Table</th>
                  <th className="pb-2.5 font-semibold">Status</th>
                  <th className="pb-2.5 font-semibold">Payment</th>
                  <th className="pb-2.5 text-right font-semibold">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {db.orders.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-xs text-stone-500">
                      No orders placed yet. Customer QR orders will appear here in real time.
                    </td>
                  </tr>
                ) : (
                  db.orders.slice(0, 6).map((order) => (
                    <tr key={order.id} className="hover:bg-stone-50/70">
                      <td className="py-3">
                        <span className="font-mono text-xs font-bold text-charcoal-950">
                          {order.orderNumber}
                        </span>
                        <span className="block text-[11px] text-stone-400">
                          {formatClockTime(order.createdAt)}
                        </span>
                      </td>
                      <td className="py-3 text-xs font-semibold text-stone-700">
                        Table {order.tableNumber}
                      </td>
                      <td className="py-3">
                        <span className="rounded-full bg-stone-100 px-2.5 py-0.5 text-[11px] font-bold capitalize text-charcoal-800">
                          {order.status}
                        </span>
                      </td>
                      <td className="py-3">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                            order.paymentStatus === 'Paid'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-900'
                          }`}
                        >
                          {order.paymentMethod} • {order.paymentStatus}
                        </span>
                      </td>
                      <td className="py-3 text-right font-mono text-xs font-bold text-charcoal-950">
                        {formatCurrency(order.total, db.settings.currencySymbol)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs lg:col-span-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-bold text-charcoal-950">Popular Menu Items</h2>
            <Link to="/owner/menu" className="text-xs font-bold text-forest-800 hover:underline">
              Edit menu →
            </Link>
          </div>
          <div className="space-y-3">
            {popularMenuItems.length === 0 ? (
              <div className="rounded-xl border border-dashed border-stone-200 py-10 text-center text-xs text-stone-500">
                No item sales recorded yet.
              </div>
            ) : (
              popularMenuItems.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center gap-3 rounded-xl border border-stone-100 p-2.5 hover:bg-stone-50"
                >
                  <img
                    src={item.image}
                    alt={item.name}
                    className="h-12 w-12 rounded-lg object-cover shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-charcoal-950">{item.name}</p>
                    <p className="text-xs text-stone-500">
                      {item.category} • {item.soldCount} ordered
                    </p>
                  </div>
                  <span className="font-mono text-xs font-bold text-forest-900">
                    {formatCurrency(item.price, db.settings.currencySymbol)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
