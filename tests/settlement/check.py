"""Run from repository root. No host SQL URL, ports, data volumes or external networks."""
import concurrent.futures as futures
import json, math, secrets, subprocess
from pathlib import Path

assert __debug__, 'assertions required'
docker = ['docker', '--host=unix:///var/run/docker.sock']
here = Path(__file__).parent
migrations = sorted(Path('sql/migrations').glob('*.sql'))
old = '\n'.join(p.read_text() for p in migrations if p.name.startswith('20261228'))
new = '\n'.join(p.read_text() for p in migrations if p.name.startswith('20261230'))
def run(args, body='', fail=None):
    p = subprocess.run(args, input=body, text=True, capture_output=True, timeout=120)
    if fail:
        assert p.returncode and fail in p.stderr, (p.stdout, p.stderr)
    elif p.returncode:
        raise RuntimeError(p.stderr)
    return p.stdout.strip()

def sql(body, fail=None):
    return run(cmd+['psql','-XqAt','-U','postgres','-v','ON_ERROR_STOP=1','-f','-'],body,fail)

def legacy():
    sql('begin;'+old+"""
    SELECT * FROM public.record_dig_raw('old','legacy',4096);
    UPDATE players SET credit_at=now()+interval '1 minute' WHERE player_uid='legacy';
    SELECT * FROM public.record_dig_raw('old-zero','legacy',10);
    commit;""")
    for broken in ["INSERT INTO dig_zero_receipts VALUES('old','legacy',1,1);",
                   'UPDATE players SET total_meters=1;', 'UPDATE world_state SET total_depth_meters=0;']:
        sql('begin;'+broken+new,'Legacy receipt reconciliation failed')
    sql("create role prior_caller; grant execute on function public.record_dig_raw to prior_caller")
    sql('begin;'+new+'commit;')
    assert sql("select has_function_privilege('prior_caller','public.record_dig_raw(text,text,integer,bigint)','EXECUTE')")=='t'
    assert sql('select receipts,meters,recorded_raw,zero_receipts,players from economy.legacy_audit')=='1|4096|4096|1|1'
    assert sql("select world_generation,depth_ticks,verified_power from world_state,players")=='1|2199023255552|0'
    assert sql("select already_applied from record_dig_raw('old-zero','legacy',10)")=='t'
    sql("select settle_v1('a',1,'new',10,null)",'REFRESH_REQUIRED')
    assert sql("select accepted_delta_meters from record_dig_raw('active','fresh',1)")=='1'
    sql("create role outsider; set role outsider; select read_v1('profile','legacy');",'permission denied')
    sql("set role outsider; select * from economy.receipts;",'permission denied')
    print('Migration succeeded with legacy data, 3 inconsistent migrations refused, legacy replay/write and ACL checks passed')

def fresh(g):
    # Synthetic transition only inside this process's ephemeral database.
    sql(f"""begin;
    update economy.expeditions set writable=false,archived_ticks=w.depth_ticks
      from world_state w where generation=w.world_generation;
    insert into economy.expeditions values({g},1,0,null,true);
    update world_state set world_generation={g},depth_ticks=0,total_depth_meters=0,
      active_count=0,unique_count=0,clock_ms=0,peak=1,anchor_ms=0,world_revision=0;
    commit;""")

def parity():
    script=run(['node_modules/.bin/tsx',str(here/'parity.ts')])
    sql("begin; create temporary table disposable_parity(marker int);"+(here/'parity.sql').read_text()+script+'rollback;')
    print('894 pinned BigInt cases including 275 server cases checked against migrated PostgreSQL')
    samples=[(l,at,t+1) for l in [0,13,14,15,48,49,50,65,250,536,1247,1684,10000,100000,500000000]
             for t in [0,.35,30,299.9,300,601,7200,43200,86400] for at in ['null',0]]
    for base in [14,49]:
        for k in range(1,101):
            l=math.floor((1.15**k-1)*base/.15)
            samples.extend([(l,0,86400),(l+1,0,86400)])
    assert len(samples)==670
    rows=','.join(f'({a},{b},{c})' for a,b,c in samples)
    source=next(p for p in migrations if 'offline_allowance' in p.name).read_text()
    code=source[source.index('    IF miner.credit_at IS NULL'):source.index('    permitted :=')]
    decl=source[source.index('  elapsed DOUBLE'):source.index('  permitted INTEGER')]
    sql(f"""do $$ declare miner record; v record; settled_at timestamptz; p_auth_time bigint:=1;
      actual record; budget economy.budgets; {decl}
      begin for v in select * from (values {rows}) s(l,a,t) loop
      retention:=0;
      select v.l::bigint lifetime_raw_power,to_timestamp(v.a) credit_at,to_timestamp(1) created_at,
        32.25::float8 manual_credit,71.125::float8 drone_credit into miner;
      settled_at:=to_timestamp(v.t);
      {code}
      budget.lifetime_raw_power:=v.l; budget.credit_at:=miner.credit_at;
      budget.manual_credit:=32.25; budget.drone_credit:=71.125;
      select * into actual from economy.allowance(budget,settled_at,0,miner.created_at,p_auth_time);
      if actual.manual is distinct from manual or actual.drone is distinct from drone
        then raise exception 'allowance mismatch %',v; end if;
      end loop; end $$;""")
    print('670 migrated allowance pairs exactly equal to historical SQL')

