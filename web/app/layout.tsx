import type { Metadata } from "next";
import { IBM_Plex_Mono, Outfit } from "next/font/google";
import { WalletProvider } from "@/lib/wallet";
import "./globals.css";

const sans = Outfit({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-sans",
});
const mono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-mono",
});

export const metadata: Metadata = {
  title: "NetBond — the uptime promise pays itself",
  description:
    "Swiftnet, a Minna ISP, locks a testnet bond against every subscription. Missed uptime pays the subscriber from that bond.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body>
        <WalletProvider>{children}</WalletProvider>
      </body>
    </html>
  );
}
