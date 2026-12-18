import React, { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { QRCodeCanvas } from 'qrcode.react';
import { Check, Copy, Download, ExternalLink, Printer, RefreshCw, X } from 'lucide-react';
import type { TableInfo } from '../../types/domain';
import { CafeDelightLogo } from '../brand/CafeDelightLogo';
import { buildTableQrUrl, exportBrandedQrPng } from '../../utils/qrTokens';

interface QrCodeModalProps {
  table: TableInfo | null;
  restaurantId: string;
  restaurantName: string;
  customBaseUrl?: string;
  onClose: () => void;
  onRegenerate: (tableId: string) => void;
}

export const QrCodeModal: React.FC<QrCodeModalProps> = ({
  table,
  restaurantId,
  restaurantName,
  customBaseUrl,
  onClose,
  onRegenerate,
}) => {
  const qrWrapRef = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);

  if (!table) return null;

  const menuUrl = buildTableQrUrl(table, restaurantId, customBaseUrl);
  const relativePath = `/menu/${encodeURIComponent(table.token)}?r=${encodeURIComponent(restaurantId)}&t=${encodeURIComponent(table.id)}`;

  const handleDownload = () => {
    const canvas = qrWrapRef.current?.querySelector('canvas');
    if (!canvas) return;
    exportBrandedQrPng(canvas, {
      restaurantName,
      tableLabel: table.label,
      zone: table.zone,
      token: table.token,
      filename: `${restaurantId}-${table.token}-qr.png`,
    });
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(menuUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div onClick={onClose} className="fixed inset-0 bg-black/55 backdrop-blur-xs no-print" />
      <div className="relative z-10 w-full max-w-md rounded-3xl bg-white p-7 text-center shadow-2xl border border-stone-200">
        <button
          type="button"
          onClick={onClose}
          className="no-print absolute right-4 top-4 rounded-full p-1.5 text-stone-400 hover:bg-stone-100"
          aria-label="Close QR modal"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="flex justify-center">
          <CafeDelightLogo variant="dark" name={restaurantName} />
        </div>

        <h3 className="mt-4 font-display text-2xl font-bold text-espresso-950">
          {table.label}
        </h3>
        <p className="text-xs font-semibold uppercase tracking-widest text-forest-800">
          {table.zone} • {table.capacity} Guests
        </p>

        {!table.isActive && (
          <div className="no-print mt-3 rounded-xl bg-amber-100 px-3 py-1.5 text-xs font-bold text-amber-900">
            Table QR is currently paused (inactive)
          </div>
        )}

        <div
          ref={qrWrapRef}
          className="mx-auto mt-5 inline-flex flex-col items-center rounded-3xl border-2 border-forest-900/15 bg-cream-50 p-5 shadow-inner"
        >
          <QRCodeCanvas
            value={menuUrl}
            size={220}
            bgColor="#fdfaf5"
            fgColor="#113226"
            level="H"
            includeMargin
          />
          <span className="mt-2 text-[11px] font-bold uppercase tracking-widest text-espresso-900">
            Scan to View Menu &amp; Order
          </span>
        </div>

        <div className="no-print mt-3 space-y-1.5 text-left">
          <div className="flex items-center justify-between gap-2 rounded-xl bg-stone-100 px-3 py-2">
            <span className="truncate font-mono text-[11px] text-stone-600">{menuUrl}</span>
            <button
              type="button"
              onClick={handleCopy}
              className="shrink-0 inline-flex items-center gap-1 rounded-lg bg-white px-2 py-1 text-[11px] font-bold text-charcoal-900 shadow-xs hover:bg-stone-50"
            >
              {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <div className="flex items-center justify-between px-1 text-[11px] text-stone-400 font-mono">
            <span>Token: {table.token}</span>
            <span>ID: {table.id}</span>
          </div>
        </div>

        <div className="no-print mt-5 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-stone-200 bg-white py-2.5 text-xs font-bold text-charcoal-900 hover:bg-stone-50"
          >
            <Download className="h-3.5 w-3.5" /> Download PNG
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-stone-200 bg-white py-2.5 text-xs font-bold text-charcoal-900 hover:bg-stone-50"
          >
            <Printer className="h-3.5 w-3.5" /> Print QR
          </button>
          <button
            type="button"
            onClick={() => onRegenerate(table.id)}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 py-2.5 text-xs font-bold text-amber-950 hover:bg-amber-100"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Regenerate QR
          </button>
          <Link
            to={relativePath}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-forest-900 py-2.5 text-xs font-bold text-cream-50 hover:bg-forest-800"
          >
            Open Menu <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>
    </div>
  );
};
