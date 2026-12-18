import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Check,
  Edit3,
  ExternalLink,
  Globe,
  Grid,
  Plus,
  QrCode,
  RefreshCw,
  Trash2,
  Users,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useTadkaStore } from '../../context/TadkaStoreContext';
import type { TableInfo } from '../../types/domain';
import { TableFormModal } from '../../components/owner/TableFormModal';
import { QrCodeModal } from '../../components/owner/QrCodeModal';
import { BulkQrModal } from '../../components/owner/BulkQrModal';
import {
  buildTableQrUrl,
  getDynamicBaseUrl,
  isLocalhostOrigin,
} from '../../utils/qrTokens';

export const OwnerTablesPage: React.FC = () => {
  const {
    db,
    addTable,
    updateTable,
    deleteTable,
    regenerateTableQr,
    regenerateAllTableQrs,
    toggleTableActive,
    updateSettings,
  } = useTadkaStore();

  const [formOpen, setFormOpen] = useState(false);
  const [editingTable, setEditingTable] = useState<TableInfo | null>(null);
  const [qrTableId, setQrTableId] = useState<string | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [baseUrlInput, setBaseUrlInput] = useState(db.settings.qrBaseUrl ?? '');
  const [baseUrlSaved, setBaseUrlSaved] = useState(false);

  useEffect(() => {
    setBaseUrlInput(db.settings.qrBaseUrl ?? '');
  }, [db.settings.qrBaseUrl]);

  const qrTable = db.tables.find((t) => t.id === qrTableId) ?? null;

  const nextNumber =
    db.tables.reduce((max, t) => (t.number > max ? t.number : max), 0) + 1;

  const statusBadge: Record<TableInfo['status'], string> = {
    available: 'bg-emerald-100 text-emerald-800',
    occupied: 'bg-amber-100 text-amber-900',
    reserved: 'bg-indigo-100 text-indigo-800',
  };

  const activeBaseUrl = getDynamicBaseUrl(db.settings.qrBaseUrl);
  const showLocalhostHint = isLocalhostOrigin() && !db.settings.qrBaseUrl?.trim();

  const handleSaveBaseUrl = (e: React.FormEvent) => {
    e.preventDefault();
    updateSettings({ qrBaseUrl: baseUrlInput.trim() || undefined });
    setBaseUrlSaved(true);
    window.setTimeout(() => setBaseUrlSaved(false), 2000);
  };

  return (
    <div className="space-y-6">
      <div className="no-print flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-espresso-950">
            Tables &amp; QR Codes
          </h1>
          <p className="mt-1 text-sm text-stone-500">
            Manage tables, unique security tokens, active QR status, and print-ready table tents.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setBulkOpen(true)}
            className="inline-flex items-center gap-2 rounded-xl border border-forest-900/25 bg-white px-4 py-2.5 text-xs font-bold text-forest-900 hover:bg-forest-900/5"
          >
            <Grid className="h-4 w-4" /> All Table QRs ({db.tables.length})
          </button>

          <button
            type="button"
            onClick={() => {
              setEditingTable(null);
              setFormOpen(true);
            }}
            className="inline-flex items-center gap-2 rounded-xl bg-forest-900 px-5 py-2.5 text-xs font-bold text-cream-50 hover:bg-forest-800"
          >
            <Plus className="h-4 w-4" /> Add Table
          </button>
        </div>
      </div>

      {/* Dynamic QR Base URL Config Bar */}
      <form
        onSubmit={handleSaveBaseUrl}
        className="no-print rounded-2xl border border-stone-200 bg-white p-4 shadow-xs"
      >
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-forest-900/10 text-forest-900">
              <Globe className="h-4 w-4" />
            </div>
            <div>
              <p className="text-xs font-bold text-charcoal-950">
                Active QR Base URL:{' '}
                <span className="font-mono text-forest-800">{activeBaseUrl}</span>
              </p>
              <p className="text-[11px] text-stone-500">
                {showLocalhostHint
                  ? 'Viewing on localhost — enter your LAN IP (e.g. http://192.168.1.10:5173) or deployed URL to scan from another phone.'
                  : 'Automatically synced to your active origin. Leave blank to always use the current deployment URL.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="url"
              value={baseUrlInput}
              onChange={(e) => setBaseUrlInput(e.target.value)}
              placeholder="Optional LAN / public URL override"
              className="w-full sm:w-64 rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-xs font-mono focus:border-forest-800 focus:bg-white focus:outline-none"
            />
            <button
              type="submit"
              className="shrink-0 inline-flex items-center gap-1 rounded-xl bg-forest-900 px-3.5 py-2 text-xs font-bold text-cream-50 hover:bg-forest-800"
            >
              {baseUrlSaved ? <Check className="h-3.5 w-3.5" /> : null}
              {baseUrlSaved ? 'Saved' : 'Apply'}
            </button>
          </div>
        </div>
      </form>

      {/* Tables Grid */}
      {db.tables.length === 0 ? (
        <div className="no-print rounded-3xl border border-dashed border-stone-300 bg-white p-12 text-center text-sm text-stone-500">
          No tables configured yet. Click &ldquo;Add Table&rdquo; to create your first table and QR code.
        </div>
      ) : (
      <div className="no-print grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {db.tables.map((table) => {
          const menuUrl = buildTableQrUrl(
            table,
            db.settings.restaurantId,
            db.settings.qrBaseUrl,
          );
          const relativePath = `/menu/${encodeURIComponent(table.token)}?r=${encodeURIComponent(db.settings.restaurantId)}&t=${encodeURIComponent(table.id)}`;

          return (
            <div
              key={table.id}
              className={`flex flex-col justify-between rounded-2xl border bg-white p-5 shadow-xs transition ${
                table.isActive ? 'border-stone-200' : 'border-stone-200 opacity-75'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-bold capitalize ${
                        statusBadge[table.status]
                      }`}
                    >
                      {table.status}
                    </span>
                    <button
                      type="button"
                      onClick={() => toggleTableActive(table.id)}
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold transition ${
                        table.isActive
                          ? 'bg-forest-900/10 text-forest-900 hover:bg-forest-900/20'
                          : 'bg-rose-100 text-rose-800 hover:bg-rose-200'
                      }`}
                      title="Toggle whether this QR code accepts customer orders"
                    >
                      {table.isActive ? 'QR Active' : 'QR Paused'}
                    </button>
                  </div>

                  <h3 className="mt-2 font-display text-2xl font-bold text-espresso-950">
                    {table.label}
                  </h3>
                  <p className="mt-0.5 flex items-center gap-2 text-xs text-stone-500">
                    <span>{table.zone}</span>
                    <span>•</span>
                    <span className="inline-flex items-center gap-1">
                      <Users className="h-3.5 w-3.5" /> {table.capacity} seats
                    </span>
                  </p>
                  <p className="mt-1.5 truncate font-mono text-[11px] text-stone-400">
                    {table.token}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setQrTableId(table.id)}
                  className="shrink-0 rounded-xl border border-stone-200 bg-cream-50 p-2 hover:border-forest-800 transition"
                  title="Preview, Download & Print QR"
                >
                  <QRCodeSVG value={menuUrl} size={68} bgColor="#fdfaf5" fgColor="#113226" />
                </button>
              </div>

              <div className="mt-4 flex items-center justify-between gap-2 rounded-xl bg-stone-50 px-3 py-2 text-xs">
                <span className="text-stone-500">Seating Status</span>
                <select
                  value={table.status}
                  onChange={(e) =>
                    updateTable(table.id, { status: e.target.value as TableInfo['status'] })
                  }
                  className="rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-xs font-bold capitalize text-charcoal-900"
                >
                  <option value="available">Available</option>
                  <option value="occupied">Occupied</option>
                  <option value="reserved">Reserved</option>
                </select>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-stone-100 pt-3">
                <button
                  type="button"
                  onClick={() => setQrTableId(table.id)}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-forest-900 py-2 text-xs font-bold text-cream-50 hover:bg-forest-800"
                >
                  <QrCode className="h-3.5 w-3.5" /> QR &amp; Print
                </button>
                <button
                  type="button"
                  onClick={() => regenerateTableQr(table.id)}
                  className="inline-flex items-center justify-center rounded-xl border border-amber-300 bg-amber-50 px-2.5 py-2 text-xs font-bold text-amber-900 hover:bg-amber-100"
                  title="Regenerate Unique QR Token"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
                <Link
                  to={relativePath}
                  className="inline-flex items-center justify-center rounded-xl border border-stone-200 px-2.5 py-2 text-xs font-bold text-charcoal-800 hover:bg-stone-50"
                  title="Test QR Scan in Browser"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    setEditingTable(table);
                    setFormOpen(true);
                  }}
                  className="inline-flex items-center justify-center rounded-xl border border-stone-200 px-2.5 py-2 text-xs font-bold text-charcoal-800 hover:bg-stone-50"
                  aria-label={`Edit ${table.label}`}
                >
                  <Edit3 className="h-3.5 w-3.5" />
                </button>

                {deleteConfirmId === table.id ? (
                  <button
                    type="button"
                    onClick={() => {
                      deleteTable(table.id);
                      setDeleteConfirmId(null);
                    }}
                    className="inline-flex items-center justify-center rounded-xl bg-rose-600 px-2.5 py-2 text-[11px] font-bold text-white"
                  >
                    Confirm
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setDeleteConfirmId(table.id)}
                    className="inline-flex items-center justify-center rounded-xl border border-rose-200 px-2.5 py-2 text-xs font-bold text-rose-700 hover:bg-rose-50"
                    aria-label={`Remove ${table.label}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      )}

      <TableFormModal
        open={formOpen}
        editingTable={editingTable}
        nextNumber={nextNumber}
        onClose={() => setFormOpen(false)}
        onSave={(data, existingId) => {
          if (existingId) {
            updateTable(existingId, data);
          } else {
            addTable(data);
          }
        }}
      />

      <QrCodeModal
        table={qrTable}
        restaurantId={db.settings.restaurantId}
        restaurantName={db.settings.name}
        customBaseUrl={db.settings.qrBaseUrl}
        onClose={() => setQrTableId(null)}
        onRegenerate={(id) => regenerateTableQr(id)}
      />

      <BulkQrModal
        open={bulkOpen}
        tables={db.tables}
        restaurantId={db.settings.restaurantId}
        restaurantName={db.settings.name}
        customBaseUrl={db.settings.qrBaseUrl}
        onClose={() => setBulkOpen(false)}
        onRegenerateAll={regenerateAllTableQrs}
      />
    </div>
  );
};
