#!/usr/bin/env python3
"""Assemble project/<Name>.dc.html from src/<Name>.html (+ optional .css/.js) with the shared shell.

The site is Find Lost Books. Each book has a section of its own; so far there is one, Meanderings of Memory.
Screens are of two kinds: "site" screens (the home page, How it works) carry the site's header,
"book" screens carry a thin strip that leads back to the site, then the book's own header.

usage: build.py            build every screen
       build.py Name ...   build the named screens"""
import sys, os, json
HERE = os.path.dirname(os.path.abspath(__file__))
BASE_CSS = """body{margin:0;background:#FBF8F1;color:#1B1A17;font-family:'Old Standard TT',Georgia,'Times New Roman',serif;font-size:18px;line-height:1.5}
a{color:#1B1A17}a:hover{color:#B3261E}
.bl{font-family:'Jacquard 24','Old Standard TT',Georgia,serif;font-weight:400}
.px{font-family:'Jersey 15','Courier New',monospace;font-weight:400;text-transform:uppercase;letter-spacing:.06em}
.mono{font-family:ui-monospace,Menlo,Consolas,monospace}
.nav a{text-decoration:none}
a.btn{display:inline-block;background:#B3261E;color:#FFFFFF;text-decoration:none;box-shadow:0 -3px 0 #B3261E,0 3px 0 #B3261E,-3px 0 0 #B3261E,3px 0 0 #B3261E}
a.btn:hover{background:#8F1D17;color:#FFFFFF;box-shadow:0 -3px 0 #8F1D17,0 3px 0 #8F1D17,-3px 0 0 #8F1D17,3px 0 0 #8F1D17}
a.btn2{display:inline-block;background:#1B1A17;color:#FBF8F1;text-decoration:none;box-shadow:0 -3px 0 #1B1A17,0 3px 0 #1B1A17,-3px 0 0 #1B1A17,3px 0 0 #1B1A17}
a.btn2:hover{background:#B3261E;color:#FFFFFF;box-shadow:0 -3px 0 #B3261E,0 3px 0 #B3261E,-3px 0 0 #B3261E,3px 0 0 #B3261E}
.chip{display:inline-flex;align-items:center;gap:6px;padding:2px 8px;font-size:16px;line-height:20px;white-space:nowrap;background:#FFFFFF;box-shadow:0 -2px 0 #1B1A17,0 2px 0 #1B1A17,-2px 0 0 #1B1A17,2px 0 0 #1B1A17}
.chip.inv{background:#1B1A17;color:#FBF8F1}
.chip.red{color:#B3261E;box-shadow:0 -2px 0 #B3261E,0 2px 0 #B3261E,-2px 0 0 #B3261E,2px 0 0 #B3261E}
.chip.dim{color:#55514A;background:#FBF8F1;box-shadow:0 -2px 0 #8C867A,0 2px 0 #8C867A,-2px 0 0 #8C867A,2px 0 0 #8C867A}
.chip.shade{background:#E9E4D8}
.box{background:#FFFFFF;box-shadow:0 -2px 0 #1B1A17,0 2px 0 #1B1A17,-2px 0 0 #1B1A17,2px 0 0 #1B1A17}
.fbtn{font-size:18px;min-height:44px;margin:2px;padding:6px 14px;border:0;background:#FFFFFF;color:#1B1A17;cursor:pointer;box-shadow:0 -2px 0 #1B1A17,0 2px 0 #1B1A17,-2px 0 0 #1B1A17,2px 0 0 #1B1A17}
.fbtn:hover{background:#E9E4D8}
.fbtn.on{background:#1B1A17;color:#FBF8F1}
.t{width:100%;min-width:760px;border-collapse:separate;border-spacing:0;overflow:clip;font-size:17px}
.t th{text-align:left;padding:8px 16px 8px 0;border-bottom:2px solid #1B1A17}
.t td{padding:14px 16px 14px 0;border-bottom:1px solid #D9D3C5;vertical-align:top}
.t tbody tr:last-child td{border-bottom:0}
.i{display:inline-block;flex:none;width:18px;height:18px;background:no-repeat center/contain;image-rendering:pixelated}
.i.big{width:36px;height:36px}
.dither{height:4px;background-image:repeating-conic-gradient(#1B1A17 0% 25%,transparent 0% 50%);background-size:4px 4px}
:focus-visible{outline:2px solid #B3261E;outline-offset:3px}
.m0{background-image:url(/_blob/95c76b20b56e172b54db0d51feb84672)}
.m1{background-image:url(/_blob/22f2797614bd4a5fd7146119b1bfae16)}
.m2{background-image:url(/_blob/069509c4431bd398e041afa732edb875)}
.m3{background-image:url(/_blob/ba1db63cd3e400aaf6de1b03bb52f7ff)}
.m3p{background-image:url(/_blob/bff3dc577a7352af090c4a98d11c32fb)}
.x{background-image:url(/_blob/cffabbb36c92ddb82f72cb78380493e5)}
.hg{background-image:url(/_blob/8afdf60ec63b80ea3412beb24238a951)}
.arr{background-image:url(/_blob/c25ebab276771fa157379482e93c2f99)}
.auto{background-image:url(/_blob/4dab03e26b5dadf6eaafcc1b11cb7e94)}
.qu{background-image:url(/_blob/d2039fefb2591ec7f8b097efc6d8d4dc)}
.i.env{width:48px;height:33px;background-image:url(/_blob/cf90a2d71f2f9c2d4416faa1435dad7f)}
.i.hand{width:52px;height:26px;background-image:url(/_blob/9cf28bf0925ff953a4e27a0d91bd0573)}
.i.quill{width:64px;height:56px;background-image:url(/_blob/d2039fefb2591ec7f8b097efc6d8d4dc)}
.i.autop{width:64px;height:64px;background-image:url(/_blob/54090c8c725dfe2fd4070c324e914a43)}
.i.lark{width:48px;height:36px;background-image:url(/_blob/288c639d9afc3b421d58021ebe61c6f6)}
.i.rule{width:244px;height:20px;background-image:url(/_blob/77aa6ad6b749d9e3c0467a387ba7a4db)}
.i.books{width:48px;height:36px;background-image:url(/_blob/da79a94243cab8ec074460cc6083d8be)}
.top{background:#1B1A17;color:#FBF8F1}
.top a{color:#FBF8F1;text-decoration:none}
.top a:hover{color:#F0B9B3}
.top :focus-visible{outline-color:#FBF8F1}
@media (max-width:430px){.top .opt{display:none}}
"""
SITE = "Find Lost Books"
BOOK = "Meanderings of Memory"

