import React from 'react';
import { Link } from 'react-router-dom';
import { ChefHat, LayoutDashboard, UtensilsCrossed } from 'lucide-react';
import { motion } from 'framer-motion';
import { useTadkaStore } from '../context/TadkaStoreContext';
import { TadkaLogo } from '../components/brand/TadkaLogo';

export const LandingPage: React.FC = () => {
  const { db } = useTadkaStore();

  const defaultTable =
    db.tables.find((t) => t.isActive) ?? db.tables[0];
  const customerTargetUrl = defaultTable
    ? `/menu/${encodeURIComponent(defaultTable.token)}?r=${encodeURIComponent(db.settings.restaurantId)}&t=${encodeURIComponent(defaultTable.id)}`
    : '/menu/cd-t01-9k4m2x7p';

  const dashboards = [
    {
      label: 'Customer',
      to: customerTargetUrl,
      icon: UtensilsCrossed,
      iconSurface:
        'border-amber-500/20 bg-amber-500/12 text-amber-700 group-hover:border-amber-gold group-hover:bg-amber-gold group-hover:text-espresso-950',
    },
    {
      label: 'Kitchen Manager',
      to: '/kitchen/login',
      icon: ChefHat,
      iconSurface:
        'border-charcoal-900/15 bg-charcoal-950/8 text-charcoal-900 group-hover:border-charcoal-950 group-hover:bg-charcoal-950 group-hover:text-amber-300',
    },
    {
      label: 'Owner',
      to: '/owner/login',
      icon: LayoutDashboard,
      iconSurface:
        'border-forest-900/20 bg-forest-900/10 text-forest-900 group-hover:border-forest-900 group-hover:bg-forest-900 group-hover:text-amber-300',
    },
  ];

  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden bg-cream-50 text-charcoal-950">
      {/* Subtle ambient background accents matching Table Tadka palette */}
      <div className="pointer-events-none absolute -top-40 right-0 h-[420px] w-[420px] rounded-full bg-amber-500/10 blur-[130px]" />
      <div className="pointer-events-none absolute -bottom-40 left-0 h-[420px] w-[420px] rounded-full bg-forest-800/10 blur-[130px]" />

      {/* Header with Table Tadka Branding */}
      <header className="relative z-10 border-b border-stone-200/80 bg-white/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4 sm:px-8">
          <TadkaLogo variant="dark" size="md" showTagline />
        </div>
      </header>

      {/* Main Selection Area — Only Three Dashboard Options */}
      <main className="relative z-10 flex flex-1 items-center justify-center px-4 py-12 sm:px-8">
        <div className="grid w-full max-w-5xl grid-cols-1 gap-6 md:grid-cols-3 lg:gap-8">
          {dashboards.map((item, idx) => {
            const Icon = item.icon;
            return (
              <motion.div
                key={item.label}
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.4, delay: idx * 0.08 }}
                className="flex"
              >
                <Link
                  to={item.to}
                  aria-label={item.label}
                  className="group relative flex w-full flex-col items-center justify-center rounded-3xl border border-stone-200/90 bg-white px-8 py-14 text-center shadow-[0_12px_32px_-16px_rgba(17,50,38,0.12)] transition-all duration-300 hover:-translate-y-1.5 hover:border-amber-gold/60 hover:shadow-[0_24px_48px_-16px_rgba(17,50,38,0.2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold focus-visible:ring-offset-2 sm:py-16"
                >
                  <div
                    className={`flex h-20 w-20 items-center justify-center rounded-2xl border transition-all duration-300 group-hover:scale-105 ${item.iconSurface}`}
                  >
                    <Icon className="h-9 w-9" strokeWidth={1.9} />
                  </div>

                  <h2 className="mt-6 font-display text-2xl font-bold tracking-tight text-espresso-950">
                    {item.label}
                  </h2>

                  <span className="mt-4 h-0.5 w-8 rounded-full bg-stone-200 transition-all duration-300 group-hover:w-14 group-hover:bg-amber-gold" />
                </Link>
              </motion.div>
            );
          })}
        </div>
      </main>
    </div>
  );
};
