"""Produce portable tables and an offline dashboard from a complete 5A.3 run."""
import csv
import json
import sys
from pathlib import Path
from statistics import median

here = Path(__file__).resolve().parent
src, out = (Path(p).resolve() for p in sys.argv[1:])
if out.is_relative_to(here.parents[2]):
    raise ValueError("Choose a directory outside the checkout")
out.mkdir(exist_ok=True)
H = 3600000
D = H * 24


def read(name, count):
    rows = [json.loads(line) for p in sorted(src.glob(name)) for line in p.open()]
    if len(rows) != count:
        raise ValueError((name, len(rows), count))
    return rows


def sel(rows, **kw):
    return [r for r in rows if all(r[k] == v for k, v in kw.items())]


def dist(seq):
    a = sorted(v for v in seq if v is not None and v >= 0)
    if not a:
        return [None]*5

    def q(p):
        t = (len(a)-1)*p
        i = int(t)
        return a[i]+(t-i)*(a[min(i+1,len(a)-1)]-a[i])
    return [q(p) for p in [0,.1,.5,.9,1]]


def table(name, rows):
    with (out/(name+'.csv')).open('x', newline='') as f:
        w = csv.DictWriter(f, list(rows[0]))
        w.writeheader()
        for row in rows:
            w.writerow({k: json.dumps(v) if isinstance(v,list) else v for k,v in row.items()})


def compact(row, *omit):
    return {k:v for k,v in row.items() if k not in omit}


worlds = read('base?',324)+read('final?',324)+read('tuned?',324)
pilot = read('pilot',96)
audit = read('audit',1504)
orders = [r for r in audit if 'pattern' in r]
checks = [r for r in audit if 'timing' in r]
service = read('load',480)
agents = read('agency',1800)
returns = read('return',120)
assert len(orders)==1458 and len(checks)==46
assert len({(x['mult'],x['size'],x['window'],x['seed'],x['factor']) for x in worlds})==972
for x in worlds+checks:
    assert 0 < x['crust'] and x['rejected']==0 and (x['finish'] is None or x['crust']<=x['core']<=x['finish'])
for x in service:
    assert abs(x['generated']-x['confirmed']-x['deferred']-x['pending'])<.01
    assert x['within']<=x['visible']<=x['n'] and x['replayed']<=x['lost']
closing = [r['finish'] for r in sel(checks,size=100,event='launch')]
assert len(closing)==10 and all(closing)
points = []
for a in agents:
    if not a['points']:
        continue
    ticks = {'5m':300000,'30m':1800000}
    if a['mode']=='timeline':
        ticks.update({str(day)+'d':day*D for day in [1,3,7,14,28]})
        ticks['end']=closing[(a['seed']-4101)%10]
    for label,t in ticks.items():
        p = next(p for p in reversed(a['points']) if p[0]<=t)
        raw=sum(p[1:4])
        assert raw>0
        points.append(dict(k=a['k'],profile=a['profile'],seed=a['seed'],mode=a['mode'],label=label,
                           t=t,observed=p[0],manual=p[1],online=p[2],offline=p[3],total=raw,
                           shares=[v/raw for v in p[1:4]],levels=p[4:7],active=p[7],ore=p[8]))
profiles=['casual','regular','dedicated','passive','extreme']
progress=[]
for k,profile,mode in sorted({(x['k'],x['profile'],x['mode']) for x in points}):
    sub=sel(points,k=k,profile=profile,mode=mode)
    for label in dict.fromkeys(x['label'] for x in sub):
        rows=sel(sub,label=label)
        total=sum(x['total'] for x in rows)
        progress.append(dict(k=k,profile=profile,mode=mode,label=label,n=len(rows),
                             split=[sum(x[key] for x in rows)/total for key in ['manual','online','offline']],
                             levels=[median(x['levels'][i] for x in rows) for i in range(3)],
                             total=dist(x['total'] for x in rows)))
summary=[]
for mult,n,w,factor in sorted({(x['mult'],x['size'],x['window'],x['factor']) for x in worlds}):
    a=sel(worlds,mult=mult,size=n,window=w,factor=factor)
    b=[x for x in a if x['finish']]
    summary.append(dict(mult=mult,size=n,window=w,factor=factor,n=len(a),complete=len(b),
                        both=sum(12*H<=x['crust']<=24*H and 14*D<=x['finish']<=30*D for x in b),
                        crust=dist(x['crust']/H for x in a),finish=dist(x['finish']/D for x in b),
                        mantle=dist((x['core']-x['crust'])/D for x in b),core=dist((x['finish']-x['core'])/D for x in b)))
journeys=[]
for p in profiles:
    for mode in ['timeline','focus']:
        a=sel(agents,k='final',profile=p,mode=mode)
        stamps=[sorted(set(b[0] for b in x['buys'] if b[0]<=1800000)) for x in a]
        journeys.append(dict(profile=p,mode=mode,first=[dist(x['first'][i] for x in a) for i in range(3)],
                             afford=[dist(x['afford'][i] for x in a) for i in range(3)],
                             choice=dist(x['choice'] for x in a),allThree=dist(x['decision'] for x in a),
                             bought=[sum(0<=x['first'][i]<=1800000 for x in a) for i in range(3)],
                             intervals=dist(t-s for times in stamps for s,t in zip(times,times[1:])),
                             gap=dist(x['gap'] for x in a)))
strategies=[]
for p in profiles:
    play=sel(agents,profile=p,mode='dig')
    idle=sel(agents,profile=p,mode='collect')
    strategies.append(dict(profile=p,stages=[[median(x['stages'][i] for x in sel(agents,profile=p,mode='strategy',strategy=s)) for s in ['drill','rig','capacitor','balanced','roi','long']] for i in range(3)],ratio=dist(x['raw']/y['raw'] for x,y in zip(play,idle,strict=True)),
                           strategies=[median(x['raw'] for x in sel(agents,profile=p,mode='strategy',strategy=s)) for s in ['drill','rig','capacitor','balanced','roi','long']]))
for name,rows in dict(worlds=worlds,pilot=pilot,orders=orders,service=service,returns=returns,
                      validation=[compact(x,'timing') for x in checks],summary=summary,
                      timing=[dict(seed=x['seed'],size=x['size'],event=x['event'],**t) for x in checks for t in x['timing']],
                      people=[compact(a,'points','buys') for a in agents],points=points,progress=progress,
                      journeys=journeys,strategies=strategies).items():
    table(name,rows)
with (out/'results.json').open('x') as f:
    json.dump(dict(worlds=worlds,pilot=pilot,orders=orders,checks=checks,agents=agents,service=service,returns=returns),f,separators=(',',':'))
data=dict(summary=summary,progress=progress,journeys=journeys,strategies=strategies,orders=orders,
          service=service,checks=checks,returns=returns)
with (out/'index.html').open('x') as f:
    f.write((here/'final.html').read_text().replace('/*DATA*/',json.dumps(data,separators=(',',':')).replace('<','\\u003c')))
