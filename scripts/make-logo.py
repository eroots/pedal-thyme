"""Make the app's logo files from the artwork in assets/logo.svg (exported from CorelDRAW).

Writes, into src/ui/logo/:
- logo.svg: the drawing with its lettering ("Rooted Audio", "Effects") under it, each line centred
  under the drawing, the lettering turned into shapes (CorelDRAW stores it in an SVG font, which
  browsers don't show);
- name.svg: "Pedal Thyme" as shapes in Bahnschrift SemiBold, the logo's typeface (a Windows font that
  can't be bundled, so the letters are drawn instead);
- icon.svg: the drawing alone, square, with heavier lines, for the browser tab. It switches between
  dark and light lines with the browser's colour scheme.
Everything else uses currentColor, so the page sets the colour.

Needs Python 3 with fontTools, and Windows' Bahnschrift (C:\\Windows\\Fonts\\bahnschrift.ttf).
Run from the project folder:  python scripts/make-logo.py
"""
import re
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ART, FONT, OUT = 'assets/logo.svg', r'C:\Windows\Fonts\bahnschrift.ttf', 'src/ui/logo'
TEXT_SCALE = 1.0  # the lettering, relative to the artwork


def num(v: float) -> str:
    return f'{v:.1f}'.rstrip('0').rstrip('.')


with open(ART, encoding='utf-16') as f:
    art = f.read()

# The drawing: CorelDRAW's lines and paths, stroked in currentColor. Its style classes give each its
# stroke width (a thin line, such as the wave under the R, stays thinner than the rest).
widths = {c: float(w) for c, w in re.findall(r'\.(str\d+)\s*\{[^}]*stroke-width:([\d.]+)', art)}
STROKE = max(widths.values())
lines = [(c, (float(a), float(b), float(e), float(f))) for c, a, b, e, f in
         re.findall(r'<line class="fil0 (str\d+)" x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2=\s*"([\d.]+)"', art)]
paths = re.findall(r'<path class="fil0 (str\d+)" d="([^"]*)"', art)


def points(d: str):
    """Every point of a path, control points included (enough for its extent)."""
    out, x, y = [], 0.0, 0.0
    for cmd, args in re.findall(r'([MmLlCcSsQqZz])([^MmLlCcSsQqZz]*)', d):
        v = [float(n) for n in re.findall(r'-?[\d.]+(?:e-?\d+)?', args)]
        step = {'M': 2, 'L': 2, 'C': 6, 'S': 4, 'Q': 4}.get(cmd.upper(), 0)
        for i in range(0, len(v) - step + 1 if step else 0, step):
            seg = v[i:i + step]
            pts = [(seg[j] + (x if cmd.islower() else 0), seg[j + 1] + (y if cmd.islower() else 0)) for j in range(0, step, 2)]
            out += pts
            x, y = pts[-1]
    return out


pts = [p for _, d in paths for p in points(d)] + [p for _, (a, b, e, f) in lines for p in ((a, b), (e, f))]
MX0, MY0 = min(p[0] for p in pts), min(p[1] for p in pts)
MX1, MY1 = max(p[0] for p in pts), max(p[1] for p in pts)


def drawing(width: float) -> str:
    """The drawing, its heaviest lines `width` wide and the rest in proportion."""
    groups = {}
    for c, (a, b, e, f) in lines:
        groups.setdefault(c, []).append(f'<line x1="{a}" y1="{b}" x2="{e}" y2="{f}"/>')
    for c, d in paths:
        groups.setdefault(c, []).append(f'<path d="{d}"/>')
    return (f'<g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">'
            + ''.join(f'<g stroke-width="{num(width * widths[c] / STROKE)}">{"".join(s)}</g>' for c, s in groups.items())
            + '</g>')


# The lettering, from the SVG font's glyphs (units per em 1000, y up): each line centred under the
# drawing, as far below it and apart as in the artwork.
glyphs = {u: (float(a), d) for u, a, d in
          re.findall(r'<glyph\s+unicode="(.)"\s+horiz-adv-x="([\d.]+)"\s+d="([^"]*)"', art)}
