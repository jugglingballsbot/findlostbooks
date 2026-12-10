#!/bin/bash
# usage: shot.sh Name [height] [state-json] [suffix]  -> preview/Name_d.png (desktop 1440) + preview/Name_m.png (phone 390)
cd "$(dirname "$0")"
N="$1"; H="${2:-3000}"; ST="$3"; SUF="$4"; [ -z "$ST" ] && ST="{}"
node preview.js "project/$N.dc.html" "$ST" "$SUF" >/dev/null || exit 1
CH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"; P="$PWD/preview"; PROF="${TMPDIR:-/tmp}/findlostbooks-lookcheck-profile"
"$CH" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 --window-size=1440,$H --virtual-time-budget=6000 --user-data-dir="$PROF" --screenshot="$P/${N}${SUF}_d.png" "file://$P/${N}${SUF}.html" >/dev/null 2>&1
echo "<!doctype html><html><body style='margin:0;background:#888'><iframe src='${N}${SUF}.html' style='width:390px;height:9000px;border:0;display:block;background:#fff'></iframe></body></html>" > "$P/_phone.html"
"$CH" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 --window-size=600,9000 --virtual-time-budget=8000 --allow-file-access-from-files --user-data-dir="$PROF" --screenshot="$P/${N}${SUF}_mraw.png" "file://$P/_phone.html" >/dev/null 2>&1
python3 - "$P" "$N$SUF" <<'PY'
import sys
from PIL import Image
P,N=sys.argv[1],sys.argv[2]
def bottom(im,bg):
    px=im.load(); w,h=im.size
    for y in range(h-1,0,-1):
        if any(px[x,y][:3] not in bg for x in range(0,w,3)): return y
    return 0
bg=((251,248,241),(255,255,255))
d=Image.open(f'{P}/{N}_d.png'); db=bottom(d,bg)
m=Image.open(f'{P}/{N}_mraw.png').crop((0,0,390,9000)); mb=bottom(m,bg)
# widest content x on phone (overflow check)
print(f'{N}: desktop content bottom {db}px of {d.size[1]}; phone content bottom {mb}px')
d.crop((0,0,1440,min(db+40,d.size[1]))).save(f'{P}/{N}_d.png')
n=(mb+40)//1800+1
sheet=Image.new('RGB',(390*n+16*(n-1),1800),(120,120,120))
for i in range(n): sheet.paste(m.crop((0,i*1800,390,min(9000,(i+1)*1800))),(i*406,0))
sheet.save(f'{P}/{N}_m.png')
PY
