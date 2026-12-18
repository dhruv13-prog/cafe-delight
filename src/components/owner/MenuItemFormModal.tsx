import React, { useEffect, useState } from 'react';
import { Upload, X } from 'lucide-react';
import { MENU_CATEGORIES, type MenuCategory, type MenuItem } from '../../types/domain';
import { useTadkaStore } from '../../context/TadkaStoreContext';

interface MenuItemFormModalProps {
  open: boolean;
  editingItem: MenuItem | null;
  onClose: () => void;
  onSave: (data: Omit<MenuItem, 'id'>, existingId?: string) => void;
}

const PRESET_IMAGES = [
  { label: 'Truffle Burger', url: '/images/burger-truffle.jpg' },
  { label: 'Smash Burger', url: '/images/burger-smash.jpg' },
  { label: 'Burrata Pizza', url: '/images/pizza-burrata.jpg' },
  { label: 'Truffle Fries', url: '/images/starter-truffle-fries.jpg' },
  { label: 'Mushroom Risotto', url: '/images/main-risotto.jpg' },
  { label: 'Sourdough Club', url: '/images/sandwich-sourdough.jpg' },
  { label: 'Pesto Panini', url: '/images/sandwich-pesto.jpg' },
  { label: 'Tiramisu', url: '/images/dessert-tiramisu.jpg' },
  { label: 'Chocolate Fondant', url: '/images/dessert-chocolate.jpg' },
  { label: 'Iced Caramel Latte', url: '/images/bev-iced-latte.jpg' },
];