default_adv = float(re.search(r'<font [^>]*horiz-adv-x="([\d.]+)"', art).group(1))
# The artwork's font has no space glyph: a word space as wide as Bahnschrift's own.
_ttf = TTFont(FONT)
glyphs[' '] = (_ttf['hmtx'][_ttf.getBestCmap()[32]][0] / _ttf['head'].unitsPerEm * 1000, '')
texts = [(float(ty), t) for ty, t in re.findall(r'<text [^>]*y="([\d.]+)"[^>]*>([^<]*)</text>', art)]
art_k = float(re.search(r'font-size:([\d.]+)px', art).group(1)) / 1000
k = art_k * TEXT_SCALE
cap = 710 * k  # cap height of these glyphs
first = texts[0][0]
letters, cx, widest, base = [], (MX0 + MX1) / 2, 0.0, 0.0
for ty, text in texts:
    width = sum(glyphs.get(ch, (default_adv, ''))[0] for ch in text) * k
    widest = max(widest, width)
    base = MY1 + (first - 710 * art_k - MY1) * TEXT_SCALE + cap + (ty - first) * TEXT_SCALE
    x = cx - width / 2
    for ch in text:
        adv, d = glyphs.get(ch, (default_adv, ''))
        if d:
            letters.append(f'<path transform="translate({num(x)} {num(base)}) scale({k:.4f} {-k:.4f})" d="{d}"/>')
        x += adv * k
pad = STROKE
x0, x1 = min(MX0, cx - widest / 2) - pad, max(MX1, cx + widest / 2) + pad
y0, y1 = MY0 - pad, base + 40 * k + pad  # a little below the last baseline
logo = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{num(x0)} {num(y0)} {num(x1 - x0)} {num(y1 - y0)}">'
        f'{drawing(STROKE * 1.2)}<g fill="currentColor">{"".join(letters)}</g></svg>\n')

# "Pedal Thyme" in Bahnschrift SemiBold, with the font's pair kerning.
font = instantiateVariableFont(TTFont(FONT), {'wght': 600, 'wdth': 100})
cmap, gs, hmtx = font.getBestCmap(), font.getGlyphSet(), font['hmtx']


def kerning(left: str, right: str) -> int:
    for lookup in font['GPOS'].table.LookupList.Lookup:
        for st in lookup.SubTable:
            if lookup.LookupType == 9:
                st = st.ExtSubTable
            if getattr(st, 'LookupType', lookup.LookupType) != 2 or left not in st.Coverage.glyphs:
                continue
            if st.Format == 1:
                for pvr in st.PairSet[st.Coverage.glyphs.index(left)].PairValueRecord:
                    if pvr.SecondGlyph == right and pvr.Value1 is not None:
                        return getattr(pvr.Value1, 'XAdvance', 0) or 0
            else:
                c1, c2 = st.ClassDef1.classDefs.get(left, 0), st.ClassDef2.classDefs.get(right, 0)
                v = st.Class1Record[c1].Class2Record[c2].Value1
                if v is not None and getattr(v, 'XAdvance', 0):
                    return v.XAdvance
    return 0


name, x, parts, prev = 'Pedal Thyme', 0, [], None
for ch in name:
    g = cmap[ord(ch)]
    if prev:
        x += kerning(prev, g)
    pen = SVGPathPen(gs)
    gs[g].draw(TransformPen(pen, (1, 0, 0, -1, x, 0)))
    if pen.getCommands():
        parts.append(pen.getCommands())
    x += hmtx[g][0]
    prev = g
asc, desc = font['hhea'].ascent, -font['hhea'].descent
cap_h = font['OS/2'].sCapHeight
# Cap height to descender: the letters' own height, so the name sits level with the logo's lettering.
name_svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 {-cap_h - 40} {x} {cap_h + 40 + 430}">'
            f'<path fill="currentColor" d="{" ".join(parts)}"/></svg>\n')

# Tab icon: the drawing alone in a square, heavier lines; dark on light browsers, light on dark ones.
side = max(MX1 - MX0, MY1 - MY0) + 2 * 330
icx, icy = (MX0 + MX1) / 2 - side / 2, (MY0 + MY1) / 2 - side / 2
icon = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{num(icx)} {num(icy)} {num(side)} {num(side)}">'
        '<style>g{color:#1f1e1c}@media (prefers-color-scheme:dark){g{color:#ecebe8}}</style>'
        f'{drawing(330)}</svg>\n')

for fname, content in (('logo.svg', logo), ('name.svg', name_svg), ('icon.svg', icon)):
    with open(f'{OUT}/{fname}', 'w', encoding='utf-8', newline='\n') as f:
        f.write(content)
    print(fname, len(content), 'bytes')
