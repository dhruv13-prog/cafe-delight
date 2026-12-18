import React, { useMemo, useState } from 'react';
import { Edit3, Plus, Search, Trash2 } from 'lucide-react';
import { useTadkaStore } from '../../context/TadkaStoreContext';
import { MENU_CATEGORIES, type MenuCategory, type MenuItem } from '../../types/domain';
import { formatCurrency } from '../../utils/formatters';
import { MenuItemFormModal } from '../../components/owner/MenuItemFormModal';

export const OwnerMenuPage: React.FC = () => {
  const {
    db,
    addMenuItem,
    updateMenuItem,
    deleteMenuItem,
    toggleMenuItemAvailability,
    addCategory,
    deleteCategory,
  } = useTadkaStore();

  const [categoryFilter, setCategoryFilter] = useState<'All' | MenuCategory>('All');
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<MenuItem | null>(null);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [showCatManager, setShowCatManager] = useState(false);

  const categories =
    db.categories && db.categories.length > 0
      ? db.categories.map((c) => c.name as MenuCategory)
      : MENU_CATEGORIES;

  const filtered = useMemo(() => {
    return db.menuItems.filter((item) => {
      if (categoryFilter !== 'All' && item.category !== categoryFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          item.name.toLowerCase().includes(q) || item.description.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [db.menuItems, categoryFilter, search]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-espresso-950">Menu Management</h1>
          <p className="mt-1 text-sm text-stone-500">
            Changes sync immediately to every Customer QR menu across {db.settings.name}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowCatManager((v) => !v)}
            className="rounded-xl border border-stone-200 bg-white px-4 py-2.5 text-xs font-bold text-charcoal-900 hover:border-forest-800"
          >
            Manage Categories
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingItem(null);
              setModalOpen(true);
            }}
            className="inline-flex items-center gap-2 rounded-xl bg-forest-900 px-5 py-2.5 text-xs font-bold text-cream-50 shadow-sm hover:bg-forest-800"
          >
            <Plus className="h-4 w-4" /> Add Menu Item
          </button>
        </div>
      </div>

      {showCatManager && (
        <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-forest-900">
              Menu Categories
            </h2>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                placeholder="New category name..."
                className="rounded-xl border border-stone-200 px-3 py-1.5 text-xs focus:border-forest-800 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  if (!newCategoryName.trim()) return;
                  void addCategory(newCategoryName.trim());
                  setNewCategoryName('');
                }}
                className="rounded-xl bg-forest-900 px-3.5 py-1.5 text-xs font-bold text-cream-50"
              >
                Add
              </button>
            </div>
          </div>
          {db.categories && db.categories.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {db.categories.map((cat) => (
                <span
                  key={cat.id}
                  className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-stone-50 px-3 py-1 text-xs font-semibold"
                >
                  {cat.name}
                  <button
                    type="button"
                    onClick={() => void deleteCategory(cat.id)}
                    className="text-stone-400 hover:text-rose-600"
                    title="Delete empty category"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setCategoryFilter('All')}
            className={`rounded-full px-3.5 py-1.5 text-xs font-bold ${
              categoryFilter === 'All'
                ? 'bg-forest-900 text-cream-50'
                : 'border border-stone-200 bg-white text-stone-600'
            }`}
          >
            All ({db.menuItems.length})
          </button>
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategoryFilter(cat)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-bold ${
                categoryFilter === cat
                  ? 'bg-forest-900 text-cream-50'
                  : 'border border-stone-200 bg-white text-stone-600'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter dishes..."
            className="w-full rounded-xl border border-stone-200 bg-white py-2 pl-9 pr-4 text-sm focus:border-forest-800 focus:outline-none"
          />
        </div>
      </div>

      {/* Menu Grid */}
      {filtered.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-stone-300 bg-white p-12 text-center text-sm text-stone-500">
          {db.menuItems.length === 0
            ? 'No menu items in the database yet. Click "Add Menu Item" to create your first dish.'
            : 'No dishes match your current filter.'}
        </div>
      ) : (
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {filtered.map((item) => (
          <div
            key={item.id}
            className="flex flex-col justify-between rounded-2xl border border-stone-200 bg-white p-4 shadow-xs"
          >
            <div className="flex gap-4">
              <img
                src={item.image}
                alt={item.name}
                className="h-24 w-24 shrink-0 rounded-xl object-cover"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-forest-800">
                    {item.category}
                  </span>
                  <span className="font-mono text-sm font-extrabold text-charcoal-950">
                    {formatCurrency(item.price, db.settings.currencySymbol)}
                  </span>
                </div>
                <h3 className="mt-0.5 truncate font-bold text-charcoal-950">{item.name}</h3>
                <p className="mt-1 line-clamp-2 text-xs text-stone-500">{item.description}</p>
              </div>
            </div>

            <div className="mt-4 flex items-center justify-between border-t border-stone-100 pt-3">
              <button
                type="button"
                onClick={() => toggleMenuItemAvailability(item.id)}
                className={`rounded-full px-3 py-1 text-[11px] font-bold transition ${
                  item.available
                    ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                    : 'bg-rose-100 text-rose-800 hover:bg-rose-200'
                }`}
              >
                {item.available ? 'Available' : 'Unavailable'}
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingItem(item);
                    setModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs font-bold text-charcoal-800 hover:bg-stone-50"
                >
                  <Edit3 className="h-3.5 w-3.5" /> Edit
                </button>
                <button
                  type="button"
                  onClick={() => deleteMenuItem(item.id)}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-50"
                  aria-label={`Delete ${item.name}`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
      )}

      <MenuItemFormModal
        open={modalOpen}
        editingItem={editingItem}
        onClose={() => setModalOpen(false)}
        onSave={(data, existingId) => {
          if (existingId) {
            updateMenuItem(existingId, data);
          } else {
            addMenuItem(data);
          }
        }}
      />
    </div>
  );
};

