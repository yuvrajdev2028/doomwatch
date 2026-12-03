export interface ShoeStoreHtmlOptions {
  collectorUrl: string;
  bffUrl: string;
  dashboardUrl: string;
}

export function buildShoeStoreHtml(options: ShoeStoreHtmlOptions): string {
  const { collectorUrl, bffUrl } = options;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>SoleCraft Sneaker Storefront</title>
  <style>
    :root {
      --bg: #ffffff;
      --surface: #f5f5f5;
      --surface-hover: #ebebeb;
      --border: #e5e5e5;
      --text: #111111;
      --muted: #707072;
      --accent-rust: #9e3500;
      --ok: #12805c;
      --err: #d92d20;
    }

    * { box-sizing: border-box; }

    body {
      margin: 0;
      font-family: 'Helvetica Neue', Helvetica, Arial, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
    }

    button, input, select {
      font-family: inherit;
    }

    /* Top Promo Strip */
    .promo-strip {
      background: var(--surface);
      color: var(--text);
      text-align: center;
      font-size: 12px;
      font-weight: 500;
      padding: 8px 16px;
      border-bottom: 1px solid var(--border);
    }

    /* Header */
    .site-header {
      position: sticky;
      top: 0;
      z-index: 30;
      background: rgba(255, 255, 255, 0.96);
      backdrop-filter: blur(8px);
      border-bottom: 1px solid var(--border);
    }

    .nav-inner {
      max-width: 1360px;
      margin: 0 auto;
      padding: 0 24px;
      height: 64px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 20px;
    }

    .brand-link {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      text-decoration: none;
      color: var(--text);
      font-weight: 800;
      font-size: 18px;
      letter-spacing: -0.03em;
      cursor: pointer;
      background: none;
      border: none;
      padding: 0;
    }

    .nav-categories {
      display: flex;
      align-items: center;
      gap: 24px;
    }

    .nav-cat-btn {
      background: none;
      border: none;
      border-bottom: 2px solid transparent;
      padding: 20px 2px;
      font-size: 15px;
      font-weight: 500;
      color: var(--text);
      cursor: pointer;
      transition: border-color 0.15s ease, color 0.15s ease;
    }

    .nav-cat-btn:hover,
    .nav-cat-btn.active {
      border-bottom-color: var(--text);
    }

    .nav-actions {
      display: flex;
      align-items: center;
      gap: 12px;
    }

    .search-box {
      position: relative;
      display: flex;
      align-items: center;
      background: var(--surface);
      border-radius: 9999px;
      padding: 0 14px;
      height: 38px;
      width: 210px;
      transition: background 0.15s ease;
    }

    .search-box:hover,
    .search-box:focus-within {
      background: var(--surface-hover);
    }

    .search-box svg {
      flex-shrink: 0;
      color: var(--text);
      margin-right: 8px;
    }

    .search-box input {
      border: none;
      background: transparent;
      outline: none;
      width: 100%;
      font-size: 14px;
      color: var(--text);
    }

    .search-box input::placeholder {
      color: var(--muted);
    }

    .icon-btn {
      position: relative;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      background: transparent;
      border: none;
      border-radius: 9999px;
      padding: 8px 12px;
      font-size: 14px;
      font-weight: 500;
      color: var(--text);
      cursor: pointer;
      transition: background 0.15s ease;
    }

    .icon-btn:hover {
      background: var(--surface);
    }

    .bag-badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 20px;
      height: 20px;
      padding: 0 6px;
      border-radius: 9999px;
      background: var(--text);
      color: #ffffff;
      font-size: 11px;
      font-weight: 700;
    }

    .bag-badge.empty {
      display: none;
    }

    /* Main Container */
    .container {
      max-width: 1360px;
      margin: 0 auto;
      padding: 24px 24px 72px;
    }

    /* Editorial Hero */
    .hero {
      background: var(--surface);
      border-radius: 12px;
      padding: 40px 48px;
      margin-bottom: 36px;
      display: grid;
      grid-template-columns: 1.15fr 0.85fr;
      align-items: center;
      gap: 32px;
      overflow: hidden;
    }

    .hero-eyebrow {
      font-size: 13px;
      font-weight: 600;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      color: var(--muted);
      margin-bottom: 8px;
    }

    .hero-title {
      margin: 0 0 12px;
      font-size: clamp(32px, 4.5vw, 54px);
      font-weight: 900;
      line-height: 0.98;
      letter-spacing: -0.03em;
      text-transform: uppercase;
    }

    .hero-sub {
      margin: 0 0 24px;
      font-size: 16px;
      color: var(--muted);
      max-width: 460px;
    }

    .hero-actions {
      display: flex;
      gap: 12px;
      flex-wrap: wrap;
    }

    .hero-visual {
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 12px;
    }

    /* Pill Buttons */
    .btn-pill {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      border-radius: 9999px;
      padding: 10px 22px;
      font-size: 15px;
      font-weight: 600;
      cursor: pointer;
      border: 1.5px solid transparent;
      transition: background 0.15s ease, border-color 0.15s ease, opacity 0.15s ease;
    }

    .btn-pill-dark {
      background: var(--text);
      color: #ffffff;
    }

    .btn-pill-dark:hover:not(:disabled) {
      background: #333333;
    }

    .btn-pill-dark:disabled {
      background: #cccccc;
      cursor: not-allowed;
    }

    .btn-pill-outline {
      background: #ffffff;
      color: var(--text);
      border-color: #cacacb;
    }

    .btn-pill-outline:hover:not(:disabled) {
      border-color: var(--text);
    }

    /* Catalog Toolbar */
    .toolbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      margin-bottom: 20px;
      flex-wrap: wrap;
    }

    .toolbar-title {
      margin: 0;
      font-size: 22px;
      font-weight: 600;
      letter-spacing: -0.01em;
    }

    .toolbar-right {
      display: flex;
      align-items: center;
      gap: 12px;
    }

    .sort-select {
      border: 1px solid var(--border);
      border-radius: 9999px;
      padding: 8px 16px;
      font-size: 14px;
      font-weight: 500;
      background: #ffffff;
      color: var(--text);
      cursor: pointer;
      outline: none;
    }

    .mobile-cats {
      display: none;
      gap: 8px;
      overflow-x: auto;
      padding-bottom: 12px;
      margin-bottom: 16px;
    }

    .mobile-cat-pill {
      background: var(--surface);
      border: none;
      border-radius: 9999px;
      padding: 7px 14px;
      font-size: 13px;
      font-weight: 500;
      color: var(--text);
      white-space: nowrap;
      cursor: pointer;
    }

    .mobile-cat-pill.active {
      background: var(--text);
      color: #ffffff;
    }

    /* Product Grid */
    .product-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 28px 18px;
    }

    .product-card {
      cursor: pointer;
      display: flex;
      flex-direction: column;
    }

    .product-media {
      position: relative;
      background: var(--surface);
      aspect-ratio: 4 / 3;
      border-radius: 6px;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      margin-bottom: 12px;
    }

    .product-media svg {
      width: 78%;
      height: auto;
      transition: transform 0.25s ease;
    }

    .product-card:hover .product-media svg {
      transform: scale(1.05);
    }

    .quick-add-btn {
      position: absolute;
      bottom: 12px;
      right: 12px;
      background: rgba(255, 255, 255, 0.94);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 9999px;
      padding: 6px 14px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      opacity: 0;
      transform: translateY(4px);
      transition: opacity 0.15s ease, transform 0.15s ease, background 0.15s ease;
    }

    .product-card:hover .quick-add-btn {
      opacity: 1;
      transform: translateY(0);
    }

    .quick-add-btn:hover {
      background: var(--text);
      color: #ffffff;
      border-color: var(--text);
    }

    .product-tag {
      font-size: 13px;
      font-weight: 600;
      color: var(--accent-rust);
      margin-bottom: 2px;
    }

    .product-name {
      font-size: 16px;
      font-weight: 600;
      color: var(--text);
      margin: 0;
    }

    .product-meta {
      font-size: 14px;
      color: var(--muted);
      text-transform: capitalize;
      margin-top: 2px;
    }

    .product-price {
      font-size: 16px;
      font-weight: 600;
      color: var(--text);
      margin-top: 8px;
    }

    .empty-state {
      grid-column: 1 / -1;
      text-align: center;
      padding: 64px 20px;
      background: var(--surface);
      border-radius: 10px;
      color: var(--muted);
    }

    /* Product Detail Modal */
    .modal-backdrop {
      display: none;
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.5);
      z-index: 60;
      align-items: center;
      justify-content: center;
      padding: 20px;
    }

    .modal-backdrop.open {
      display: flex;
    }

    .modal-card {
      background: #ffffff;
      border-radius: 12px;
      max-width: 900px;
      width: 100%;
      max-height: 90vh;
      overflow-y: auto;
      padding: 28px;
      position: relative;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.22);
    }

    .modal-close {
      position: absolute;
      top: 16px;
      right: 16px;
      width: 36px;
      height: 36px;
      border-radius: 9999px;
      border: none;
      background: var(--surface);
      color: var(--text);
      font-size: 20px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }

    .modal-close:hover {
      background: var(--surface-hover);
    }

    .pdp-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 32px;
      align-items: start;
    }

    .pdp-showcase {
      background: var(--surface);
      border-radius: 8px;
      aspect-ratio: 1 / 1;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
    }

    .pdp-showcase svg {
      width: 85%;
      height: auto;
    }

    .pdp-title {
      margin: 4px 0 6px;
      font-size: 26px;
      font-weight: 700;
      letter-spacing: -0.02em;
    }

    .pdp-price {
      font-size: 18px;
      font-weight: 600;
      margin-bottom: 16px;
    }

    .pdp-desc {
      font-size: 15px;
      color: #333333;
      margin: 0 0 22px;
    }

    .size-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 14px;
      font-weight: 600;
      margin-bottom: 10px;
    }

    .size-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 8px;
      margin-bottom: 20px;
    }

    .size-btn {
      background: #ffffff;
      border: 1px solid #d4d4d4;
      border-radius: 6px;
      padding: 11px 8px;
      font-size: 14px;
      font-weight: 500;
      color: var(--text);
      cursor: pointer;
      transition: border-color 0.12s ease, background 0.12s ease;
    }

    .size-btn:hover:not(:disabled) {
      border-color: var(--text);
    }

    .size-btn.selected {
      border: 1.5px solid var(--text);
      background: var(--surface);
      font-weight: 700;
    }

    .size-btn:disabled {
      background: #fafafa;
      color: #bdbdbd;
      border-color: #eeeeee;
      cursor: not-allowed;
      text-decoration: line-through;
    }

    .reviews-section {
      margin-top: 28px;
      padding-top: 20px;
      border-top: 1px solid var(--border);
    }

    .review-item {
      padding: 10px 0;
      border-bottom: 1px solid var(--border);
      font-size: 14px;
    }

    .recs-section {
      margin-top: 28px;
      padding-top: 22px;
      border-top: 1px solid var(--border);
    }

    .recs-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 14px;
      margin-top: 12px;
    }

    .rec-card {
      cursor: pointer;
      border-radius: 6px;
    }

    .rec-media {
      background: var(--surface);
      aspect-ratio: 4 / 3;
      border-radius: 6px;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 10px;
      margin-bottom: 6px;
    }

    .rec-media svg {
      width: 80%;
      height: auto;
    }

    /* Slide-over Bag Drawer */
    .drawer-backdrop {
      display: none;
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.45);
      z-index: 70;
      justify-content: flex-end;
    }

    .drawer-backdrop.open {
      display: flex;
    }

    .drawer {
      width: 100%;
      max-width: 430px;
      background: #ffffff;
      height: 100%;
      display: flex;
      flex-direction: column;
      box-shadow: -8px 0 32px rgba(0, 0, 0, 0.14);
    }

    .drawer-header {
      padding: 20px 24px;
      border-bottom: 1px solid var(--border);
      display: flex;
      align-items: center;
      justify-content: space-between;
    }

    .drawer-header h2 {
      margin: 0;
      font-size: 20px;
      font-weight: 600;
    }

    .drawer-body {
      flex: 1;
      overflow-y: auto;
      padding: 20px 24px;
    }

    .bag-item {
      display: grid;
      grid-template-columns: 78px 1fr;
      gap: 14px;
      padding: 14px 0;
      border-bottom: 1px solid var(--border);
    }

    .bag-thumb {
      background: var(--surface);
      border-radius: 6px;
      aspect-ratio: 1 / 1;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 8px;
    }

    .bag-thumb svg {
      width: 100%;
      height: auto;
    }

    .qty-row {
      display: flex;
      align-items: center;
      gap: 10px;
      margin-top: 8px;
    }

    .qty-btn {
      width: 26px;
      height: 26px;
      border-radius: 9999px;
      border: 1px solid #d4d4d4;
      background: #ffffff;
      color: var(--text);
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }

    .qty-btn:hover {
      border-color: var(--text);
    }

    .remove-link {
      background: none;
      border: none;
      color: var(--muted);
      font-size: 13px;
      text-decoration: underline;
      cursor: pointer;
      margin-left: auto;
    }

    .remove-link:hover {
      color: var(--text);
    }

    .drawer-footer {
      padding: 18px 24px 24px;
      border-top: 1px solid var(--border);
      background: #ffffff;
    }

    .promo-row {
      display: flex;
      gap: 8px;
      margin-bottom: 14px;
    }

    .text-input {
      border: 1px solid #d4d4d4;
      border-radius: 8px;
      padding: 9px 12px;
      font-size: 14px;
      color: var(--text);
      background: #ffffff;
      outline: none;
    }

    .text-input:focus {
      border-color: var(--text);
    }

    .summary-line {
      display: flex;
      justify-content: space-between;
      font-size: 14px;
      color: #333333;
      margin-bottom: 6px;
    }

    .summary-total {
      display: flex;
      justify-content: space-between;
      font-size: 16px;
      font-weight: 700;
      padding-top: 10px;
      margin-top: 8px;
      border-top: 1px solid var(--border);
      margin-bottom: 16px;
    }

    .status-banner {
      padding: 12px 14px;
      border-radius: 8px;
      font-size: 13px;
      margin-bottom: 12px;
    }

    .status-banner.ok {
      background: #ecfdf5;
      color: #065f46;
      border: 1px solid #a7f3d0;
    }

    .status-banner.err {
      background: #fef2f2;
      color: #991b1b;
      border: 1px solid #fecaca;
    }

    /* Orders list */
    .order-card {
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 14px 16px;
      margin-bottom: 12px;
    }

    .order-status-pill {
      display: inline-block;
      font-size: 11px;
      font-weight: 700;
      padding: 3px 9px;
      border-radius: 9999px;
      background: var(--surface);
      color: var(--text);
    }

    /* Toast */
    .toast {
      position: fixed;
      bottom: 24px;
      left: 50%;
      transform: translateX(-50%) translateY(16px);
      background: var(--text);
      color: #ffffff;
      padding: 11px 20px;
      border-radius: 9999px;
      font-size: 14px;
      font-weight: 500;
      opacity: 0;
      pointer-events: none;
      transition: opacity 0.2s ease, transform 0.2s ease;
      z-index: 90;
    }

    .toast.show {
      opacity: 1;
      transform: translateX(-50%) translateY(0);
    }

    /* Footer */
    .site-footer {
      border-top: 1px solid var(--border);
      padding: 28px 24px;
      color: var(--muted);
      font-size: 13px;
    }

    .footer-inner {
      max-width: 1360px;
      margin: 0 auto;
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 12px;
    }

    @media (max-width: 960px) {
      .nav-categories { display: none; }
      .mobile-cats { display: flex; }
      .product-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .hero { grid-template-columns: 1fr; padding: 28px 24px; }
      .pdp-grid { grid-template-columns: 1fr; }
    }

    @media (max-width: 600px) {
      .nav-inner { padding: 0 16px; }
      .search-box { width: 140px; }
      .container { padding: 16px 16px 56px; }
      .product-grid { grid-template-columns: 1fr; }
      .recs-grid { grid-template-columns: 1fr; }
    }
  </style>
  <script type="importmap">
    {
      "imports": {
        "@doomwatch/core": "/vendor/@doomwatch/core/index.js",
        "@doomwatch/core/": "/vendor/@doomwatch/core/",
        "@doomwatch/react": "/vendor/@doomwatch/react/sdk.js",
        "@doomwatch/react/": "/vendor/@doomwatch/react/"
      }
    }
  </script>
