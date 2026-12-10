#!/usr/bin/env python3
"""Pixel-art sprite set for the Find Lost Books site design.
Each sprite is a grid of colour indexes: 0 transparent, 1 ink, 2 paper, 3 red.
Writes one SVG per sprite plus a PNG contact sheet for checking by eye."""
import math, os, sys
from PIL import Image

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
HEX = {1: '#1B1A17', 2: '#FBF8F1', 3: '#B3261E'}
RGB = {0: (251, 248, 241), 1: (27, 26, 23), 2: (251, 248, 241), 3: (179, 38, 30)}


def blank(w, h):
    return [[0] * w for _ in range(h)]


def ascii_sprite(s, m=None):
    m = m or {'#': 1, 'o': 2, 'r': 3}
    rows = s.strip('\n').split('\n')
    w = max(map(len, rows))
    return [[m.get(r[x], 0) if x < len(r) else 0 for x in range(w)] for r in rows]


def disc(g, cx, cy, r, v):
    for y in range(len(g)):
        for x in range(len(g[0])):
            if (x + .5 - cx) ** 2 + (y + .5 - cy) ** 2 <= r * r:
                g[y][x] = v


def ellipse(g, cx, cy, a, b, deg, v):
    t = math.radians(deg)
    c, s = math.cos(t), math.sin(t)
    for y in range(len(g)):
        for x in range(len(g[0])):
            dx, dy = x + .5 - cx, y + .5 - cy
            u, w = dx * c + dy * s, -dx * s + dy * c
            if (u / a) ** 2 + (w / b) ** 2 <= 1:
                g[y][x] = v


def poly(g, pts, v):
    n = len(pts)
    for y in range(len(g)):
        for x in range(len(g[0])):
            px, py = x + .5, y + .5
            inside = False
            for i in range(n):
                x1, y1 = pts[i]
                x2, y2 = pts[(i + 1) % n]
                if (y1 > py) != (y2 > py) and px < (x2 - x1) * (py - y1) / (y2 - y1) + x1:
                    inside = not inside
            if inside:
                g[y][x] = v


def line(g, x1, y1, x2, y2, v, t=1):
    n = int(max(abs(x2 - x1), abs(y2 - y1)) * 2) + 1
    for i in range(n + 1):
        x = x1 + (x2 - x1) * i / n
        y = y1 + (y2 - y1) * i / n
        for oy in range(t):
            for ox in range(t):
                xi, yi = int(x) + ox, int(y) + oy
                if 0 <= yi < len(g) and 0 <= xi < len(g[0]):
                    g[yi][xi] = v


def rect(g, x, y, w, h, v):
    for yy in range(y, y + h):
        for xx in range(x, x + w):
            if 0 <= yy < len(g) and 0 <= xx < len(g[0]):
                g[yy][xx] = v


def stamp(g, sp, x0, y0, v=None):
    for y, row in enumerate(sp):
        for x, c in enumerate(row):
            if c and 0 <= y0 + y < len(g) and 0 <= x0 + x < len(g[0]):
                g[y0 + y][x0 + x] = v if v else c


def recolor(g, v):
    return [[v if c else 0 for c in row] for row in g]


def svg(g):
    h, w = len(g), len(g[0])
    paths = {}
    for y, row in enumerate(g):
        x = 0
        while x < w:
            c = row[x]
            if c:
                x2 = x
                while x2 < w and row[x2] == c:
                    x2 += 1
                paths.setdefault(c, []).append('M%d %dh%dv1h-%dz' % (x, y, x2 - x, x2 - x))
                x = x2
            else:
                x += 1
    body = ''.join('<path fill="%s" d="%s"/>' % (HEX[c], ''.join(p)) for c, p in sorted(paths.items()))
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" width="%d" height="%d" '
            'shape-rendering="crispEdges">%s</svg>' % (w, h, w, h, body))


# ---------- sprites ----------

def moon(phase):
    g, d = blank(9, 9), blank(9, 9)
    disc(d, 4.5, 4.5, 4.3, 1)
    for y in range(9):
        for x in range(9):
            if not d[y][x]:
                continue
            edge = any(not (0 <= y + dy < 9 and 0 <= x + dx < 9 and d[y + dy][x + dx])
                       for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)))
            lit = False
            if phase == 1:
                s = blank(9, 9)
                disc(s, 1.9, 4.5, 4.3, 1)
                lit = not s[y][x]
            elif phase == 2:
                lit = x >= 4
            elif phase == 3:
                lit = True
            if edge or lit:
                g[y][x] = 1
    return g


CROSS = ascii_sprite('''
##.....##
###...###
.###.###.
..#####..
...###...
..#####..
.###.###.
###...###
##.....##
''')

