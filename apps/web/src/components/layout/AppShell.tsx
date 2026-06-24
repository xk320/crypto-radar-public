'use client';

import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

const navItems = [
  { label: '雷达首页', href: '/radar' },
  { label: '项目监控', href: '/projects' },
  { label: '候选核验', href: '/candidates' },
  { label: '机会分析', href: '/opportunities' },
  { label: '趋势洞察', href: '/insights' },
  { label: 'ROI 复盘', href: '/roi' },
  { label: '数据源管理', href: '/analyze' },
];

const sources = ['X / Twitter', 'Farcaster', 'Mirror', 'DefiLlama', 'GitHub', '官网'];

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? '/radar';

  return (
    <div className="app-shell">
      <div className="market-strip" aria-label="平台规则">
        <span>已验证优先</span>
        <span>候选只作线索</span>
        <span>证据可回读</span>
        <span>未核验不评分</span>
        <span>仅供研究</span>
      </div>
      <aside className="app-sidebar">
        <a className="brand-block" href="/radar" aria-label="CryptoRadar 首页">
          <span className="brand-mark" aria-hidden="true">◎</span>
          <span>
            <strong>加密雷达</strong>
            <small>CryptoRadar</small>
          </span>
        </a>

        <nav aria-label="主导航" className="main-nav">
          {navItems.map((item) => (
            <a className={isActivePath(pathname, item.href) ? 'active' : undefined} href={item.href} key={`${item.label}-${item.href}`}>
              <span aria-hidden="true">◇</span>
              {item.label}
            </a>
          ))}
        </nav>

        <section className="sidebar-section" aria-label="数据源">
          <h2>数据源</h2>
          {sources.map((source) => (
            <a href="/analyze" key={source}>
              <span aria-hidden="true">•</span>
              {source}
            </a>
          ))}
        </section>

        <div className="sidebar-footer">
          <a href="/radar#settings">设置</a>
          <a href="/radar#help">帮助文档</a>
          <small>仅供研究，不构成投资建议</small>
        </div>
      </aside>

      <div className="app-frame">
        <header className="topbar">
          <label className="global-search" aria-label="情报搜索">
            <span className="search-icon" aria-hidden="true">⌕</span>
            <span className="search-copy">
              <strong>情报搜索</strong>
              <input aria-label="搜索项目、URL 或来源正文" type="search" placeholder="输入项目、URL、X 账号或来源正文" />
            </span>
            <span className="search-scope">项目 / URL / 来源</span>
            <kbd>⌘K</kbd>
          </label>
          <div className="topbar-actions" aria-label="全局操作">
            <span className="update-time">更新时间：等待自动化核实</span>
          </div>
        </header>

        <main className="app-main">{children}</main>

        <footer className="disclaimer">仅供研究，不构成投资建议。项目状态以已验证证据为准。</footer>
      </div>
    </div>
  );
}

function isActivePath(pathname: string, href: string) {
  const target = href.split('#')[0];
  if (target === '/radar') {
    return pathname === '/' || pathname === '/radar';
  }
  return pathname === target || pathname.startsWith(`${target}/`);
}
