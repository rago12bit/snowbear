"""Trim the open Indian Railways dataset (github.com/datameet/railways, CC0)
into small files the app loads on demand.

    python3 scripts/build-rail.py <folder with trains.json, stations.json, schedules.json>

Writes public/rail/index.json (every train: number, name, first and last stop)
and public/rail/t/<first three digits>.json (each train's stops in order:
station code, arrival, departure, day of the run).
"""
import json, os, sys
from collections import defaultdict

src = sys.argv[1]
out = os.path.join(os.path.dirname(__file__), '..', 'public', 'rail')
os.makedirs(os.path.join(out, 't'), exist_ok=True)

def title(s):
    small = {'JN': 'Jn', 'CANTT': 'Cantt', 'TERM': 'Term'}
    return ' '.join(small.get(w, w.capitalize()) for w in s.split())

stations = {}
for f in json.load(open(os.path.join(src, 'stations.json')))['features']:
    p, g = f['properties'], f['geometry']
    stations[p['code']] = [title(p['name']), round(g['coordinates'][1], 4), round(g['coordinates'][0], 4)] if g else [title(p['name']), None, None]

hhmm = lambda v: None if v in (None, 'None') else v[:5]
stops = defaultdict(list)
for s in json.load(open(os.path.join(src, 'schedules.json'))):
    stops[s['train_number']].append(s)
    if s['station_code'] not in stations:
        stations[s['station_code']] = [title(s['station_name']), None, None]

index, chunks = [], defaultdict(dict)
for f in json.load(open(os.path.join(src, 'trains.json')))['features']:
    p = f['properties']
    rows = sorted(stops.get(p['number'], []), key=lambda s: s['id'])
    if len(rows) < 2:
        continue
    index.append([p['number'], p['name'], rows[0]['station_code'], rows[-1]['station_code']])
    chunks[p['number'][:3]][p['number']] = [[s['station_code'], hhmm(s['arrival']), hhmm(s['departure']), s['day']] for s in rows]

used = {code for t in chunks.values() for rows in t.values() for code, *_ in rows}
json.dump(sorted(index), open(os.path.join(out, 'index.json'), 'w'), separators=(',', ':'), ensure_ascii=False)
json.dump({c: stations[c] for c in sorted(used)}, open(os.path.join(out, 'stations.json'), 'w'), separators=(',', ':'), ensure_ascii=False)
for prefix, trains in chunks.items():
    json.dump(trains, open(os.path.join(out, 't', f'{prefix}.json'), 'w'), separators=(',', ':'))
print(len(index), 'trains,', len(used), 'stations,', len(chunks), 'chunks')