HOURGLASS = ascii_sprite('''
#########
.#######.
..#####..
...###...
....#....
...#.#...
..#...#..
.#.###.#.
#########
''')

ARROW = ascii_sprite('''
.....#...
.....##..
########.
#########
########.
.....##..
.....#...
''')

MANICULE = ascii_sprite('''
.........#####............
........#.....#...........
####...#.......###########
####..#...................#
####.#....................#
####.#........############
####.#.......#....#.......
####.#........####.#......
####.#.......#.....#......
####.#........#####.......
####..#......#....#.......
####...#......####........
.......########...........
''')

ENVELOPE = ascii_sprite('''
################
##............##
#.#..........#.#
#..#........#..#
#...#......#...#
#....#....#....#
#.....####.....#
#..............#
#..............#
#..............#
################
''')

QUILL = ascii_sprite('''
............####
..........######
.........######.
........######..
.......######...
......#####.#...
.....#####.#....
....####..#.....
...####..#......
...###..#.......
..##...#........
..#...#.........
.#..............
#...............
''')

AUTOMATON = ascii_sprite('''
.......##.......
.......##.......
......####......
..############..
..#..........#..
..#.##....##.#..
..#.##....##.#..
..#..........#..
..#...####...#..
..#..........#..
..############..
.....#....#.....
...##########...
...#........#...
...#........#...
...##########...
''')

LARK = ascii_sprite('''
..........###...
.........##.##..
.........#######
.........#####..
........######..
......########..
....##########..
..###########...
.###########....
##...######.....
.......#..#.....
......##.##.....
''')

NOTE = ascii_sprite('''
..##.
..#.#
..#..
..#..
###..
###..
''')


