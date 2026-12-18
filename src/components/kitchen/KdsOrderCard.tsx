import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Check,
  CheckCircle2,
  ChefHat,
  Clock,
  Eye,
  Flame,
  Zap,
} from 'lucide-react';
import type { Order, OrderStatus } from '../../types/domain';
import { formatClockTime, formatCurrency } from '../../utils/formatters';

interface KdsOrderCardProps {
  order: Order;
  currencySymbol?: string;
  onAdvanceStatus: (orderId: string, nextStatus: OrderStatus, note?: string) => void;
  onToggleItemPrepared: (orderId: string, itemIndex: number) => void;
  onTogglePriority: (orderId: string) => void;
  onViewDetails: (order: Order) => void;
}

const STATUS_META: Record<
  OrderStatus,
  {
    label: string;
    headerBg: string;
    nextStatus?: OrderStatus;
    nextLabel?: string;
    btnCls?: string;
  }
> = {
  new: {
    label: 'NEW ORDER',
    headerBg: 'bg-rose-600 text-white',
    nextStatus: 'accepted',
    nextLabel: 'Accept Order',
    btnCls: 'bg-charcoal-950 text-white hover:bg-charcoal-800',
  },
  accepted: {
    label: 'ACCEPTED',
    headerBg: 'bg-amber-500 text-espresso-950',
    nextStatus: 'preparing',
    nextLabel: 'Start Preparing',
    btnCls: 'bg-orange-600 text-white hover:bg-orange-700',
  },
  preparing: {
    label: 'PREPARING',
    headerBg: 'bg-orange-600 text-white',
    nextStatus: 'ready',
    nextLabel: 'Mark Ready',
    btnCls: 'bg-emerald-600 text-white hover:bg-emerald-700',
  },
  ready: {
    label: 'READY TO SERVE',
    headerBg: 'bg-emerald-600 text-white',
    nextStatus: 'served',
    nextLabel: 'Mark Served',
    btnCls: 'bg-forest-900 text-cream-50 hover:bg-forest-800',
  },
  served: {
    label: 'SERVED',
    headerBg: 'bg-teal-700 text-white',
    nextStatus: 'completed',
    nextLabel: 'Complete Order',
    btnCls: 'bg-stone-900 text-white hover:bg-stone-800',
  },
  completed: {
    label: 'COMPLETED',
    headerBg: 'bg-stone-600 text-white',
  },
  cancelled: {
    label: 'CANCELLED',
    headerBg: 'bg-rose-900 text-rose-100',
  },
};

