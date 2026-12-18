import React, { useMemo, useState } from 'react';
import { Receipt, Search } from 'lucide-react';
import { useTadkaStore } from '../../context/TadkaStoreContext';
import type { Order, OrderStatus } from '../../types/domain';
import { formatClockTime, formatCurrency } from '../../utils/formatters';
import { ReceiptModal } from '../../components/owner/ReceiptModal';

export const OwnerOrdersPage: React.FC = () => {
  const { db, markOrderPaymentStatus, updateOrderStatus } = useTadkaStore();
  const [statusFilter, setStatusFilter] = useState<'all' | OrderStatus>('all');
  const [search, setSearch] = useState('');
  const [receiptOrder, setReceiptOrder] = useState<Order | null>(null);

  const filtered = useMemo(() => {
    return db.orders.filter((o) => {
      if (statusFilter !== 'all' && o.status !== statusFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          o.orderNumber.toLowerCase().includes(q) ||
          o.customerName.toLowerCase().includes(q) ||
          String(o.tableNumber).includes(q)
        );
      }
      return true;
    });
  }, [db.orders, statusFilter, search]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-espresso-950">Order Management</h1>
          <p className="mt-1 text-sm text-stone-500">
            Track live kitchen status, payment settlements, and itemized order bills.
          </p>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search order #, table, guest..."
            className="w-full rounded-xl border border-stone-200 bg-white py-2.5 pl-9 pr-4 text-sm focus:border-forest-800 focus:outline-none"
          />
        </div>
      </div>

      {/* Status Filter Pills */}
      <div className="flex flex-wrap gap-2">
        {(['all', 'new', 'accepted', 'preparing', 'ready', 'served', 'completed', 'cancelled'] as const).map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setStatusFilter(s)}
            className={`rounded-full px-4 py-1.5 text-xs font-bold capitalize transition ${
              statusFilter === s
                ? 'bg-forest-900 text-cream-50'
                : 'border border-stone-200 bg-white text-stone-600 hover:border-forest-800'
            }`}
          >
            {s === 'all' ? `All (${db.orders.length})` : s}
          </button>
        ))}
      </div>

      {/* Orders Table */}
      <div className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-stone-200 bg-stone-50 text-xs uppercase text-stone-500">
              <tr>
                <th className="px-5 py-3.5 font-semibold">Order #</th>
                <th className="px-4 py-3.5 font-semibold">Date &amp; Time</th>
                <th className="px-4 py-3.5 font-semibold">Table</th>
                <th className="px-4 py-3.5 font-semibold">Items</th>
                <th className="px-4 py-3.5 font-semibold">Amount</th>
                <th className="px-4 py-3.5 font-semibold">Payment</th>
                <th className="px-4 py-3.5 font-semibold">Order Status</th>
                <th className="px-5 py-3.5 text-right font-semibold">Receipt</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-5 py-12 text-center text-sm text-stone-500">
                    {db.orders.length === 0
                      ? 'No orders yet. Customer QR orders will appear here automatically.'
                      : 'No orders match your current filter.'}
                  </td>
                </tr>
              ) : (
                filtered.map((order) => (
                <tr key={order.id} className="hover:bg-stone-50/70">
                  <td className="px-5 py-4 font-mono text-xs font-bold text-charcoal-950">
                    {order.orderNumber}
                    <span className="block font-sans text-[11px] font-normal text-stone-500">
                      {order.customerName}
                    </span>
                  </td>
                  <td className="px-4 py-4 text-xs text-stone-600">
                    {new Date(order.createdAt).toLocaleDateString('en-IN')}
                    <span className="block text-[11px] text-stone-400">
                      {formatClockTime(order.createdAt)}
                    </span>
                  </td>
                  <td className="px-4 py-4 text-xs font-bold text-charcoal-900">
                    Table {order.tableNumber}
                    <span className="block font-normal text-[11px] text-stone-400">
                      {order.orderType}
                    </span>
                  </td>
                  <td className="px-4 py-4 max-w-xs text-xs text-stone-600">
                    {order.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}
                  </td>
                  <td className="px-4 py-4 font-mono text-xs font-extrabold text-charcoal-950">
                    {formatCurrency(order.total, db.settings.currencySymbol)}
                  </td>
                  <td className="px-4 py-4">
                    <div className="flex flex-col items-start gap-1">
                      <span className="text-xs font-semibold text-stone-700">
                        {order.paymentMethod}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          markOrderPaymentStatus(
                            order.id,
                            order.paymentStatus === 'Paid' ? 'Pending' : 'Paid',
                          )
                        }
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          order.paymentStatus === 'Paid'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-900 hover:bg-amber-200'
                        }`}
                        title="Click to toggle Paid/Pending"
                      >
                        {order.paymentStatus}
                      </button>
                    </div>
                  </td>
                  <td className="px-4 py-4">
                    <select
                      value={order.status}
                      onChange={(e) =>
                        updateOrderStatus(order.id, e.target.value as OrderStatus)
                      }
                      className="rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-xs font-bold capitalize text-charcoal-900"
                    >
                      <option value="new">New</option>
                      <option value="accepted">Accepted</option>
                      <option value="preparing">Preparing</option>
                      <option value="ready">Ready</option>
                      <option value="served">Served</option>
                      <option value="completed">Completed</option>
                      <option value="cancelled">Cancelled</option>
                    </select>
                    <span className="mt-1 block text-[11px] text-stone-400">
                      Updated {formatClockTime(order.updatedAt)}
                    </span>
                  </td>
                  <td className="px-5 py-4 text-right">
                    <button
                      type="button"
                      onClick={() => setReceiptOrder(order)}
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-bold text-forest-900 hover:bg-forest-900 hover:text-cream-50 transition"
                    >
                      <Receipt className="h-3.5 w-3.5" /> Bill
                    </button>
                  </td>
                </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <ReceiptModal
        order={receiptOrder}
        settings={db.settings}
        onClose={() => setReceiptOrder(null)}
        onMarkPaid={(id) => {
          markOrderPaymentStatus(id, 'Paid');
          setReceiptOrder((prev) => (prev ? { ...prev, paymentStatus: 'Paid' } : null));
        }}
      />
    </div>
  );
};

