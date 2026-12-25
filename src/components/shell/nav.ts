import { Bell, ChartSpline, Globe, History, LayoutGrid, ListTree, Plug, Radio, Settings, Timer, type LucideIcon } from 'lucide-react';

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
}

export const NAV: { group: string; items: NavItem[] }[] = [
  {
    group: 'Workspace',
    items: [
      { href: '/', label: 'Overview', icon: LayoutGrid },
      { href: '/domains', label: 'Domains', icon: Globe },
      { href: '/records', label: 'DNS records', icon: ListTree },
      { href: '/jobs', label: 'DDNS jobs', icon: Timer },
      { href: '/agents', label: 'Remote agents', icon: Radio },
    ],
  },
  {
    group: 'Monitoring',
    items: [
      { href: '/analytics', label: 'Analytics', icon: ChartSpline },
      { href: '/activity', label: 'Activity & logs', icon: History },
      { href: '/notifications', label: 'Notifications', icon: Bell },
    ],
  },
  {
    group: 'Configuration',
    items: [
      { href: '/integrations', label: 'Integrations', icon: Plug },
      { href: '/settings', label: 'Settings', icon: Settings },
    ],
  },
];

export const ALL_PAGES = NAV.flatMap((g) => g.items);
export const isActive = (href: string, pathname: string) => (href === '/' ? pathname === '/' : pathname.startsWith(href));
export const pageLabel = (pathname: string) =>
  pathname.startsWith('/onboarding') ? 'Setup' : ALL_PAGES.find((i) => isActive(i.href, pathname))?.label ?? 'Page not found';
