import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  BarChart3,
  ChefHat,
  CheckCircle2,
  QrCode,
  RotateCcw,
  Smartphone,
  Sparkles,
  Store,
} from 'lucide-react';
import { motion } from 'framer-motion';
import { useTadkaStore } from '../context/TadkaStoreContext';
import { TadkaLogo } from '../components/brand/TadkaLogo';
import { CafeDelightLogo } from '../components/brand/CafeDelightLogo';

export const LandingPage: React.FC = () => {
  const { db, resetDemoData } = useTadkaStore();
  const navigate = useNavigate();
  const [selectedTableToken, setSelectedTableToken] = useState(
    () => db.tables.find((t) => t.isActive)?.token ?? db.tables[0]?.token ?? '',
  );

  const selectedTable =
    db.tables.find((t) => t.token === selectedTableToken) ?? db.tables[0];
  const customerTargetUrl = selectedTable
    ? `/menu/${encodeURIComponent(selectedTable.token)}?r=${encodeURIComponent(db.settings.restaurantId)}&t=${encodeURIComponent(selectedTable.id)}`
    : '/menu/invalid';

  const activeOrders = db.orders.filter(
    (o) => !['completed', 'cancelled'].includes(o.status),
  ).length;

  return (
    <div className="min-h-screen bg-cream-50 text-charcoal-950">
      {/* Top Navigation */}
      <header className="border-b border-stone-200/80 bg-white/80 backdrop-blur-md sticky top-0 z-40">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3.5 sm:px-8">
          <TadkaLogo variant="dark" size="md" showTagline />
          <div className="flex items-center gap-3">
            <div className="hidden sm:flex items-center gap-2 rounded-full border border-forest-800/20 bg-forest-900/5 px-3.5 py-1.5 text-xs font-semibold text-forest-900">
              <Store className="h-3.5 w-3.5 text-forest-700" />
              Live Demo: {db.settings.name}
            </div>
            <button
              type="button"
              onClick={resetDemoData}
              className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-charcoal-800 hover:border-amber-500 hover:bg-amber-50 transition"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reset Demo
            </button>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section className="relative overflow-hidden bg-forest-950 text-cream-50">
        <div className="pointer-events-none absolute -top-32 right-0 h-[480px] w-[480px] rounded-full bg-amber-500/15 blur-[130px]" />
        <div className="pointer-events-none absolute -bottom-24 left-10 h-[380px] w-[380px] rounded-full bg-forest-600/30 blur-[110px]" />

        <div className="relative mx-auto grid max-w-7xl grid-cols-1 items-center gap-12 px-4 py-14 sm:px-8 lg:grid-cols-12 lg:py-20">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6 }}
            className="lg:col-span-7 space-y-6"
          >
            <div className="inline-flex items-center gap-2 rounded-full border border-amber-400/35 bg-amber-500/10 px-4 py-1.5 text-xs font-bold uppercase tracking-widest text-amber-300">
              <Sparkles className="h-3.5 w-3.5" />
              Interactive Sales Prototype
            </div>

            <h1 className="font-display text-4xl font-bold tracking-tight sm:text-5xl lg:text-6xl leading-[1.06]">
              Transform Every Table Into a{' '}
              <span className="text-amber-warm">Seamless Dining Engine.</span>
            </h1>

            <p className="max-w-2xl text-base sm:text-lg text-cream-200/80 leading-relaxed">
              Tadka Table unifies contactless 3D QR table ordering, a high-speed Kitchen Display System, and commercial restaurant intelligence—built for modern cafes like{' '}
              <strong className="text-cream-50">{db.settings.name}</strong>.
            </p>

            <div className="flex flex-wrap items-center gap-4 pt-2">
              <Link
                to={customerTargetUrl}
                className="inline-flex items-center gap-2.5 rounded-full bg-amber-gold px-7 py-3.5 text-sm font-extrabold text-espresso-950 shadow-xl shadow-amber-500/20 hover:bg-amber-warm transition"
              >
                Launch Customer Experience
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                to="/kitchen/login"
                className="inline-flex items-center gap-2 rounded-full border border-amber-300/35 bg-amber-500/15 px-6 py-3.5 text-sm font-semibold text-amber-200 hover:bg-amber-500/25 transition"
              >
                <ChefHat className="h-4 w-4" /> Kitchen Manager
              </Link>
              <Link
                to="/owner/login"
                className="inline-flex items-center gap-2 rounded-full border border-cream-100/25 bg-white/5 px-6 py-3.5 text-sm font-semibold text-cream-50 hover:bg-white/10 transition"
              >
                Open Owner Suite
              </Link>
            </div>

            <div className="grid grid-cols-3 gap-4 pt-4 border-t border-white/10 max-w-lg">
              <div>
                <p className="text-2xl font-extrabold text-amber-300">{db.menuItems.length}</p>
                <p className="text-xs text-cream-200/70">Curated Menu Dishes</p>
              </div>
              <div>
                <p className="text-2xl font-extrabold text-amber-300">{db.tables.length}</p>
                <p className="text-xs text-cream-200/70">QR-Enabled Tables</p>
              </div>
              <div>
                <p className="text-2xl font-extrabold text-amber-300">{activeOrders}</p>
                <p className="text-xs text-cream-200/70">Live Kitchen Orders</p>
              </div>
            </div>
          </motion.div>

          {/* Visual Showcase Card */}
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.65, delay: 0.1 }}
            className="lg:col-span-5"
          >
            <div className="relative overflow-hidden rounded-3xl border border-amber-300/25 bg-espresso-950 p-5 shadow-2xl">
              <div className="flex items-center justify-between pb-4 border-b border-white/10">
                <CafeDelightLogo variant="light" name={db.settings.name} />
                <span className="rounded-full bg-emerald-500/20 border border-emerald-400/30 px-2.5 py-0.5 text-[11px] font-bold text-emerald-300">
                  Live Connected
                </span>
              </div>

              <div className="mt-4 overflow-hidden rounded-2xl aspect-[4/3] relative">
                <img
                  src="/images/burger-truffle.jpg"
                  alt="Cafe Delight Signature Burger"
                  className="h-full w-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-espresso-950/90 via-transparent to-transparent" />
                <div className="absolute bottom-3 left-3 right-3 flex items-end justify-between">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-widest text-amber-300">
                      3D Interactive Hero
                    </p>
                    <p className="font-display text-lg font-bold text-cream-50">
                      Truffle Gold Brioche Burger
                    </p>
                  </div>
                  <span className="rounded-lg bg-amber-400 px-2.5 py-1 text-xs font-extrabold text-espresso-950">
                    QR Ready
                  </span>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2.5 text-xs">
                <div className="rounded-xl bg-white/5 p-3 border border-white/10">
                  <p className="text-cream-200/65">Zero App Install</p>
                  <p className="mt-0.5 font-bold text-cream-50">Scan &amp; Order in 5s</p>
                </div>
                <div className="rounded-xl bg-white/5 p-3 border border-white/10">
                  <p className="text-cream-200/65">Shared Live State</p>
                  <p className="mt-0.5 font-bold text-cream-50">Customer ↔ KDS ↔ HQ</p>
                </div>
              </div>
            </div>
          </motion.div>
        </div>
      </section>

      {/* Three Experience Cards */}
      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-8">
        <div className="text-center max-w-2xl mx-auto">
          <span className="text-xs font-bold uppercase tracking-[0.2em] text-forest-800">
            Three Connected Experiences
          </span>
          <h2 className="mt-2 font-display text-3xl font-bold text-espresso-950 sm:text-4xl">
            Demonstrate Every Role at Cafe Delight
          </h2>
          <p className="mt-2 text-sm text-stone-500">
            Actions in one workspace immediately reflect in the others—place a customer order, cook it in the kitchen, and inspect revenue &amp; receipts as the owner.
          </p>
        </div>

        <div className="mt-10 grid grid-cols-1 gap-7 lg:grid-cols-3">
          {/* Card 1: Customer */}
          <div className="flex flex-col justify-between rounded-3xl border border-amber-200/70 bg-white p-7 shadow-sm transition hover:shadow-xl">
            <div>
              <div className="flex items-center justify-between">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-700">
                  <Smartphone className="h-6 w-6" />
                </div>
                <span className="rounded-full bg-amber-100 px-3 py-1 text-[11px] font-bold text-amber-900">
                  No Login Required
                </span>
              </div>

              <h3 className="mt-5 font-display text-2xl font-bold text-espresso-950">
                1. Customer Ordering
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-stone-500">
                Cinematic interactive 3D burger hero, curated 7-category digital menu, dish customisations, instant cart, and live 5-stage kitchen tracker.
              </p>

              <div className="mt-5">
                <label className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
                  Simulate QR Table Scan
                </label>
                <div className="flex items-center gap-2">
                  <QrCode className="h-4 w-4 text-forest-800 shrink-0" />
                  <select
                    value={selectedTableToken}
                    onChange={(e) => setSelectedTableToken(e.target.value)}
                    className="w-full rounded-xl border border-stone-200 bg-cream-50 px-3 py-2 text-xs font-semibold text-charcoal-900 focus:border-forest-800 focus:outline-none"
                  >
                    {db.tables.map((t) => (
                      <option key={t.id} value={t.token}>
                        {t.label} ({t.zone} • {t.capacity} seats)
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => navigate(customerTargetUrl)}
              className="mt-7 flex w-full items-center justify-center gap-2 rounded-2xl bg-espresso-950 py-3.5 text-sm font-bold text-amber-300 transition hover:bg-espresso-900"
            >
              Open Customer Menu <ArrowRight className="h-4 w-4" />
            </button>
          </div>

          {/* Card 2: Kitchen */}
          <div className="flex flex-col justify-between rounded-3xl border border-stone-200 bg-charcoal-950 p-7 text-cream-50 shadow-sm transition hover:shadow-xl">
            <div>
              <div className="flex items-center justify-between">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/20 text-amber-400">
                  <ChefHat className="h-6 w-6" />
                </div>
                <span className="rounded-full border border-white/15 bg-white/5 px-3 py-1 text-[11px] font-semibold text-cream-200">
                  Kitchen Role
                </span>
              </div>

              <h3 className="mt-5 font-display text-2xl font-bold text-cream-50">
                2. Kitchen Management (KDS)
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-stone-400">
                High-contrast dark charcoal display engineered for kitchen speed: live timers, rush priorities, order status columns, and simulated incoming tickets.
              </p>

              <div className="mt-5 rounded-2xl border border-white/10 bg-white/5 p-3.5 text-xs space-y-1">
                <p className="text-stone-400 font-semibold uppercase tracking-wider text-[10px]">
                  Demo Kitchen Credentials
                </p>
                <p className="font-mono text-amber-300">
                  ID: <span className="text-white">kitchen</span> &nbsp;|&nbsp; Password:{' '}
                  <span className="text-white">kitchen123</span>
                </p>
              </div>
            </div>

            <Link
              to="/kitchen/login"
              className="mt-7 flex w-full items-center justify-center gap-2 rounded-2xl bg-amber-gold py-3.5 text-sm font-bold text-espresso-950 transition hover:bg-amber-warm"
            >
              Open Kitchen KDS <ArrowRight className="h-4 w-4" />
            </Link>
          </div>

          {/* Card 3: Owner */}
          <div className="flex flex-col justify-between rounded-3xl border border-forest-800/20 bg-white p-7 shadow-sm transition hover:shadow-xl">
            <div>
              <div className="flex items-center justify-between">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-forest-900/10 text-forest-900">
                  <BarChart3 className="h-6 w-6" />
                </div>
                <span className="rounded-full bg-forest-900/10 px-3 py-1 text-[11px] font-bold text-forest-900">
                  Owner Role
                </span>
              </div>

              <h3 className="mt-5 font-display text-2xl font-bold text-espresso-950">
                3. Owner SaaS Dashboard
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-stone-500">
                Executive command center for Cafe Delight: live revenue &amp; order charts, menu editor, table QR generator, printable receipts, and analytics.
              </p>

              <div className="mt-5 rounded-2xl border border-stone-200 bg-cream-50 p-3.5 text-xs space-y-1">
                <p className="text-stone-500 font-semibold uppercase tracking-wider text-[10px]">
                  Demo Owner Credentials
                </p>
                <p className="font-mono text-forest-900 font-semibold">
                  ID: <span className="text-charcoal-950">owner</span> &nbsp;|&nbsp; Password:{' '}
                  <span className="text-charcoal-950">owner123</span>
                </p>
              </div>
            </div>

            <Link
              to="/owner/login"
              className="mt-7 flex w-full items-center justify-center gap-2 rounded-2xl bg-forest-900 py-3.5 text-sm font-bold text-cream-50 transition hover:bg-forest-800"
            >
              Open Owner Dashboard <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>

        {/* Connected Flow Strip */}
        <div className="mt-12 rounded-3xl border border-stone-200 bg-white p-6 sm:p-8 shadow-sm">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <CheckCircle2 className="h-6 w-6 text-forest-800 shrink-0" />
              <div>
                <h4 className="font-bold text-charcoal-950">
                  Built for Live Presentation — Synchronized Across All Views
                </h4>
                <p className="text-xs text-stone-500">
                  Architecture includes a clean repository abstraction ready for instant Supabase realtime migration.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={resetDemoData}
              className="shrink-0 rounded-xl border border-stone-200 px-4 py-2 text-xs font-bold text-charcoal-800 hover:bg-cream-50"
            >
              Restore Fresh Seed Data
            </button>
          </div>
        </div>
      </section>
    </div>
  );
};

