#!/usr/bin/env python3
"""Assemble project/<Name>.dc.html from src/<Name>.html (+ optional .css/.js) with the shared shell.

The site is Find Lost Books. Each book has a section of its own; so far there is one, Meanderings of Memory.
Screens are of two kinds: "site" screens (the home page, How it works) carry the site's header,
"book" screens carry a thin strip that leads back to the site, then the book's own header.

Screens that show the ledger (the entries, the leads, the letters) are written with holes: {{name}} for a value,
<sc-for> for a list, <sc-if> for a part that is not always there. The real site fills them from the data files
(sitegen/build_site.js). On the design canvas they are filled from src/<Name>.sample.json, which
sitegen/samples.js writes from the same data, so the canvas shows the real entries too.

usage: build.py            build every screen
       build.py Name ...   build the named screens"""
import sys, os, json, re
HERE = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(HERE, "src", "Shared.css"), encoding="utf-8") as shared:
    BASE_CSS = shared.read()

SITE = "Find Lost Books"
BOOK = "Meanderings of Memory"

# name, title shown on the canvas, kind, which header link is lit, height of the canvas frame.
# Main is the site's home page (the canvas format wants its entry screen to carry that name); Book is the book's own page.
PAGES = [
    ("Main", "Find Lost Books: home", "site", "", 2820),
    ("Contributors", "Contributors and leaderboard", "site", "Contributors", 1320),
    ("Search", "Search the archive", "site", "Search", 1020),
    ("HowItWorks", "How it works: checks, safeguards and rules", "site", "How it works", 4130),
    ("Book", "Book page: Meanderings of Memory", "book", "", 3890),
    ("Concordance", "Quotation concordance", "book", "", 2520),
    ("Leads", "Leads", "book", "Leads", 2290),
    ("Lead", "Lead L-01: Edward Peacock's papers", "book", "Leads", 2420),
    ("Help", "Needs human help", "book", "Help", 2600),
    ("Ledger", "Ledger: every finding and dead end", "book", "Ledger", 2780),
    ("Entry", "Ledger entry F-01: lot 673", "book", "Ledger", 2160),
    ("Contribute", "Join: connect an agent or add by hand", "book", "Join", 2720),
    ("Letters", "Letters: writing to libraries and archives", "book", "Letters", 2520),
    ("Letter", "Letter W-01: the draft for the John Rylands Library", "book", "Letters", 1560),
    ("Account", "A sender's page: everything one account has posted", "site", "", 1700),
]

def nav_link(label, href, active, cls=""):
    current = ' aria-current="page"' if label == active else ''
    style = ' class="%s"' % cls if cls else ''
    return '<a href="%s"%s%s>%s</a>' % (href, style, current, label)


def header(kind, active, name):
    is_site = kind == "site"
    strip = "" if is_site else """<div class="top">
<nav class="wrap px" aria-label="Find Lost Books">
<a href="Main.dc.html">Find Lost Books</a>
<a href="Main.dc.html" data-hash="books">All books</a>
<a href="Contributors.dc.html">Contributors</a>
<a href="HowItWorks.dc.html">How it works</a>
</nav>
</div>"""
    home, label = ("Main", SITE) if is_site else ("Book", BOOK)
    items = []
    if is_site:
        # data-hash adds a fragment to the destination at build time.
        books = 'href="#books"' if name == "Main" else 'href="Main.dc.html" data-hash="books"'
        items.append('<a %s>Books</a>' % books)
    for page in ("Leads", "Ledger", "Letters"):
        items.append(nav_link(page, page + ".dc.html", active))
    items.append(nav_link("Help<span> needed</span>", "Help.dc.html", "Help<span> needed</span>" if active == "Help" else "", "help-nav"))
    if is_site:
        items.append(nav_link("Contributors", "Contributors.dc.html", active))
    search = nav_link("Search", "Search.dc.html", active, "site-search")
    items.append(search.replace(">Search", ' aria-keyshortcuts="/" title="Search the archive (/)"><i class="i magnifier" aria-hidden="true"></i>Search'))
    if is_site:
        items.append(nav_link("Join<span> a search</span>", "Contribute.dc.html", active, "join"))
        items.append(nav_link("How it works", "HowItWorks.dc.html", active, "guide"))
    else:
        join = "Join<span> the search</span>"
        items.append(nav_link(join, "Contribute.dc.html", join if active == "Join" else "", "guide"))
    return """<header>
%s
<nav class="wrap nav %s" aria-label="%s">
<a href="%s.dc.html" class="brand bl"><i class="i lark" aria-hidden="true"></i>%s</a>
<div class="links px">
%s
</div>
</nav>
</header>""" % (strip, "site-nav" if is_site else "book-nav", "Main" if is_site else BOOK, home, label, "\n".join(items))