def dig(uid,key,raw=10,g=2):
    return f"select settle_v1('{uid}',{g},'{key}',{raw},null);"

def verify_receipt(r):
    # Immutable SQL facts used to derive the HTTP claim, including zero credit.
    applied, surplus, deferred = (r[k] for k in ('appliedRawPower','surplusRawPower','deferredRawPower'))
    assert r['requestedRawPower']==applied+surplus+deferred
    assert r['verifiedRawPower']==applied+surplus
    assert bool(r['claimId'])==(deferred>0)
    assert bool(r['eventId'])==(applied>0)==(int(r['deltaTicks'])>0)
    assert not surplus or applied>0

def race(*commands, refusal=None):
    # Hold the contested row briefly to encourage overlapping waits.
    def client(s):
        p = subprocess.run(cmd+['psql','-XqAt','-U','postgres','-v','ON_ERROR_STOP=1','-f','-'],
            input="begin; set local lock_timeout='10s';"+s+";commit;",text=True,capture_output=True,timeout=30)
        if p.returncode:
            assert refusal and refusal in p.stderr, p.stderr
            return ''
        return p.stdout.strip()
    with futures.ThreadPoolExecutor(len(commands)+1) as pool:
        lock=pool.submit(sql,"begin; select * from world_state for update; select pg_sleep(0.6); commit;")
        import time
        time.sleep(.1)
        responses=list(pool.map(client,commands))
        lock.result()
    return [json.loads(x) for x in responses if x]

