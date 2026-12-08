import path from 'path';
import bundleAnalyzer from '@next/bundle-analyzer';
import type { NextConfig } from "next";

const withBundleAnalyzer = bundleAnalyzer({
  enabled: process.env.ANALYZE === 'true',
  openAnalyzer: false,
});

/** @type {(phase: string, defaultConfig: NextConfig) => Promise<NextConfig>} */
const nextConfig = async (phase: string, defaultConfig: NextConfig = {}): Promise<NextConfig> => {
  console.log('nextConfig', phase);
  /** @type {NextConfig} */
  const baseConfig: NextConfig = {
    typescript: {
      ignoreBuildErrors: true,
    },
    experimental: {
      scrollRestoration: true,
    },
    // Silence workspace-root inference warning by explicitly setting the tracing root
    outputFileTracingRoot: path.resolve(__dirname),
    serverExternalPackages: ['@bsv/wallet-toolbox', 'better-sqlite3', 'knex'],
    transpilePackages: ['@1sat/actions', '@1sat/client', '@1sat/types'],

    images: {
      remotePatterns: [
        {
          hostname: 'a.impactradius-go.com',
        },
        {
          hostname: 'pbs.twimg.com',
        },
        {
          hostname: 'abs.twimg.com',
        },
        {
          hostname: 'api.1sat.app',
        },
        {
          hostname: 'testnet.api.1sat.app',
        },
      ],
    },
    devIndicators: false,
    async redirects() {
      return [
        {
          source: '/wallet',
          destination: '/basket',
          permanent: true,
        },
        {
          source: '/brc100',
          destination: '/basket/details',
          permanent: true,
        },
      ];
    },
    turbopack: {
      resolveAlias: {
        'scrypt-ts': './app/lib/scrypt-ts-facade.ts',
        'scrypt-ord': './app/lib/scrypt-ord-facade.ts',
        'scrypt-ts-lib': './app/lib/empty-node-module.ts',
        // Browser-only stubs so Node.js SSR keeps real built-ins (e.g. module.findSourceMap, path.posix).
        fs: { browser: './app/lib/empty-node-module.ts' },
        os: { browser: './app/lib/empty-node-module.ts' },
        path: { browser: 'path-browserify' },
        module: { browser: './app/lib/empty-node-module.ts' },
        worker_threads: { browser: './app/lib/empty-node-module.ts' },
      },
    },
  };

  return withBundleAnalyzer(baseConfig);
};

export default nextConfig;