</head>
<body>
  <div class="promo-strip">
    Free Express Shipping with code <strong>FREESHIP</strong> &middot; Save 15% with code <strong>SAVE15</strong>
  </div>

  <header class="site-header">
    <div class="nav-inner">
      <button id="brand-home-btn" class="brand-link" type="button" aria-label="SoleCraft Sneaker Storefront">
        <svg width="34" height="18" viewBox="0 0 64 28" fill="none" aria-hidden="true">
          <path d="M18.5 2C9.2 11.4 7.8 20.8 14.5 24.4C20.2 27.4 30.8 23.2 62 7.5C37.5 15.8 24.4 18.2 19.6 15.5C15.9 13.4 16.2 8.2 18.5 2Z" fill="#111111"/>
        </svg>
        <span>SOLECRAFT</span>
      </button>

      <nav class="nav-categories" aria-label="Shoe Categories">
        <button class="nav-cat-btn active" data-category="" type="button">All Shoes</button>
        <button class="nav-cat-btn" data-category="running" type="button">Running</button>
        <button class="nav-cat-btn" data-category="trail" type="button">Trail</button>
        <button class="nav-cat-btn" data-category="lifestyle" type="button">Lifestyle</button>
        <button class="nav-cat-btn" data-category="basketball" type="button">Basketball</button>
      </nav>

      <div class="nav-actions">
        <div class="search-box">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <circle cx="11" cy="11" r="8"></circle>
            <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
          </svg>
          <input id="search-input" type="text" placeholder="Search" aria-label="Search sneakers" />
        </div>

        <button id="open-orders-btn" class="icon-btn" type="button">
          <span>Orders</span>
        </button>

        <button id="open-bag-btn" class="icon-btn" type="button" aria-label="Shopping Bag">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"></path>
            <line x1="3" y1="6" x2="21" y2="6"></line>
            <path d="M16 10a4 4 0 0 1-8 0"></path>
          </svg>
          <span>Bag</span>
          <span id="bag-count-badge" class="bag-badge empty">0</span>
        </button>
      </div>
    </div>
  </header>

  <main class="container">
    <div class="mobile-cats" id="mobile-cats">
      <button class="mobile-cat-pill active" data-category="" type="button">All Shoes</button>
      <button class="mobile-cat-pill" data-category="running" type="button">Running</button>
      <button class="mobile-cat-pill" data-category="trail" type="button">Trail</button>
      <button class="mobile-cat-pill" data-category="lifestyle" type="button">Lifestyle</button>
      <button class="mobile-cat-pill" data-category="basketball" type="button">Basketball</button>
    </div>

    <section class="hero" id="hero-banner">
      <div>
        <div class="hero-eyebrow">New Season Arrival</div>
        <h1 class="hero-title">Air Stride Pro</h1>
        <p class="hero-sub">Carbon-plated road racer with dual-density foam engineered for your fastest miles.</p>
        <div class="hero-actions">
          <button id="hero-shop-btn" class="btn-pill btn-pill-dark" type="button">Shop Air Stride Pro</button>
          <button id="hero-running-btn" class="btn-pill btn-pill-outline" type="button">Explore Running</button>
        </div>
      </div>
      <div class="hero-visual" id="hero-visual"></div>
    </section>

    <div class="toolbar">
      <h2 class="toolbar-title" id="catalog-heading">All Sneakers</h2>
      <div class="toolbar-right">
        <select id="sort-select" class="sort-select" aria-label="Sort sneakers">
          <option value="featured">Sort By: Featured</option>
          <option value="price-asc">Price: Low to High</option>
          <option value="price-desc">Price: High to Low</option>
        </select>
      </div>
    </div>

    <div class="product-grid" id="catalog-grid"></div>
  </main>

  <footer class="site-footer">
    <div class="footer-inner">
      <span>&copy; 2026 SoleCraft Footwear Co. All rights reserved.</span>
      <span>Need help? Promo codes: SAVE15 &middot; VIP30 &middot; FREESHIP</span>
    </div>
  </footer>

  <!-- Product Detail Modal -->
  <div class="modal-backdrop" id="detail-modal" role="dialog" aria-modal="true">
    <div class="modal-card">
      <button id="close-detail-btn" class="modal-close" type="button" aria-label="Close">&times;</button>
      <div id="detail-modal-body"></div>
    </div>
  </div>

  <!-- Orders Modal -->
  <div class="modal-backdrop" id="orders-modal" role="dialog" aria-modal="true">
    <div class="modal-card" style="max-width:620px;">
      <button id="close-orders-btn" class="modal-close" type="button" aria-label="Close">&times;</button>
      <h2 style="margin:0 0 18px;font-size:22px;">Your Orders</h2>
      <div id="orders-modal-body"></div>
    </div>
  </div>

  <!-- Slide-Over Shopping Bag Drawer -->
  <div class="drawer-backdrop" id="bag-drawer" role="dialog" aria-modal="true">
    <div class="drawer">
      <div class="drawer-header">
        <h2>Bag <span id="drawer-bag-count" style="color:var(--muted);font-weight:400;font-size:16px;"></span></h2>
        <button id="close-bag-btn" class="modal-close" style="position:static;" type="button" aria-label="Close Bag">&times;</button>
      </div>
      <div class="drawer-body" id="bag-items-body"></div>
      <div class="drawer-footer" id="bag-footer">
        <div id="checkout-feedback"></div>
        <div class="promo-row">
          <input id="promo-input" class="text-input" type="text" placeholder="Promo code (e.g. SAVE15)" style="flex:1;" />
          <button id="btn-apply-promo" class="btn-pill btn-pill-outline" style="padding:8px 16px;font-size:14px;" type="button">Apply</button>
        </div>
        <div style="margin-bottom:14px;">
          <label for="shipping-select" style="display:block;font-size:12px;font-weight:600;color:var(--muted);margin-bottom:4px;">Delivery Speed</label>
          <select id="shipping-select" class="text-input" style="width:100%;">
            <option value="standard">Standard Delivery (5 Days · $5.00)</option>
            <option value="express">Express Air Delivery (2 Days · $12.00)</option>
          </select>
        </div>
        <div id="quote-summary"></div>
        <button id="btn-checkout" class="btn-pill btn-pill-dark" style="width:100%;" type="button" disabled>Checkout</button>
      </div>
    </div>
  </div>

  <div class="toast" id="toast"></div>

  <script type="module">
    import { DoomwatchBrowser } from '@doomwatch/react';

    const COLLECTOR_URL = ${JSON.stringify(collectorUrl)};
    const BFF_URL = ${JSON.stringify(bffUrl)};
    const SESSION_ID = 'web-' + Math.random().toString(36).slice(2, 8);

    DoomwatchBrowser.init({
      serviceName: 'shoe-store-ui',
      collectorUrl: COLLECTOR_URL,
      batchIntervalMs: 250,
      batchSize: 5,
      propagateToUrls: [BFF_URL]
    });

    const gridEl = document.getElementById('catalog-grid');
    const headingEl = document.getElementById('catalog-heading');
    const heroEl = document.getElementById('hero-banner');
    const searchInput = document.getElementById('search-input');
    const sortSelect = document.getElementById('sort-select');
    const bagBadgeEl = document.getElementById('bag-count-badge');
    const drawerBagCountEl = document.getElementById('drawer-bag-count');
    const bagDrawerEl = document.getElementById('bag-drawer');
    const bagItemsBodyEl = document.getElementById('bag-items-body');
    const quoteEl = document.getElementById('quote-summary');
    const checkoutBtn = document.getElementById('btn-checkout');
    const checkoutFeedbackEl = document.getElementById('checkout-feedback');
    const detailModalEl = document.getElementById('detail-modal');
    const detailModalBodyEl = document.getElementById('detail-modal-body');
    const ordersModalEl = document.getElementById('orders-modal');
    const ordersModalBodyEl = document.getElementById('orders-modal-body');
    const toastEl = document.getElementById('toast');

    let selectedCategory = '';
    let loadedProducts = [];
    let currentCart = { items: [], promoCode: null, quote: null };
    let lastConfirmedOrder = null;
    let toastTimer = null;

    const FEATURED_TAGS = {
      'air-stride-pro': 'Just In',
      'terra-trail-gtx': 'All-Weather',
      'apex-hoops-mid': 'Bestseller',
      'velvet-court-88': 'Iconic'
    };

    function escapeHtml(val) {
      return String(val ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function formatPrice(val) {
      const n = Number(val || 0);
      return '$' + (Number.isInteger(n) ? n : n.toFixed(2));
    }

    function showToast(msg) {
      toastEl.textContent = msg;
      toastEl.classList.add('show');
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2400);
    }

    function renderShoeSvg(accentColor = '#111111', category = 'running') {
      const color = escapeHtml(accentColor || '#111111');
      const soleColor = category === 'trail' ? '#2d2d2d' : '#ffffff';
      const tread = category === 'trail'
        ? '<path d="M22 106h12l4 5h10l4-5h12l4 5h10l4-5h12l4 5h10l4-5h14l4 5h10l4-5h12l4 5h10l4-5h12" stroke="#111111" stroke-width="4" stroke-linecap="round"/>'
        : '';
      const collarPath = category === 'basketball'
        ? 'M68 30 L88 22 L116 54 L182 70 C200 74 206 88 202 98 L24 98 C20 86 24 72 40 62 L68 30 Z'
        : 'M72 42 L94 34 L122 58 L184 72 C202 76 206 88 202 98 L24 98 C20 88 24 76 42 68 L72 42 Z';

      return \`
        <svg viewBox="0 0 226 124" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
          <ellipse cx="113" cy="113" rx="88" ry="6" fill="rgba(0,0,0,0.08)"/>
          <path d="\${collarPath}" fill="\${color}"/>
          <path d="M72 42 L94 34 L112 50 C102 58 88 58 72 42 Z" fill="#111111" opacity="0.22"/>
          <path d="M22 96 C22 92 26 90 32 90 L196 90 C203 90 206 94 204 100 C202 106 194 108 182 108 L34 108 C25 108 22 103 22 96 Z" fill="\${soleColor}" stroke="#111111" stroke-width="2.5"/>
          \${tread}
          <path d="M74 74 C98 84 128 80 176 62 C136 74 106 74 82 64 C78 62 72 68 74 74 Z" fill="#ffffff" opacity="0.92"/>
          <path d="M104 42 L114 48 M112 48 L122 54 M120 54 L130 60" stroke="#ffffff" stroke-width="3" stroke-linecap="round"/>
        </svg>
      \`;
    }

    document.getElementById('hero-visual').innerHTML = renderShoeSvg('#3b82f6', 'running');

    async function runTracedAction(name, fn) {
      const interaction = DoomwatchBrowser.startUserInteraction(name);
      try {
        const res = await fn(interaction.traceId);
        interaction.end(res.ok ? undefined : new Error('HTTP ' + res.status));
        await DoomwatchBrowser.flush();
        return { ...res, traceId: interaction.traceId };
      } catch (err) {
        interaction.end(err);
        await DoomwatchBrowser.flush();
        return { ok: false, status: 0, data: { error: err?.message } };
      }
    }

    function updateCategoryUI() {
      document.querySelectorAll('.nav-cat-btn, .mobile-cat-pill').forEach((btn) => {
        btn.classList.toggle('active', (btn.dataset.category || '') === selectedCategory);
      });
      const q = searchInput.value.trim();
      heroEl.style.display = !selectedCategory && !q ? 'grid' : 'none';
    }

    function getSortedProducts() {
      const list = [...loadedProducts];
      const sortBy = sortSelect.value;
      if (sortBy === 'price-asc') list.sort((a, b) => a.price - b.price);
      if (sortBy === 'price-desc') list.sort((a, b) => b.price - a.price);
      return list;
    }

    async function loadHome() {
      updateCategoryUI();
      const q = encodeURIComponent(searchInput.value.trim());
      const cat = encodeURIComponent(selectedCategory);
      const result = await runTracedAction('Browse Shoe Store', async () => {
        const r = await fetch(\`\${BFF_URL}/api/home?sessionId=\${SESSION_ID}&q=\${q}&category=\${cat}\`);
        return { ok: r.ok, status: r.status, data: await r.json() };
      });

      if (!result.ok) {
        headingEl.textContent = 'Sneakers';
        gridEl.innerHTML = \`
          <div class="empty-state">
            <p style="font-size:16px;color:var(--text);font-weight:600;margin:0 0 8px;">Unable to load catalog right now</p>
            <p style="margin:0 0 18px;">Please check that the storefront services are running.</p>
            <button id="retry-load-btn" class="btn-pill btn-pill-dark" type="button">Try Again</button>
          </div>
        \`;
        document.getElementById('retry-load-btn').onclick = loadHome;
        return;
      }

      loadedProducts = result.data?.products || [];
      if (result.data?.cart && currentCart.items.length === 0 && (result.data.cart.items?.length || 0) > 0) {
        currentCart = result.data.cart;
        renderBag();
      }
      renderProducts();
    }

    function renderProducts() {
      const products = getSortedProducts();
      const label = selectedCategory
        ? selectedCategory.charAt(0).toUpperCase() + selectedCategory.slice(1)
        : 'All Sneakers';
      headingEl.textContent = \`\${label} (\${products.length})\`;

      gridEl.innerHTML = '';
      if (products.length === 0) {
        gridEl.innerHTML = \`
          <div class="empty-state">
            <p style="font-size:16px;color:var(--text);font-weight:600;margin:0 0 6px;">No sneakers found</p>
            <p style="margin:0;">Try clearing your search or choosing a different category.</p>
          </div>
        \`;
        return;
      }

      for (const shoe of products) {
        const card = document.createElement('article');
        card.className = 'product-card';
        const tag = FEATURED_TAGS[shoe.id];
        card.innerHTML = \`
          <div class="product-media">
            \${renderShoeSvg(shoe.accentColor, shoe.category)}
            <button class="quick-add-btn" type="button">+ Quick Add</button>
          </div>
          \${tag ? \`<div class="product-tag">\${escapeHtml(tag)}</div>\` : ''}
          <h3 class="product-name">\${escapeHtml(shoe.name)}</h3>
          <div class="product-meta">\${escapeHtml(shoe.category)} &middot; \${escapeHtml(shoe.brand)}</div>
          <div class="product-price">\${formatPrice(shoe.price)}</div>
        \`;

        card.addEventListener('click', (e) => {
          if (e.target.closest('.quick-add-btn')) return;
          openShoeDetail(shoe.id);
        });
        card.querySelector('.quick-add-btn').addEventListener('click', async (e) => {
          e.stopPropagation();
          await addToCart(shoe, 'US 10');
          openBagDrawer();
        });
        gridEl.appendChild(card);
      }
    }

    async function openShoeDetail(shoeId) {
      detailModalBodyEl.innerHTML = '<div style="padding:48px;text-align:center;color:var(--muted);">Loading sneaker details...</div>';
      detailModalEl.classList.add('open');

      const res = await runTracedAction('View Shoe ' + shoeId, async () => {
        const r = await fetch(\`\${BFF_URL}/api/shoes/\${encodeURIComponent(shoeId)}\`);
        return { ok: r.ok, status: r.status, data: await r.json() };
      });
      const d = res.data;
      if (!res.ok || !d?.product) {
        detailModalBodyEl.innerHTML = '<div style="padding:36px;text-align:center;color:var(--muted);">Could not load product details.</div>';
        return;
      }

      const p = d.product;
      const rawSizes = Array.isArray(d.sizes) && d.sizes.length > 0
        ? d.sizes
        : [{ size: 'US 8', qty: 5 }, { size: 'US 9', qty: 5 }, { size: 'US 10', qty: 5 }, { size: 'US 11', qty: 5 }];

      let chosenSize = null;
      for (const s of rawSizes) {
        const qty = s.QTY ?? s.qty ?? 1;
        if (qty > 0) {
          chosenSize = s.SIZE || s.size;
          break;
        }
      }
      if (!chosenSize) chosenSize = rawSizes[0].SIZE || rawSizes[0].size || 'US 10';

      const sizesHtml = rawSizes.map((s) => {
        const label = s.SIZE || s.size;
        const qty = s.QTY ?? s.qty ?? 0;
        const selectedCls = label === chosenSize ? ' selected' : '';
        return \`<button type="button" class="size-btn\${selectedCls}" data-size="\${escapeHtml(label)}" \${qty <= 0 ? 'disabled' : ''}>\${escapeHtml(label)}</button>\`;
      }).join('');

      const reviews = Array.isArray(d.reviews) ? d.reviews : [];
      const avgRating = reviews.length
        ? (reviews.reduce((sum, r) => sum + Number(r.rating || 5), 0) / reviews.length).toFixed(1)
        : null;

      const reviewsHtml = reviews.length
        ? reviews.map((r) => \`
            <div class="review-item">
              <div style="display:flex;justify-content:space-between;margin-bottom:2px;">
                <strong>\${escapeHtml(r.author)}</strong>
                <span>\${'★'.repeat(Math.max(1, Math.min(5, Number(r.rating || 5))))}</span>
              </div>
              <div style="color:#444444;">\${escapeHtml(r.comment)}</div>
            </div>
          \`).join('')
        : '<div style="color:var(--muted);font-size:14px;">No reviews yet. Be the first to review!</div>';

      const recs = Array.isArray(d.recommendations) ? d.recommendations : [];
      const recsHtml = recs.length
        ? \`
          <div class="recs-section">
            <h3 style="margin:0;font-size:16px;font-weight:600;">You Might Also Like</h3>
            <div class="recs-grid">
              \${recs.map((rec) => \`
                <div class="rec-card" data-rec-id="\${escapeHtml(rec.id)}">
                  <div class="rec-media">\${renderShoeSvg(rec.accentColor, rec.category)}</div>
                  <div style="font-size:14px;font-weight:600;">\${escapeHtml(rec.name)}</div>
                  <div style="font-size:13px;color:var(--muted);">\${formatPrice(rec.price)}</div>
                </div>
              \`).join('')}
            </div>
          </div>
        \`
        : '';

      detailModalBodyEl.innerHTML = \`
        <div class="pdp-grid">
          <div class="pdp-showcase">
            \${renderShoeSvg(p.accentColor, p.category)}
          </div>
          <div>
            <div class="product-meta">\${escapeHtml(p.category)} &middot; \${escapeHtml(p.brand)}</div>
            <h2 class="pdp-title">\${escapeHtml(p.name)}</h2>
            <div class="pdp-price">\${formatPrice(p.price)}</div>
            <p class="pdp-desc">\${escapeHtml(p.description)}</p>

            <div class="size-header">
              <span>Select Size</span>
              <span style="color:var(--muted);font-weight:400;">US Sizing</span>
            </div>
            <div class="size-grid" id="pdp-size-grid">\${sizesHtml}</div>

            <button id="modal-add-btn" class="btn-pill btn-pill-dark" style="width:100%;" type="button">Add to Bag</button>

            <div class="reviews-section">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                <h4 style="margin:0;font-size:15px;">Reviews (\${reviews.length})</h4>
                \${avgRating ? \`<span style="font-size:14px;font-weight:600;">★ \${avgRating}</span>\` : ''}
              </div>
              <div>\${reviewsHtml}</div>
              <div style="margin-top:12px;display:flex;gap:8px;">
                <input id="review-comment" class="text-input" type="text" placeholder="Write a review..." style="flex:1;" />
                <button id="submit-review-btn" class="btn-pill btn-pill-outline" style="padding:8px 16px;font-size:13px;" type="button">Post</button>
              </div>
            </div>
          </div>
        </div>
        \${recsHtml}
      \`;

      detailModalBodyEl.querySelectorAll('.size-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          detailModalBodyEl.querySelectorAll('.size-btn').forEach((b) => b.classList.remove('selected'));
          btn.classList.add('selected');
          chosenSize = btn.dataset.size;
        });
      });

      document.getElementById('modal-add-btn').onclick = async () => {
        await addToCart(p, chosenSize);
        detailModalEl.classList.remove('open');
        openBagDrawer();
      };

      document.getElementById('submit-review-btn').onclick = async () => {
        const input = document.getElementById('review-comment');
        const comment = input.value.trim();
        if (!comment) return;
        const r = await runTracedAction('Post Review', async () => {
          const resp = await fetch(\`\${BFF_URL}/api/shoes/\${encodeURIComponent(shoeId)}/reviews\`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ author: 'Verified Buyer', rating: 5, comment })
          });
          return { ok: resp.ok, status: resp.status, data: await resp.json() };
        });
        if (r.ok) {
          showToast('Review posted');
          await openShoeDetail(shoeId);
        }
      };

      detailModalBodyEl.querySelectorAll('.rec-card').forEach((el) => {
        el.addEventListener('click', () => openShoeDetail(el.dataset.recId));
      });
    }

    function openBagDrawer() {
      bagDrawerEl.classList.add('open');
    }

    function closeBagDrawer() {
      bagDrawerEl.classList.remove('open');
    }

    function renderBag() {
      const totalQty = (currentCart.items || []).reduce((sum, i) => sum + Number(i.quantity || 1), 0);
      bagBadgeEl.textContent = String(totalQty);
      bagBadgeEl.classList.toggle('empty', totalQty === 0);
      drawerBagCountEl.textContent = totalQty > 0 ? \`(\${totalQty})\` : '';

      if (!currentCart.items || currentCart.items.length === 0) {
        if (lastConfirmedOrder) {
          bagItemsBodyEl.innerHTML = \`
            <div class="status-banner ok">
              <div style="font-weight:700;font-size:15px;margin-bottom:4px;">Order Confirmed!</div>
              <div>Order ID: <strong>\${escapeHtml(lastConfirmedOrder.orderId)}</strong></div>
              <div>Status: <strong>\${escapeHtml(lastConfirmedOrder.status)}</strong>\${lastConfirmedOrder.trackingNumber ? ' &middot; Tracking: ' + escapeHtml(lastConfirmedOrder.trackingNumber) : ''}</div>
            </div>
            <p style="color:var(--muted);font-size:14px;">Your bag is now empty. Continue browsing to add more sneakers.</p>
          \`;
        } else {
          bagItemsBodyEl.innerHTML = '<div style="padding:36px 0;text-align:center;color:var(--muted);font-size:15px;">There are no items in your bag.</div>';
        }
        quoteEl.innerHTML = '';
        checkoutBtn.disabled = true;
        return;
      }

      bagItemsBodyEl.innerHTML = currentCart.items.map((item) => {
        const meta = loadedProducts.find((p) => p.id === item.shoeId);
        return \`
        <div class="bag-item">
          <div class="bag-thumb">\${renderShoeSvg(meta?.accentColor || '#111111', meta?.category || 'running')}</div>
          <div>
            <div style="display:flex;justify-content:space-between;gap:8px;">
              <strong style="font-size:15px;">\${escapeHtml(item.name || item.shoeId)}</strong>
              <strong style="font-size:15px;">\${formatPrice(Number(item.unitPrice || 0) * Number(item.quantity || 1))}</strong>
            </div>
            <div style="font-size:13px;color:var(--muted);margin-top:2px;">Size \${escapeHtml(item.size)}</div>
            <div class="qty-row">
              <button class="qty-btn btn-qty-dec" type="button" data-id="\${escapeHtml(item.shoeId)}" data-size="\${escapeHtml(item.size)}">-</button>
              <span style="font-size:14px;font-weight:500;">\${Number(item.quantity || 1)}</span>
              <button class="qty-btn btn-qty-inc" type="button" data-id="\${escapeHtml(item.shoeId)}" data-size="\${escapeHtml(item.size)}">+</button>
              <button class="remove-link btn-item-remove" type="button" data-id="\${escapeHtml(item.shoeId)}" data-size="\${escapeHtml(item.size)}">Remove</button>
            </div>
          </div>
        </div>
      \`;
      }).join('');

      bagItemsBodyEl.querySelectorAll('.btn-qty-inc').forEach((btn) => {
        btn.addEventListener('click', () => updateItemQuantity(btn.dataset.id, btn.dataset.size, 1));
      });
      bagItemsBodyEl.querySelectorAll('.btn-qty-dec').forEach((btn) => {
        btn.addEventListener('click', () => updateItemQuantity(btn.dataset.id, btn.dataset.size, -1));
      });
      bagItemsBodyEl.querySelectorAll('.btn-item-remove').forEach((btn) => {
        btn.addEventListener('click', () => removeCartItem(btn.dataset.id, btn.dataset.size));
      });

      if (currentCart.quote) {
        const q = currentCart.quote;
        quoteEl.innerHTML = \`
          <div class="summary-line"><span>Subtotal</span><span>$\${Number(q.subtotal).toFixed(2)}</span></div>
          \${Number(q.discount) > 0 ? \`<div class="summary-line" style="color:var(--ok);"><span>Promo (\${escapeHtml(currentCart.promoCode || '')})</span><span>-$\${Number(q.discount).toFixed(2)}</span></div>\` : ''}
          <div class="summary-line"><span>Estimated Delivery</span><span>\${Number(q.shipping) === 0 ? 'Free' : '$' + Number(q.shipping).toFixed(2)}</span></div>
          <div class="summary-line"><span>Estimated Tax</span><span>$\${Number(q.tax).toFixed(2)}</span></div>
          <div class="summary-total"><span>Total</span><span>$\${Number(q.total).toFixed(2)}</span></div>
        \`;
      }
      checkoutBtn.disabled = false;
    }

    async function addToCart(shoe, size) {
      lastConfirmedOrder = null;
      checkoutFeedbackEl.innerHTML = '';
      const res = await runTracedAction('Add To Bag', async () => {
        const r = await fetch(\`\${BFF_URL}/api/cart/\${SESSION_ID}/items\`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ shoeId: shoe.id, name: shoe.name, size, quantity: 1, unitPrice: shoe.price })
        });
        return { ok: r.ok, status: r.status, data: await r.json() };
      });
      if (res.ok) {
        currentCart = res.data;
        renderBag();
        showToast(\`Added \${shoe.name} (\${size}) to Bag\`);
      } else {
        showToast('Could not add item to bag');
      }
    }

    async function updateItemQuantity(shoeId, size, delta) {
      const existing = currentCart.items.find((i) => i.shoeId === shoeId && i.size === size);
      if (!existing) return;
      if (existing.quantity + delta <= 0) {
        await removeCartItem(shoeId, size);
        return;
      }
      const res = await runTracedAction('Update Bag Quantity', async () => {
        const r = await fetch(\`\${BFF_URL}/api/cart/\${SESSION_ID}/items\`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            shoeId: existing.shoeId,
            name: existing.name,
            size: existing.size,
            quantity: delta,
            unitPrice: existing.unitPrice
          })
        });
        return { ok: r.ok, status: r.status, data: await r.json() };
      });
      if (res.ok) {
        currentCart = res.data;
        renderBag();
      }
    }

    async function removeCartItem(shoeId, size) {
      const res = await runTracedAction('Remove From Bag', async () => {
        const r = await fetch(\`\${BFF_URL}/api/cart/\${SESSION_ID}/items/\${encodeURIComponent(shoeId)}?size=\${encodeURIComponent(size)}\`, {
          method: 'DELETE'
        });
        if (!r.ok) return { ok: false, status: r.status, data: await r.json() };
        const refreshed = await fetch(\`\${BFF_URL}/api/cart/\${SESSION_ID}\`);
        return { ok: refreshed.ok, status: refreshed.status, data: await refreshed.json() };
      });
      if (res.ok) {
        currentCart = res.data;
        renderBag();
      }
    }

    async function refreshCartQuote() {
      if (!currentCart.items || currentCart.items.length === 0) return;
      const res = await runTracedAction('Refresh Bag Quote', async () => {
        const r = await fetch(\`\${BFF_URL}/api/cart/\${SESSION_ID}\`);
        return { ok: r.ok, status: r.status, data: await r.json() };
      });
      if (res.ok) {
        currentCart = res.data;
        renderBag();
      }
    }

    async function executeCheckout() {
      if (!currentCart.items || currentCart.items.length === 0) return;
      checkoutBtn.disabled = true;
      checkoutBtn.textContent = 'Processing...';
      checkoutFeedbackEl.innerHTML = '';

      const res = await runTracedAction('Checkout Shoe Order', async () => {
        const r = await fetch(\`\${BFF_URL}/api/checkout\`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: SESSION_ID,
            items: currentCart.items,
            promoCode: currentCart.promoCode,
            shippingTier: document.getElementById('shipping-select').value
          })
        });
        return { ok: r.ok, status: r.status, data: await r.json() };
      });

      checkoutBtn.textContent = 'Checkout';

      if (res.ok) {
        lastConfirmedOrder = res.data;
        currentCart = { items: [], promoCode: null, quote: null };
        renderBag();
        showToast('Order placed!');

        const orderId = res.data?.orderId;
        if (orderId) {
          setTimeout(async () => {
            const poll = await fetch(\`\${BFF_URL}/api/orders/\${encodeURIComponent(orderId)}\`).then((r) => r.json()).catch(() => null);
            if (poll && lastConfirmedOrder && lastConfirmedOrder.orderId === orderId) {
              lastConfirmedOrder = poll;
              renderBag();
            }
          }, 800);
        }
      } else {
        checkoutBtn.disabled = false;
        checkoutFeedbackEl.innerHTML = \`<div class="status-banner err">\${escapeHtml(res.data?.error || 'Checkout failed. Please try again.')}</div>\`;
      }
    }

    async function openOrdersModal() {
      ordersModalEl.classList.add('open');
      ordersModalBodyEl.innerHTML = '<div style="padding:24px 0;color:var(--muted);">Loading orders...</div>';
      try {
        const res = await fetch(\`\${BFF_URL}/api/orders\`);
        const data = await res.json();
        const orders = data?.orders || [];
        if (orders.length === 0) {
          ordersModalBodyEl.innerHTML = '<div style="padding:24px 0;color:var(--muted);">No orders placed yet.</div>';
          return;
        }
        ordersModalBodyEl.innerHTML = orders.map((ord) => \`
          <div class="order-card">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
              <strong>\${escapeHtml(ord.orderId)}</strong>
              <span class="order-status-pill">\${escapeHtml(ord.status)}</span>
            </div>
            <div style="font-size:13px;color:var(--muted);">
              \${(ord.items || []).map((i) => \`\${escapeHtml(i.name || i.shoeId)} (\${escapeHtml(i.size)}) &times;\${Number(i.quantity || 1)}\`).join(', ')}
            </div>
            <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px;font-size:14px;">
              <span>\${ord.trackingNumber ? 'Tracking: ' + escapeHtml(ord.trackingNumber) : 'Preparing shipment'}</span>
              <strong>\${ord.quote?.total != null ? '$' + Number(ord.quote.total).toFixed(2) : ''}</strong>
            </div>
          </div>
        \`).join('');
      } catch {
        ordersModalBodyEl.innerHTML = '<div style="padding:24px 0;color:var(--muted);">Could not load orders.</div>';
      }
    }

    // Event bindings
    document.querySelectorAll('.nav-cat-btn, .mobile-cat-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedCategory = btn.dataset.category || '';
        loadHome();
      });
    });

    document.getElementById('brand-home-btn').onclick = () => {
      selectedCategory = '';
      searchInput.value = '';
      loadHome();
    };

    document.getElementById('hero-shop-btn').onclick = () => openShoeDetail('air-stride-pro');
    document.getElementById('hero-running-btn').onclick = () => {
      selectedCategory = 'running';
      loadHome();
    };

    searchInput.oninput = () => loadHome();
    sortSelect.onchange = () => renderProducts();

    document.getElementById('open-bag-btn').onclick = openBagDrawer;
    document.getElementById('close-bag-btn').onclick = closeBagDrawer;
    bagDrawerEl.addEventListener('click', (e) => {
      if (e.target === bagDrawerEl) closeBagDrawer();
    });

    document.getElementById('close-detail-btn').onclick = () => detailModalEl.classList.remove('open');
    detailModalEl.addEventListener('click', (e) => {
      if (e.target === detailModalEl) detailModalEl.classList.remove('open');
    });

    document.getElementById('open-orders-btn').onclick = openOrdersModal;
    document.getElementById('close-orders-btn').onclick = () => ordersModalEl.classList.remove('open');
    ordersModalEl.addEventListener('click', (e) => {
      if (e.target === ordersModalEl) ordersModalEl.classList.remove('open');
    });

    document.getElementById('btn-apply-promo').onclick = async () => {
      const promoCode = document.getElementById('promo-input').value.trim().toUpperCase();
      if (!promoCode) return;
      checkoutFeedbackEl.innerHTML = '';
      const res = await runTracedAction('Apply Promo ' + promoCode, async () => {
        const r = await fetch(\`\${BFF_URL}/api/cart/\${SESSION_ID}/items\`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ promoCode })
        });
        return { ok: r.ok, status: r.status, data: await r.json() };
      });
      if (res.ok) {
        currentCart = res.data;
        renderBag();
        if (res.data?.quote?.promoApplied) {
          showToast(\`Promo \${promoCode} applied\`);
        } else {
          checkoutFeedbackEl.innerHTML = '<div class="status-banner err">Promo code is invalid or expired.</div>';
        }
      }
    };

    checkoutBtn.onclick = executeCheckout;
    document.getElementById('shipping-select').onchange = refreshCartQuote;

    loadHome();
  </script>
</body>
</html>`;
}
