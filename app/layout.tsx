import { Analytics } from '@vercel/analytics/next'
import type { Metadata, Viewport } from 'next'
import './globals.css'
import { SimLifecycleProvider } from '@/components/sim-lifecycle'
import { OperationsDataProvider } from '@/components/operations-data'
import { SimInventoryProvider } from '@/components/sim-inventory-context'

export const metadata: Metadata = {
  title: 'TNPDCL Renewable Operations Console',
  description: 'Database-driven renewable energy communication monitoring and SIM inventory dashboard for TNPDCL.',
  generator: 'v0.app',
  icons: {
    icon: [
      {
        url: '/icon-light-32x32.png',
        media: '(prefers-color-scheme: light)',
      },
      {
        url: '/icon-dark-32x32.png',
        media: '(prefers-color-scheme: dark)',
      },
      {
        url: '/icon.svg',
        type: 'image/svg+xml',
      },
    ],
    apple: '/apple-icon.png',
  },
}

export const viewport: Viewport = {
  colorScheme: 'light',
  themeColor: '#f6f8fb',
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en">
      <body className="antialiased">
        <OperationsDataProvider><SimInventoryProvider><SimLifecycleProvider>{children}</SimLifecycleProvider></SimInventoryProvider></OperationsDataProvider>
        {process.env.NODE_ENV === 'production' && <Analytics />}
      </body>
    </html>
  )
}
