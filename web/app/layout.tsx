import './globals.css';

export const metadata = { title: 'Chat with your documents' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="mx-auto max-w-3xl p-6 text-slate-900">{children}</body>
    </html>
  );
}
