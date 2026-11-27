import type { Metadata } from "next";
import { headers } from 'next/headers'
import './globals.css';
import ContextProvider from '@/context'
import ToastHost from '@/components/ToastHost'


export const viewport = {
  width: "device-width",
  initialScale: 1,
};

export const metadata: Metadata = {
  title: "ColorSnap - Confidential Color Memory",
  description: "A private color-memory game built with FHEVM on Ethereum Sepolia.",
  keywords: ["Zama", "FHE", "Ethereum Sepolia", "blockchain", "game", "Web3"],
  authors: [{ name: "ColorSnap Team" }],
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {

  const headersData = await headers();
  const cookies = headersData.get('cookie');

  return (
    <html lang="en" data-scroll-behavior="smooth">
        <body>
        <ContextProvider cookies={cookies}>
          {children}
          <ToastHost />
        </ContextProvider>
        <aside className="submission-disclaimer" aria-label="Project disclaimer">
          This project is not audited, endorsed or operated by Zama. Use at your own risk.
        </aside>
      </body>
    </html>
  );
}