def swelled_rule():
    g = blank(61, 5)
    for y, n in enumerate((21, 41, 61, 41, 21)):
        rect(g, (61 - n) // 2, y, n, 1, 1)
    rect(g, 29, 2, 3, 1, 0)
    g[2][30] = 1
    return g


def medallion():
    n = 72
    g = blank(n, n)
    disc(g, 36, 36, 35.5, 1)
    ring = blank(n, n)
    disc(ring, 36, 36, 32.5, 2)
    inner = blank(n, n)
    disc(inner, 36, 36, 31.5, 1)
    for y in range(n):
        for x in range(n):
            if ring[y][x] and not inner[y][x]:
                g[y][x] = 2
    # crescent moon
    a, b = blank(n, n), blank(n, n)
    disc(a, 21, 22, 7.2, 1)
    disc(b, 24.2, 20, 6.6, 1)
    for y in range(n):
        for x in range(n):
            if a[y][x] and not b[y][x]:
                g[y][x] = 2
    # stars
    for (x, y) in ((44, 9), (12, 36), (31, 30), (59, 40), (27, 12), (16, 44)):
        g[y][x] = 2
    for (x, y) in ((37, 16),):
        rect(g, x - 2, y, 5, 1, 2)
        rect(g, x, y - 2, 1, 5, 2)
    # book
    rect(g, 20, 53, 35, 2, 2)      # top cover
    rect(g, 20, 59, 35, 2, 2)      # bottom cover
    rect(g, 20, 53, 2, 8, 2)       # spine
    for yy in (56, 58):
        rect(g, 23, yy, 30, 1, 2)  # page edges
    # lark
    bird = blank(n, n)
    poly(bird, [(29, 42), (16, 47.5), (17.5, 50.5), (31, 46.5)], 2)       # tail
    ellipse(bird, 36, 41, 10.5, 6.2, -24, 2)                              # body
    disc(bird, 46, 32.5, 4.9, 2)                                          # head
    poly(bird, [(43.5, 29), (41, 25.5), (46.5, 28.2)], 2)                 # crest
    poly(bird, [(49.5, 29.5), (57, 25.5), (50.8, 32)], 2)                 # upper beak
    poly(bird, [(50.5, 32.2), (56, 33.8), (49.6, 35.4)], 2)               # lower beak
    line(bird, 35, 46, 35, 52, 2)
    line(bird, 39, 45, 39, 52, 2)
    rect(bird, 34, 52, 3, 1, 2)
    rect(bird, 38, 52, 3, 1, 2)
    stamp(g, bird, 0, 0)
    g[31][47] = 1                                                         # eye
    line(g, 30, 39, 35, 43, 1)                                            # wing
    line(g, 35, 43, 42, 42, 1)
    # notes
    stamp(g, NOTE, 57, 21, 2)
    stamp(g, NOTE, 50, 13, 2)
    return g


def spine(g, x, base, w, h, solid=False, bands=()):
    """One book standing on a shelf. x is its left edge, base the row of the shelf, h its height.
    Outlined books are see-through inside, so they sit on any background."""
    top = base - h
    rect(g, x, top, w, h, 1)
    if not solid:
        rect(g, x + 1, top + 1, w - 2, h - 1, 0)
    for b in bands:
        if solid:
            rect(g, x + 1, top + b, w - 2, 1, 0)
        else:
            rect(g, x, top + b, w, 1, 1)


def ghost(g, x, base, w, h, v=3):
    """The place where a book should be: a dotted outline."""
    top = base - h
    for xx in range(x, x + w):
        if (xx - x) % 2 == 0:
            g[top][xx] = v
    for yy in range(top, base):
        if (yy - top) % 2 == 0:
            g[yy][x] = v
            g[yy][x + w - 1] = v


def books_icon():
    g = blank(16, 12)
    spine(g, 0, 11, 4, 10, bands=(2,))
    spine(g, 5, 11, 3, 8, solid=True, bands=(2,))
    ghost(g, 9, 11, 3, 9)
    spine(g, 13, 11, 3, 10, bands=(3, 7))
    rect(g, 0, 11, 16, 1, 1)
    return g


def shelf():
    w, base = 104, 31
    g = blank(w, 34)
    spine(g, 3, base, 6, 22, bands=(3, 17))
    spine(g, 10, base, 5, 26, solid=True, bands=(4,))
    spine(g, 16, base, 8, 20, bands=(2, 4))
    rect(g, 19, base - 11, 2, 3, 1)
    spine(g, 25, base, 6, 24, solid=True, bands=(3, 19))
    spine(g, 32, base, 7, 27, bands=(5, 21))
    spine(g, 40, base, 5, 19, solid=True, bands=(3,))
    ghost(g, 47, base, 8, 25)
    spine(g, 57, base, 7, 23, bands=(3, 5))
    spine(g, 65, base, 6, 27, solid=True, bands=(5, 7))
    spine(g, 72, base, 8, 21, bands=(4, 16))
    rect(g, 75, base - 12, 2, 2, 1)
    spine(g, 81, base, 5, 25, solid=True, bands=(4,))
    # three books lying flat
    rect(g, 88, base - 5, 14, 5, 1); rect(g, 89, base - 4, 12, 3, 0); rect(g, 91, base - 4, 1, 3, 1)
    rect(g, 89, base - 9, 12, 4, 1); rect(g, 91, base - 8, 8, 1, 0)
    rect(g, 88, base - 13, 12, 4, 1); rect(g, 89, base - 12, 10, 2, 0); rect(g, 97, base - 12, 1, 2, 1)
    # the shelf
    rect(g, 0, base, w, 2, 1)
    for xx in range(0, w, 2):
        g[base + 2][xx] = 1
    return g


SPRITES = {
    'moon0': moon(0), 'moon1': moon(1), 'moon2': moon(2), 'moon3': moon(3),
    'moon3-paper': recolor(moon(3), 2),
    'cross': CROSS, 'hourglass': HOURGLASS, 'hourglass-red': recolor(HOURGLASS, 3),
    'arrow': ARROW, 'arrow-red': recolor(ARROW, 3), 'arrow-paper': recolor(ARROW, 2),
    'manicule': MANICULE, 'manicule-red': recolor(MANICULE, 3),
    'envelope': ENVELOPE, 'quill': QUILL, 'automaton': AUTOMATON, 'automaton-paper': recolor(AUTOMATON, 2),
    'lark': LARK, 'rule': swelled_rule(), 'rule-red': recolor(swelled_rule(), 3),
    'medallion': medallion(),
    'books': books_icon(), 'books-paper': recolor(books_icon(), 2), 'shelf': shelf(),
}

for name, g in SPRITES.items():
    with open(os.path.join(OUT, name + '.svg'), 'w') as f:
        f.write(svg(g))

# contact sheet
show = [k for k in SPRITES if not k.endswith('-paper')]
K = 6
pad = 4
W = 1500
x = y = pad
rowh = 0
places = []
for k in show:
    g = SPRITES[k]
    k2 = 5 if k == 'medallion' else K
    w, h = len(g[0]) * k2, len(g) * k2
    if x + w + pad > W:
        x = pad
        y += rowh + pad * 4
        rowh = 0
    places.append((k, x, y, k2))
    x += w + pad * 5
    rowh = max(rowh, h)
H = y + rowh + pad
img = Image.new('RGB', (W, H), RGB[0])
pix = img.load()
for k, x0, y0, k2 in places:
    g = SPRITES[k]
    for yy, row in enumerate(g):
        for xx, c in enumerate(row):
            if c:
                for dy in range(k2):
                    for dx in range(k2):
                        pix[x0 + xx * k2 + dx, y0 + yy * k2 + dy] = RGB[c]
img.save(os.path.join(OUT, '_sheet.png'))
print('wrote', len(SPRITES), 'sprites; sheet', W, 'x', H)
print(' | '.join(k for k, *_ in places))
