import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The wallet kit and Stellar SDK are published as modern ESM.
  transpilePackages: ["@creit.tech/stellar-wallets-kit", "@stellar/stellar-sdk"],
};

export default nextConfig;