# name, title shown on the canvas, kind, which header link is lit, height of the canvas frame.
# Main is the site's home page (the canvas format wants its entry screen to carry that name); Book is the book's own page.
PAGES = [
    ("Main", "Find Lost Books: home", "site", "", 2820),
    ("HowItWorks", "How it works: checks, safeguards and rules", "site", "How it works", 4100),
    ("Book", "Book page: Meanderings of Memory", "book", "", 3890),
    ("Leads", "Leads", "book", "Leads", 2290),
    ("Lead", "Lead L-01: Edward Peacock's papers", "book", "Leads", 2420),
    ("Ledger", "Ledger: every finding and dead end", "book", "Ledger", 2740),
    ("Entry", "Ledger entry F-01: lot 673", "book", "Ledger", 2130),
    ("Contribute", "Join: connect an agent or add by hand", "book", "Join", 2720),
    ("Letters", "Letters: writing to libraries and archives", "book", "Letters", 2520),
]

RULE = """<div aria-hidden="true" style="height: 2px; background: #1B1A17"></div>
<div class="dither" aria-hidden="true"></div>"""


def links(items, active):
    out = []
    for label, href in items:
        if label == active:
            out.append('<a %s aria-current="page" style="padding: 10px 2px; border-bottom: 2px solid #B3261E">%s</a>' % (href, label))
        else:
            out.append('<a %s style="padding: 12px 2px">%s</a>' % (href, label))
    return out


def masthead(home, icon, name, size, label, items):
    return """<div style="max-width: 1080px; margin: 0 auto; padding: 0 24px">
<nav class="nav px" aria-label="%s" style="display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 24px; padding: 12px 0; font-size: 18px">
<a href="%s" style="display: flex; align-items: center; gap: 12px; padding: 4px 0"><i class="i %s" aria-hidden="true"></i><span class="bl" style="font-size: %s; line-height: 1; text-transform: none; letter-spacing: 0">%s</span></a>
<div style="display: flex; flex-wrap: wrap; align-items: center; gap: 4px 26px">
%s
</div>
</nav>
</div>""" % (label, home, icon, size, name, "\n".join(items))