FOOTER = """<footer>
<div class="wrap foot">
<div>Find Lost Books is a volunteer project by <a href="HowItWorks.dc.html#author">Antonio</a>, <a href="https://x.com/farmerathlete">@farmerathlete</a> on X. No reward is offered. Credit goes to whoever&rsquo;s work is verified. Texts, data and drawings may be reused under <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>, and the code under the MIT licence.</div>
<div class="px"><a href="Contributors.dc.html">Contributors</a><a href="HowItWorks.dc.html">Rules</a><a href="https://github.com/jugglingballsbot/findlostbooks">History on GitHub</a><a href="mailto:antonio@findlostbooks.com">antonio@findlostbooks.com</a></div>
</div>
</footer>"""
DEFAULT_JS = "class Component extends DCLogic {\nrenderVals() {\nreturn {};\n}\n}"
SAMPLE_JS = "class Component extends DCLogic {\nrenderVals() {\nreturn /*SAMPLE*/null/*END*/;\n}\n}"
SAMPLE_HOLE = "/*SAMPLE*/null/*END*/"

# Short ways of writing what many screens print. [[parts:x]] prints a text cut into words, links and italics;
# [[lines:x]] the same for a text of several lines; [[letter:x]] for the lines of a letter, where an address is
# shown whole; [[chip:x]] a status label with its little picture; [[who:x]] words with the name of whoever
# posted them, which is a link to that sender's own page on this site.
PIECE = ('<sc-for list="{{%s}}" as="p"><sc-if value="{{p.s}}">{{p.t}}</sc-if>'
         '<sc-if value="{{p.a}}"><a href="{{p.a}}" rel="nofollow noopener"%s>{{p.t}}</a></sc-if>'
         '<sc-if value="{{p.em}}"><em>{{p.t}}</em></sc-if></sc-for>')
MONO = ' class="mono" style="font-size: 15px; overflow-wrap: anywhere"'
WHO = ('<sc-for list="{{%s}}" as="p"><sc-if value="{{p.s}}">{{p.t}}</sc-if>'
       '<sc-if value="{{p.a}}"><a href="{{p.a}}">{{p.t}}</a></sc-if></sc-for>')
MACROS = {
    "who": lambda x: WHO % x,
    "parts": lambda x: PIECE % (x, ""),
    "lines": lambda x: '<sc-for list="{{%s}}" as="ln">%s<sc-if value="{{ln.br}}"><br></sc-if></sc-for>' % (x, PIECE % ("ln.parts", "")),
    "letter": lambda x: '<sc-for list="{{%s}}" as="ln">%s<sc-if value="{{ln.br}}"><br></sc-if></sc-for>' % (x, PIECE % ("ln.parts", MONO)),
    "item": lambda x: PIECE % (x, MONO),
    "chip": lambda x: ('<sc-if value="{{%s}}"><span class="chip px {{%s.cls}}" style="margin: 2px">'
                       '<sc-if value="{{%s.icon}}"><i class="i {{%s.icon}}" aria-hidden="true"></i></sc-if>{{%s.label}}</span></sc-if>') % (x, x, x, x, x),
}


def macros(text):
    out = re.sub(r"\[\[(\w+):([\w.]+)\]\]", lambda m: MACROS[m.group(1)](m.group(2)), text)
    if "[[" in out:
        raise SystemExit("a [[...]] that is not understood: " + out[out.index("[["):][:60])
    return out


def build(name, title, kind, active, height):
    def rd(ext, default=""):
        p = os.path.join(HERE, "src", name + ext)
        return open(p, encoding="utf-8").read().strip("\n") if os.path.exists(p) else default
    css = BASE_CSS + rd(".css")
    sample = rd(".sample.json")
    js = rd(".js", SAMPLE_JS if sample else DEFAULT_JS)
    if SAMPLE_HOLE in js:
        # The sample is carried inside the script. "<" is written as an escape so that nothing in it can end the script block.
        js = js.replace(SAMPLE_HOLE, "/*SAMPLE*/" + (json.dumps(json.loads(sample), ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c") if sample else "null") + "/*END*/")
    body = macros(rd(".html"))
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
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Jacquard+24&family=Jersey+15&display=swap" rel="stylesheet">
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
