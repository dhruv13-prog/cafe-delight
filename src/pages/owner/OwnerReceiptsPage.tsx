import React, { useState } from 'react';
import { CheckCircle2, Printer, Receipt } from 'lucide-react';
import { useTadkaStore } from '../../context/TadkaStoreContext';
import type { Order } from '../../types/domain';
import { formatClockTime, formatCurrency } from '../../utils/formatters';
import { ReceiptModal } from '../../components/owner/ReceiptModal';

export const OwnerReceiptsPage: React.FC = () => {
  const { db, markOrderPaymentStatus } = useTadkaStore();
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);

  const paidTotal = db.orders
    .filter((o) => o.paymentStatus === 'Paid')
    .reduce((s, o) => s + o.total, 0);
  const pendingTotal = db.orders
    .filter((o) => o.paymentStatus === 'Pending')
    .reduce((s, o) => s + o.total, 0);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl font-bold text-espresso-950">
          Billing &amp; Receipts
        </h1>
        <p className="mt-1 text-sm text-stone-500">
          Generate itemized GST receipts, settle pending table bills, and print thermal invoices.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-stone-200 bg-white p-5">
          <p className="text-xs font-semibold text-stone-500">Settled Receipts (Session)</p>
          <p className="mt-2 text-2xl font-extrabold text-forest-900">
            {formatCurrency(paidTotal, db.settings.currencySymbol)}
          </p>
        </div>
        <div className="rounded-2xl border border-stone-200 bg-white p-5">
          <p className="text-xs font-semibold text-stone-500">Pending Collections</p>
          <p className="mt-2 text-2xl font-extrabold text-amber-700">
            {formatCurrency(pendingTotal, db.settings.currencySymbol)}
          </p>
        </div>
        <div className="rounded-2xl border border-stone-200 bg-white p-5">
          <p className="text-xs font-semibold text-stone-500">Tax Rate Configured</p>
          <p className="mt-2 text-2xl font-extrabold text-charcoal-950">
            {db.settings.taxRatePercent}% GST
          </p>
        </div>
      </div>

      {db.orders.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-stone-300 bg-white p-12 text-center text-sm text-stone-500">
          No receipts yet. Receipts will appear automatically as customers place orders.
        </div>
      ) : (
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {db.orders.map((order) => (
          <div
            key={order.id}
            className="flex flex-col justify-between rounded-2xl border border-stone-200 bg-white p-5 shadow-xs"
          >
            <div>
              <div className="flex items-center justify-between">
                <span className="font-mono text-sm font-extrabold text-charcoal-950">
                  {order.orderNumber}
                </span>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                    order.paymentStatus === 'Paid'
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-amber-100 text-amber-900'
                  }`}
                >
                  {order.paymentStatus}
                </span>
              </div>
              <p className="mt-1 text-xs text-stone-500">
                Table {order.tableNumber} • {order.customerName} •{' '}
                {formatClockTime(order.createdAt)}
              </p>

              <div className="mt-4 space-y-1.5 border-y border-stone-100 py-3 text-xs">
                {order.items.map((i, idx) => (
                  <div key={`${i.menuItemId}-${idx}`} className="flex justify-between">
                    <span className="text-stone-700">
                      {i.quantity}× {i.name}
                    </span>
                    <span className="font-mono font-semibold">
                      {formatCurrency(i.unitPrice * i.quantity, db.settings.currencySymbol)}
                    </span>
                  </div>
                ))}
              </div>

              <div className="mt-3 space-y-1 text-xs">
                <div className="flex justify-between text-stone-500">
                  <span>Subtotal</span>
                  <span>{formatCurrency(order.subtotal, db.settings.currencySymbol)}</span>
                </div>
                <div className="flex justify-between text-stone-500">
                  <span>Tax ({db.settings.taxRatePercent}%)</span>
                  <span>{formatCurrency(order.taxAmount, db.settings.currencySymbol)}</span>
                </div>
                <div className="flex justify-between pt-1 text-sm font-extrabold text-charcoal-950">
                  <span>Total ({order.paymentMethod})</span>
                  <span>{formatCurrency(order.total, db.settings.currencySymbol)}</span>
                </div>
              </div>
            </div>

            <div className="mt-4 flex gap-2">
              {order.paymentStatus === 'Pending' && (
                <button
                  type="button"
                  onClick={() => markOrderPaymentStatus(order.id, 'Paid')}
                  className="inline-flex items-center justify-center gap-1 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" /> Settle
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedOrder(order)}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-forest-900 py-2 text-xs font-bold text-cream-50 hover:bg-forest-800"
              >
                <Receipt className="h-3.5 w-3.5" />
                <Printer className="h-3.5 w-3.5" />
                View &amp; Print Receipt
              </button>
            </div>
          </div>
        ))}
      </div>
      )}

      <ReceiptModal
        order={selectedOrder}
        settings={db.settings}
        onClose={() => setSelectedOrder(null)}
        onMarkPaid={(id) => {
          markOrderPaymentStatus(id, 'Paid');
          setSelectedOrder((prev) => (prev ? { ...prev, paymentStatus: 'Paid' } : null));
        }}
      />
    </div>
  );
};