def header(kind, active, name):
    if kind == "site":
        # On the home page itself "Books" is a jump down the page; elsewhere it leads to the home page.
        # data-hash is read when the real site is built: it adds #books to the link.
        books = 'href="#books"' if name == "Main" else 'href="Main.dc.html" data-hash="books"'
        items = links([("Books", books), ("How it works", 'href="HowItWorks.dc.html"')], active)
        items.append('<a class="btn" href="Contribute.dc.html" style="padding: 9px 16px; margin: 3px">Join a search</a>')
        return "<header>\n" + masthead("Main.dc.html", "books", SITE, "36px", "Main", items) + "\n" + RULE + "\n</header>"
    items = links([("Leads", 'href="Leads.dc.html"'), ("Ledger", 'href="Ledger.dc.html"'), ("Letters", 'href="Letters.dc.html"')], active)
    cur = ' aria-current="page"' if active == "Join" else ''
    items.append('<a class="btn" href="Contribute.dc.html"%s style="padding: 9px 16px; margin: 3px">Join the search</a>' % cur)
    strip = """<div class="top">
<nav class="px" aria-label="Find Lost Books" style="max-width: 1080px; margin: 0 auto; padding: 0 24px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0 24px; font-size: 16px">
<a href="Main.dc.html" style="padding: 10px 0">Find Lost Books</a>
<div style="display: flex; flex-wrap: wrap; gap: 0 24px"><a class="opt" href="Main.dc.html" data-hash="books" style="padding: 10px 0">All books</a><a href="HowItWorks.dc.html" style="padding: 10px 0">How it works</a></div>
</nav>
</div>"""
    return "<header>\n" + strip + "\n" + masthead("Book.dc.html", "lark", BOOK, "clamp(26px, 7vw, 36px)", BOOK, items) + "\n" + RULE + "\n</header>"


FOOTER = """<footer style="margin-top: 96px">
<div class="dither" aria-hidden="true"></div>
<div aria-hidden="true" style="height: 2px; background: #1B1A17"></div>
<div style="max-width: 1080px; margin: 0 auto; padding: 28px 24px 44px; display: flex; flex-wrap: wrap; justify-content: space-between; gap: 12px 40px; font-size: 16px; color: #55514A">
<div style="flex: 1 1 360px; min-width: 0">Find Lost Books is a volunteer project. No reward is offered. Credit goes to whoever&rsquo;s work is verified.</div>
<div class="px" style="display: flex; flex-wrap: wrap; gap: 4px 24px; font-size: 16px"><a href="HowItWorks.dc.html" style="padding: 12px 0">Rules</a><a href="https://github.com/jugglingballsbot/findlostbooks" style="padding: 12px 0">History on GitHub</a><a href="mailto:antonio@findlostbooks.com" style="padding: 12px 0">antonio@findlostbooks.com</a></div>
</div>
</footer>"""
DEFAULT_JS = "class Component extends DCLogic {\nrenderVals() {\nreturn {};\n}\n}"


def build(name, title, kind, active, height):
    def rd(ext, default=""):
        p = os.path.join(HERE, "src", name + ext)
        return open(p, encoding="utf-8").read().strip("\n") if os.path.exists(p) else default
    css = BASE_CSS + rd(".css")
    js = rd(".js", DEFAULT_JS)
    body = rd(".html")
    props = json.dumps({"$preview": {"width": 1440, "height": height}}, separators=(",", ":"))
    out = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>%s</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<link href="https://fonts.googleapis.com/css2?family=Jacquard+24&family=Jersey+15&family=Old+Standard+TT:ital,wght@0,400;0,700;1,400&display=swap" rel="stylesheet">
<style>
%s
</style>
</helmet>
<div>

%s

%s

%s

</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='%s'>
%s
</script>
</body>
</html>
""" % (title, css.strip("\n"), header(kind, active, name), body, FOOTER, props, js)
    p = os.path.join(HERE, "project", name + ".dc.html")
    open(p, "w", encoding="utf-8").write(out)
    print("%-12s %6d  %s" % (name, len(out), kind))


if __name__ == "__main__":
    want = sys.argv[1:]
    unknown = [n for n in want if n not in [p[0] for p in PAGES]]
    if unknown:
        sys.exit("no such screen: " + ", ".join(unknown))
    for page in PAGES:
        if not want or page[0] in want:
            build(*page)