def snapshots():
    # Hold an old MVCC snapshot across an independently committed mutation.
    with subprocess.Popen(cmd+['psql','-XqAt','-U','postgres','-v','ON_ERROR_STOP=1'],
                          stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as reader:
        def query(statement):
            reader.stdin.write(statement+'\n')
            reader.stdin.flush()
            return json.loads(reader.stdout.readline())
        view = "select jsonb_build_array(read_v1('world'),read_v1('community'),read_v1('profile','metadata'));"
        prior=query("begin isolation level repeatable read; "+view)
        sql(dig('metadata','newer'))
        pending=query(view)
        assert pending==prior
        reader.stdin.write('commit;\n')
        reader.stdin.close()
        assert reader.wait(timeout=10)==0
    current=json.loads(sql(view))
    for old_read,new_read in zip(pending,current):
        assert int(new_read['world']['worldRevision'])>int(old_read['world']['worldRevision'])
    assert current[2]['profile']['expeditionDigPower']=='20'
    assert pending[2]['profile']['expeditionDigPower']=='10'
    print('Three delayed MVCC snapshots remained distinguishable across independent connections')

def correctness():
    sql(dig('legacy','old'),'Conflict')
    sql(dig('legacy','old-zero'),'Conflict')
    sql("select * from record_dig_raw('fenced','legacy',1)",'REFRESH_REQUIRED')
    assert sql("select already_applied from record_dig_raw('old','legacy',4096)")=='t'
    sql("select * from reroll_player_callsign('legacy')",'REFRESH_REQUIRED')
    # Inject after each table mutation. Compare full state before retry.
    state="""select md5(string_agg(x,'|' order by x)) from ("""+' union all '.join(
        f'select row_to_json(t)::text x from {table} t' for table in
        ['world_state','players','economy.budgets','economy.members','economy.receipts'])+') s;'
    before=sql(state)
    for table,op in [('economy.budgets','insert'),('economy.members','insert'),('economy.budgets','update'),
                     ('public.players','insert'),('public.players','update'),('public.world_state','update'),
                     ('economy.receipts','insert')]:
        sql(f"""begin; create function inject() returns trigger language plpgsql as $$
          begin raise exception 'injected'; end $$;
          create trigger inject after {op} on {table} for each row execute function inject();"""
          +dig('failure','retry'),'injected')
        assert sql(state)==before
    sql("update economy.expeditions set opened_ms=floor(extract(epoch from now())*1000)-86400000 where generation=2")
    first=json.loads(sql(dig('failure','retry',12000)))
    verify_receipt(first['receipt'])
    assert first['receipt']['appliedRawPower']==4096 and first['receipt']['deferredRawPower']==7904
    assert json.loads(sql(dig('failure','retry',12000)))['receipt']==first['receipt']
    assert sql("select read_v1('receipts','b','retry',2)->'receipt'")=='null'
    sql("update economy.receipts set applied=0",'Immutable receipt')
    assert sql("select read_v1('receipts','failure','retry',2)->'receipt'->>'deferredRawPower'")=='7904'
    print('7 injected transaction failures rolled back, retry and lost ACK lookup passed')
    rs=race(*([dig('same','burst')]*8))
    assert len(rs)==8 and sum(not r['alreadyApplied'] for r in rs)==1
    assert all(r['receipt']==rs[0]['receipt'] for r in rs)
    assert len(race(dig('a','shared'),dig('b','shared'),refusal='Conflict'))==1
    assert len(race(dig('c','amount'),dig('c','amount',11),refusal='Conflict'))==1
    sql(dig('third','shared'),'Conflict')
    sql(dig('c','amount',12),'Conflict')
    # Fix a shared allowance clock without changing the production function.
    sql("""insert into economy.budgets(generation,uid,credit_at,manual_credit)
      values(2,'devices',now()+interval '1 hour',100);""")
    rs=race(dig('devices','phone',100),dig('devices','desktop',100))
    assert sorted(x['receipt']['appliedRawPower'] for x in rs)==[0,100]
    for r in rs:
        verify_receipt(r['receipt'])
        assert json.loads(sql(dig('devices',r['receipt']['submissionId'],100)))['receipt']==r['receipt']
    rs=race(dig('metadata','edit'),"select edit_v1('metadata',2,'set_country','PH')")
    p=json.loads(sql("select read_v1('profile','metadata')"))['profile']
    assert p['countryCode']=='PH' and p['expeditionDigPower']=='10' and p['accountRevision']=='2'
    assert len(rs)==2
    snapshots()
    sql("update world_state set depth_ticks=35000::bigint*536870912-1,total_depth_meters=34999")
    rs=race(dig('one','boundary1'),dig('two','boundary2'))
    assert len(rs)==2 and sql("select count(*) from economy.receipts where before_ticks<35000::bigint*536870912 and after_ticks>=35000::bigint*536870912")=='1'
    print('Duplicate, owner collision, amount collision, device, metadata and Crust crossing races passed')
    sql("update world_state set depth_ticks=3420404580351999,total_depth_meters=6370999")
    rs=race(*(dig('end'+str(i),'last'+str(i),12000) for i in range(6)),refusal='Closed')
    assert len(rs)==1
    r=rs[0]['receipt']
    verify_receipt(r)
    assert [r[k] for k in ('appliedRawPower','surplusRawPower','deferredRawPower')]==[1,4095,7904]
    assert rs[0]['profile']['expeditionDigPower']=='1' and rs[0]['profile']['lifetimeDigPower']=='4096'
    winner=dig('end'+r['submissionId'][4:],r['submissionId'],12000)
    assert json.loads(sql(winner))['receipt']==r
    assert json.loads(sql("select read_v1('receipts','failure','retry',2)"))['receipt']==first['receipt']
    sql(dig('late','late'),'Closed')
    sql("select * from record_dig_raw('fenced','legacy',10)",'REFRESH_REQUIRED')
    fresh(3)
    assert json.loads(sql(winner))['receipt']==r
    sql(dig('late','late'),'REFRESH_REQUIRED')
    assert sql('select depth_ticks,active_count from world_state')=='0|0'
    assert sql("select read_v1('receipts','failure','retry',2)->>'receiptPhase'")=='archived'
    sql("update economy.expeditions set opened_ms=floor(extract(epoch from now())*1000) where generation=3")
    next_ack=json.loads(sql("select settle_v1('failure',3,'restart',12000,1)"))
    assert next_ack['receipt']['appliedRawPower']==4096
    assert next_ack['profile']['lifetimeDigPower']=='8192'
    assert next_ack['profile']['expeditionDigPower']=='4096'
    assert next_ack['world']['worldGeneration']==3
    history=json.loads(sql("select read_v1('history','failure')"))['receipts']
    assert history==[next_ack['receipt'],first['receipt']]
    assert history[0]['claimId']!=history[1]['claimId']
    assert json.loads(sql("select read_v1('receipts','failure','retry',3)"))['receipt'] is None
    assert json.loads(sql("select read_v1('receipts','failure','retry',2)"))['receipt']==first['receipt']
    print('Immutable partial, zero, positive and surplus dispositions, closed and archived recovery passed')
    sql("update economy.expeditions set writable=false where generation=3")
    sql(dig('late','paused',10,3),'Paused')
    assert json.loads(sql(winner))['receipt']==r
    print('Terminal race, closure, archived duplicate and stale-generation fence passed')

def bench():
    sql((here/'bench.sql').read_text())
    for g,label in enumerate(['sequential','distinct','duplicate','shared','expiry','boundary','terminal'],4):
        fresh(g)
        if label=='expiry':
            sql(f"""insert into economy.budgets(generation,uid,score,lifetime_raw_power)
               select {g},i::text,1,1 from generate_series(1,50001)i;
               insert into economy.members select {g},i::text,case when i<=1000 then 0
                 else floor(extract(epoch from now())*1000) end from generate_series(1,50001)i;
               update world_state set unique_count=50001,active_count=50001;
               analyze economy.members; analyze economy.budgets; analyze economy.receipts;""")
            sql("""begin;
              update economy.members set positive_ms=floor(extract(epoch from now())*1000) where generation=8;
              select settle_v1('extra',8,'overcap',1,null);
              do $$ begin
                if not exists(select from world_state where active_count=50002 and peak=50000)
                  then raise exception 'pricing cap erased participants'; end if;
              end $$; rollback;""")
            for query in ["select uid from economy.members where generation=8 and positive_ms<100000",
                          "select * from economy.receipts where submission_id='retry'",
                          "select uid,score from economy.budgets where generation=8 and score>0 order by score desc,uid limit 20"]:
                print(sql('explain (analyze,buffers) '+query))
        if label in ['boundary','terminal']:
            edge=35000 if label=='boundary' else 6371000
            sql(f"update world_state set depth_ticks={edge}::bigint*536870912-1,total_depth_meters={edge}-1")
        clients=1 if label=='sequential' else 8
        n=240 if label!='terminal' else 24
        run(cmd+['sh','-c','cat >/tmp/load.sql'],f"SELECT measure('{label}',{g});")
        log=run(cmd+['pgbench','-U','postgres','-n','-c',str(clients),'-t',str(n//clients),'-f','/tmp/load.sql',
                     '-l','--log-prefix=/tmp/'+label,'postgres'])
        samples=run(cmd+['sh','-c','cat /tmp/'+label+'.*'])
        times=sorted(float(row.split()[2])/1000 for row in samples.splitlines())
        assert len(times)==n
        print(label, next(l for l in log.splitlines() if l.startswith('tps =')), 'transaction ms',
              [times[math.ceil(n*p)-1] for p in [.5,.95,.99,1]])
        print(sql(f"""select percentile_disc(array[.5,.95,.99]) within group(order by wait_ms),
              percentile_disc(array[.5,.95,.99]) within group(order by body_ms),
              count(*) filter(where outcome='new'),count(*) filter(where outcome='replay'),
              count(*) filter(where outcome='closed') from samples where label='{label}'"""))
        if label=='expiry':
            assert sql("select active_count from world_state")=='49241'
        totals=sql(f"select sum(requested),sum(applied),sum(surplus),sum(deferred) from economy.receipts where generation={g}")
        print('requested|applied|surplus|deferred',totals)
        a,b,c,d=map(int,totals.split('|'))
        assert a==b+c+d and a==(10 if label in ['duplicate','terminal'] else n*10)

if __name__=='__main__':
    cid=run(docker+['run','--pull=never','--network','none','--rm','-d','-e',
                     'POSTGRES_PASSWORD='+secrets.token_hex(24),'postgres:16-alpine'])
    cmd=docker+['exec','-i',cid]
    try:
        run(cmd+['sh','-c','until pg_isready -h 127.0.0.1 -U postgres; do sleep .2; done'])
        legacy()
        fresh(2)
        parity()
        correctness()
        bench()
    finally:
        run(docker+['rm','-f',cid])
