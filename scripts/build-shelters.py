#!/usr/bin/env python3
"""
Build public/shelters.json from the Delhi Urban Shelter Improvement Board's
public occupancy report (https://www.delhishelterboard.in/occupancy-report/).

For each night shelter: code, name, type, purpose, capacity, last night's
occupancy, the shelter management agency running it and its published contact
number, and the coordinates from the shelter's own detail page.

    python3 scripts/build-shelters.py [cache-folder]

Detail pages are fetched one at a time with a pause, and cached in the folder.
"""

import html
import json
import os
import re
import sys
import time
import subprocess
from datetime import datetime, timezone

BASE = 'https://www.delhishelterboard.in/occupancy-report/'
CACHE = sys.argv[1] if len(sys.argv) > 1 else '.shelter-cache'
OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'shelters.json')
os.makedirs(CACHE, exist_ok=True)


def get(url: str, name: str) -> str:
    path = os.path.join(CACHE, name)
    if os.path.exists(path):
        return open(path, encoding='utf-8', errors='ignore').read()
    # curl uses the system's certificates, which some Python installs lack.
    body = subprocess.run(['curl', '-sSL', '--max-time', '30', '-A', 'Mozilla/5.0 (shelter map builder)', url], check=True, capture_output=True).stdout.decode('utf-8', errors='ignore')
    open(path, 'w', encoding='utf-8').write(body)
    time.sleep(0.4)
    return body


def text(s: str) -> str:
    return re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>', ' ', s))).strip()


def title_case(s: str) -> str:
    s = s.strip().rstrip('.').strip()
    return s if not s.isupper() else s.title()


report = get(BASE, 'occupancy.html')

# Shelter type comes from the section header rows (RCC BUILDING, PORTA CABIN, TENT, ...).
TYPES = ['RCC BUILDING', 'PORTA CABIN', 'SPECIAL DRIVE', 'TEMPORARY BUILDING', 'TENT', 'Summer Shelters']
marks = sorted((m.start(), t) for t in TYPES for m in re.finditer(rf'>\s*{re.escape(t)}\s*<', report))


def type_at(pos: int) -> str:
    current = ''
    for at, t in marks:
        if at < pos:
            current = t
    return current


rows = []
starts = [m.start() for m in re.finditer(r'<tr style="background:#(?:EEFFFF|FFFFEE)">', report)]
for k, start in enumerate(starts):
    # Each shelter row runs to the next one (its pop-up holds a table of its own).
    end = starts[k + 1] if k + 1 < len(starts) else report.find('</table>', report.rfind('View more details'))
    row = report[start:end]
    more = row.find('View more details')
    if more > 0:
        row = row[: row.find('</tr>', more)]
    sid = re.search(r'ns-detail\.php\?nsid=(\d+)', row)
    if not sid or type_at(start) == 'Summer Shelters':
        continue
    cells = re.findall(r'<td[^>]*>(.*?)</td>', re.sub(r'<div id="sp\d+".*?View more details</a>[^<]*</div>', '', row, flags=re.S), re.S)
    code = text(cells[1])
    name = text(re.search(r'spop\(\d+\)">(.*?)</a>', row, re.S).group(1))
    capacity = int(text(cells[3]) or 0)
    nums = [text(c) for c in cells[4:]]
    # Day and night counts for 7 days, oldest first; keep the nights.
    nights = [int(n) if n.isdigit() else None for n in nums[1::2]][:7]
    last_night = next((n for n in reversed(nights) if n is not None), None)
    popup = re.search(r'<div id="sp\d+".*?</table>', row, re.S)
    agency = person = phone = None
    cluster = None
    if popup:
        p = popup.group(0)
        c = re.search(r'Group\s*:\s*&nbsp;\s*([^<]+)', p)
        cluster = text(c.group(1)) if c else None
        a = re.search(r'<td[^>]*>Agency</td><td[^>]*>(.*?)</td><td[^>]*>(.*?)</td><td[^>]*>(.*?)</td>', p, re.S)
        if a:
            agency, person, phone = text(a.group(1)), text(a.group(2)), re.sub(r'\D', '', text(a.group(3)))
    rows.append(
        {
            'nsid': int(sid.group(1)),
            'code': code,
            'name': title_case(name),
            'type': type_at(start),
            'capacity': capacity,
            'lastNight': last_night,
            'nights': nights,
            'cluster': cluster,
            'agency': agency or None,
            'agencyPerson': person or None,
            'agencyPhone': phone if phone and len(phone) >= 10 and set(phone) != {'0'} else None,
        }
    )

