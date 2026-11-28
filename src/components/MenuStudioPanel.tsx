import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { ImagePlus, Plus, Save, Trash2, Upload } from 'lucide-react';
import type { MenuCategory, PublicMenuConfig, PublicVoucherItem } from '../../shared/types';
import { api, ApiError } from '../lib/api';
import { ResilientImage } from './ResilientImage';

interface MenuStudioPanelProps {
  token: string;
  menu: PublicMenuConfig;
  onMenuUpdated: (updated: PublicMenuConfig) => void;
}

const ARTWORK_OPTIONS = [
  {
    label: 'Obsidian Hero Fan',
    url: '/src/assets/images/bot_hero_banner_1795855412203.jpg',
  },
  {
    label: 'Sapphire Gaming Card',
    url: '/src/assets/images/voucher_gaming_pack_1795855413391.jpg',
  },
  {
    label: 'Titanium Streaming Pass',
    url: '/src/assets/images/voucher_streaming_pass_1795855414814.jpg',
  },
  {
    label: 'Emerald Cloud Credit',
    url: '/src/assets/images/voucher_cloud_credit_1795855416184.jpg',
  },
];

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read image file.'));
      }
    };
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.readAsDataURL(file);
  });
}

export function MenuStudioPanel({ token, menu, onMenuUpdated }: MenuStudioPanelProps) {
  const [botName, setBotName] = useState(menu.botName);
  const [botHandle, setBotHandle] = useState(menu.botHandle);
  const [welcomeTitle, setWelcomeTitle] = useState(menu.welcomeTitle);
  const [welcomeSubtitle, setWelcomeSubtitle] = useState(menu.welcomeSubtitle);
  const [heroBannerUrl, setHeroBannerUrl] = useState(menu.heroBannerUrl);
  const [gridColumns, setGridColumns] = useState<1 | 2>(menu.gridColumns);
  const [showFeaturedStrip, setShowFeaturedStrip] = useState(menu.showFeaturedStrip);

  const [savingConfig, setSavingConfig] = useState(false);
  const [uploadingTarget, setUploadingTarget] = useState<'hero' | 'category' | 'voucher' | null>(
    null
  );
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'error'; text: string } | null>(
    null
  );

  const heroFileInputRef = useRef<HTMLInputElement | null>(null);
  const categoryFileInputRef = useRef<HTMLInputElement | null>(null);
  const voucherFileInputRef = useRef<HTMLInputElement | null>(null);

  // Selected category editor
  const [editingCategory, setEditingCategory] = useState<MenuCategory | null>(
    menu.categories[0] || null
  );
  const [savingCategory, setSavingCategory] = useState(false);

  // Selected voucher editor
  const [editingVoucher, setEditingVoucher] = useState<PublicVoucherItem | null>(
    menu.vouchers[0] || null
  );
  const [savingVoucher, setSavingVoucher] = useState(false);

  // Keep selected category/voucher in sync if menu updates externally
  useEffect(() => {
    if (editingCategory?.id) {
      const updated = menu.categories.find((c) => c.id === editingCategory.id);
      if (!updated && menu.categories[0]) {
        setEditingCategory(menu.categories[0]);
      }
    }
  }, [menu.categories, editingCategory?.id]);

  async function handleImageFileUpload(
    e: ChangeEvent<HTMLInputElement>,
    target: 'hero' | 'category' | 'voucher'
  ) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setFeedback({ tone: 'error', text: 'Please select a JPG, PNG, or WEBP image file.' });
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setFeedback({ tone: 'error', text: 'Image must be smaller than 4 MB.' });
      return;
    }

    setFeedback(null);
    setUploadingTarget(target);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const uploaded = await api.uploadBannerImage(token, dataUrl);
      if (target === 'hero') {
        setHeroBannerUrl(uploaded.url);
        setFeedback({
          tone: 'success',
          text: 'Custom hero banner uploaded. Click "Save Menu Settings" to publish it to Telegram.',
        });
      } else if (target === 'category' && editingCategory) {
        setEditingCategory({ ...editingCategory, artworkUrl: uploaded.url });
        setFeedback({
          tone: 'success',
          text: 'Custom category banner uploaded. Click "Save Category" to publish it.',
        });
      } else if (target === 'voucher' && editingVoucher) {
        setEditingVoucher({ ...editingVoucher, artworkUrl: uploaded.url });
        setFeedback({
          tone: 'success',
          text: 'Custom voucher image uploaded. Click "Save Voucher to Bot Menu" to publish it.',
        });
      }
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to upload image.',
      });
    } finally {
      setUploadingTarget(null);
    }
  }

  async function handleSaveConfig(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSavingConfig(true);
    try {
      const res = await api.updateMenuConfig(token, {
        botName,
        botHandle,
        welcomeTitle,
        welcomeSubtitle,
        heroBannerUrl,
        gridColumns,
        showFeaturedStrip,
      });
      onMenuUpdated(res.menu);
      setHeroBannerUrl(res.menu.heroBannerUrl);
      setFeedback({
        tone: 'success',
        text: 'Hero banner and bot menu settings saved. Changes are live in Telegram immediately.',
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to save menu settings.',
      });
    } finally {
      setSavingConfig(false);
    }
  }

  async function handleSaveCategory(e: FormEvent) {
    e.preventDefault();
    if (!editingCategory) return;
    setFeedback(null);
    setSavingCategory(true);
    try {
      const res = await api.saveCategory(token, {
        id: editingCategory.id,
        label: editingCategory.label,
        description: editingCategory.description,
        artworkUrl: editingCategory.artworkUrl?.trim() || undefined,
        sortOrder: editingCategory.sortOrder,
        visible: editingCategory.visible,
      });
      onMenuUpdated(res.menu);
      const refreshed =
        res.menu.categories.find(
          (c) =>
            (editingCategory.id && c.id === editingCategory.id) ||
            c.label === editingCategory.label.trim()
        ) || res.menu.categories[0] || null;
      if (refreshed) setEditingCategory(refreshed);
      setFeedback({
        tone: 'success',
        text: `Saved category "${editingCategory.label}" to the live Telegram bot menu.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to save category.',
      });
    } finally {
      setSavingCategory(false);
    }
  }

  async function handleDeleteCategory(categoryId: string) {
    setFeedback(null);
    try {
      const res = await api.deleteCategory(token, categoryId);
      onMenuUpdated(res.menu);
      setEditingCategory(res.menu.categories[0] || null);
      setFeedback({
        tone: 'success',
        text: 'Category removed. Any vouchers in that category were moved to the first category.',
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to remove category.',
      });
    }
  }

  function startNewCategory() {
    setEditingCategory({
      id: '',
      label: 'New Category',
      description: 'Instant digital gift cards & voucher codes',
      artworkUrl: '',
      sortOrder: menu.categories.length + 1,
      visible: true,
    });
  }

  async function handleSaveVoucher(e: FormEvent) {
    e.preventDefault();
    if (!editingVoucher) return;
    setFeedback(null);
    setSavingVoucher(true);
    try {
      const res = await api.saveVoucher(token, {
        id: editingVoucher.id,
        categoryId: editingVoucher.categoryId,
        title: editingVoucher.title,
        subtitle: editingVoucher.subtitle,
        description: editingVoucher.description,
        priceUsd: editingVoucher.priceUsd,
        denominationLabel: editingVoucher.denominationLabel,
        regionLabel: editingVoucher.regionLabel,
        artworkUrl: editingVoucher.artworkUrl,
        featured: editingVoucher.featured,
        active: editingVoucher.active,
        sortOrder: editingVoucher.sortOrder,
      });
      onMenuUpdated(res.menu);
      const refreshed =
        res.menu.vouchers.find(
          (v) =>
            (editingVoucher.id && v.id === editingVoucher.id) ||
            v.title === editingVoucher.title.trim()
        ) || null;
      if (refreshed) setEditingVoucher(refreshed);
      setFeedback({
        tone: 'success',
        text: `Saved voucher "${editingVoucher.title}" ($${editingVoucher.priceUsd}) to the live bot catalog.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to save voucher.',
      });
    } finally {
      setSavingVoucher(false);
    }
  }

  async function handleDeleteVoucher(voucherId: string) {
    setFeedback(null);
    try {
      const res = await api.deleteVoucher(token, voucherId);
      onMenuUpdated(res.menu);
      setEditingVoucher(res.menu.vouchers[0] || null);
      setFeedback({ tone: 'success', text: 'Voucher removed from menu catalog.' });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to remove voucher.',
      });
    }
  }

  function startNewVoucher() {
    setEditingVoucher({
      id: '',
      categoryId: menu.categories[0]?.id || 'cat_gaming',
      title: 'New Digital Gift Card',
      subtitle: 'Instant Delivery Code',
      description: 'Redeemable globally immediately upon verified crypto payment confirmation.',
      priceUsd: 25,
      denominationLabel: '$25 USD',
      regionLabel: 'Global',
      artworkUrl: ARTWORK_OPTIONS[1].url,
      featured: false,
      active: true,
      sortOrder: menu.vouchers.length + 1,
      availability: 'out_of_stock',
    });
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-lg font-semibold text-slate-900">Bot Menu Studio</h2>
        <p className="text-xs text-slate-500">
          Customize the Telegram hero banner, catalog categories, inline button layout, and voucher
          listings. Stock code uploads remain restricted to Superadmin.
        </p>
      </div>

      {feedback ? (
        <div
          role="status"
          className={`rounded-xl border px-4 py-3 text-xs font-medium ${
            feedback.tone === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          {feedback.text}
        </div>
      ) : null}

      {/* Section 1: Hero Banner & Inline Button Layout */}
      <form
        onSubmit={handleSaveConfig}
        className="rounded-xl border border-slate-200 bg-white p-6 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Hero Banner &amp; Inline Keyboard Layout
            </h3>
            <p className="text-[11px] text-slate-500">
              Upload a custom banner image, paste a public HTTPS image URL, or pick a built-in
              preset.
            </p>
          </div>
          <button
            type="submit"
            disabled={savingConfig}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
          >
            <Save className="h-3.5 w-3.5" />
            {savingConfig ? 'Saving...' : 'Save Menu Settings'}
          </button>
        </div>

        {/* Live Hero Banner Preview */}
        <div className="overflow-hidden rounded-xl border border-slate-800 bg-[#0E1621]">
          <div className="relative h-40 sm:h-44 w-full overflow-hidden">
            <ResilientImage
              src={heroBannerUrl}
              alt={welcomeTitle || 'Hero Banner Preview'}
              className="h-full w-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#0E1621] via-[#0E1621]/50 to-transparent" />
            <div className="absolute bottom-3 left-4 right-4">
              <p className="font-mono text-[11px] text-sky-300">
                {botName || 'Store'} · {botHandle || '@bot'}
              </p>
              <p className="mt-0.5 font-display text-base font-bold text-white truncate">
                {welcomeTitle || 'Instant Digital Vouchers'}
              </p>
              <p className="mt-0.5 text-xs text-slate-300 line-clamp-2">
                {welcomeSubtitle || 'Verified crypto checkout with automatic code delivery.'}
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label htmlFor="menu-bot-name" className="block text-xs font-medium text-slate-700">
              Bot Display Name
            </label>
            <input
              id="menu-bot-name"
              type="text"
              value={botName}
              onChange={(e) => setBotName(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-sky-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="menu-bot-handle" className="block text-xs font-medium text-slate-700">
              Telegram Handle
            </label>
            <input
              id="menu-bot-handle"
              type="text"
              value={botHandle}
              onChange={(e) => setBotHandle(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-sky-600 focus:outline-none"
            />
          </div>

          <div className="md:col-span-2">
            <label
              htmlFor="menu-welcome-title"
              className="block text-xs font-medium text-slate-700"
            >
              Hero Banner Headline
            </label>
            <input
              id="menu-welcome-title"
              type="text"
              value={welcomeTitle}
              onChange={(e) => setWelcomeTitle(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-sky-600 focus:outline-none"
            />
          </div>

          <div className="md:col-span-2">
            <label
              htmlFor="menu-welcome-subtitle"
              className="block text-xs font-medium text-slate-700"
            >
              Hero Banner Caption
            </label>
            <textarea
              id="menu-welcome-subtitle"
              rows={2}
              value={welcomeSubtitle}
              onChange={(e) => setWelcomeSubtitle(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-sky-600 focus:outline-none"
            />
          </div>

          <div>
            <span className="block text-xs font-medium text-slate-700">Inline Button Columns</span>
            <div className="mt-1.5 grid grid-cols-2 gap-1.5 rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setGridColumns(1)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  gridColumns === 1
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                1-Column Stack
              </button>
              <button
                type="button"
                onClick={() => setGridColumns(2)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  gridColumns === 2
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                2-Column Grid
              </button>
            </div>
          </div>

          <div className="flex items-end">
            <label className="flex items-center gap-2.5 cursor-pointer py-2">
              <input
                type="checkbox"
                checked={showFeaturedStrip}
                onChange={(e) => setShowFeaturedStrip(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-600"
              />
              <span className="text-xs font-medium text-slate-700">
                Show Featured Visual Voucher Buttons on Home Menu
              </span>
            </label>
          </div>
        </div>

        {/* Hero Banner Custom Image Upload + URL + Presets */}
        <div className="space-y-3 border-t border-slate-100 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="menu-hero-url" className="text-xs font-medium text-slate-700">
              Hero Banner Image (Upload or HTTPS URL)
            </label>
            <div className="flex items-center gap-2">
              <input
                ref={heroFileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => void handleImageFileUpload(e, 'hero')}
                className="hidden"
              />
              <button
                type="button"
                disabled={uploadingTarget === 'hero'}
                onClick={() => heroFileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
              >
                <Upload className="h-3.5 w-3.5" />
                {uploadingTarget === 'hero' ? 'Uploading...' : 'Upload Custom Banner'}
              </button>
            </div>
          </div>

          <input
            id="menu-hero-url"
            type="text"
            value={heroBannerUrl}
            onChange={(e) => setHeroBannerUrl(e.target.value)}
            placeholder="https://example.com/my-banner.jpg or /api/media/..."
            className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 focus:border-sky-600 focus:outline-none"
          />

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {ARTWORK_OPTIONS.map((art) => {
              const selected = heroBannerUrl === art.url;
              return (
                <button
                  key={art.url}
                  type="button"
                  onClick={() => setHeroBannerUrl(art.url)}
                  className={`overflow-hidden rounded-lg border text-left transition-colors ${
                    selected
                      ? 'border-sky-600 ring-2 ring-sky-600/20'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <ResilientImage
                    src={art.url}
                    alt={art.label}
                    className="h-16 w-full object-cover"
                  />
                  <span className="block px-2 py-1.5 text-[11px] font-medium text-slate-700 truncate">
                    {art.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </form>

      {/* Section 2: Catalog Categories Manager */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Catalog Categories
              </h3>
              <p className="text-[11px] text-slate-500">
                Shown as top-level category buttons in Telegram
              </p>
            </div>
            <button
              type="button"
              onClick={startNewCategory}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Category
            </button>
          </div>
          <div className="divide-y divide-slate-100">
            {menu.categories.map((cat) => {
              const isSelected = editingCategory?.id === cat.id;
              const voucherCount = menu.vouchers.filter((v) => v.categoryId === cat.id).length;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setEditingCategory(cat)}
                  className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors ${
                    isSelected ? 'bg-sky-50/70' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="min-w-0">
                    <span className="block text-xs font-semibold text-slate-900 truncate">
                      {cat.label}
                    </span>
                    <span className="block text-[11px] text-slate-500 truncate">
                      {cat.visible ? 'Visible' : 'Hidden'} · Order #{cat.sortOrder} ·{' '}
                      {voucherCount} voucher{voucherCount === 1 ? '' : 's'}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-slate-400 shrink-0">Edit</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Category Editor Form */}
        <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-6">
          {editingCategory ? (
            <form onSubmit={handleSaveCategory} className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  {editingCategory.id
                    ? `Edit Category "${editingCategory.label}"`
                    : 'Create New Category'}
                </h3>
                {editingCategory.id && menu.categories.length > 1 ? (
                  <button
                    type="button"
                    onClick={() => void handleDeleteCategory(editingCategory.id)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-red-600 hover:text-red-700 whitespace-nowrap"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete Category
                  </button>
                ) : null}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label htmlFor="cat-label" className="block text-xs font-medium text-slate-700">
                    Category Button Name
                  </label>
                  <input
                    id="cat-label"
                    type="text"
                    required
                    value={editingCategory.label}
                    onChange={(e) =>
                      setEditingCategory({ ...editingCategory, label: e.target.value })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-sky-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="cat-order" className="block text-xs font-medium text-slate-700">
                    Display Order
                  </label>
                  <input
                    id="cat-order"
                    type="number"
                    min={0}
                    max={99}
                    value={editingCategory.sortOrder}
                    onChange={(e) =>
                      setEditingCategory({
                        ...editingCategory,
                        sortOrder: Number.isNaN(Number(e.target.value)) ? 1 : Number(e.target.value),
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums text-slate-900 focus:border-sky-600 focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-3">
                  <label htmlFor="cat-desc" className="block text-xs font-medium text-slate-700">
                    Category Description (shown in Telegram when tapped)
                  </label>
                  <input
                    id="cat-desc"
                    type="text"
                    value={editingCategory.description}
                    onChange={(e) =>
                      setEditingCategory({ ...editingCategory, description: e.target.value })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-sky-600 focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="cat-artwork"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Category Banner Image (Optional — Upload or HTTPS URL)
                    </label>
                    <input
                      ref={categoryFileInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(e) => void handleImageFileUpload(e, 'category')}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={uploadingTarget === 'category'}
                      onClick={() => categoryFileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
                    >
                      <ImagePlus className="h-3.5 w-3.5" />
                      {uploadingTarget === 'category' ? 'Uploading...' : 'Upload Image'}
                    </button>
                  </div>
                  <input
                    id="cat-artwork"
                    type="text"
                    value={editingCategory.artworkUrl || ''}
                    onChange={(e) =>
                      setEditingCategory({ ...editingCategory, artworkUrl: e.target.value })
                    }
                    placeholder="Leave blank to use first voucher image, or paste HTTPS URL"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 focus:border-sky-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editingCategory.visible}
                    onChange={(e) =>
                      setEditingCategory({ ...editingCategory, visible: e.target.checked })
                    }
                    className="h-4 w-4 rounded border-slate-300 text-sky-600"
                  />
                  Visible in Telegram Store Menu
                </label>

                <button
                  type="submit"
                  disabled={savingCategory}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                >
                  <Save className="h-3.5 w-3.5" />
                  {savingCategory ? 'Saving Category...' : 'Save Category'}
                </button>
              </div>
            </form>
          ) : (
            <p className="text-xs text-slate-500">Select a category on the left to customize it.</p>
          )}
        </div>
      </div>

      {/* Section 3: Voucher Catalog Items */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Catalog Menu Vouchers
            </h3>
            <button
              type="button"
              onClick={startNewVoucher}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Voucher
            </button>
          </div>
          <div className="divide-y divide-slate-100">
            {menu.vouchers.map((v) => {
              const isSelected = editingVoucher?.id === v.id;
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setEditingVoucher(v)}
                  className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors ${
                    isSelected ? 'bg-sky-50/70' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="min-w-0">
                    <span className="block text-xs font-semibold text-slate-900 truncate">
                      {v.title}
                    </span>
                    <span className="block text-[11px] text-slate-500">
                      {v.active ? 'Visible' : 'Hidden'} ·{' '}
                      {v.availability === 'out_of_stock'
                        ? 'Sold Out'
                        : v.availability === 'low_stock'
                          ? 'Limited'
                          : 'Available'}
                    </span>
                  </div>
                  <span className="font-mono text-xs font-semibold tabular-nums text-slate-900 shrink-0">
                    ${v.priceUsd}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Voucher Editor Form */}
        <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-6">
          {editingVoucher ? (
            <form onSubmit={handleSaveVoucher} className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  {editingVoucher.id
                    ? `Edit "${editingVoucher.title}"`
                    : 'Create New Menu Voucher'}
                </h3>
                {editingVoucher.id ? (
                  <button
                    type="button"
                    onClick={() => void handleDeleteVoucher(editingVoucher.id)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-red-600 hover:text-red-700"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete
                  </button>
                ) : null}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="vch-title" className="block text-xs font-medium text-slate-700">
                    Voucher Title
                  </label>
                  <input
                    id="vch-title"
                    type="text"
                    required
                    value={editingVoucher.title}
                    onChange={(e) =>
                      setEditingVoucher({ ...editingVoucher, title: e.target.value })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-sky-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="vch-price" className="block text-xs font-medium text-slate-700">
                    Price (USD)
                  </label>
                  <input
                    id="vch-price"
                    type="number"
                    min={1}
                    step={1}
                    required
                    value={editingVoucher.priceUsd}
                    onChange={(e) =>
                      setEditingVoucher({
                        ...editingVoucher,
                        priceUsd: Number(e.target.value),
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums text-slate-900 focus:border-sky-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="vch-category"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Category
                  </label>
                  <select
                    id="vch-category"
                    value={editingVoucher.categoryId}
                    onChange={(e) =>
                      setEditingVoucher({ ...editingVoucher, categoryId: e.target.value })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-600 focus:outline-none"
                  >
                    {menu.categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="vch-region" className="block text-xs font-medium text-slate-700">
                    Region Label
                  </label>
                  <input
                    id="vch-region"
                    type="text"
                    value={editingVoucher.regionLabel}
                    onChange={(e) =>
                      setEditingVoucher({ ...editingVoucher, regionLabel: e.target.value })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-sky-600 focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label
                    htmlFor="vch-subtitle"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Button Subtitle
                  </label>
                  <input
                    id="vch-subtitle"
                    type="text"
                    value={editingVoucher.subtitle}
                    onChange={(e) =>
                      setEditingVoucher({ ...editingVoucher, subtitle: e.target.value })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-sky-600 focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label htmlFor="vch-desc" className="block text-xs font-medium text-slate-700">
                    Voucher Description
                  </label>
                  <textarea
                    id="vch-desc"
                    rows={2}
                    value={editingVoucher.description}
                    onChange={(e) =>
                      setEditingVoucher({ ...editingVoucher, description: e.target.value })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-sky-600 focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-2 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="vch-artwork"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Voucher Artwork Image (Upload or HTTPS URL)
                    </label>
                    <input
                      ref={voucherFileInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(e) => void handleImageFileUpload(e, 'voucher')}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={uploadingTarget === 'voucher'}
                      onClick={() => voucherFileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
                    >
                      <ImagePlus className="h-3.5 w-3.5" />
                      {uploadingTarget === 'voucher' ? 'Uploading...' : 'Upload Image'}
                    </button>
                  </div>
                  <input
                    id="vch-artwork"
                    type="text"
                    value={editingVoucher.artworkUrl}
                    onChange={(e) =>
                      setEditingVoucher({ ...editingVoucher, artworkUrl: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 focus:border-sky-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-6 pt-1">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editingVoucher.featured}
                    onChange={(e) =>
                      setEditingVoucher({ ...editingVoucher, featured: e.target.checked })
                    }
                    className="h-4 w-4 rounded border-slate-300 text-sky-600"
                  />
                  Featured on Home Menu
                </label>
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editingVoucher.active}
                    onChange={(e) =>
                      setEditingVoucher({ ...editingVoucher, active: e.target.checked })
                    }
                    className="h-4 w-4 rounded border-slate-300 text-sky-600"
                  />
                  Visible to Customers
                </label>
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  disabled={savingVoucher}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-700 disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  {savingVoucher ? 'Saving Voucher...' : 'Save Voucher to Bot Menu'}
                </button>
              </div>
            </form>
          ) : (
            <p className="text-xs text-slate-500">Select a voucher on the left to customize it.</p>
          )}
        </div>
      </div>
    </div>
  );
}
