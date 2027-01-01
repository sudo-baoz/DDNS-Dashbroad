import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import { GeistSans } from 'geist/font/sans';
import { GeistMono } from 'geist/font/mono';
import './globals.css';
import { Providers } from '@/components/Providers';

export const metadata: Metadata = {
  title: { default: 'PulseDNS', template: '%s — PulseDNS' },
  description: 'Self-hosted Dynamic DNS control center for homelabs, servers and remote sites.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover', // the bottom navigation uses the safe-area insets
};

// Runs before the first paint so a reload never flashes the wrong theme or sidebar width
const applyPreferences = `try{var d=document.documentElement,t=localStorage.getItem('pulsedns_theme')||'dark';
d.classList.toggle('dark',t==='dark'||(t==='system'&&matchMedia('(prefers-color-scheme: dark)').matches));
if(localStorage.getItem('pulsedns_sidebar')==='collapsed')d.dataset.sidebar='collapsed'}catch(e){}`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const nonce = (await headers()).get('x-nonce') ?? undefined; // see src/proxy.ts
  return (
    <html lang="en" className={`dark ${GeistSans.variable} ${GeistMono.variable}`} suppressHydrationWarning>
      <head>
        <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: applyPreferences }} />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
