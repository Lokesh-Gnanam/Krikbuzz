import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Krikbuzz Live • Real-Time Cricket Match Centre",
  description:
    "Live ball-by-ball cricket match centre with zero-gap WebSocket replay, over predictions, fan chat, and grounded AI commentary.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#F3F8F9",
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased selection:bg-[#FFDAC6] selection:text-[#142130]">
        {children}
      </body>
    </html>
  );
}
