"""Publish only synthetic simulation output, outside the repository."""
import csv
import json
import statistics
import sys
from pathlib import Path

root = Path(sys.argv[1]).resolve()
if root.is_relative_to(Path(__file__).resolve().parents[3]):
    raise ValueError("Output must be outside the checkout")


def table(name, data):
    with (root / (name + '.csv')).open('x', newline='') as f:
        w = csv.DictWriter(f, list(data[0]))
        w.writeheader()
        for row in data:
            w.writerow({k: json.dumps(v) if isinstance(v, list) else v for k, v in row.items()})


intro = [json.loads(line) for line in (root / 'intro').open()]
players = [r for r in intro if 'profile' in r]
worlds = [r for r in intro if 'profile' not in r]
visits = json.loads((root / 'visits').read_text())
service = [json.loads(line) for line in (root / 'recovery').open()]
assert [len(t) for t in [players, worlds, visits, service]] == [450, 36, 150, 300]
assert len({(p['first'], p['profile'], p['seed']) for p in players}) == len(players)
assert all(r['finish'] and not r['rejected'] for r in worlds)
assert all(p['automated'] == (min(p['returnOre']) > 0) for p in players)
for r in service:
    assert abs(r['generated'] - r['confirmed'] - r['pending'] - r['deferred']) < .01
    assert r['within'] <= r['visible'] <= r['n']
    if r['condition'] not in ('plain', 'jitter'):
        assert abs(r['pending'] - r['recovered'] - r['returnHeld']) < .01
        assert r['replayed'] + r['returnLookups'] == r['lost']
for name, data in [('players', players), ('expeditions', worlds), ('sessions', visits),
                   ('capacity', service)]:
    table(name, data)
summary = []
for price in [200, 75, 15]:
    for profile in ['casual', 'regular', 'dedicated', 'passive', 'extreme']:
        group = [p for p in players if p['first'] == price and p['profile'] == profile]
        assert len(group) == 30
        totals = [sum(p[k] for p in group) for k in ['manual', 'online', 'offline']]
        row = dict(first=price, profile=profile, n=len(group),
                   beforeExit=sum(p['automated'] for p in group),
                   dayOne=sum(p['dayRig'] for p in group),
                   zeroReturn=sum(p['returnOre'][0] == 0 for p in group),
                   meanReturn=[statistics.mean(p['returnOre'][i] for p in group) for i in range(3)],
                   shares=[t / sum(totals) for t in totals])
        for key in ['drill', 'rig', 'choice', 'full']:
            times = [p[key] for p in group if p[key] >= 0]
            row[key] = statistics.median(times) if times else None
        summary.append(row)
table('onboarding', summary)
with (root / 'results.json').open('x') as f:
    json.dump(dict(players=players, worlds=worlds, visits=visits, service=service), f)