export const KdsOrderCard: React.FC<KdsOrderCardProps> = ({
  order,
  currencySymbol = '₹',
  onAdvanceStatus,
  onToggleItemPrepared,
  onTogglePriority,
  onViewDetails,
}) => {
  const [elapsedSec, setElapsedSec] = useState(() =>
    Math.max(0, Math.floor((Date.now() - new Date(order.createdAt).getTime()) / 1000)),
  );

  const isTerminal = order.status === 'completed' || order.status === 'cancelled';

  useEffect(() => {
    if (isTerminal) return;
    const id = window.setInterval(() => {
      setElapsedSec(
        Math.max(0, Math.floor((Date.now() - new Date(order.createdAt).getTime()) / 1000)),
      );
    }, 1000);
    return () => window.clearInterval(id);
  }, [order.createdAt, isTerminal]);

  const mins = Math.floor(elapsedSec / 60);
  const secs = elapsedSec % 60;
  const timerStr = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  const isOverdue = mins >= order.estimatedMinutes && !isTerminal;

  const preparedCount = order.items.filter((i) => i.isPrepared).length;
  const prepPercent =
    order.items.length > 0 ? Math.round((preparedCount / order.items.length) * 100) : 0;

  const meta = STATUS_META[order.status] ?? STATUS_META.new;

  return (
    <article
      className={`flex flex-col overflow-hidden rounded-2xl border bg-white text-charcoal-950 shadow-lg transition ${
        order.priority === 'rush' && !isTerminal
          ? 'ring-2 ring-rose-500 border-rose-400'
          : 'border-stone-200'
      }`}
    >
      {/* Color-Coded Status Header */}
      <div className={`flex items-center justify-between px-4 py-3 ${meta.headerBg}`}>
        <div className="flex items-center gap-2">
          <span className="font-mono text-lg font-extrabold tracking-tight">
            {order.orderNumber}
          </span>
          <span className="rounded-md bg-black/20 px-2 py-0.5 text-xs font-bold uppercase">
            Table {String(order.tableNumber).padStart(2, '0')}
          </span>
        </div>
        <span className="text-[11px] font-extrabold tracking-wider uppercase">
          {meta.label}
        </span>
      </div>

      {/* Meta Strip: Time, Timer, Order Type, Total & Priority */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 bg-stone-100 px-4 py-2 text-xs">
        <div className="flex items-center gap-1.5">
          <span className="font-semibold text-stone-700">{order.orderType}</span>
          <span className="text-stone-400">•</span>
          <span className="text-stone-500">{formatClockTime(order.createdAt)}</span>
          <span className="text-stone-400">•</span>
          <span className="font-mono font-bold text-charcoal-950">
            {formatCurrency(order.total, currencySymbol)}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {!isTerminal && (
            <button
              type="button"
              onClick={() => onTogglePriority(order.id)}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-extrabold uppercase transition ${
                order.priority === 'rush'
                  ? 'bg-rose-600 text-white'
                  : 'bg-stone-200 text-stone-600 hover:bg-rose-100 hover:text-rose-700'
              }`}
              title="Toggle Rush Priority"
            >
              <Zap className="h-3 w-3" />
              {order.priority === 'rush' ? 'RUSH' : 'Normal'}
            </button>
          )}
          <span
            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-xs font-bold ${
              isOverdue
                ? 'bg-rose-100 text-rose-700'
                : 'bg-white text-charcoal-900 border border-stone-200'
            }`}
          >
            <Clock className="h-3 w-3" />
            {timerStr}
          </span>
        </div>
      </div>

      {/* Item Prep Progress */}
      {!isTerminal && (
        <div className="border-b border-stone-100 bg-white px-4 py-2">
          <div className="flex items-center justify-between text-[11px] font-semibold text-stone-500">
            <span>Tap items as cooked</span>
            <span className="font-mono text-charcoal-900">
              {preparedCount}/{order.items.length} prepped
            </span>
          </div>
          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-stone-100">
            <div
              className="h-full rounded-full bg-emerald-500 transition-all duration-300"
              style={{ width: `${prepPercent}%` }}
            />
          </div>
        </div>
      )}

      {/* Items Checklist */}
      <div className="flex-1 space-y-2 p-3.5">
        {order.items.map((item, idx) => {
          const checked = Boolean(item.isPrepared) || order.status === 'completed';
          return (
            <button
              key={`${item.menuItemId}-${idx}`}
              type="button"
              disabled={isTerminal}
              onClick={() => onToggleItemPrepared(order.id, idx)}
              className={`w-full text-left rounded-xl border px-3 py-2.5 transition ${
                checked
                  ? 'border-emerald-200 bg-emerald-50/70'
                  : 'border-stone-200/80 bg-stone-50/80 hover:border-amber-400'
              }`}
            >
              <div className="flex items-start gap-2.5">
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg font-mono text-sm font-extrabold transition ${
                    checked
                      ? 'bg-emerald-600 text-white'
                      : 'bg-charcoal-950 text-amber-300'
                  }`}
                >
                  {checked ? <Check className="h-4 w-4" /> : item.quantity}
                </span>
                <div className="min-w-0 flex-1">
                  <p
                    className={`text-sm font-bold leading-snug ${
                      checked ? 'line-through text-stone-500' : 'text-charcoal-950'
                    }`}
                  >
                    {checked ? `${item.quantity}× ` : ''}
                    {item.name}
                  </p>
                  {item.selectedCustomizations.length > 0 && (
                    <p className="mt-0.5 text-xs font-medium text-forest-800">
                      + {item.selectedCustomizations.map((c) => c.label).join(', ')}
                    </p>
                  )}
                  {item.specialInstructions && (
                    <div className="mt-1.5 flex items-start gap-1.5 rounded-lg bg-amber-100/90 px-2.5 py-1.5 text-xs font-semibold text-amber-950">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
                      <span>{item.specialInstructions}</span>
                    </div>
                  )}
                </div>
              </div>
            </button>
          );
        })}

        {order.kitchenNote && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-950">
            <Flame className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <span>Ticket Note: {order.kitchenNote}</span>
          </div>
        )}
      </div>

      {/* Direct Status Selector + Primary Actions */}
      <div className="space-y-2 border-t border-stone-200 bg-stone-50 p-3">
        <div className="flex items-center justify-between gap-2">
          <label className="text-[11px] font-bold uppercase tracking-wider text-stone-500">
            Lifecycle
          </label>
          <select
            value={order.status}
            onChange={(e) => onAdvanceStatus(order.id, e.target.value as OrderStatus)}
            className="rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-xs font-bold text-charcoal-900 focus:border-amber-500 focus:outline-none"
          >
            <option value="new">1. New</option>
            <option value="accepted">2. Accepted</option>
            <option value="preparing">3. Preparing</option>
            <option value="ready">4. Ready</option>
            <option value="served">5. Served</option>
            <option value="completed">6. Completed</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onViewDetails(order)}
            className="flex h-10 items-center justify-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3 text-xs font-bold text-charcoal-900 hover:bg-stone-100"
          >
            <Eye className="h-4 w-4" /> Details
          </button>

          {order.status === 'new' && (
            <button
              type="button"
              onClick={() => onAdvanceStatus(order.id, 'cancelled', 'Rejected by kitchen manager')}
              className="flex h-10 items-center justify-center gap-1 rounded-xl border border-rose-300 bg-rose-50 px-2.5 text-xs font-bold text-rose-700 hover:bg-rose-100"
              title="Reject / Cancel Order"
            >
              <Ban className="h-3.5 w-3.5" /> Reject
            </button>
          )}

          {meta.nextStatus && meta.nextLabel ? (
            <button
              type="button"
              onClick={() => onAdvanceStatus(order.id, meta.nextStatus!)}
              className={`flex h-10 flex-1 items-center justify-center gap-2 rounded-xl px-3.5 text-xs sm:text-sm font-extrabold shadow-sm transition ${meta.btnCls}`}
            >
              <ChefHat className="h-4 w-4 shrink-0" />
              {meta.nextLabel}
            </button>
          ) : (
            <div className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-stone-200 text-xs font-bold text-stone-600">
              <CheckCircle2 className="h-4 w-4 text-emerald-700" />
              {order.status === 'cancelled' ? 'Cancelled' : 'Completed'}
            </div>
          )}
        </div>
      </div>
    </article>
  );
};
