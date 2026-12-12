import { Analytics } from '@vercel/analytics/next';
import { Source_Sans_3, Source_Serif_4 } from 'next/font/google';
import './globals.css';

const ui = Source_Sans_3({ subsets: ['latin'], variable: '--font-ui' });
const doc = Source_Serif_4({ subsets: ['latin'], variable: '--font-doc' });

export const metadata = { title: 'Chat with your documents' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${ui.variable} ${doc.variable}`}>
      <body className="min-h-dvh font-sans text-[17px] antialiased">
        {children}
        <Analytics />
      </body>
    </html>
  );
}
