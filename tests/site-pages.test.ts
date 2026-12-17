import { describe, expect, it } from 'vitest';
import { pedalMeta, pedalPage, robots, sitemap, type PagePedal } from '../site/library-plugin.mjs';

const pedal = (o: Partial<PagePedal> = {}): PagePedal => ({
  slug: 'chauffeur', name: 'Daily Driver', alias: 'Chauffeur', type: 'Overdrive',
  summary: 'A clear, everyday overdrive', description: '', status: 'available', photos: [{}], ...o,
});
const HTML = `<title>Main</title>
<meta name="description" content="Main text.">
<meta property="og:title" content="Main">
<meta property="og:description" content="Main text.">
<meta property="og:url" content="https://rootedaudioeffects.com/">
<meta property="og:image" content="https://rootedaudioeffects.com/share.jpg">
<meta property="og:image:alt" content="Pedals">
<link rel="canonical" href="https://rootedaudioeffects.com/">`;

describe('a pedal’s page', () => {
  it('says what it is, what it is based on, and whether it can be borrowed', () => {
    const m = pedalMeta(pedal());
    expect(m.title).toBe('Chauffeur (based on the Daily Driver) - Rooted Audio Pedal Library, Ottawa');
    expect(m.description).toBe('A clear, everyday overdrive. Available to borrow in Ottawa.');
  });
  it('without its own name, the name is the title', () => {
    expect(pedalMeta(pedal({ alias: '', name: 'Kliche', status: 'sold' })).title).toBe('Kliche - Rooted Audio Pedal Library, Ottawa');
  });
  it('a long write-up is cut at a word', () => {
    const d = pedalMeta(pedal({ summary: '', description: 'word '.repeat(80) })).description;
    expect(d.length).toBeLessThanOrEqual(240);
    expect(d).toMatch(/word… Available/);
  });
  it('replaces the main page’s title, text, address and picture', () => {
    const html = pedalPage(HTML, pedal({ summary: 'Loud & "clear"' }));
    expect(html).toContain('<title>Chauffeur (based on the Daily Driver) - Rooted Audio Pedal Library, Ottawa</title>');
    expect(html).toContain('content="Loud &amp; &quot;clear&quot;. Available to borrow in Ottawa."');
    expect(html).toContain('<meta property="og:url" content="https://rootedaudioeffects.com/pedals/chauffeur/">');
    expect(html).toContain('<link rel="canonical" href="https://rootedaudioeffects.com/pedals/chauffeur/">');
    expect(html).toContain('content="https://rootedaudioeffects.com/photos/chauffeur/share.jpg"');
  });
  it('keeps the site’s picture when the pedal has none', () => {
    expect(pedalPage(HTML, pedal({ photos: [] }))).toContain('content="https://rootedaudioeffects.com/share.jpg"');
  });
});

describe('for search engines', () => {
  it('lists every page and allows crawling', () => {
    const xml = sitemap([pedal(), pedal({ slug: 'tommy' })]);
    expect(xml.match(/<loc>/g)).toHaveLength(3);
    expect(xml).toContain('<loc>https://rootedaudioeffects.com/pedals/tommy/</loc>');
    expect(robots()).toContain('Sitemap: https://rootedaudioeffects.com/sitemap.xml');
  });
});
