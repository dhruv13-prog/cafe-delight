import React, { useState } from 'react';
import { Save } from 'lucide-react';
import { useTadkaStore } from '../../context/TadkaStoreContext';

const MIN_RADIUS_METRES = 10;
const MAX_RADIUS_METRES = 2000;
const DEFAULT_RADIUS_METRES = 100;

function clampRadius(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_RADIUS_METRES;
  return Math.min(MAX_RADIUS_METRES, Math.max(MIN_RADIUS_METRES, Math.round(value)));
}

function getOptionalOwnerCoords(): Promise<{ latitude: number; longitude: number } | null> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
        });
      },
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 3500, maximumAge: 60_000 },
    );
  });
}

export const GpsRadiusSettingCard: React.FC = () => {
  const { db, saveGpsSettings } = useTadkaStore();

  const savedEnabled = Boolean(db.gpsSettings?.gpsEnabled ?? false);
  const savedRadius = clampRadius(db.gpsSettings?.gpsRadiusMetres ?? DEFAULT_RADIUS_METRES);

  const [gpsEnabled, setGpsEnabled] = useState<boolean>(savedEnabled);
  const [radius, setRadius] = useState<number>(savedRadius);
  const [radiusInput, setRadiusInput] = useState<string>(String(savedRadius));
  const [saving, setSaving] = useState<boolean>(false);

  const handleSliderChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = clampRadius(Number(e.target.value));
    setRadius(next);
    setRadiusInput(String(next));
  };

  const handleNumericChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    setRadiusInput(raw);
    if (raw.trim() === '') return;
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) {
      setRadius(clampRadius(parsed));
    }
  };

  const handleNumericBlur = () => {
    const parsed = radiusInput.trim() === '' ? radius : Number(radiusInput);
    const normalized = clampRadius(parsed);
    setRadius(normalized);
    setRadiusInput(String(normalized));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;

    const parsed = radiusInput.trim() === '' ? radius : Number(radiusInput);
    const normalizedRadius = clampRadius(parsed);
    setRadius(normalizedRadius);
    setRadiusInput(String(normalizedRadius));

    setSaving(true);
    try {
      const coords = gpsEnabled ? await getOptionalOwnerCoords() : null;
      await saveGpsSettings({
        gpsEnabled,
        gpsRadiusMetres: normalizedRadius,
        ...(coords ?? {}),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-3xl border border-stone-200 bg-white p-6 shadow-xs space-y-5"
    >
      <div className="flex items-center justify-between gap-4">
        <span className="font-display text-xl font-bold text-espresso-950">GPS Radius</span>

        <button
          type="button"
          role="switch"
          aria-checked={gpsEnabled}
          aria-label="GPS"
          onClick={() => setGpsEnabled((prev) => !prev)}
          className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-bold transition ${
            gpsEnabled
              ? 'bg-forest-900 text-cream-50'
              : 'bg-stone-200 text-stone-700'
          }`}
        >
          <span>{gpsEnabled ? 'ON' : 'OFF'}</span>
          <span
            className={`h-3.5 w-3.5 rounded-full transition ${
              gpsEnabled ? 'bg-amber-gold' : 'bg-white'
            }`}
          />
        </button>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
        <span className="shrink-0 font-mono text-sm font-bold text-espresso-950 tabular-nums w-20">
          {radius} m
        </span>

        <input
          type="range"
          min={MIN_RADIUS_METRES}
          max={MAX_RADIUS_METRES}
          step={1}
          value={radius}
          onChange={handleSliderChange}
          aria-label="GPS radius slider"
          className="w-full accent-forest-900 cursor-pointer"
        />

        <div className="flex items-center gap-1.5 shrink-0">
          <input
            type="number"
            min={MIN_RADIUS_METRES}
            max={MAX_RADIUS_METRES}
            step={1}
            value={radiusInput}
            onChange={handleNumericChange}
            onBlur={handleNumericBlur}
            aria-label="GPS radius metres"
            className="w-24 rounded-xl border border-stone-200 px-3 py-2 text-sm font-mono font-bold text-charcoal-950 focus:border-forest-800 focus:outline-none"
          />
          <span className="text-xs font-bold text-stone-500">m</span>
        </div>
      </div>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-xl bg-forest-900 px-5 py-2.5 text-sm font-bold text-cream-50 shadow-sm hover:bg-forest-800 disabled:opacity-60 transition"
        >
          <Save className="h-4 w-4" />
          {saving ? 'Saving...' : 'Save'}
        </button>
      </div>
    </form>
  );
};
