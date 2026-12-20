import React, { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { TrendingUp } from 'lucide-react';
import { useTadkaStore } from '../../context/TadkaStoreContext';
import { directStaff } from '../../services/supabaseDirect';
import type { OwnerAnalyticsResponse } from '../../types/domain';
import { formatCurrency } from '../../utils/formatters';

type Period = 'daily' | 'weekly' | 'monthly';

const PIE_COLORS = ['#113226', '#e59a2d', '#277156', '#78350f'];

export const OwnerAnalyticsPage: React.FC = () => {
  const { db, isLiveBackend, fetchOwnerAnalytics } = useTadkaStore();
  const [period, setPeriod] = useState<Period>('weekly');
  const [liveData, setLiveData] = useState<OwnerAnalyticsResponse | null>(null);

  useEffect(() => {
    if (!isLiveBackend) return;
    void fetchOwnerAnalytics(period).then((res) => {
      if (res) setLiveData(res);
    });
  }, [isLiveBackend, period, fetchOwnerAnalytics, db.orders]);

  const fallbackAnalytics = useMemo(
    () => directStaff.computeAnalyticsFromOrders(db.orders, period),
    [db.orders, period],
  );
  const analytics = liveData ?? fallbackAnalytics;

  const chartData = analytics.series;
  const paymentBreakdown = analytics.paymentBreakdown;
  const bestSelling = analytics.bestSelling;

  const avgOrderValue = analytics.summary.avgOrderValue;
  const totalRev = analytics.summary.totalRevenue;
  const completedCnt = analytics.summary.completedOrders;
  const cancelledCnt = analytics.summary.cancelledOrders;
  const couponStats = analytics.couponStats ?? db.couponStats ?? {
    couponsGenerated: 0,
    couponsActive: 0,
    couponsRedeemed: 0,
    couponsExpired: 0,
    totalDiscountGranted: 0,
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-espresso-950">
            Sales &amp; Menu Analytics
          </h1>
          <p className="mt-1 text-sm text-stone-500">
            Daily, weekly, and monthly revenue performance with product intelligence.
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-stone-200 bg-white p-1">
          {(['daily', 'weekly', 'monthly'] as Period[]).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPeriod(p)}
              className={`rounded-lg px-4 py-1.5 text-xs font-bold capitalize transition ${
                period === p
                  ? 'bg-forest-900 text-cream-50'
                  : 'text-stone-600 hover:text-charcoal-950'
              }`}
            >
              {p}
            </button>
          ))}
        </div>
      </div>

      {/* Stat Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-stone-200 bg-white p-5">
          <p className="text-xs font-semibold text-stone-500">Average Order Value</p>
          <p className="mt-2 text-2xl font-extrabold text-charcoal-950">
            {formatCurrency(avgOrderValue, db.settings.currencySymbol)}
          </p>
          <p className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-forest-800">
            <TrendingUp className="h-3.5 w-3.5" /> Server-verified order totals
          </p>
        </div>
        <div className="rounded-2xl border border-stone-200 bg-white p-5">
          <p className="text-xs font-semibold text-stone-500">Total Verified Sales</p>
          <p className="mt-2 text-2xl font-extrabold text-forest-900">
            {formatCurrency(totalRev, db.settings.currencySymbol)}
          </p>
          <p className="mt-1 text-xs text-stone-500">
            {completedCnt} completed • {cancelledCnt} cancelled
          </p>
        </div>
        <div className="rounded-2xl border border-stone-200 bg-white p-5">
          <p className="text-xs font-semibold text-stone-500">Orders Breakdown</p>
          <p className="mt-2 text-2xl font-extrabold text-amber-700">
            {analytics.summary.totalOrders} Orders
          </p>
          <p className="mt-1 text-xs text-stone-500">
            {analytics.summary.activeOrders} active in kitchen right now
          </p>
        </div>
      </div>

      {/* Loyalty Coupon Metrics */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-2xl border border-stone-200 bg-white p-5">
          <p className="text-xs font-semibold text-stone-500">Coupons Generated</p>
          <p className="mt-2 text-2xl font-extrabold text-charcoal-950">
            {couponStats.couponsGenerated}
          </p>
        </div>
        <div className="rounded-2xl border border-stone-200 bg-white p-5">
          <p className="text-xs font-semibold text-stone-500">Coupons Redeemed</p>
          <p className="mt-2 text-2xl font-extrabold text-emerald-700">
            {couponStats.couponsRedeemed}
          </p>
        </div>
        <div className="rounded-2xl border border-stone-200 bg-white p-5">
          <p className="text-xs font-semibold text-stone-500">Coupons Expired</p>
          <p className="mt-2 text-2xl font-extrabold text-amber-700">
            {couponStats.couponsExpired}
          </p>
        </div>
        <div className="rounded-2xl border border-stone-200 bg-white p-5">
          <p className="text-xs font-semibold text-stone-500">Total Discount Granted</p>
          <p className="mt-2 text-2xl font-extrabold text-forest-900">
            {formatCurrency(couponStats.totalDiscountGranted, db.settings.currencySymbol)}
          </p>
        </div>
      </div>

      {/* Main Trend Charts */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-2xl border border-stone-200 bg-white p-5 lg:col-span-8">
          <h2 className="font-bold text-charcoal-950 capitalize">{period} Revenue Trend</h2>
          <p className="mb-4 text-xs text-stone-500">Gross sales across all tables</p>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData}>
                <defs>
                  <linearGradient id="analyticsForest" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#113226" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#113226" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#78716c' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 12, fill: '#78716c' }} axisLine={false} tickLine={false} />
                <Tooltip />
                <Area
                  type="monotone"
                  dataKey="revenue"
                  stroke="#113226"
                  strokeWidth={2.5}
                  fill="url(#analyticsForest)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-2xl border border-stone-200 bg-white p-5 lg:col-span-4">
          <h2 className="font-bold text-charcoal-950">Payment Mix</h2>
          <p className="mb-4 text-xs text-stone-500">Revenue share by payment method</p>
          <div className="h-56 w-full">
            {paymentBreakdown.length === 0 ? (
              <div className="flex h-full items-center justify-center rounded-xl border border-dashed border-stone-200 text-xs text-stone-500">
                No payment data yet.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={paymentBreakdown}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={52}
                    outerRadius={82}
                    paddingAngle={4}
                  >
                    {paymentBreakdown.map((entry, idx) => (
                      <Cell key={entry.name} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
          <div className="flex flex-wrap justify-center gap-3 text-xs">
            {paymentBreakdown.map((p, idx) => (
              <span key={p.name} className="inline-flex items-center gap-1.5 font-semibold">
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: PIE_COLORS[idx % PIE_COLORS.length] }}
                />
                {p.name}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Orders Chart + Best Sellers */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-2xl border border-stone-200 bg-white p-5 lg:col-span-6">
          <h2 className="font-bold text-charcoal-950 capitalize">{period} Order Count</h2>
          <div className="mt-4 h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#78716c' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 12, fill: '#78716c' }} axisLine={false} tickLine={false} />
                <Tooltip />
                <Bar dataKey="orders" fill="#e59a2d" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-2xl border border-stone-200 bg-white p-5 lg:col-span-6">
          <h2 className="font-bold text-charcoal-950">Best-Selling Products</h2>
          <div className="mt-4 space-y-3">
            {bestSelling.length === 0 ? (
              <div className="rounded-xl border border-dashed border-stone-200 py-10 text-center text-xs text-stone-500">
                No product sales recorded yet.
              </div>
            ) : (
              bestSelling.map((prod, idx) => (
                <div
                  key={prod.name}
                  className="flex items-center justify-between rounded-xl border border-stone-100 bg-stone-50/70 px-4 py-2.5 text-sm"
                >
                  <div className="flex items-center gap-3">
                    <span className="flex h-6 w-6 items-center justify-center rounded-md bg-forest-900 font-mono text-xs font-bold text-amber-300">
                      {idx + 1}
                    </span>
                    <div>
                      <p className="font-bold text-charcoal-950">{prod.name}</p>
                      <p className="text-xs text-stone-500">{prod.qty} units ordered</p>
                    </div>
                  </div>
                  <span className="font-mono text-xs font-extrabold text-forest-900">
                    {formatCurrency(prod.rev, db.settings.currencySymbol)}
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