print(f'{len(rows)} shelters in the report', file=sys.stderr)

out = []
for i, r in enumerate(rows):
    page = get(f'{BASE}ns-detail.php?nsid={r["nsid"]}', f'ns-{r["nsid"]}.html')
    lat = re.search(r'var lat\s*=\s*([\d.]+)', page)
    lng = re.search(r'var lng\s*=\s*([\d.]+)', page)
    if not (lat and lng):
        continue
    lat, lng = float(lat.group(1)), float(lng.group(1))
    # A few pages have the two the wrong way round.
    if lat > lng:
        lat, lng = lng, lat
    # Skip placeholders and points outside Delhi NCR.
    if not (28.3 < lat < 29.0 and 76.8 < lng < 77.5):
        continue
    detail = text(page)
    # Make sure the page is this shelter's.
    page_code = re.search(r'NS Code (\d+)', detail)
    if not page_code or page_code.group(1) != r['code']:
        print(f'  skipped {r["code"]}: detail page is for {page_code.group(1) if page_code else "?"}', file=sys.stderr)
        continue
    purpose = re.search(r'Purpose (.*?) Area/Build', detail)
    status = re.search(r'Status (\w+)', detail)
    district = re.search(r'Revenue Dist Name (.*?) Revenue Dist Person', detail)
    # The detail page's status lags; a shelter that reported guests last night is open.
    if status and status.group(1).lower() != 'active' and not r['lastNight']:
        continue
    out.append(
        {
            'id': f'dusib-{r["code"]}',
            **{k: v for k, v in r.items() if k != 'nsid'},
            'purpose': purpose.group(1).strip() if purpose else None,
            'district': district.group(1).strip() if district and district.group(1).strip() else None,
            'lat': round(lat, 5),
            'lon': round(lng, 5),
        }
    )
    if i % 25 == 0:
        print(f'  {i + 1}/{len(rows)}', file=sys.stderr)

updated = re.search(r'Report Last Updated on\s+([^<]+)', report)

# Tents pitched side by side share one published point; fan them out a little so each can be tapped.
seen: dict = {}
for o in out:
    key = (o['lat'], o['lon'])
    n = seen.get(key, 0)
    seen[key] = n + 1
    if n:
        import math
        angle = n * 2.4
        o['lat'] = round(o['lat'] + 0.00035 * math.cos(angle) * (1 + n // 6), 5)
        o['lon'] = round(o['lon'] + 0.00035 * math.sin(angle) * (1 + n // 6), 5)
json.dump(
    {
        'source': BASE,
        'reportUpdated': text(updated.group(1)) if updated else None,
        # The nights the seven counts are for, oldest first (column heads read DD/MM/YYYY).
        'dates': [f'{y}-{m}-{d}' for d, m, y in re.findall(r'<td colspan="2">\s*(\d{2})/(\d{2})/(\d{4})\s*</td>', report[report.find('Capacity</td>'):][:2000])][:7],
        'built': datetime.now(timezone.utc).isoformat(timespec='minutes'),
        'helpline': {'tollFree': '14461', 'whatsapp': '9871013284', 'controlRoom': ['011-23378789', '011-23370560']},
        'shelters': out,
    },
    open(OUT, 'w', encoding='utf-8'),
    ensure_ascii=False,
    separators=(',', ':'),
)
print(f'wrote {len(out)} shelters to {os.path.normpath(OUT)}', file=sys.stderr)
