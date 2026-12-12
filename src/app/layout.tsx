import type { Metadata, Viewport } from 'next';
import { JetBrains_Mono, Plus_Jakarta_Sans } from 'next/font/google';
import type { ReactNode } from 'react';
import { AppProvider } from '@/components/AppProvider';
import { withBasePath } from '@/lib/basePath';
import './globals.css';

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700', '800'],
  variable: '--font-jakarta',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-jetbrains',
  display: 'swap',
});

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
  themeColor: '#3F51B5',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${plusJakarta.variable} ${jetbrainsMono.variable}`} suppressHydrationWarning>
      <body className="min-h-[100dvh] antialiased overflow-x-hidden">
        <AppProvider>{children}</AppProvider>
      </body>
    </html>
  );
}
