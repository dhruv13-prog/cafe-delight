import React, { useState } from 'react';
import { BellRing, Check, Utensils, Droplets, Receipt, MessageSquare, X } from 'lucide-react';
import { motion } from 'framer-motion';

type RequestType = 'water' | 'cutlery' | 'bill' | 'waiter';

interface WaiterCallModalProps {
  open: boolean;
  tableNumber: number;
  onClose: () => void;
  onSubmit: (reason: string, requestType: RequestType) => void;
}

const QUICK_REASONS: { label: string; type: RequestType; icon: React.ComponentType<{ className?: string }> }[] = [
  { label: 'Water Refill', type: 'water', icon: Droplets },
  { label: 'Extra Cutlery & Napkins', type: 'cutlery', icon: Utensils },
  { label: 'Request Printed / UPI Bill', type: 'bill', icon: Receipt },
  { label: 'Speak with Server', type: 'waiter', icon: MessageSquare },
];

export const WaiterCallModal: React.FC<WaiterCallModalProps> = ({
  open,
  tableNumber,
  onClose,
  onSubmit,
}) => {
  const [selected, setSelected] = useState(QUICK_REASONS[0]);
  const [customNote, setCustomNote] = useState('');

  if (!open) return null;

  const handleConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    const reason = customNote.trim()
      ? `${selected.label}: ${customNote.trim()}`
      : selected.label;
    onSubmit(reason, selected.type);
    setCustomNote('');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div onClick={onClose} className="fixed inset-0 bg-espresso-950/70 backdrop-blur-sm" />
      <motion.form
        initial={{ opacity: 0, scale: 0.95, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        onSubmit={handleConfirm}
        className="relative z-10 w-full max-w-md rounded-3xl border border-amber-200/40 bg-cream-50 p-6 shadow-2xl"
      >
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-700">
              <BellRing className="h-5 w-5" />
            </div>
            <div>
              <h3 className="font-display text-xl font-bold text-espresso-950">
                Table {String(tableNumber).padStart(2, '0')} Service
              </h3>
              <p className="text-xs text-stone-500">
                A Cafe Delight host will be right with you.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-stone-400 hover:bg-stone-200/60 hover:text-stone-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-2.5">
          {QUICK_REASONS.map((item) => {
            const Icon = item.icon;
            const active = selected.label === item.label;
            return (
              <button
                key={item.label}
                type="button"
                onClick={() => setSelected(item)}
                className={`flex items-center gap-2.5 rounded-2xl border p-3 text-left text-xs font-semibold transition ${active
                    ? 'border-forest-800 bg-forest-900 text-cream-50 shadow-md'
                    : 'border-stone-200 bg-white text-charcoal-900 hover:border-amber-400'
                  }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="leading-snug">{item.label}</span>
              </button>
            );
          })}
        </div>

        <div className="mt-4">
          <label className="mb-1.5 block text-xs font-semibold text-stone-600">
            Optional note
          </label>
          <input
            type="text"
            value={customNote}
            onChange={(e) => setCustomNote(e.target.value)}
            placeholder="e.g., Two glasses of sparkling water..."
            className="w-full rounded-xl border border-stone-200 bg-white px-3.5 py-2.5 text-sm text-charcoal-950 focus:border-forest-800 focus:outline-none"
          />
        </div>

        <button
          type="submit"
          className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-amber-gold py-3 text-sm font-bold text-espresso-950 shadow-lg shadow-amber-500/25 hover:bg-amber-warm transition"
        >
          <Check className="h-4 w-4" /> Notify Table Host
        </button>
      </motion.form>
    </div>
  );
};
