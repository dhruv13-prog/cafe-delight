import React from 'react';
import { CheckCircle2, Printer, X } from 'lucide-react';
import type { Order, RestaurantSettings } from '../../types/domain';
import { formatClockTime, formatCurrency } from '../../utils/formatters';

interface ReceiptModalProps {
  order: Order | null;
  settings: RestaurantSettings;
  onClose: () => void;
  onMarkPaid: (orderId: string) => void;
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({
  order,
  settings,
  onClose,
  onMarkPaid,
}) => {
  if (!order) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div onClick={onClose} className="fixed inset-0 bg-black/55 backdrop-blur-xs no-print" />
      <div className="relative z-10 w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl border border-stone-200">
        <button
          type="button"
          onClick={onClose}
          className="no-print absolute right-4 top-4 rounded-full p-1.5 text-stone-400 hover:bg-stone-100"
        >
          <X className="h-5 w-5" />
        </button>

        {/* Receipt Paper Layout */}
        <div className="text-center border-b border-dashed border-stone-300 pb-4">
          <h3 className="font-display text-2xl font-bold text-espresso-950">{settings.name}</h3>
          <p className="mt-0.5 text-xs text-stone-500">{settings.address}</p>
          <p className="text-xs text-stone-500">Tel: {settings.phone} • GSTIN: {settings.gstNumber}</p>
        </div>

        <div className="mt-4 flex justify-between text-xs text-stone-600 font-mono">
          <div>
            <p>
              Bill: <strong className="text-charcoal-950">{order.orderNumber}</strong>
            </p>
            <p>Table #{order.tableNumber} ({order.orderType})</p>
          </div>
          <div className="text-right">
            <p>{new Date(order.createdAt).toLocaleDateString('en-IN')}</p>
            <p>{formatClockTime(order.createdAt)}</p>
          </div>
        </div>

        <div className="mt-4 border-y border-dashed border-stone-300 py-3 space-y-2 text-xs">
          <div className="flex justify-between font-bold uppercase text-stone-500">
            <span>Item</span>
            <span>Amount</span>
          </div>
          {order.items.map((item, idx) => (
            <div key={`${item.menuItemId}-${idx}`} className="flex justify-between gap-2">
              <div className="text-charcoal-950">
                <span className="font-bold">{item.quantity}×</span> {item.name}
                <span className="block text-[11px] text-stone-400">
                  @ {formatCurrency(item.unitPrice, settings.currencySymbol)}
                </span>
              </div>
              <span className="font-mono font-semibold text-charcoal-950">
                {formatCurrency(item.unitPrice * item.quantity, settings.currencySymbol)}
              </span>
            </div>
          ))}
        </div>

        <div className="mt-3 space-y-1.5 text-xs">
          <div className="flex justify-between text-stone-600">
            <span>Subtotal</span>
            <span className="font-mono">
              {formatCurrency(order.subtotal, settings.currencySymbol)}
            </span>
          </div>
          {order.discountAmount > 0 && (
            <div className="flex justify-between font-semibold text-emerald-700">
              <span>Loyalty Discount{order.couponCode ? ` (${order.couponCode})` : ''}</span>
              <span className="font-mono">
                -{formatCurrency(order.discountAmount, settings.currencySymbol)}
              </span>
            </div>
          )}
          <div className="flex justify-between text-stone-600">
            <span>GST ({settings.taxRatePercent}%)</span>
            <span className="font-mono">
              {formatCurrency(order.taxAmount, settings.currencySymbol)}
            </span>
          </div>
          {(order.serviceChargeAmount ?? 0) > 0 && (
            <div className="flex justify-between text-stone-600">
              <span>Service Charge ({settings.serviceChargePercent ?? 0}%)</span>
              <span className="font-mono">
                {formatCurrency(order.serviceChargeAmount ?? 0, settings.currencySymbol)}
              </span>
            </div>
          )}
          <div className="flex justify-between pt-2 border-t border-stone-200 text-base font-extrabold text-espresso-950">
            <span>Grand Total</span>
            <span className="font-mono">
              {formatCurrency(order.total, settings.currencySymbol)}
            </span>
          </div>
        </div>

        <div className="mt-4 flex items-center justify-between rounded-xl bg-stone-50 px-3.5 py-2.5 text-xs">
          <span className="text-stone-600">
            Payment: <strong>{order.paymentMethod}</strong>
          </span>
          <span
            className={`rounded-full px-2.5 py-0.5 font-bold ${
              order.paymentStatus === 'Paid'
                ? 'bg-emerald-100 text-emerald-800'
                : 'bg-amber-100 text-amber-900'
            }`}
          >
            {order.paymentStatus}
          </span>
        </div>

        <div className="no-print mt-5 flex gap-2.5">
          {order.paymentStatus === 'Pending' && (
            <button
              type="button"
              onClick={() => onMarkPaid(order.id)}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-2.5 text-xs font-bold text-white hover:bg-emerald-700"
            >
              <CheckCircle2 className="h-4 w-4" /> Mark Paid
            </button>
          )}
          <button
            type="button"
            onClick={() => window.print()}
            className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-forest-900 py-2.5 text-xs font-bold text-cream-50 hover:bg-forest-800"
          >
            <Printer className="h-4 w-4" /> Print Receipt
          </button>
        </div>
      </div>
    </div>
  );
};

