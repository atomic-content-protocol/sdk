import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import { sidebar } from './src/sidebar.mjs';

// The /check page runs core in the browser, and core's hash.js uses node:crypto. Browser bundle only;
// core's other Node modules (files, DNS) are unused there and dropped, which the build reports as "externalized".
const browserCrypto = {
  name: 'browser-crypto',
  enforce: 'pre',
  resolveId(id, importer) {
    if (this.environment.name !== 'client') return;
    // Core's optional tokenizer: not used here, and its 5 MB file would be published with the site.
    if (id === 'tiktoken') return { id, external: true };
    if (id === 'node:crypto' && importer?.endsWith('/utils/hash.js')) {
      return fileURLToPath(new URL('./src/check/node-crypto.ts', import.meta.url));
    }
  },
};

export default defineConfig({
  site: 'https://www.atomiccontentprotocol.org',
  // Pages removed in LAB-1850; inbound links (old posts, stacklist.com/acp) land on the home page.
  redirects: {
    '/connect': '/',
    '/benchmark': '/',
    '/playground': '/',
  },
  vite: { plugins: [browserCrypto] },
  integrations: [
    starlight({
      title: 'Atomic Content Objects',
      description: 'Atomic Content Objects are Markdown files with structured frontmatter.',
      social: [
        { icon: 'github', label: 'GitHub', href: 'https://github.com/atomic-content-protocol/sdk' },
      ],
      sidebar,
      routeMiddleware: './src/routeData.ts',
      components: {
        Footer: './src/components/Footer.astro',
      },
      favicon: '/favicon.svg',
      head: [
        {
          tag: 'script',
          attrs: {
            src: 'https://cdn.usefathom.com/script.js',
            'data-site': 'VBLPAXWY',
            defer: true,
          },
        },
        {
          tag: 'meta',
          attrs: { property: 'og:image', content: 'https://www.atomiccontentprotocol.org/og-default.png' },
        },
        {
          tag: 'meta',
          attrs: { property: 'og:image:width', content: '1200' },
        },
        {
          tag: 'meta',
          attrs: { property: 'og:image:height', content: '630' },
        },
        {
          tag: 'meta',
          attrs: { property: 'og:type', content: 'website' },
        },
        {
          tag: 'meta',
          attrs: { name: 'twitter:card', content: 'summary_large_image' },
        },
        {
          tag: 'meta',
          attrs: { name: 'twitter:image', content: 'https://www.atomiccontentprotocol.org/og-default.png' },
        },
        {
          tag: 'link',
          attrs: { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' },
        },
        {
          tag: 'link',
          attrs: { rel: 'apple-touch-icon', href: '/favicon.svg' },
        },
      ],
      customCss: [],
    }),
  ],
});
