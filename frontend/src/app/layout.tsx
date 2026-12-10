import type { Metadata } from 'next';
import './globals.css';
import { AuthProvider } from '@/components/AuthProvider';

export const metadata: Metadata = {
  title: 'Quản lý xe, ô tô tại đơn vị',
  description: 'Trung đội 2  — Đại đội 7: quản lý xe, bảo dưỡng, bàn giao bằng mã QR',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi">
      <body>
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