export const MenuItemFormModal: React.FC<MenuItemFormModalProps> = ({
  open,
  editingItem,
  onClose,
  onSave,
}) => {
  const { db, uploadMenuImage, pushToast } = useTadkaStore();
  const [name, setName] = useState('');
  const [category, setCategory] = useState<MenuCategory>('Burgers');
  const [price, setPrice] = useState('395');
  const [description, setDescription] = useState('');
  const [image, setImage] = useState('/images/burger-truffle.jpg');
  const [uploading, setUploading] = useState(false);
  const [isVeg, setIsVeg] = useState(true);
  const [isBestseller, setIsBestseller] = useState(false);
  const [available, setAvailable] = useState(true);
  const [prepTimeMinutes, setPrepTimeMinutes] = useState('12');

  const categories =
    db.categories && db.categories.length > 0
      ? db.categories.map((c) => c.name)
      : MENU_CATEGORIES;

  useEffect(() => {
    if (editingItem) {
      setName(editingItem.name);
      setCategory(editingItem.category);
      setPrice(String(editingItem.price));
      setDescription(editingItem.description);
      setImage(editingItem.image);
      setIsVeg(editingItem.isVeg);
      setIsBestseller(Boolean(editingItem.isBestseller));
      setAvailable(editingItem.available);
      setPrepTimeMinutes(String(editingItem.prepTimeMinutes));
    } else {
      setName('');
      setCategory((categories[0] as MenuCategory) || 'Burgers');
      setPrice('395');
      setDescription('');
      setImage('/images/burger-truffle.jpg');
      setIsVeg(true);
      setIsBestseller(false);
      setAvailable(true);
      setPrepTimeMinutes('12');
    }
  }, [editingItem, open]);

  if (!open) return null;

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const url = await uploadMenuImage(file);
      setImage(url);
      pushToast({ title: 'Image uploaded', variant: 'success' });
    } catch (err) {
      pushToast({
        title: 'Image upload failed',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave(
      {
        name: name.trim(),
        category,
        price: Math.max(1, Number(price) || 100),
        description: description.trim(),
        image,
        isVeg,
        isBestseller,
        available,
        prepTimeMinutes: Math.max(1, Number(prepTimeMinutes) || 10),
        customizations: editingItem?.customizations ?? [
          { id: `c-${Date.now()}-1`, label: 'Extra Cheese / Garnish', priceDelta: 55 },
        ],
      },
      editingItem?.id,
    );
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div onClick={onClose} className="fixed inset-0 bg-black/50 backdrop-blur-xs" />
      <form
        onSubmit={handleSubmit}
        className="relative z-10 w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl border border-stone-200"
      >
        <div className="flex items-center justify-between border-b border-stone-100 pb-4">
          <h3 className="font-display text-2xl font-bold text-charcoal-950">
            {editingItem ? 'Edit Menu Dish' : 'Add New Menu Dish'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-stone-400 hover:bg-stone-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-bold text-stone-600">Dish Name</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Smoked Peri-Peri Burger"
                className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm focus:border-forest-800 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold text-stone-600">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as MenuCategory)}
                className="w-full rounded-xl border border-stone-200 bg-white px-3.5 py-2.5 text-sm focus:border-forest-800 focus:outline-none"
              >
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="mb-1 block text-xs font-bold text-stone-600">Price</label>
              <input
                type="number"
                required
                min={1}
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm focus:border-forest-800 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-stone-600">Prep Time (mins)</label>
              <input
                type="number"
                min={1}
                value={prepTimeMinutes}
                onChange={(e) => setPrepTimeMinutes(e.target.value)}
                className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm focus:border-forest-800 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold text-stone-600">Description</label>
            <textarea
              rows={3}
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe ingredients, preparation, and tasting notes..."
              className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm focus:border-forest-800 focus:outline-none"
            />
          </div>

          {/* Image Upload & Preset Selector */}
          <div>
            <label className="mb-1.5 block text-xs font-bold text-stone-600">Dish Image</label>
            <div className="flex flex-wrap items-center gap-4">
              <img
                src={image}
                alt="Preview"
                className="h-16 w-20 rounded-xl object-cover border border-stone-200"
              />
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-stone-200 bg-stone-50 px-3.5 py-2 text-xs font-bold text-charcoal-900 hover:bg-stone-100">
                <Upload className="h-4 w-4 text-forest-800" />
                {uploading ? 'Uploading...' : 'Upload Image'}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  disabled={uploading}
                  onChange={(e) => void handleImageUpload(e)}
                  className="hidden"
                />
              </label>

              <select
                value={PRESET_IMAGES.some((p) => p.url === image) ? image : ''}
                onChange={(e) => e.target.value && setImage(e.target.value)}
                className="rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs font-semibold text-stone-700"
              >
                <option value="">Or pick studio preset...</option>
                {PRESET_IMAGES.map((p) => (
                  <option key={p.url} value={p.url}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6 pt-2">
            <label className="inline-flex items-center gap-2 text-sm font-medium text-charcoal-900 cursor-pointer">
              <input
                type="checkbox"
                checked={isVeg}
                onChange={(e) => setIsVeg(e.target.checked)}
                className="h-4 w-4 rounded text-forest-800"
              />
              Vegetarian
            </label>
            <label className="inline-flex items-center gap-2 text-sm font-medium text-charcoal-900 cursor-pointer">
              <input
                type="checkbox"
                checked={isBestseller}
                onChange={(e) => setIsBestseller(e.target.checked)}
                className="h-4 w-4 rounded text-forest-800"
              />
              Bestseller Badge
            </label>
            <label className="inline-flex items-center gap-2 text-sm font-medium text-charcoal-900 cursor-pointer">
              <input
                type="checkbox"
                checked={available}
                onChange={(e) => setAvailable(e.target.checked)}
                className="h-4 w-4 rounded text-forest-800"
              />
              Available to Order
            </label>
          </div>
        </div>

        <div className="mt-6 flex justify-end gap-3 border-t border-stone-100 pt-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-stone-200 px-4 py-2.5 text-xs font-bold text-stone-600 hover:bg-stone-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={uploading}
            className="rounded-xl bg-forest-900 px-6 py-2.5 text-xs font-bold text-cream-50 hover:bg-forest-800 disabled:opacity-60"
          >
            {editingItem ? 'Save Changes' : 'Add Dish'}
          </button>
        </div>
      </form>
    </div>
  );
};
