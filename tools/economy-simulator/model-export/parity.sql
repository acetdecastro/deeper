-- Read-only DO block. Test harness substitutes integer fixtures into the loop.
BEGIN READ ONLY;
DO $parity$
DECLARE
 prior numeric[]:=ARRAY[]::numeric[]; spent numeric:=0; paid_depth numeric:=0;
 v record; x numeric[]; got numeric[]; q numeric:=1000000000000000000000000;
 u numeric:=536870912; a numeric:=35000*u; b numeric:=2900000*u; e numeric:=6371000*u;
 r numeric; n numeric; f numeric; z numeric; p numeric; s numeric; stop numeric;
 unit numeric; take numeric; left_raw numeric; first_price numeric; j integer; k integer;
BEGIN
 FOR v IN SELECT * FROM (VALUES /*ROWS*/) AS v(ord,op,args,expected) ORDER BY ord LOOP
 x:=v.args;
 CASE v.op
 WHEN 'initial' THEN
 -- opened, now, creation, auth, offer. PostgreSQL LEAST ignores NULL.
 n:=x[2]-greatest(x[1],least(x[2],nullif(x[3],-1),case when x[4]>0 then x[4] end));
 take:=least(x[5],4096+least(7200,greatest(0,div(n,1000)-30)));
 got:=ARRAY[take,x[5]-take,take*div(u,2)];
 WHEN 'expiry' THEN
 -- Positive B follows A. With prior peak one the observation always wins.
 SELECT count(*) INTO n FROM (VALUES (x[1]),(x[2])) AS members(ms)
 WHERE ms>x[2]-86400000 AND ms<=x[2];
 z:=div(u,2);
 p:=div(35*n*(7*a-5*z)+50*a,100*a);
 unit:=div(u+div(p,2),p);
 got:=ARRAY[n,n*q,n,x[2],unit,z+unit];
 WHEN 'replay' THEN
 j:=x[1]::integer;
 IF prior[j] IS NULL THEN
 prior[j]:=least(x[2],4096-spent);
 spent:=spent+prior[j];
 -- At population one and near the surface this tape stays at price 2.
 paid_depth:=paid_depth+prior[j]*div(u,2);
 END IF;
 got:=ARRAY[prior[j],x[2]-prior[j],spent,paid_depth];
 WHEN 'cost' THEN
 n:=(ARRAY[75,200,250])[x[1]::integer+1]; r:=1;
 FOR j IN 1..x[2]::integer LOOP n:=n*116; r:=r*100; END LOOP;
 got:=ARRAY[CASE WHEN x[1]=1 AND x[2]=0 THEN x[3] ELSE div(n,r) END];
 WHEN 'production' THEN
 got:=ARRAY[(100+65*x[1])*10000*x[4],x[2]*1000*x[5],65*x[2]*least(x[6],3600000*(1+x[3]))];
 WHEN 'decay' THEN
 n:=x[2]; f:=999999994388136871991102; r:=q;
 WHILE n>0 LOOP
 IF mod(n,2)=1 THEN r:=div(r*f+div(q,2),q); END IF;
 f:=div(f*f+div(q,2),q); n:=div(n,2);
 END LOOP;
 got:=ARRAY[greatest(r*x[1],least(50000,x[3])*q)];
 WHEN 'dig','burst' THEN
 z:=CASE WHEN v.op='burst' THEN 0 ELSE x[1] END;
 FOR k IN 1..(CASE WHEN v.op='burst' THEN x[1] ELSE 1 END)::integer LOOP
 s:=CASE WHEN v.op='burst' THEN k*q ELSE x[3] END;
 left_raw:=x[2]; first_price:=0;
 WHILE z<e LOOP
 IF z<a THEN stop:=a; n:=35*s*(2*a+5*(a-z));r:=100*q*a;
 ELSIF z<b THEN stop:=b;n:=70*s;r:=100*q;
 ELSE stop:=e;n:=105*s;r:=100*q;END IF;
 p:=greatest(1,div(n+div(r,2),r));
 IF first_price=0 THEN first_price:=p; END IF;
 EXIT WHEN left_raw=0;
 unit:=div(u+div(p,2),p);
 take:=least(left_raw,div(stop-z-1,unit)+1);
 z:=least(stop,z+take*unit);left_raw:=left_raw-take;
 END LOOP;
 END LOOP;
 IF v.op='burst' THEN got:=ARRAY[z]; ELSE got:=ARRAY[first_price,z,z-x[1],x[2]-left_raw,left_raw]; END IF;
 END CASE;
 IF got IS DISTINCT FROM v.expected THEN RAISE EXCEPTION 'Mismatch % % got % expected %',v.op,x,got,v.expected; END IF;
 END LOOP;
END $parity$;
ROLLBACK;
