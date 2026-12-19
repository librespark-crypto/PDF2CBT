import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { AppProvider } from '@/components/AppProvider';
import { withBasePath } from '@/lib/basePath';
import './globals.css';

/**
 * Applies the saved colour scheme before first paint so the page never
 * flashes light when the system (or the user) prefers dark.
 * Mirrors applyThemeToDocument() in src/lib/storage/settings.ts.
 */
const THEME_INIT_SCRIPT = `(function(){try{var k='pdf2cbt-android-studio-settings-v1';var s=JSON.parse(localStorage.getItem(k)||'{}');var t=s.theme||'system';var d=t==='dark'||(t==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d);}catch(e){}})();`;

export const metadata: Metadata = {
  title: 'pdf2cbt Studio — Offline JEE PDF-to-CBT Platform',
  description:
    'Android-first offline PDF-to-CBT converter, mobile question cropper, JSON generator, interactive JEE mock test interface, analytics dashboard, and ZIP exporter compatible with TheMoonVyy/pdf2cbt.',
  manifest: withBasePath('/manifest.webmanifest'),
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'pdf2cbt',
  },
  icons: {
    icon: withBasePath('/icons/icon-192.png'),
    apple: withBasePath('/icons/icon-192.png'),
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  viewportFit: 'cover',
  themeColor: '#FFFFFF',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-[100dvh] antialiased overflow-x-hidden">
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <AppProvider>{children}</AppProvider>
      </body>
    </html>
  );
}
