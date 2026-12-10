#!/bin/bash
# usage: cmp_render.sh <old .dc.html> <new .dc.html> <label> [height] [state-json]  -> says whether the two render to the same pixels at 1440 wide
cd "$(dirname "$0")"
OLD="$1"; NEW="$2"; L="$3"; H="${4:-4300}"; ST="$5"; [ -z "$ST" ] && ST="{}"
CH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"; P="$PWD/preview"; PROF="${TMPDIR:-/tmp}/findlostbooks-lookcheck-profile"
mkdir -p "$P/cmpin"
cp "$OLD" "$P/cmpin/${L}A.dc.html"; cp "$NEW" "$P/cmpin/${L}B.dc.html"
node preview.js "$P/cmpin/${L}A.dc.html" "$ST" "" >/dev/null || exit 1
node preview.js "$P/cmpin/${L}B.dc.html" "$ST" "" >/dev/null || exit 1
for X in A B; do
"$CH" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 --window-size=1440,$H --virtual-time-budget=6000 --user-data-dir="$PROF" --screenshot="$P/${L}${X}.png" "file://$P/${L}${X}.html" >/dev/null 2>&1
done
python3 - "$P/${L}A.png" "$P/${L}B.png" "$L" <<'PY'
import sys
from PIL import Image, ImageChops
a=Image.open(sys.argv[1]).convert('RGB'); b=Image.open(sys.argv[2]).convert('RGB')
if a.size!=b.size: print(sys.argv[3],'DIFFERENT SIZE',a.size,b.size); sys.exit()
d=ImageChops.difference(a,b).getbbox()
print(sys.argv[3], 'identical pixels' if d is None else 'DIFFERS in box %s'%(d,))
PY
