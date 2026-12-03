/**
 * Doomwatch Dashboard HTML & Client-Side Application
 * Provides an interactive UI for exploring traces, waterfalls, and inspecting payloads.
 */

export const DASHBOARD_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Doomwatch | Observability Dashboard</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <style>
    :root {
      --bg-dark: #0a0d14;
      --bg-panel: #111522;
      --bg-card: #181d2f;
      --bg-card-hover: #1f253d;
      --border: #262c45;
      --border-focus: #3b82f6;
      --text-main: #f1f5f9;
      --text-muted: #94a3b8;
      --text-dim: #64748b;
      --primary: #3b82f6;
      --primary-hover: #2563eb;
      --accent: #8b5cf6;
      --success: #10b981;
      --warning: #f59e0b;
      --danger: #ef4444;
      --code-bg: #090c14;
    }

    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }

    body {
      font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif;
      background-color: var(--bg-dark);
      color: var(--text-main);
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      overflow-x: hidden;
    }

    code, pre {
      font-family: 'JetBrains Mono', monospace;
    }

    /* Header */
    header {
      background: var(--bg-panel);
      border-bottom: 1px solid var(--border);
      padding: 12px 24px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      position: sticky;
      top: 0;
      z-index: 40;
    }

    .brand {
      display: flex;
      align-items: center;
      gap: 12px;
      text-decoration: none;
      color: var(--text-main);
    }

    .brand-icon {
      font-size: 24px;
      background: linear-gradient(135deg, #3b82f6, #8b5cf6);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
      display: flex;
      align-items: center;
    }

    .brand-title {
      font-size: 18px;
      font-weight: 800;
      letter-spacing: -0.5px;
      background: linear-gradient(to right, #60a5fa, #c084fc);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
    }

    .brand-badge {
      font-size: 11px;
      font-weight: 600;
      padding: 2px 8px;
      background: rgba(59, 130, 246, 0.15);
      color: #60a5fa;
      border: 1px solid rgba(59, 130, 246, 0.3);
      border-radius: 999px;
    }

    .header-actions {
      display: flex;
      align-items: center;
      gap: 16px;
    }

    .status-pill {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      padding: 4px 10px;
      background: rgba(16, 185, 129, 0.1);
      color: var(--success);
      border: 1px solid rgba(16, 185, 129, 0.25);
      border-radius: 20px;
      font-weight: 500;
    }

    .pulse-dot {
      width: 8px;
      height: 8px;
      background-color: var(--success);
      border-radius: 50%;
      box-shadow: 0 0 8px var(--success);
      animation: pulse 2s infinite;
    }

    @keyframes pulse {
      0% { opacity: 1; transform: scale(1); }
      50% { opacity: 0.4; transform: scale(0.85); }
      100% { opacity: 1; transform: scale(1); }
    }

    .btn {
      background: var(--bg-card);
      border: 1px solid var(--border);
      color: var(--text-main);
      padding: 6px 14px;
      border-radius: 6px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      transition: all 0.2s ease;
    }

    .btn:hover {
      background: var(--bg-card-hover);
      border-color: var(--border-focus);
    }

    .btn-primary {
      background: var(--primary);
      border-color: var(--primary);
      color: #fff;
    }

    .btn-primary:hover {
      background: var(--primary-hover);
      border-color: var(--primary-hover);
    }

    /* Filter Bar */
    .filter-bar {
      background: var(--bg-panel);
      border-bottom: 1px solid var(--border);
      padding: 12px 24px;
      display: flex;
      gap: 12px;
      flex-wrap: wrap;
      align-items: center;
    }

    .search-input, .select-input {
      background: var(--bg-dark);
      border: 1px solid var(--border);
      color: var(--text-main);
      padding: 6px 12px;
      border-radius: 6px;
      font-size: 13px;
      outline: none;
      transition: border-color 0.2s;
    }

    .search-input {
      flex: 1;
      min-width: 200px;
    }

    .search-input:focus, .select-input:focus {
      border-color: var(--primary);
    }

    .checkbox-label {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 13px;
      color: var(--text-muted);
      cursor: pointer;
      user-select: none;
    }

    /* Main Layout */
    .main-container {
      display: flex;
      flex: 1;
      height: calc(100vh - 110px);
      overflow: hidden;
    }

    /* Left: Traces List */
    .trace-list-panel {
      width: 420px;
      min-width: 340px;
      border-right: 1px solid var(--border);
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      background: var(--bg-dark);
    }

    .trace-item {
      padding: 14px 18px;
      border-bottom: 1px solid var(--border);
      cursor: pointer;
      transition: background 0.15s ease;
      position: relative;
    }

    .trace-item:hover {
      background: var(--bg-panel);
    }

    .trace-item.active {
      background: var(--bg-card);
      border-left: 4px solid var(--primary);
    }

    .trace-item-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 6px;
    }

    .trace-name {
      font-weight: 700;
      font-size: 14px;
      color: #fff;
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .badge {
      font-size: 11px;
      font-weight: 700;
      padding: 2px 6px;
      border-radius: 4px;
      text-transform: uppercase;
    }

    .badge-2xx { background: rgba(16, 185, 129, 0.15); color: #34d399; }
    .badge-4xx { background: rgba(245, 158, 11, 0.15); color: #fbbf24; }
    .badge-5xx { background: rgba(239, 68, 68, 0.15); color: #f87171; }

    .trace-meta {
      display: flex;
      align-items: center;
      gap: 12px;
      font-size: 12px;
      color: var(--text-dim);
      margin-top: 6px;
    }

    .service-tags {
      display: flex;
      gap: 6px;
      flex-wrap: wrap;
      margin-top: 8px;
    }

    .service-tag {
      font-size: 11px;
      padding: 2px 6px;
      background: rgba(255, 255, 255, 0.05);
      border: 1px solid rgba(255, 255, 255, 0.1);
      border-radius: 4px;
      color: var(--text-muted);
    }

    /* Right: Waterfall Detail View */
    .detail-panel {
      flex: 1;
      overflow-y: auto;
      background: var(--bg-panel);
      display: flex;
      flex-direction: column;
    }

    .empty-placeholder {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      height: 100%;
      color: var(--text-dim);
      gap: 12px;
    }

    .empty-icon {
      font-size: 48px;
      opacity: 0.5;
    }

    .detail-header {
      padding: 20px 24px;
      border-bottom: 1px solid var(--border);
      background: var(--bg-card);
    }

    .detail-header-top {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      margin-bottom: 10px;
    }

    .trace-id-display {
      font-size: 12px;
      color: var(--text-muted);
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .trace-id-code {
      background: var(--code-bg);
      padding: 3px 8px;
      border-radius: 4px;
      border: 1px solid var(--border);
      color: #60a5fa;
    }

    .copy-btn {
      background: none;
      border: none;
      color: var(--text-dim);
      cursor: pointer;
      font-size: 12px;
    }

    .copy-btn:hover {
      color: var(--text-main);
    }

    .detail-stats {
      display: flex;
      gap: 20px;
      margin-top: 12px;
    }

    .stat-card {
      background: var(--bg-panel);
      border: 1px solid var(--border);
      padding: 8px 14px;
      border-radius: 6px;
    }

    .stat-label {
      font-size: 11px;
      color: var(--text-dim);
      text-transform: uppercase;
      font-weight: 600;
    }

    .stat-value {
      font-size: 16px;
      font-weight: 700;
      color: var(--text-main);
      margin-top: 2px;
    }

    /* View Switcher & Workflow UI */
    .detail-controls {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      margin-top: 14px;
      flex-wrap: wrap;
    }

    .view-tabs {
      display: inline-flex;
      background: var(--bg-dark);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 3px;
      gap: 4px;
    }

    .view-tab-btn {
      background: transparent;
      border: none;
      color: var(--text-muted);
      font-family: inherit;
      font-size: 12px;
      font-weight: 700;
      padding: 6px 12px;
      border-radius: 6px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      transition: all 0.15s ease;
    }

    .view-tab-btn:hover {
      color: var(--text-main);
    }

    .view-tab-btn.active {
      background: var(--primary);
      color: #ffffff;
      box-shadow: 0 2px 8px rgba(59, 130, 246, 0.35);
    }

    .view-hidden {
      display: none !important;
    }

    .workflow-view {
      padding: 20px 24px 32px;
      display: flex;
      flex-direction: column;
      gap: 20px;
      flex: 1;
    }

    .wf-card {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 10px;
      overflow: hidden;
    }

    .wf-card-header {
      padding: 12px 16px;
      border-bottom: 1px solid var(--border);
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
      background: rgba(255, 255, 255, 0.02);
    }

    .wf-card-title {
      font-size: 13px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      color: var(--text-muted);
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .wf-legend {
      display: flex;
      align-items: center;
      gap: 14px;
      font-size: 11px;
      color: var(--text-dim);
      flex-wrap: wrap;
    }

    .wf-legend-item {
      display: inline-flex;
      align-items: center;
      gap: 5px;
    }

    .wf-legend-line {
      width: 18px;
      height: 2px;
      border-radius: 2px;
    }

    .wf-graph-scroll {
      overflow-x: auto;
      overflow-y: visible;
      background: radial-gradient(circle at 1px 1px, rgba(148, 163, 184, 0.08) 1px, transparent 0);
      background-size: 20px 20px;
      background-color: #0d111c;
    }

    .wf-graph-stage {
      position: relative;
      display: inline-block;
      min-width: 100%;
      padding: 26px 28px 36px;
    }

    .wf-svg-layer {
      position: absolute;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      pointer-events: none;
      z-index: 1;
      overflow: visible;
    }

    .wf-graph-columns {
      position: relative;
      z-index: 2;
      display: flex;
      align-items: flex-start;
      gap: 112px;
      width: max-content;
    }

    .wf-column {
      display: flex;
      flex-direction: column;
      gap: 26px;
      min-width: 188px;
    }

    .wf-node {
      background: var(--bg-panel);
      border: 1px solid var(--border);
      border-radius: 9px;
      padding: 10px 13px;
      min-width: 188px;
      max-width: 230px;
      cursor: pointer;
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.32);
      transition: border-color 0.15s ease, transform 0.15s ease, box-shadow 0.15s ease;
    }

    .wf-node:hover,
    .wf-node.highlighted {
      border-color: var(--primary);
      transform: translateY(-1px);
      box-shadow: 0 6px 20px rgba(59, 130, 246, 0.22);
    }

    .wf-node.is-error {
      border-color: rgba(239, 68, 68, 0.6);
    }

    .wf-node.is-db {
      border-style: dashed;
      background: #101727;
    }

    .wf-node-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      margin-bottom: 5px;
    }

    .wf-node-name {
      font-size: 13px;
      font-weight: 700;
      color: var(--text-main);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .wf-node-sub {
      font-size: 11px;
      color: var(--text-dim);
      font-family: 'JetBrains Mono', monospace;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }

    .wf-edge-pill {
      position: absolute;
      z-index: 3;
      transform: translate(-50%, -50%);
      background: #13192b;
      border: 1px solid var(--border);
      border-radius: 999px;
      padding: 2px 8px;
      font-size: 10.5px;
      font-family: 'JetBrains Mono', monospace;
      color: var(--text-main);
      white-space: nowrap;
      max-width: 180px;
      overflow: hidden;
      text-overflow: ellipsis;
      cursor: pointer;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.45);
      transition: border-color 0.15s ease, background 0.15s ease;
    }

    .wf-edge-pill:hover {
      border-color: var(--primary);
      background: var(--bg-card-hover);
      z-index: 6;
    }

    .wf-edge-pill.is-error {
      border-color: rgba(239, 68, 68, 0.65);
      color: #fca5a5;
    }

    .wf-edge-pill.is-async {
      border-color: rgba(139, 92, 246, 0.65);
      color: #ddd6fe;
    }

    /* Execution Call Flow List */
    .call-flow-list {
      padding: 14px 16px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .flow-step {
      position: relative;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .flow-step-children {
      margin-left: 22px;
      padding-left: 16px;
      border-left: 2px solid rgba(59, 130, 246, 0.25);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .flow-card {
      background: var(--bg-panel);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 11px 14px;
      cursor: pointer;
      transition: border-color 0.15s ease, background 0.15s ease;
    }

    .flow-card:hover {
      border-color: var(--primary);
      background: var(--bg-card-hover);
    }

    .flow-card.highlighted {
      border-color: #60a5fa;
      box-shadow: 0 0 0 1px rgba(96, 165, 250, 0.4);
    }

    .flow-card.is-error {
      border-left: 3px solid var(--danger);
    }

    .flow-card-top {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
    }

    .flow-route-row {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      min-width: 0;
    }

    .flow-svc-pill {
      font-size: 11px;
      font-weight: 700;
      padding: 2px 8px;
      border-radius: 5px;
      white-space: nowrap;
    }

    .flow-arrow {
      color: #60a5fa;
      font-weight: 800;
      font-size: 13px;
      display: inline-flex;
      align-items: center;
    }

    .flow-endpoint {
      font-family: 'JetBrains Mono', monospace;
      font-size: 12.5px;
      font-weight: 600;
      color: #e2e8f0;
      word-break: break-word;
    }

    .flow-card-metrics {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-shrink: 0;
      flex-wrap: wrap;
    }

    .flow-duration {
      font-family: 'JetBrains Mono', monospace;
      font-size: 12px;
      font-weight: 700;
      color: #60a5fa;
    }

    .flow-offset {
      font-family: 'JetBrains Mono', monospace;
      font-size: 11px;
      color: var(--text-dim);
    }

    .flow-hop-btn {
      background: rgba(255, 255, 255, 0.04);
      border: 1px solid var(--border);
      color: var(--text-muted);
      font-family: 'JetBrains Mono', monospace;
      font-size: 10.5px;
      padding: 2px 7px;
      border-radius: 4px;
      cursor: pointer;
    }

    .flow-hop-btn:hover {
      border-color: var(--primary);
      color: var(--text-main);
    }

    .flow-io-grid {
      margin-top: 8px;
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
      gap: 8px;
    }

    .flow-io-pill {
      background: var(--code-bg);
      border: 1px solid rgba(255, 255, 255, 0.06);
      border-radius: 6px;
      padding: 6px 9px;
      font-size: 11.5px;
      display: flex;
      align-items: baseline;
      gap: 6px;
      min-width: 0;
    }

    .flow-io-label {
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.4px;
      color: var(--text-dim);
      flex-shrink: 0;
    }

    .flow-io-value {
      font-family: 'JetBrains Mono', monospace;
      color: #cbd5e1;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      min-width: 0;
    }

    .flow-error-banner {
      margin-top: 8px;
      background: rgba(239, 68, 68, 0.12);
      border: 1px solid rgba(239, 68, 68, 0.35);
      color: #fca5a5;
      border-radius: 6px;
      padding: 6px 10px;
      font-size: 11.5px;
      font-family: 'JetBrains Mono', monospace;
    }

    /* Waterfall Chart */
    .waterfall-container {
      padding: 24px;
      flex: 1;
    }

    .timeline-axis {
      display: flex;
      justify-content: space-between;
      border-bottom: 1px solid var(--border);
      padding-bottom: 8px;
      margin-bottom: 12px;
      font-size: 11px;
      color: var(--text-dim);
      margin-left: 460px;
    }

    .waterfall-row {
      display: flex;
      align-items: center;
      padding: 7px 6px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.04);
      cursor: pointer;
      border-radius: 4px;
      transition: background 0.1s ease;
    }

    .waterfall-row:hover {
      background: rgba(255, 255, 255, 0.04);
    }

    .span-label-col {
      width: 460px;
      min-width: 360px;
      display: flex;
      align-items: center;
      gap: 6px;
      padding-right: 14px;
      overflow: hidden;
      white-space: nowrap;
    }

    .tree-branch {
      color: var(--text-dim);
      font-size: 12px;
      user-select: none;
      flex-shrink: 0;
    }

    .span-name {
      font-size: 12.5px;
      font-weight: 600;
      color: var(--text-main);
      overflow: hidden;
      text-overflow: ellipsis;
      min-width: 110px;
      flex: 1;
    }

    .span-timeline-col {
      flex: 1;
      min-width: 220px;
      position: relative;
      height: 26px;
      display: flex;
      align-items: center;
    }

    .timeline-bar-wrapper {
      position: absolute;
      height: 18px;
      display: flex;
      align-items: center;
      border-radius: 4px;
      box-shadow: 0 1px 3px rgba(0,0,0,0.3);
      transition: transform 0.1s ease;
    }

    .timeline-bar-wrapper:hover {
      transform: scaleY(1.15);
      z-index: 10;
    }

    .bar-duration-label {
      position: absolute;
      left: calc(100% + 6px);
      font-size: 11px;
      color: var(--text-muted);
      font-weight: 600;
      white-space: nowrap;
    }

    /* Span Details Drawer */
    .drawer-overlay {
      position: fixed;
      top: 0;
      left: 0;
      width: 100vw;
      height: 100vh;
      background: rgba(0, 0, 0, 0.6);
      backdrop-filter: blur(2px);
      z-index: 50;
      display: none;
    }

    .drawer {
      position: fixed;
      top: 0;
      right: 0;
      width: 50vw;
      max-width: 100vw;
      height: 100vh;
      background: var(--bg-panel);
      border-left: 1px solid var(--border);
      z-index: 51;
      box-shadow: -10px 0 30px rgba(0,0,0,0.5);
      display: flex;
      flex-direction: column;
      transform: translateX(100%);
      transition: transform 0.25s cubic-bezier(0.16, 1, 0.3, 1);
    }

    @media (max-width: 820px) {
      .drawer {
        width: 100vw;
      }
      .span-label-col {
        width: 280px;
        min-width: 240px;
      }
      .timeline-axis {
        margin-left: 280px;
      }
    }

    .drawer.open {
      transform: translateX(0);
    }

    .drawer-header {
      padding: 16px 20px;
      border-bottom: 1px solid var(--border);
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      background: var(--bg-card);
    }

    .drawer-title-wrap {
      display: flex;
      flex-direction: column;
      gap: 4px;
      min-width: 0;
    }

    .drawer-title {
      font-size: 16px;
      font-weight: 700;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .drawer-subtitle {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      font-size: 12px;
      color: var(--text-muted);
    }

    .drawer-header-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-shrink: 0;
    }

    .btn-sm {
      padding: 5px 10px;
      font-size: 12px;
    }

    .copy-icon-btn {
      background: rgba(255, 255, 255, 0.04);
      border: 1px solid var(--border);
      color: var(--text-muted);
      border-radius: 6px;
      padding: 4px 8px;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      transition: all 0.15s ease;
    }

    .copy-icon-btn:hover {
      color: var(--text-main);
      border-color: var(--primary);
      background: rgba(59, 130, 246, 0.12);
    }

    .copy-icon-btn.copied {
      color: #34d399;
      border-color: rgba(16, 185, 129, 0.55);
      background: rgba(16, 185, 129, 0.14);
    }

    .drawer-close {
      background: none;
      border: 1px solid transparent;
      border-radius: 6px;
      width: 30px;
      height: 30px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 22px;
      line-height: 1;
      color: var(--text-muted);
      cursor: pointer;
    }

    .drawer-close:hover {
      color: var(--text-main);
      background: rgba(255, 255, 255, 0.06);
    }

    .dashboard-toast {
      position: fixed;
      bottom: 20px;
      right: 24px;
      z-index: 90;
      background: #10b981;
      color: #04130d;
      font-size: 12.5px;
      font-weight: 700;
      padding: 8px 14px;
      border-radius: 8px;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
      opacity: 0;
      transform: translateY(8px);
      pointer-events: none;
      transition: opacity 0.18s ease, transform 0.18s ease;
    }

    .dashboard-toast.show {
      opacity: 1;
      transform: translateY(0);
    }

    .drawer-body {
      padding: 20px;
      overflow-y: auto;
      flex: 1;
      display: flex;
      flex-direction: column;
      gap: 20px;
    }

    .drawer-section {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 16px;
    }

    .drawer-section-title {
      font-size: 13px;
      font-weight: 700;
      color: var(--text-muted);
      text-transform: uppercase;
      letter-spacing: 0.5px;
      margin-bottom: 12px;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }

    .info-grid {
      display: grid;
      grid-template-columns: 140px 1fr;
      gap: 10px 14px;
      font-size: 13px;
    }

    .info-label {
      color: var(--text-dim);
      font-weight: 500;
    }

    .info-value {
      color: var(--text-main);
      word-break: break-all;
    }

    .json-code {
      background: var(--code-bg);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 12px;
      font-size: 12px;
      color: #cbd5e1;
      overflow-x: auto;
      max-height: 250px;
    }

    .error-box {
      background: rgba(239, 68, 68, 0.1);
      border: 1px solid rgba(239, 68, 68, 0.3);
      color: #fca5a5;
      padding: 12px;
      border-radius: 6px;
      font-size: 12px;
    }

    /* Service Color Generator */
    .svc-color-0 { background: #3b82f6; }
    .svc-color-1 { background: #8b5cf6; }
    .svc-color-2 { background: #10b981; }
    .svc-color-3 { background: #ec4899; }
    .svc-color-4 { background: #f59e0b; }
    .svc-color-5 { background: #06b6d4; }

    /* Service Health & Latency Summary Strip */
    .summary-strip {
      display: none;
      background: var(--bg-panel);
      border-bottom: 1px solid var(--border);
      padding: 12px 24px;
      gap: 12px;
      flex-wrap: wrap;
    }
    .summary-strip.open {
      display: flex;
    }
    .svc-health-card {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 10px 14px;
      min-width: 190px;
      font-size: 12px;
    }
    .svc-health-title {
      font-weight: 700;
      display: flex;
      align-items: center;
      gap: 6px;
      margin-bottom: 6px;
    }
    .svc-health-metrics {
      display: flex;
      gap: 12px;
      color: var(--text-muted);
      font-family: 'JetBrains Mono', monospace;
      font-size: 11px;
    }
    .kind-badge {
      font-size: 10px;
      font-weight: 700;
      padding: 1px 6px;
      border-radius: 4px;
      background: rgba(148, 163, 184, 0.12);
      color: #cbd5e1;
      border: 1px solid rgba(148, 163, 184, 0.25);
      flex-shrink: 0;
    }
    .async-badge {
      font-size: 10px;
      font-weight: 700;
      padding: 1px 6px;
      border-radius: 4px;
      background: rgba(139, 92, 246, 0.18);
      color: #c4b5fd;
      border: 1px solid rgba(139, 92, 246, 0.45);
      flex-shrink: 0;
    }
  </style>
</head>
<body>

  <!-- Top Header -->
  <header>
    <a href="/" class="brand">
      <div class="brand-icon">👁️</div>
      <div class="brand-title">DOOMWATCH</div>
      <span class="brand-badge">OBSERVABILITY</span>
    </a>
    <div class="header-actions">
      <div id="collector-status" class="status-pill">
        <span class="pulse-dot"></span>
        <span id="status-text">Collector Live</span>
      </div>
      <button id="summary-toggle-btn" class="btn" onclick="toggleServiceSummary()">
        🕸️ Service Summary
      </button>
      <button id="refresh-btn" class="btn btn-primary" onclick="loadTraces()">
        🔄 Refresh
      </button>
    </div>
  </header>

  <!-- Filter Bar -->
  <div class="filter-bar">
    <input type="text" id="search-input" class="search-input" placeholder="Search by Trace ID or Span Name..." oninput="handleSearch()">
    
    <select id="service-select" class="select-input" onchange="handleFilterChange()">
      <option value="">All Services</option>
    </select>

    <select id="status-select" class="select-input" onchange="handleFilterChange()">
      <option value="">All Statuses</option>
      <option value="2xx">2xx Success</option>
      <option value="4xx">4xx Client Error</option>
      <option value="5xx">5xx Server Error</option>
    </select>

    <select id="db-select" class="select-input" onchange="handleFilterChange()">
      <option value="">All Storage / Caches</option>
      <option value="postgresql">PostgreSQL</option>
      <option value="mongodb">MongoDB</option>
      <option value="redis">Redis</option>
      <option value="mysql">MySQL</option>
      <option value="memcached">Memcached</option>
    </select>

    <select id="min-db-duration-select" class="select-input" onchange="handleFilterChange()">
      <option value="">Any DB Latency</option>
      <option value="50">DB &gt; 50ms</option>
      <option value="100">Slow DB (&gt; 100ms)</option>
      <option value="500">Very Slow DB (&gt; 500ms)</option>
      <option value="1000">Critical DB (&gt; 1000ms)</option>
    </select>

    <label class="checkbox-label">
      <input type="checkbox" id="errors-only-cb" onchange="handleFilterChange()">
      Errors Only
    </label>

    <label class="checkbox-label">
      <input type="checkbox" id="auto-refresh-cb" checked onchange="toggleAutoRefresh(this.checked)">
      Live Polling (3s)
    </label>
  </div>

  <!-- Collapsible Service Health & Latency Summary -->
  <div class="summary-strip" id="service-summary-strip"></div>

  <!-- Main Split Layout -->
  <div class="main-container">
    <!-- Left: Trace List -->
    <div class="trace-list-panel" id="trace-list">
      <!-- Trace Items Injected Here -->
    </div>

    <!-- Right: Trace Details & Waterfall -->
    <div class="detail-panel" id="detail-panel">
      <div class="empty-placeholder">
        <div class="empty-icon">📊</div>
        <h3>Select a trace to inspect waterfall</h3>
        <p>Real-time distributed traces will appear as requests flow through your services.</p>
      </div>
    </div>
  </div>

  <!-- Span Detail Drawer -->
  <div class="drawer-overlay" id="drawer-overlay" onclick="closeDrawer()"></div>
  <div class="drawer" id="span-drawer">
    <div class="drawer-header">
      <div class="drawer-title-wrap">
        <div class="drawer-title" id="drawer-span-name">Span Details</div>
        <div class="drawer-subtitle" id="drawer-span-meta"></div>
      </div>
      <div class="drawer-header-actions" id="drawer-header-actions">
        <button class="drawer-close" onclick="closeDrawer()" aria-label="Close">&times;</button>
      </div>
    </div>
    <div class="drawer-body" id="drawer-content">
      <!-- Span inspection injected here -->
    </div>
  </div>
  <div class="dashboard-toast" id="dashboard-toast"></div>

  <script>
    let traces = [];
    let activeTrace = null;
    let autoRefreshTimer = null;
    let serviceColorMap = new Map();
    const knownServices = new Set();
    let showServiceSummary = false;
    let activeTraceView = 'workflow';
    let copyStore = new Map();
    let activeWorkflowEdges = [];
    let workflowResizeObserver = null;
    let toastTimeout = null;

    const SERVICE_COLORS = [
      '#3b82f6', '#8b5cf6', '#10b981', '#ec4899', '#f59e0b', '#06b6d4', '#6366f1'
    ];

    function getServiceColor(serviceName) {
      if (!serviceColorMap.has(serviceName)) {
        const color = SERVICE_COLORS[serviceColorMap.size % SERVICE_COLORS.length];
        serviceColorMap.set(serviceName, color);
      }
      return serviceColorMap.get(serviceName);
    }

    function getDbColor(system) {
      switch ((system || '').toLowerCase()) {
        case 'mongodb': return '#10b981'; // Emerald Green
        case 'postgresql':
        case 'mysql': return '#06b6d4';   // Cyan / Blue
        case 'redis': return '#f97316';    // Crimson / Orange
        case 'memcached': return '#eab308';// Amber
        default: return '#a855f7';        // Purple
      }
    }

    async function checkHealth() {
      try {
        const res = await fetch('/health');
        if (res.ok) {
          const data = await res.json();
          document.getElementById('status-text').innerText = \`Collector Live (\${data.storage})\`;
        }
      } catch (err) {
        document.getElementById('collector-status').style.borderColor = 'rgba(239, 68, 68, 0.4)';
        document.getElementById('status-text').innerText = 'Collector Offline';
        document.getElementById('status-text').style.color = '#f87171';
      }
    }

    async function loadTraces() {
      try {
        const params = new URLSearchParams();
        const service = document.getElementById('service-select').value;
        const errorsOnly = document.getElementById('errors-only-cb').checked;
        const dbSystem = document.getElementById('db-select')?.value;
        const minDbDuration = document.getElementById('min-db-duration-select')?.value;

        if (service) params.set('service', service);
        if (errorsOnly) params.set('has_error', 'true');
        if (dbSystem) params.set('db_system', dbSystem);
        if (minDbDuration) params.set('min_db_duration_ms', minDbDuration);

        const res = await fetch(\`/v1/traces?\${params.toString()}\`);
        if (!res.ok) return;

        const data = await res.json();
        traces = data.traces || [];
        populateServiceFilter(traces);
        renderTraceList();
        if (showServiceSummary) {
          renderServiceSummary();
        }
        if (activeTrace) {
          const updatedSummary = traces.find(t => t.trace_id === activeTrace.trace_id);
          if (
            !updatedSummary ||
            updatedSummary.span_count !== activeTrace.span_count ||
            updatedSummary.total_duration_ms !== activeTrace.total_duration_ms ||
            updatedSummary.has_error !== activeTrace.has_error
          ) {
            await refreshActiveTrace(activeTrace.trace_id);
          }
        }
      } catch (e) {
        console.error('Failed to load traces:', e);
      }
    }

    function populateServiceFilter(traceList) {
      const select = document.getElementById('service-select');
      const current = select.value;
      traceList.forEach(t => (t.service_names || []).forEach(s => knownServices.add(s)));

      select.innerHTML = '<option value="">All Services</option>';
      Array.from(knownServices).sort().forEach(s => {
        const opt = document.createElement('option');
        opt.value = s;
        opt.innerText = s;
        if (s === current) opt.selected = true;
        select.appendChild(opt);
      });
    }

    function toggleServiceSummary() {
      showServiceSummary = !showServiceSummary;
      const strip = document.getElementById('service-summary-strip');
      if (showServiceSummary) {
        strip.classList.add('open');
        renderServiceSummary();
      } else {
        strip.classList.remove('open');
      }
    }

    function renderServiceSummary() {
      const strip = document.getElementById('service-summary-strip');
      if (!strip) return;
      const statsByService = new Map();
      traces.forEach(t => {
        (t.service_names || []).forEach(svc => {
          if (!statsByService.has(svc)) {
            statsByService.set(svc, { count: 0, errors: 0, durations: [] });
          }
          const entry = statsByService.get(svc);
          entry.count += 1;
          if (t.has_error) entry.errors += 1;
          entry.durations.push(t.total_duration_ms || 0);
        });
      });

      if (statsByService.size === 0) {
        strip.innerHTML = '<span style="color: var(--text-dim); font-size: 12px;">No service activity recorded yet.</span>';
        return;
      }

      strip.innerHTML = Array.from(statsByService.entries())
        .sort((a, b) => b[1].count - a[1].count)
        .map(([svc, stat]) => {
          const sorted = [...stat.durations].sort((a, b) => a - b);
          const avg = Math.round(sorted.reduce((acc, v) => acc + v, 0) / sorted.length);
          const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
          const color = getServiceColor(svc);
          return \`
            <div class="svc-health-card" style="border-left: 3px solid \${color}; cursor: pointer;" onclick="filterByService('\${escapeHtml(svc)}')">
              <div class="svc-health-title">
                <span>\${escapeHtml(svc)}</span>
                \${stat.errors > 0 ? \`<span class="badge badge-5xx">\${stat.errors} err</span>\` : '<span class="badge badge-2xx">OK</span>'}
              </div>
              <div class="svc-health-metrics">
                <span>\${stat.count} traces</span>
                <span>avg \${avg}ms</span>
                <span>p95 \${p95}ms</span>
              </div>
            </div>
          \`;
        }).join('');
    }

    function filterByService(svc) {
      const select = document.getElementById('service-select');
      select.value = select.value === svc ? '' : svc;
      handleFilterChange();
    }

    function renderTraceList() {
      const listEl = document.getElementById('trace-list');
      const query = document.getElementById('search-input').value.trim().toLowerCase();
      const statusFilter = document.getElementById('status-select').value;

      let filtered = traces;
      if (query) {
        filtered = filtered.filter(t => 
          t.trace_id.toLowerCase().includes(query) || 
          (t.root_span_name && t.root_span_name.toLowerCase().includes(query))
        );
      }
      if (statusFilter === '2xx') {
        filtered = filtered.filter(t => t.status_code && t.status_code >= 200 && t.status_code < 300);
      } else if (statusFilter === '4xx') {
        filtered = filtered.filter(t => t.status_code && t.status_code >= 400 && t.status_code < 500);
      } else if (statusFilter === '5xx') {
        filtered = filtered.filter(t => t.has_error || (t.status_code && t.status_code >= 500));
      }

      if (filtered.length === 0) {
        listEl.innerHTML = '<div style="padding: 24px; text-align: center; color: var(--text-dim);">No traces found</div>';
        return;
      }

      listEl.innerHTML = filtered.map(t => {
        const isActive = activeTrace && activeTrace.trace_id === t.trace_id;
        const statusClass = t.has_error || (t.status_code >= 500) ? 'badge-5xx' : (t.status_code >= 400 ? 'badge-4xx' : 'badge-2xx');
        const statusLabel = t.status_code || (t.has_error ? 'ERROR' : 'OK');
        const timeAgo = formatTimeAgo(t.start_time_unix_ms);

        return \`
          <div class="trace-item \${isActive ? 'active' : ''}" onclick="selectTrace('\${t.trace_id}')">
            <div class="trace-item-header">
              <div class="trace-name">
                <span>\${escapeHtml(t.root_span_name || 'root')}</span>
                <span class="badge \${statusClass}">\${statusLabel}</span>
              </div>
              <span style="font-weight: 700; color: #60a5fa; font-size: 13px;">\${t.total_duration_ms}ms</span>
            </div>
            <div class="service-tags">
              \${(t.service_names || []).map(s => \`
                <span class="service-tag" style="border-left: 3px solid \${getServiceColor(s)};">
                  \${escapeHtml(s)}
                </span>
              \`).join('')}
            </div>
            <div class="trace-meta">
              <span>\${t.span_count} spans</span>
              <span>•</span>
              <span>\${timeAgo}</span>
            </div>
          </div>
        \`;
      }).join('');
    }

    async function refreshActiveTrace(traceId) {
      try {
        const res = await fetch(\`/v1/traces/\${traceId}\`);
        if (!res.ok) return;
        activeTrace = await res.json();
        renderWaterfall(activeTrace);
      } catch (e) {
        console.error('Failed to refresh active trace:', e);
      }
    }

    async function selectTrace(traceId) {
      try {
        const res = await fetch(\`/v1/traces/\${traceId}\`);
        if (!res.ok) return;
        activeTrace = await res.json();
        renderTraceList();
        renderWaterfall(activeTrace);
      } catch (e) {
        console.error('Failed to load trace detail:', e);
      }
    }

    function formatRuntimeBadge(runtime) {
      if (!runtime) return '';
      const lower = String(runtime).toLowerCase();
      if (lower.includes('python')) return 'py';
      if (lower.includes('java')) return 'jvm';
      if (lower.includes('node')) return 'node';
      if (lower.includes('browser')) return 'web';
      return lower.slice(0, 6);
    }

    const COPY_ICON_SVG = \`<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>\`;
    const CHECK_ICON_SVG = \`<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>\`;
    const TERMINAL_ICON_SVG = \`<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="4 17 10 11 4 5"></polyline><line x1="12" y1="19" x2="20" y2="19"></line></svg>\`;

    function registerCopyValue(key, text) {
      copyStore.set(key, text);
      return key;
    }

    function showToast(message) {
      const toast = document.getElementById('dashboard-toast');
      if (!toast) return;
      toast.textContent = message;
      toast.classList.add('show');
      if (toastTimeout) clearTimeout(toastTimeout);
      toastTimeout = setTimeout(() => toast.classList.remove('show'), 1800);
    }

    async function writeClipboardText(text) {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        try {
          await navigator.clipboard.writeText(text);
          return true;
        } catch {
          // fallback below
        }
      }
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        return true;
      } finally {
        document.body.removeChild(ta);
      }
    }

    async function copyStoredText(key, btnEl, label) {
      const value = copyStore.get(key);
      if (value === undefined) return;
      await writeClipboardText(value);
      showToast((label || 'Copied') + ' to clipboard');
      if (btnEl) {
        const origHtml = btnEl.innerHTML;
        btnEl.classList.add('copied');
        btnEl.innerHTML = CHECK_ICON_SVG + '<span>Copied</span>';
        setTimeout(() => {
          btnEl.classList.remove('copied');
          btnEl.innerHTML = origHtml;
        }, 1500);
      }
    }

    function shellEscape(str) {
      return "'" + String(str).replace(/'/g, "'\\\\''") + "'";
    }

    function resolveAbsoluteHttpUrl(span, pairedSpan) {
      const rawUrl = span?.http?.url || pairedSpan?.http?.url || span?.http?.route || '/';
      if (/^https?:\\/\\//i.test(rawUrl)) return rawUrl;
      if (pairedSpan?.http?.url && /^https?:\\/\\//i.test(pairedSpan.http.url)) {
        return pairedSpan.http.url;
      }
      const headers = span?.http?.request_headers || pairedSpan?.http?.request_headers || {};
      const host = headers.host || headers.Host || headers['x-forwarded-host'];
      if (host) {
        const proto = headers['x-forwarded-proto'] || 'http';
        const suffix = rawUrl.startsWith('/') ? rawUrl : '/' + rawUrl;
        return \`\${proto}://\${host}\${suffix}\`;
      }
      return rawUrl;
    }

    function buildCurlCommand(span, pairedSpan) {
      if (!span?.http) return '';
      const method = (span.http.method || 'GET').toUpperCase();
      const url = resolveAbsoluteHttpUrl(span, pairedSpan);
      const reqHeaders = span.http.request_headers || pairedSpan?.http?.request_headers || {};
      const reqBody =
        span.http.request_body !== undefined && span.http.request_body !== null && span.http.request_body !== ''
          ? span.http.request_body
          : pairedSpan?.http?.request_body;

      const skipHeaders = new Set([
        'host',
        'content-length',
        'connection',
        'accept-encoding',
        'sec-fetch-mode',
        'sec-fetch-site',
        'sec-fetch-dest'
      ]);

      const parts = [\`curl -X \${method} \${shellEscape(url)}\`];
      let hasContentType = false;

      Object.entries(reqHeaders).forEach(([k, v]) => {
        if (v === undefined || v === null || String(v) === '') return;
        const lower = k.toLowerCase();
        if (lower.startsWith(':') || skipHeaders.has(lower)) return;
        if (lower === 'content-type') hasContentType = true;
        const valStr = Array.isArray(v) ? v.join(', ') : String(v);
        parts.push(\`-H \${shellEscape(k + ': ' + valStr)}\`);
      });

      if (reqBody !== undefined && reqBody !== null && reqBody !== '') {
        if (typeof reqBody === 'object' && !hasContentType) {
          parts.push(\`-H 'Content-Type: application/json'\`);
        }
        const bodyStr = typeof reqBody === 'string' ? reqBody : JSON.stringify(reqBody);
        parts.push(\`-d \${shellEscape(bodyStr)}\`);
      }

      return parts.join(' \\\\\\n  ');
    }

    function summarizePayload(val, maxLen = 110) {
      if (val === undefined || val === null || val === '') return '';
      let str = '';
      if (typeof val === 'string') {
        str = val.replace(/\\s+/g, ' ').trim();
      } else {
        try {
          str = JSON.stringify(val);
        } catch {
          str = String(val);
        }
      }
      if (str.length > maxLen) return str.slice(0, maxLen - 1) + '…';
      return str;
    }

    function extractTargetHost(urlStr) {
      if (!urlStr) return 'external';
      try {
        if (/^https?:\\/\\//i.test(urlStr)) {
          return new URL(urlStr).host;
        }
      } catch {
        // ignore
      }
      return 'external';
    }

    function findPairedSpan(span) {
      if (!activeTrace || !span) return null;
      if (span.span_kind === 'CLIENT') {
        const serverKids = activeTrace.spans.filter(
          (s) => s.parent_span_id === span.span_id && s.span_kind === 'SERVER'
        );
        return serverKids.length === 1 ? serverKids[0] : null;
      }
      if (span.span_kind === 'SERVER' && span.parent_span_id) {
        const parent = activeTrace.spans.find((s) => s.span_id === span.parent_span_id);
        return parent && parent.span_kind === 'CLIENT' ? parent : null;
      }
      return null;
    }

    function buildSpanTree(spans) {
      const spanMap = new Map();
      spans.forEach((s) => spanMap.set(s.span_id, { ...s, children: [] }));
      const roots = [];
      spanMap.forEach((s) => {
        if (s.parent_span_id && spanMap.has(s.parent_span_id)) {
          spanMap.get(s.parent_span_id).children.push(s);
        } else {
          roots.push(s);
        }
      });
      const sortNodes = (list) => {
        list.sort((a, b) => a.start_time_unix_ms - b.start_time_unix_ms);
        list.forEach((n) => sortNodes(n.children));
      };
      sortNodes(roots);
      return { spanMap, roots };
    }

    function buildCallFlowTree(roots, spanMap) {
      function convertNode(node, parentService) {
        // Merge a CLIENT span with its single SERVER child into one clear caller -> callee hop
        const serverChildren = (node.children || []).filter((c) => c.span_kind === 'SERVER');
        if (node.span_kind === 'CLIENT' && node.http && serverChildren.length === 1) {
          const srv = serverChildren[0];
          const extraClientChildren = (node.children || []).filter((c) => c.span_id !== srv.span_id);
          const mergedChildren = [...(srv.children || []), ...extraClientChildren].sort(
            (a, b) => a.start_time_unix_ms - b.start_time_unix_ms
          );
          const isAsyncDetached = Boolean(
            node.parent_span_id &&
              spanMap.get(node.parent_span_id) &&
              node.end_time_unix_ms > spanMap.get(node.parent_span_id).end_time_unix_ms + 15
          );
          return {
            kind: 'http-hop',
            callerService: node.service_name,
            targetService: srv.service_name,
            primarySpan: srv,
            clientSpan: node,
            serverSpan: srv,
            isAsyncDetached,
            children: mergedChildren.map((ch) => convertNode(ch, srv.service_name))
          };
        }

        const isAsyncDetached = Boolean(
          node.parent_span_id &&
            spanMap.get(node.parent_span_id) &&
            node.end_time_unix_ms > spanMap.get(node.parent_span_id).end_time_unix_ms + 15
        );

        if (node.db) {
          return {
            kind: 'db',
            callerService: node.service_name,
            targetService: node.db.system.toUpperCase(),
            primarySpan: node,
            clientSpan: null,
            serverSpan: null,
            isAsyncDetached,
            children: (node.children || []).map((ch) => convertNode(ch, node.service_name))
          };
        }

        if (node.span_kind === 'CLIENT' && node.http) {
          return {
            kind: 'http-client',
            callerService: node.service_name,
            targetService: extractTargetHost(node.http.url),
            primarySpan: node,
            clientSpan: node,
            serverSpan: null,
            isAsyncDetached,
            children: (node.children || []).map((ch) => convertNode(ch, node.service_name))
          };
        }

        if (node.span_kind === 'SERVER' && node.http) {
          return {
            kind: 'http-server',
            callerService: parentService || 'Client',
            targetService: node.service_name,
            primarySpan: node,
            clientSpan: null,
            serverSpan: node,
            isAsyncDetached,
            children: (node.children || []).map((ch) => convertNode(ch, node.service_name))
          };
        }

        return {
          kind: 'internal',
          callerService: node.service_name,
          targetService: null,
          primarySpan: node,
          clientSpan: null,
          serverSpan: null,
          isAsyncDetached,
          children: (node.children || []).map((ch) => convertNode(ch, node.service_name))
        };
      }

      return roots.map((r) => convertNode(r, null));
    }

    function buildWorkflowGraphModel(trace, spanMap, roots) {
      const nodesMap = new Map();
      const edgesMap = new Map();

      function ensureNode(id, opts) {
        if (!nodesMap.has(id)) {
          nodesMap.set(id, {
            id,
            label: opts.label,
            isDb: Boolean(opts.isDb),
            dbSystem: opts.dbSystem || null,
            runtime: opts.runtime || '',
            color: opts.color,
            spanIds: [],
            durations: [],
            hasError: false,
            firstSeen: opts.firstSeen ?? Infinity
          });
        }
        const entry = nodesMap.get(id);
        if (opts.spanId) entry.spanIds.push(opts.spanId);
        if (typeof opts.durationMs === 'number') entry.durations.push(opts.durationMs);
        if (opts.hasError) entry.hasError = true;
        if (opts.runtime && !entry.runtime) entry.runtime = opts.runtime;
        if (typeof opts.firstSeen === 'number' && opts.firstSeen < entry.firstSeen) {
          entry.firstSeen = opts.firstSeen;
        }
        return entry;
      }

      function addEdge(fromId, toId, info) {
        if (!fromId || !toId || fromId === toId) return;
        const key = \`\${fromId}-->\${toId}\`;
        if (!edgesMap.has(key)) {
          edgesMap.set(key, {
            key,
            from: fromId,
            to: toId,
            calls: [],
            hasError: false,
            isAsync: false
          });
        }
        const edge = edgesMap.get(key);
        edge.calls.push(info);
        if (info.hasError) edge.hasError = true;
        if (info.isAsync) edge.isAsync = true;
      }

      // Build nodes & edges from the logical call tree so hops stay clean & accurate
      const flowRoots = buildCallFlowTree(roots, spanMap);
      function walkFlow(step, currentOwnerNodeId) {
        const s = step.primarySpan;
        const isErr = Boolean(s.error || (s.http?.status_code >= 400));

        if (step.kind === 'http-hop') {
          const fromId = \`svc:\${step.callerService}\`;
          const toId = \`svc:\${step.targetService}\`;
          ensureNode(fromId, {
            label: step.callerService,
            runtime: step.clientSpan?.runtime,
            color: getServiceColor(step.callerService),
            spanId: step.clientSpan?.span_id,
            firstSeen: step.clientSpan?.start_time_unix_ms
          });
          ensureNode(toId, {
            label: step.targetService,
            runtime: step.serverSpan?.runtime,
            color: getServiceColor(step.targetService),
            spanId: step.serverSpan?.span_id,
            durationMs: step.serverSpan?.duration_ms,
            hasError: isErr,
            firstSeen: step.serverSpan?.start_time_unix_ms
          });
          const status = step.serverSpan?.http?.status_code ?? step.clientSpan?.http?.status_code;
          const method = step.serverSpan?.http?.method || step.clientSpan?.http?.method || 'HTTP';
          const route = step.serverSpan?.http?.route || step.serverSpan?.http?.url || step.clientSpan?.name || '';
          addEdge(fromId, toId, {
            spanId: s.span_id,
            label: \`\${method} \${route}\`.trim(),
            status,
            durationMs: step.clientSpan?.duration_ms ?? s.duration_ms,
            hasError: isErr,
            isAsync: step.isAsyncDetached
          });
          step.children.forEach((ch) => walkFlow(ch, toId));
          return;
        }

        if (step.kind === 'db') {
          const fromId = \`svc:\${s.service_name}\`;
          const dbSys = s.db.system;
          const toId = \`db:\${dbSys}\`;
          const dbColor = getDbColor(dbSys);
          ensureNode(fromId, {
            label: s.service_name,
            runtime: s.runtime,
            color: getServiceColor(s.service_name),
            firstSeen: s.start_time_unix_ms
          });
          ensureNode(toId, {
            label: dbSys.toUpperCase(),
            isDb: true,
            dbSystem: dbSys,
            color: dbColor,
            spanId: s.span_id,
            durationMs: s.duration_ms,
            hasError: isErr,
            firstSeen: s.start_time_unix_ms
          });
          const op = (s.db.operation || 'QUERY') + (s.db.collection_or_table ? ' ' + s.db.collection_or_table : '');
          addEdge(fromId, toId, {
            spanId: s.span_id,
            label: op,
            status: s.db.cache_hit === true ? 'HIT' : s.db.cache_hit === false ? 'MISS' : null,
            durationMs: s.duration_ms,
            hasError: isErr,
            isAsync: false
          });
          step.children.forEach((ch) => walkFlow(ch, fromId));
          return;
        }

        if (step.kind === 'http-client') {
          const fromId = \`svc:\${s.service_name}\`;
          const toId = \`ext:\${step.targetService}\`;
          ensureNode(fromId, {
            label: s.service_name,
            runtime: s.runtime,
            color: getServiceColor(s.service_name),
            spanId: s.span_id,
            firstSeen: s.start_time_unix_ms
          });
          ensureNode(toId, {
            label: step.targetService,
            color: '#64748b',
            spanId: s.span_id,
            durationMs: s.duration_ms,
            hasError: isErr,
            firstSeen: s.start_time_unix_ms
          });
          addEdge(fromId, toId, {
            spanId: s.span_id,
            label: s.name,
            status: s.http?.status_code,
            durationMs: s.duration_ms,
            hasError: isErr,
            isAsync: step.isAsyncDetached
          });
          step.children.forEach((ch) => walkFlow(ch, fromId));
          return;
        }

        const svcId = \`svc:\${s.service_name}\`;
        ensureNode(svcId, {
          label: s.service_name,
          runtime: s.runtime,
          color: getServiceColor(s.service_name),
          spanId: s.span_id,
          durationMs: s.duration_ms,
          hasError: isErr,
          firstSeen: s.start_time_unix_ms
        });
        if (currentOwnerNodeId && currentOwnerNodeId !== svcId) {
          addEdge(currentOwnerNodeId, svcId, {
            spanId: s.span_id,
            label: s.name,
            status: s.http?.status_code,
            durationMs: s.duration_ms,
            hasError: isErr,
            isAsync: step.isAsyncDetached
          });
        }
        step.children.forEach((ch) => walkFlow(ch, svcId));
      }

      flowRoots.forEach((r) => walkFlow(r, null));

      // Compute cycle-safe topological column layers
      const nodes = Array.from(nodesMap.values());
      const edges = Array.from(edgesMap.values());
      const outEdges = new Map();
      const inDegree = new Map();
      nodes.forEach((n) => {
        outEdges.set(n.id, []);
        inDegree.set(n.id, 0);
      });
      edges.forEach((e) => {
        outEdges.get(e.from)?.push(e.to);
        inDegree.set(e.to, (inDegree.get(e.to) || 0) + 1);
      });

      const layerMap = new Map();
      const sortedByTime = [...nodes].sort((a, b) => a.firstSeen - b.firstSeen);
      const startNodes = sortedByTime.filter((n) => (inDegree.get(n.id) || 0) === 0);
      if (startNodes.length === 0 && sortedByTime.length > 0) {
        startNodes.push(sortedByTime[0]);
      }

      const maxLayerCap = Math.max(1, nodes.length - 1);
      const queue = [];
      startNodes.forEach((n) => {
        layerMap.set(n.id, 0);
        queue.push({ id: n.id, path: new Set([n.id]) });
      });

      while (queue.length > 0) {
        const { id, path } = queue.shift();
        const currLayer = layerMap.get(id) || 0;
        for (const nextId of outEdges.get(id) || []) {
          if (path.has(nextId)) continue; // Break cycles safely (e.g., async callbacks)
          const nextLayer = Math.min(maxLayerCap, currLayer + 1);
          if ((layerMap.get(nextId) ?? -1) < nextLayer) {
            layerMap.set(nextId, nextLayer);
            const nextPath = new Set(path);
            nextPath.add(nextId);
            queue.push({ id: nextId, path: nextPath });
          }
        }
      }

      nodes.forEach((n) => {
        if (!layerMap.has(n.id)) layerMap.set(n.id, 0);
      });

      const columns = [];
      nodes.forEach((n) => {
        const colIdx = layerMap.get(n.id) || 0;
        if (!columns[colIdx]) columns[colIdx] = [];
        columns[colIdx].push(n);
      });
      columns.forEach((col) => col && col.sort((a, b) => a.firstSeen - b.firstSeen));

      return { columns: columns.filter(Boolean), edges, flowRoots };
    }

    function renderFlowStepHtml(step, rootStart) {
      const s = step.primarySpan;
      const offsetMs = Math.max(0, (step.clientSpan?.start_time_unix_ms ?? s.start_time_unix_ms) - rootStart);
      const isErr = Boolean(s.error || (s.http?.status_code >= 400) || (step.clientSpan?.http?.status_code >= 400));
      const callerColor = getServiceColor(step.callerService);
      const targetColor = step.kind === 'db' ? getDbColor(s.db.system) : getServiceColor(step.targetService || step.callerService);

      let routeBadgeHtml = '';
      if (step.kind === 'http-hop') {
        routeBadgeHtml = \`
          <span class="flow-svc-pill" style="background:\${callerColor}22;color:\${callerColor};border:1px solid \${callerColor}44;">\${escapeHtml(step.callerService)}</span>
          <span class="flow-arrow">&rarr;</span>
          <span class="flow-svc-pill" style="background:\${targetColor}22;color:\${targetColor};border:1px solid \${targetColor}44;">\${escapeHtml(step.targetService)}</span>
          <span class="flow-endpoint">\${escapeHtml(s.http?.method || 'HTTP')} \${escapeHtml(s.http?.route || s.http?.url || s.name)}</span>
        \`;
      } else if (step.kind === 'db') {
        routeBadgeHtml = \`
          <span class="flow-svc-pill" style="background:\${callerColor}22;color:\${callerColor};border:1px solid \${callerColor}44;">\${escapeHtml(step.callerService)}</span>
          <span class="flow-arrow">&rarr;</span>
          <span class="flow-svc-pill" style="background:\${targetColor}22;color:\${targetColor};border:1px solid \${targetColor}66;">\${escapeHtml(step.targetService)}</span>
          <span class="flow-endpoint">\${escapeHtml(s.db.operation || 'QUERY')} \${escapeHtml(s.db.collection_or_table || '')}</span>
        \`;
      } else if (step.kind === 'http-client' || step.kind === 'http-server') {
        routeBadgeHtml = \`
          <span class="flow-svc-pill" style="background:\${callerColor}22;color:\${callerColor};border:1px solid \${callerColor}44;">\${escapeHtml(step.callerService)}</span>
          <span class="flow-arrow">&rarr;</span>
          <span class="flow-svc-pill" style="background:\${targetColor}22;color:\${targetColor};border:1px solid \${targetColor}44;">\${escapeHtml(step.targetService)}</span>
          <span class="flow-endpoint">\${escapeHtml(s.http?.method || '')} \${escapeHtml(s.http?.route || s.http?.url || s.name)}</span>
        \`;
      } else {
        routeBadgeHtml = \`
          <span class="flow-svc-pill" style="background:\${callerColor}22;color:\${callerColor};border:1px solid \${callerColor}44;">\${escapeHtml(step.callerService)}</span>
          <span class="kind-badge">\${escapeHtml(s.span_kind || 'INTERNAL')}</span>
          <span class="flow-endpoint">\${escapeHtml(s.name)}</span>
        \`;
      }

      const status = s.http?.status_code ?? step.clientSpan?.http?.status_code;
      const statusPill = status
        ? \`<span class="badge \${status >= 500 || isErr ? 'badge-5xx' : status >= 400 ? 'badge-4xx' : 'badge-2xx'}">\${status}</span>\`
        : (isErr ? '<span class="badge badge-5xx">ERROR</span>' : '');

      const cachePill = s.db?.cache_hit !== undefined
        ? \`<span class="badge" style="background:\${s.db.cache_hit ? '#10b98122' : '#f9731622'};color:\${s.db.cache_hit ? '#34d399' : '#fb923c'};border:1px solid \${s.db.cache_hit ? '#10b98144' : '#f9731644'};">\${s.db.cache_hit ? 'CACHE HIT' : 'CACHE MISS'}</span>\`
        : '';

      const isSlowDb = Boolean(s.db && s.duration_ms > 100);
      const timingText = step.kind === 'http-hop' && step.clientSpan
        ? \`\${step.clientSpan.duration_ms}ms (srv \${s.duration_ms}ms)\`
        : \`\${s.duration_ms}ms\`;

      const hopBtns = step.kind === 'http-hop' && step.clientSpan && step.serverSpan
        ? \`
          <button type="button" class="flow-hop-btn" onclick="event.stopPropagation(); openSpanDrawer('\${step.serverSpan.span_id}')">Server</button>
          <button type="button" class="flow-hop-btn" onclick="event.stopPropagation(); openSpanDrawer('\${step.clientSpan.span_id}')">Client</button>
        \`
        : '';

      // Build inline Request / Response / DB preview
      let ioHtml = '';
      if (s.http || step.clientSpan?.http) {
        const reqBody = s.http?.request_body ?? step.clientSpan?.http?.request_body;
        const fullUrl = s.http?.url || step.clientSpan?.http?.url || '';
        const queryIdx = fullUrl.indexOf('?');
        const reqPreview = reqBody !== undefined && reqBody !== null && reqBody !== ''
          ? summarizePayload(reqBody)
          : (queryIdx >= 0 ? fullUrl.slice(queryIdx) : '');

        const resBody = s.http?.response_body ?? step.clientSpan?.http?.response_body;
        const resPreview = resBody !== undefined && resBody !== null && resBody !== ''
          ? summarizePayload(resBody)
          : (status ? \`HTTP \${status}\` : '');

        if (reqPreview || resPreview) {
          ioHtml = \`
            <div class="flow-io-grid">
              \${reqPreview ? \`<div class="flow-io-pill"><span class="flow-io-label">Req</span><span class="flow-io-value" title="\${escapeHtml(reqPreview)}">\${escapeHtml(reqPreview)}</span></div>\` : ''}
              \${resPreview ? \`<div class="flow-io-pill"><span class="flow-io-label">Res</span><span class="flow-io-value" title="\${escapeHtml(resPreview)}">\${escapeHtml(resPreview)}</span></div>\` : ''}
            </div>
          \`;
        }
      } else if (s.db) {
        const stmtPreview = summarizePayload(s.db.statement, 140);
        const dbResultParts = [];
        if (s.db.rows_affected !== undefined) dbResultParts.push(\`\${s.db.rows_affected} rows\`);
        if (s.db.cache_hit !== undefined) dbResultParts.push(s.db.cache_hit ? 'Cache HIT' : 'Cache MISS');
        if (s.db.name) dbResultParts.push(s.db.name);
        if (stmtPreview || dbResultParts.length > 0) {
          ioHtml = \`
            <div class="flow-io-grid">
              \${stmtPreview ? \`<div class="flow-io-pill"><span class="flow-io-label">Query</span><span class="flow-io-value" title="\${escapeHtml(s.db.statement)}">\${escapeHtml(stmtPreview)}</span></div>\` : ''}
              \${dbResultParts.length > 0 ? \`<div class="flow-io-pill"><span class="flow-io-label">Result</span><span class="flow-io-value">\${escapeHtml(dbResultParts.join(' · '))}</span></div>\` : ''}
            </div>
          \`;
        }
      }

      const errHtml = s.error
        ? \`<div class="flow-error-banner">\${escapeHtml(s.error.name)}: \${escapeHtml(s.error.message)}</div>\`
        : '';

      const childrenHtml = step.children && step.children.length > 0
        ? \`<div class="flow-step-children">\${step.children.map((ch) => renderFlowStepHtml(ch, rootStart)).join('')}</div>\`
        : '';

      const svcAttr = escapeHtml(step.targetService || step.callerService);
      const spanIdsAttr = [s.span_id, step.clientSpan?.span_id].filter(Boolean).join(',');

      return \`
        <div class="flow-step">
          <div class="flow-card \${isErr ? 'is-error' : ''}" data-svc="\${svcAttr}" data-span-ids="\${spanIdsAttr}" onclick="openSpanDrawer('\${s.span_id}')">
            <div class="flow-card-top">
              <div class="flow-route-row">
                \${routeBadgeHtml}
                \${statusPill}
                \${cachePill}
                \${step.isAsyncDetached ? '<span class="async-badge">ASYNC</span>' : ''}
                \${isSlowDb ? '<span class="badge badge-5xx">⚠️ Slow DB</span>' : ''}
              </div>
              <div class="flow-card-metrics">
                <span class="flow-offset">+\${offsetMs}ms</span>
                <span class="flow-duration">\${timingText}</span>
                \${hopBtns}
              </div>
            </div>
            \${ioHtml}
            \${errHtml}
          </div>
          \${childrenHtml}
        </div>
      \`;
    }

    function drawWorkflowArrows() {
      const stage = document.getElementById('wf-graph-stage');
      const svg = document.getElementById('wf-svg-layer');
      if (!stage || !svg) return;

      // Clear previous edge pills
      stage.querySelectorAll('.wf-edge-pill').forEach((el) => el.remove());

      const stageRect = stage.getBoundingClientRect();
      if (stageRect.width === 0 || stageRect.height === 0) return;

      svg.setAttribute('viewBox', \`0 0 \${stage.scrollWidth} \${stage.scrollHeight}\`);
      svg.setAttribute('width', String(stage.scrollWidth));
      svg.setAttribute('height', String(stage.scrollHeight));

      const nodeMap = new Map();
      stage.querySelectorAll('.wf-node').forEach((el) => {
        nodeMap.set(el.dataset.nodeId, el);
      });

      const defs = \`
        <defs>
          <marker id="wf-arrow-ok" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#60a5fa"></path>
          </marker>
          <marker id="wf-arrow-err" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#ef4444"></path>
          </marker>
          <marker id="wf-arrow-async" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#a78bfa"></path>
          </marker>
        </defs>
      \`;

      let pathsHtml = '';

      activeWorkflowEdges.forEach((edge, idx) => {
        const fromEl = nodeMap.get(edge.from);
        const toEl = nodeMap.get(edge.to);
        if (!fromEl || !toEl) return;

        const r1 = fromEl.getBoundingClientRect();
        const r2 = toEl.getBoundingClientRect();

        const x1Left = r1.left - stageRect.left;
        const x1Right = r1.right - stageRect.left;
        const y1Mid = r1.top - stageRect.top + r1.height / 2;

        const x2Left = r2.left - stageRect.left;
        const x2Right = r2.right - stageRect.left;
        const y2Mid = r2.top - stageRect.top + r2.height / 2;

        const strokeColor = edge.hasError ? '#ef4444' : edge.isAsync ? '#a78bfa' : '#60a5fa';
        const markerId = edge.hasError ? 'wf-arrow-err' : edge.isAsync ? 'wf-arrow-async' : 'wf-arrow-ok';
        const dashAttr = edge.isAsync ? 'stroke-dasharray="5 4"' : '';

        let pathD = '';
        let labelX = 0;
        let labelY = 0;

        if (x2Left >= x1Right - 10) {
          // Forward left-to-right edge
          const startX = x1Right;
          const startY = y1Mid;
          const endX = x2Left - 2;
          const endY = y2Mid;
          const dx = Math.max(40, (endX - startX) * 0.5);
          pathD = \`M \${startX} \${startY} C \${startX + dx} \${startY}, \${endX - dx} \${endY}, \${endX} \${endY}\`;
          labelX = (startX + endX) / 2;
          labelY = (startY + endY) / 2;
        } else {
          // Backward / callback edge: curve cleanly below both boxes
          const startX = (x1Left + x1Right) / 2;
          const startY = r1.bottom - stageRect.top;
          const endX = (x2Left + x2Right) / 2;
          const endY = r2.bottom - stageRect.top + 2;
          const dropY = Math.max(startY, endY) + 38 + (idx % 3) * 14;
          pathD = \`M \${startX} \${startY} C \${startX} \${dropY}, \${endX} \${dropY}, \${endX} \${endY}\`;
          labelX = (startX + endX) / 2;
          labelY = dropY - 10;
        }

        pathsHtml += \`<path d="\${pathD}" fill="none" stroke="\${strokeColor}" stroke-width="2" \${dashAttr} marker-end="url(#\${markerId})" opacity="0.88" />\`;

        const firstCall = edge.calls[0];
        const pillText = edge.calls.length > 1
          ? \`\${edge.calls.length} calls\` + (firstCall.status ? \` · \${firstCall.status}\` : '')
          : \`\${firstCall.label}\${firstCall.status ? ' · ' + firstCall.status : ''}\`;

        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'wf-edge-pill' + (edge.hasError ? ' is-error' : edge.isAsync ? ' is-async' : '');
        pill.style.left = labelX + 'px';
        pill.style.top = labelY + 'px';
        pill.textContent = pillText;
        pill.title = edge.calls.map((c) => \`\${c.label} (\${c.status || 'OK'}, \${c.durationMs}ms)\`).join('\\n');
        pill.onclick = (e) => {
          e.stopPropagation();
          if (firstCall?.spanId) openSpanDrawer(firstCall.spanId);
        };
        stage.appendChild(pill);
      });

      svg.innerHTML = defs + pathsHtml;
    }

    function highlightServiceInFlow(serviceLabel) {
      document.querySelectorAll('.wf-node, .flow-card').forEach((el) => el.classList.remove('highlighted'));
      const matches = Array.from(document.querySelectorAll(\`.flow-card[data-svc="\${CSS.escape(serviceLabel)}"]\`));
      matches.forEach((el) => el.classList.add('highlighted'));
      if (matches[0]) {
        matches[0].scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }

    function switchTraceView(view) {
      activeTraceView = view === 'waterfall' ? 'waterfall' : 'workflow';
      const wfEl = document.getElementById('workflow-view');
      const watEl = document.getElementById('waterfall-view');
      const tabWf = document.getElementById('tab-workflow');
      const tabWat = document.getElementById('tab-waterfall');
      if (wfEl && watEl) {
        wfEl.classList.toggle('view-hidden', activeTraceView !== 'workflow');
        watEl.classList.toggle('view-hidden', activeTraceView !== 'waterfall');
      }
      if (tabWf && tabWat) {
        tabWf.classList.toggle('active', activeTraceView === 'workflow');
        tabWat.classList.toggle('active', activeTraceView === 'waterfall');
      }
      if (activeTraceView === 'workflow') {
        requestAnimationFrame(drawWorkflowArrows);
      }
    }

    function renderWaterfall(trace) {
      const panel = document.getElementById('detail-panel');
      const rootStart = trace.start_time_unix_ms;
      const totalDuration = Math.max(1, trace.total_duration_ms);

      const { spanMap, roots } = buildSpanTree(trace.spans || []);

      // Flatten tree chronologically preserving depth
      const flattened = [];
      function traverse(node, depth = 0) {
        flattened.push({ ...node, depth });
        node.children.forEach((child) => traverse(child, depth + 1));
      }
      roots.forEach((r) => traverse(r, 0));

      const graphModel = buildWorkflowGraphModel(trace, spanMap, roots);
      activeWorkflowEdges = graphModel.edges;
      const serviceCallCount = graphModel.edges.reduce((acc, e) => acc + e.calls.length, 0);

      const statusBadge = trace.has_error ? '<span class="badge badge-5xx">FAILED</span>' : '<span class="badge badge-2xx">SUCCESS</span>';

      const graphColumnsHtml = graphModel.columns.map((col) => \`
        <div class="wf-column">
          \${col.map((node) => \`
            <div class="wf-node \${node.isDb ? 'is-db' : ''} \${node.hasError ? 'is-error' : ''}" data-node-id="\${escapeHtml(node.id)}" data-node-label="\${escapeHtml(node.label)}" style="border-top: 3px solid \${node.color};" onclick="highlightServiceInFlow(this.dataset.nodeLabel)">
              <div class="wf-node-head">
                <span class="wf-node-name" title="\${escapeHtml(node.label)}">\${node.isDb ? '🗄️ ' : ''}\${escapeHtml(node.label)}</span>
                \${node.runtime ? \`<span class="kind-badge">\${escapeHtml(formatRuntimeBadge(node.runtime))}</span>\` : ''}
              </div>
              <div class="wf-node-sub">
                <span>\${node.spanIds.length} \${node.spanIds.length === 1 ? 'span' : 'spans'}</span>
                <span>\${node.hasError ? '<span style="color:#f87171;">ERR</span>' : (node.durations.length ? Math.max(...node.durations) + 'ms' : 'entry')}</span>
              </div>
            </div>
          \`).join('')}
        </div>
      \`).join('');

      const flowStepsHtml = graphModel.flowRoots.map((step) => renderFlowStepHtml(step, rootStart)).join('');

      panel.innerHTML = \`
        <div class="detail-header">
          <div class="detail-header-top">
            <div>
              <h2 style="font-size: 20px; font-weight: 800; display: flex; align-items: center; gap: 10px;">
                \${escapeHtml(trace.root_span_name || 'Trace Waterfall')}
                \${statusBadge}
              </h2>
              <div class="trace-id-display" style="margin-top: 6px;">
                Trace ID: <code class="trace-id-code">\${trace.trace_id}</code>
                <button class="copy-btn" onclick="copyToClipboard('\${trace.trace_id}')">📋 Copy</button>
                <button class="copy-btn" onclick="refreshActiveTrace('\${trace.trace_id}')">🔄 Reload Spans</button>
              </div>
            </div>
          </div>
          <div class="detail-controls">
            <div class="detail-stats" style="margin-top: 0;">
              <div class="stat-card">
                <div class="stat-label">Total Latency</div>
                <div class="stat-value">\${trace.total_duration_ms}ms</div>
              </div>
              <div class="stat-card">
                <div class="stat-label">Total Spans</div>
                <div class="stat-value">\${trace.span_count}</div>
              </div>
              <div class="stat-card">
                <div class="stat-label">Services Traversed</div>
                <div class="stat-value">\${(trace.service_names || []).length}</div>
              </div>
              <div class="stat-card">
                <div class="stat-label">Service / DB Hops</div>
                <div class="stat-value">\${serviceCallCount}</div>
              </div>
            </div>
            <div class="view-tabs" role="tablist">
              <button id="tab-workflow" type="button" class="view-tab-btn \${activeTraceView === 'workflow' ? 'active' : ''}" onclick="switchTraceView('workflow')">
                🔀 Workflow &amp; Calls
              </button>
              <button id="tab-waterfall" type="button" class="view-tab-btn \${activeTraceView === 'waterfall' ? 'active' : ''}" onclick="switchTraceView('waterfall')">
                📊 Timeline Waterfall
              </button>
            </div>
          </div>
        </div>

        <div id="workflow-view" class="workflow-view \${activeTraceView === 'workflow' ? '' : 'view-hidden'}">
          <div class="wf-card">
            <div class="wf-card-header">
              <div class="wf-card-title">Service Call Workflow</div>
              <div class="wf-legend">
                <span class="wf-legend-item"><span class="wf-legend-line" style="background:#60a5fa;"></span>Sync Call</span>
                <span class="wf-legend-item"><span class="wf-legend-line" style="border-top:2px dashed #a78bfa;"></span>Async / Callback</span>
                <span class="wf-legend-item"><span class="wf-legend-line" style="background:#ef4444;"></span>Error</span>
              </div>
            </div>
            <div class="wf-graph-scroll">
              <div class="wf-graph-stage" id="wf-graph-stage">
                <svg class="wf-svg-layer" id="wf-svg-layer"></svg>
                <div class="wf-graph-columns">\${graphColumnsHtml}</div>
              </div>
            </div>
          </div>

          <div class="wf-card">
            <div class="wf-card-header">
              <div class="wf-card-title">Execution Flow &amp; Responses</div>
              <span style="font-size:11px;color:var(--text-dim);">Click any call to inspect headers, payloads &amp; cURL</span>
            </div>
            <div class="call-flow-list">\${flowStepsHtml}</div>
          </div>
        </div>

        <div id="waterfall-view" class="waterfall-container \${activeTraceView === 'waterfall' ? '' : 'view-hidden'}">
          <div class="timeline-axis">
            <span>0ms</span>
            <span>\${Math.round(totalDuration * 0.25)}ms</span>
            <span>\${Math.round(totalDuration * 0.50)}ms</span>
            <span>\${Math.round(totalDuration * 0.75)}ms</span>
            <span>\${totalDuration}ms</span>
          </div>

          \${flattened.map((span) => {
            const offsetMs = Math.max(0, span.start_time_unix_ms - rootStart);
            const leftPercent = Math.min(96, (offsetMs / totalDuration) * 100);
            const rawWidth = Math.max(2, (Math.max(1, span.duration_ms) / totalDuration) * 100);
            const widthPercent = Math.min(100 - leftPercent, rawWidth);
            const color = getServiceColor(span.service_name);
            const isError = span.error || (span.http?.status_code >= 400);
            const isDb = Boolean(span.db);
            const dbColor = isDb ? getDbColor(span.db.system) : null;
            const barColor = isError ? '#ef4444' : (isDb ? dbColor : color);
            const isSlowDb = isDb && span.duration_ms > 100;
            const parentSpan = span.parent_span_id ? spanMap.get(span.parent_span_id) : null;
            const isAsyncDetached = Boolean(parentSpan && span.end_time_unix_ms > parentSpan.end_time_unix_ms + 15);
            const status = span.http?.status_code;

            return \`
              <div class="waterfall-row" onclick="openSpanDrawer('\${span.span_id}')">
                <div class="span-label-col" style="padding-left: \${Math.min(72, span.depth * 12)}px;">
                  <span class="tree-branch">\${span.depth > 0 ? '└' : '•'}</span>
                  <span class="badge" style="background: \${color}22; color: \${color}; border: 1px solid \${color}44; flex-shrink: 0;">
                    \${escapeHtml(span.service_name)}
                  </span>
                  <span class="kind-badge">\${escapeHtml(span.span_kind || 'INT')}</span>
                  \${status ? \`<span class="badge \${status >= 400 ? 'badge-5xx' : 'badge-2xx'}" style="flex-shrink:0;">\${status}</span>\` : ''}
                  \${isAsyncDetached ? '<span class="async-badge">ASYNC</span>' : ''}
                  \${isDb ? \`
                    <span class="badge" style="background: \${dbColor}22; color: \${dbColor}; border: 1px solid \${dbColor}66; flex-shrink: 0;">
                      \${escapeHtml(span.db.system)}
                    </span>
                  \` : ''}
                  \${isSlowDb ? \`
                    <span class="badge" style="background: #ef444422; color: #f87171; border: 1px solid #ef444466; flex-shrink: 0;">
                      ⚠️ Slow DB
                    </span>
                  \` : ''}
                  <span class="span-name" title="\${escapeHtml(span.name)}">\${escapeHtml(span.name)}</span>
                </div>
                <div class="span-timeline-col">
                  <div class="timeline-bar-wrapper" style="left: \${leftPercent}%; width: \${widthPercent}%; background: \${barColor};">
                    <span class="bar-duration-label">\${span.duration_ms}ms</span>
                  </div>
                </div>
              </div>
            \`;
          }).join('')}
        </div>
      \`;

      if (workflowResizeObserver) {
        workflowResizeObserver.disconnect();
      }
      const stageEl = document.getElementById('wf-graph-stage');
      if (stageEl && typeof ResizeObserver !== 'undefined') {
        workflowResizeObserver = new ResizeObserver(() => drawWorkflowArrows());
        workflowResizeObserver.observe(stageEl);
      }
      if (activeTraceView === 'workflow') {
        requestAnimationFrame(drawWorkflowArrows);
      }
    }

    function renderCopySection(title, key, rawText, extraTitleStyle = '') {
      registerCopyValue(key, rawText);
      return \`
        <div class="drawer-section">
          <div class="drawer-section-title" \${extraTitleStyle ? \`style="\${extraTitleStyle}"\` : ''}>
            <span>\${title}</span>
            <button type="button" class="copy-icon-btn" onclick="copyStoredText('\${key}', this, '\${escapeHtml(title)}')" title="Copy \${escapeHtml(title)}" aria-label="Copy \${escapeHtml(title)}">
              \${COPY_ICON_SVG}
              <span>Copy</span>
            </button>
          </div>
          <pre class="json-code">\${escapeHtml(rawText)}</pre>
        </div>
      \`;
    }

    function openSpanDrawer(spanId) {
      if (!activeTrace) return;
      const span = activeTrace.spans.find(s => s.span_id === spanId);
      if (!span) return;

      copyStore.clear();
      const pairedSpan = findPairedSpan(span);
      const color = getServiceColor(span.service_name);

      document.getElementById('drawer-span-name').innerText = span.name;
      document.getElementById('drawer-span-meta').innerHTML = \`
        <span class="badge" style="background:\${color}22;color:\${color};border:1px solid \${color}44;">\${escapeHtml(span.service_name)}</span>
        <span class="kind-badge">\${escapeHtml(span.span_kind)}</span>
        <span style="font-family:'JetBrains Mono',monospace;color:#60a5fa;font-weight:700;">\${span.duration_ms}ms</span>
      \`;

      // Top-right drawer header actions: paired span switchers + Copy cURL + Close
      let headerActionsHtml = '';
      if (pairedSpan) {
        const pairedLabel = pairedSpan.span_kind === 'SERVER' ? 'View Server Span' : 'View Client Span';
        headerActionsHtml += \`
          <button type="button" class="btn btn-sm" onclick="openSpanDrawer('\${pairedSpan.span_id}')">
            \${pairedLabel} (\${pairedSpan.duration_ms}ms)
          </button>
        \`;
      }
      if (span.http || pairedSpan?.http) {
        const curlText = buildCurlCommand(span.http ? span : pairedSpan, span.http ? pairedSpan : span);
        registerCopyValue('curl', curlText);
        headerActionsHtml += \`
          <button type="button" id="drawer-copy-curl-btn" class="btn btn-sm btn-primary" onclick="copyStoredText('curl', this, 'cURL command')" title="Copy request as cURL">
            \${TERMINAL_ICON_SVG}
            <span>Copy cURL</span>
          </button>
        \`;
      }
      headerActionsHtml += \`<button class="drawer-close" onclick="closeDrawer()" aria-label="Close">&times;</button>\`;
      document.getElementById('drawer-header-actions').innerHTML = headerActionsHtml;

      let contentHtml = \`
        <div class="drawer-section">
          <div class="drawer-section-title">Overview</div>
          <div class="info-grid">
            <div class="info-label">Service:</div>
            <div class="info-value"><span class="badge" style="background: \${color}22; color: \${color};">\${escapeHtml(span.service_name)}</span></div>
            <div class="info-label">Kind:</div>
            <div class="info-value"><code>\${span.span_kind}</code></div>
            <div class="info-label">Duration:</div>
            <div class="info-value" style="font-weight: 700; color: #60a5fa;">\${span.duration_ms}ms</div>
            <div class="info-label">Span ID:</div>
            <div class="info-value"><code>\${span.span_id}</code></div>
            <div class="info-label">Parent Span ID:</div>
            <div class="info-value"><code>\${span.parent_span_id || 'null (Root)'}</code></div>
            <div class="info-label">Runtime:</div>
            <div class="info-value">\${escapeHtml(span.runtime || 'unknown')}</div>
          </div>
        </div>
      \`;

      if (span.error) {
        contentHtml += \`
          <div class="drawer-section">
            <div class="drawer-section-title" style="color: #f87171;">Error Details</div>
            <div class="error-box">
              <strong>\${escapeHtml(span.error.name)}:</strong> \${escapeHtml(span.error.message)}
              \${span.error.stack ? \`<pre style="margin-top: 8px; font-size: 11px;">\${escapeHtml(span.error.stack)}</pre>\` : ''}
            </div>
          </div>
        \`;
      }

      if (span.http) {
        const resolvedUrl = resolveAbsoluteHttpUrl(span, pairedSpan);
        contentHtml += \`
          <div class="drawer-section">
            <div class="drawer-section-title">HTTP Attributes</div>
            <div class="info-grid">
              <div class="info-label">Method &amp; Route:</div>
              <div class="info-value"><code>\${escapeHtml(span.http.method)} \${escapeHtml(span.http.route || span.http.url)}</code></div>
              <div class="info-label">Status Code:</div>
              <div class="info-value"><span class="badge \${span.http.status_code >= 400 ? 'badge-5xx' : 'badge-2xx'}">\${span.http.status_code || 'N/A'}</span></div>
              <div class="info-label">Full URL:</div>
              <div class="info-value"><code>\${escapeHtml(resolvedUrl)}</code></div>
            </div>
          </div>
        \`;

        if (span.http.request_headers && Object.keys(span.http.request_headers).length > 0) {
          contentHtml += renderCopySection(
            'Request Headers',
            'req-headers',
            JSON.stringify(span.http.request_headers, null, 2)
          );
        }

        if (span.http.request_body !== undefined && span.http.request_body !== null && span.http.request_body !== '') {
          const reqBodyStr = typeof span.http.request_body === 'string'
            ? span.http.request_body
            : JSON.stringify(span.http.request_body, null, 2);
          contentHtml += renderCopySection('Request Payload', 'req-payload', reqBodyStr);
        }

        if (span.http.response_headers && Object.keys(span.http.response_headers).length > 0) {
          contentHtml += renderCopySection(
            'Response Headers',
            'res-headers',
            JSON.stringify(span.http.response_headers, null, 2)
          );
        }

        if (span.http.response_body !== undefined && span.http.response_body !== null && span.http.response_body !== '') {
          const resBodyStr = typeof span.http.response_body === 'string'
            ? span.http.response_body
            : JSON.stringify(span.http.response_body, null, 2);
          contentHtml += renderCopySection('Response Payload', 'res-payload', resBodyStr);
        }
      }

      if (span.metadata && Object.keys(span.metadata).length > 0) {
        contentHtml += renderCopySection(
          'Span Metadata',
          'span-metadata',
          JSON.stringify(span.metadata, null, 2)
        );
      }

      if (span.db) {
        const dbColor = getDbColor(span.db.system);
        let statementSection = '';
        if (span.db.statement) {
          registerCopyValue('db-statement', span.db.statement);
          statementSection = \`
            <div style="margin-top: 14px;">
              <div class="drawer-section-title" style="margin-bottom: 6px;">
                <span style="font-size: 11px; color: #94a3b8;">Sanitized Statement</span>
                <button type="button" class="copy-icon-btn" onclick="copyStoredText('db-statement', this, 'Statement')" title="Copy Statement" aria-label="Copy Statement">
                  \${COPY_ICON_SVG}
                  <span>Copy</span>
                </button>
              </div>
              <pre class="json-code" style="color: #93c5fd; white-space: pre-wrap; word-break: break-all;">\${escapeHtml(span.db.statement)}</pre>
            </div>
          \`;
        }

        contentHtml += \`
          <div class="drawer-section">
            <div class="drawer-section-title" style="color: \${dbColor};">Database &amp; Cache Attributes</div>
            <div class="info-grid">
              <div class="info-label">System:</div>
              <div class="info-value"><span class="badge" style="background: \${dbColor}22; color: \${dbColor}; font-weight: 700; border: 1px solid \${dbColor}55;">\${escapeHtml(span.db.system.toUpperCase())}</span></div>
              <div class="info-label">Operation:</div>
              <div class="info-value"><code>\${escapeHtml(span.db.operation || 'N/A')}</code></div>
              <div class="info-label">Target:</div>
              <div class="info-value"><code>\${escapeHtml(span.db.collection_or_table || 'N/A')}</code></div>
              \${span.db.name ? \`<div class="info-label">Database Name:</div><div class="info-value"><code>\${escapeHtml(span.db.name)}</code></div>\` : ''}
              \${span.db.rows_affected !== undefined ? \`<div class="info-label">Rows Affected:</div><div class="info-value"><strong>\${span.db.rows_affected}</strong></div>\` : ''}
              \${span.db.cache_hit !== undefined ? \`
                <div class="info-label">Cache Status:</div>
                <div class="info-value">
                  <span class="badge" style="background: \${span.db.cache_hit ? '#10b98122' : '#f9731622'}; color: \${span.db.cache_hit ? '#10b981' : '#f97316'}; border: 1px solid \${span.db.cache_hit ? '#10b98144' : '#f9731644'};">
                    \${span.db.cache_hit ? 'HIT' : 'MISS'}
                  </span>
                </div>\` : ''}
            </div>
            \${statementSection}
          </div>
        \`;
      }

      document.getElementById('drawer-content').innerHTML = contentHtml;
      document.getElementById('drawer-overlay').style.display = 'block';
      document.getElementById('span-drawer').classList.add('open');
    }

    function closeDrawer() {
      document.getElementById('drawer-overlay').style.display = 'none';
      document.getElementById('span-drawer').classList.remove('open');
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeDrawer();
    });

    function toggleAutoRefresh(enabled) {
      if (autoRefreshTimer) clearInterval(autoRefreshTimer);
      if (enabled) {
        autoRefreshTimer = setInterval(() => {
          loadTraces();
          checkHealth();
        }, 3000);
      }
    }

    function handleSearch() { renderTraceList(); }
    function handleFilterChange() { loadTraces(); }

    function formatTimeAgo(timestamp) {
      const seconds = Math.floor((Date.now() - timestamp) / 1000);
      if (seconds < 5) return 'just now';
      if (seconds < 60) return \`\${seconds}s ago\`;
      const minutes = Math.floor(seconds / 60);
      if (minutes < 60) return \`\${minutes}m ago\`;
      const hours = Math.floor(minutes / 60);
      return \`\${hours}h ago\`;
    }

    function copyToClipboard(text) {
      writeClipboardText(text);
      showToast('Copied to clipboard: ' + text);
    }

    function escapeHtml(str) {
      if (!str) return '';
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
    }

    // Initial load (supports ?trace_id=... deep-linking)
    checkHealth();
    loadTraces().then(() => {
      const urlParams = new URLSearchParams(window.location.search);
      const initialTraceId = urlParams.get('trace_id');
      if (initialTraceId) {
        selectTrace(initialTraceId);
      }
    });
    toggleAutoRefresh(true);
  </script>
</body>
</html>
`;
