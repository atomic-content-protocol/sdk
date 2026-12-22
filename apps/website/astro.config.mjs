import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';

export default defineConfig({
  site: 'https://atomiccontentprotocol.org',
  // Pages removed in LAB-1850; inbound links (old posts, stacklist.com/acp) land on the home page.
  redirects: {
    '/connect': '/',
    '/benchmark': '/',
    '/playground': '/',
  },
  integrations: [
    starlight({
      title: 'Atomic Content Objects',
      description: 'Atomic Content Objects are Markdown files with structured frontmatter.',
      social: [
        { icon: 'github', label: 'GitHub', href: 'https://github.com/atomic-content-protocol/sdk' },
      ],
      sidebar: [
        {
          label: 'Getting Started',
          items: [
            { label: 'What are Atomic Content Objects?', slug: 'getting-started/what-is-acp' },
            { label: 'Quick Start', slug: 'getting-started/quickstart' },
          ],
        },
        {
          label: 'Specification',
          items: [
            { label: 'ACO (Atomic Content Object)', slug: 'spec/aco' },
            { label: 'Container', slug: 'spec/container' },
            { label: 'Collection', slug: 'spec/collection' },
            { label: 'Enrichment & Provenance', slug: 'spec/enrichment' },
            { label: 'Relationships', slug: 'spec/relationships' },
            { label: 'Access Model', slug: 'spec/access' },
          ],
        },
        {
          label: 'Examples',
          items: [
            { label: 'ACO Examples', slug: 'examples/aco-examples' },
          ],
        },
      ],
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
          attrs: { property: 'og:image', content: 'https://atomiccontentprotocol.org/og-default.png' },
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
          attrs: { name: 'twitter:image', content: 'https://atomiccontentprotocol.org/og-default.png' },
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
