import React, { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { useTadkaStore } from '../../context/TadkaStoreContext';
import { CafeDelightLogo } from '../../components/brand/CafeDelightLogo';
import { GpsRadiusSettingCard } from '../../components/owner/GpsRadiusSettingCard';

export const OwnerSettingsPage: React.FC = () => {
  const { db, updateSettings } = useTadkaStore();
  const [form, setForm] = useState(db.settings);

  useEffect(() => {
    setForm(db.settings);
  }, [db.settings]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    updateSettings({
      ...form,
      taxRatePercent: Math.max(0, Number(form.taxRatePercent) || 0),
      serviceChargePercent: Math.max(0, Number(form.serviceChargePercent) || 0),
    });
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="font-display text-3xl font-bold text-espresso-950">
          Restaurant Settings
        </h1>
        <p className="mt-1 text-sm text-stone-500">
          Customize branding, contact details, opening hours, and tax rules applied to customer bills.
        </p>
      </div>

      <GpsRadiusSettingCard
        key={`${db.gpsSettings?.gpsEnabled ?? false}-${db.gpsSettings?.gpsRadiusMetres ?? 100}`}
      />

      <form
        onSubmit={handleSubmit}
        className="rounded-3xl border border-stone-200 bg-white p-6 sm:p-8 shadow-xs space-y-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-stone-100 pb-5">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-stone-400">
              Live Brand Preview
            </p>
            <div className="mt-2">
              <CafeDelightLogo variant="dark" name={form.name} />
            </div>
          </div>
          <span className="rounded-full bg-forest-900/10 px-3 py-1 text-xs font-bold text-forest-900">
            Synced to QR Menus &amp; Receipts
          </span>
        </div>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-bold text-stone-600">
              Restaurant Name
            </label>
            <input
              type="text"
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm focus:border-forest-800 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-stone-600">
              Hero Supporting Tagline
            </label>
            <input
              type="text"
              required
              value={form.tagline}
              onChange={(e) => setForm({ ...form, tagline: e.target.value })}
              className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm focus:border-forest-800 focus:outline-none"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-xs font-bold text-stone-600">Address</label>
            <input
              type="text"
              required
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm focus:border-forest-800 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-stone-600">Phone</label>
            <input
              type="text"
              required
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm focus:border-forest-800 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-stone-600">Email</label>
            <input
              type="email"
              required
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm focus:border-forest-800 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-stone-600">
              Opening Hours
            </label>
            <input
              type="text"
              required
              value={form.openingHours}
              onChange={(e) => setForm({ ...form, openingHours: e.target.value })}
              className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm focus:border-forest-800 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-stone-600">
              Guest Wi-Fi Password
            </label>
            <input
              type="text"
              value={form.wifiPassword}
              onChange={(e) => setForm({ ...form, wifiPassword: e.target.value })}
              className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm font-mono focus:border-forest-800 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-600">
                Tax Rate (% GST)
              </label>
              <input
                type="number"
                min={0}
                max={35}
                step={0.5}
                value={form.taxRatePercent}
                onChange={(e) =>
                  setForm({ ...form, taxRatePercent: Number(e.target.value) })
                }
                className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm focus:border-forest-800 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-600">
                Service Charge (%)
              </label>
              <input
                type="number"
                min={0}
                max={25}
                step={0.5}
                value={form.serviceChargePercent ?? 0}
                onChange={(e) =>
                  setForm({ ...form, serviceChargePercent: Number(e.target.value) })
                }
                className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm focus:border-forest-800 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-stone-600">
              Currency Symbol &amp; GSTIN
            </label>
            <div className="grid grid-cols-3 gap-2">
              <input
                type="text"
                maxLength={3}
                value={form.currencySymbol}
                onChange={(e) => setForm({ ...form, currencySymbol: e.target.value })}
                className="rounded-xl border border-stone-200 px-3 py-2.5 text-sm text-center font-bold"
              />
              <input
                type="text"
                value={form.gstNumber}
                onChange={(e) => setForm({ ...form, gstNumber: e.target.value })}
                className="col-span-2 rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm font-mono"
              />
            </div>
          </div>
        </div>

        <div className="flex justify-end border-t border-stone-100 pt-5">
          <button
            type="submit"
            className="inline-flex items-center gap-2 rounded-xl bg-forest-900 px-6 py-3 text-sm font-bold text-cream-50 shadow-md hover:bg-forest-800 transition"
          >
            <Save className="h-4 w-4" /> Save Settings
          </button>
        </div>
      </form>
    </div>
  );
};

