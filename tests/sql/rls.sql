\set QUIET on
\pset tuples_only on
create temp table results (ok boolean, name text); grant all on results to public;
create function pg_temp.check(n text, ok boolean) returns void language sql as $$ insert into results values (coalesce(ok,false), n) $$;
create function pg_temp.denied(n text, q text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then insert into results values (true, n || '  [' || sqlerrm || ']'); return; end;
  insert into results values (false, n);
end $$;

insert into auth.users (id,email,raw_user_meta_data) values
 ('00000000-0000-0000-0000-00000000000a','ann@example.com','{"full_name":"Ann"}'),
 ('00000000-0000-0000-0000-00000000000b','bob@example.com','{}');
select pg_temp.check('sign-up creates a workspace, owner role and free plan',
  (select count(*) from workspaces)=2 and (select count(*) from workspace_members where role='owner')=2 and (select count(*) from subscriptions where plan='free')=2);
select id as wa from workspaces where owner_id='00000000-0000-0000-0000-00000000000a' \gset
select id as wb from workspaces where owner_id='00000000-0000-0000-0000-00000000000b' \gset
insert into products (workspace_id,title) values (:'wb','Bob secret product');
insert into suppliers (id,workspace_id,name) values ('00000000-0000-0000-0000-0000000000b1',:'wb','Bob supplier');
insert into integration_credentials (workspace_id,provider,secret_encrypted) values (:'wa','shopify','x');
insert into approvals (id,workspace_id,action_type,title,summary,payload,payload_hash,idempotency_key,entity_id,amount) values
 ('00000000-0000-0000-0000-0000000000c1',:'wa','issue_refund','t','s','{"amount":5}','h','k1','00000000-0000-0000-0000-0000000000d1',5);
insert into activity_logs (workspace_id,action,summary) values (:'wa','x','x');

set role authenticated; set request.jwt.claim.sub='00000000-0000-0000-0000-00000000000a';
insert into products (id,workspace_id,title) values ('00000000-0000-0000-0000-0000000000a1',:'wa','Ann product');
insert into orders (id,workspace_id,order_number) values ('00000000-0000-0000-0000-0000000000e1',:'wa','1');
select pg_temp.check('Ann can add and read her own product', (select count(*) from products)=1);
select pg_temp.check('Ann sees only her workspace', (select count(*) from workspaces)=1 and (select count(*) from users)=1);
with u as (update products set title='hacked' where workspace_id=:'wb' returning 1) select pg_temp.check('Ann cannot change Bob''s rows', (select count(*) from u)=0);
with u as (delete from products where workspace_id=:'wb' returning 1) select pg_temp.check('Ann cannot delete Bob''s rows', (select count(*) from u)=0);
select pg_temp.denied('Ann cannot insert into Bob''s workspace', format('insert into products (workspace_id,title) values (%L,%L)', :'wb','x'));
select pg_temp.denied('Ann cannot move a product into Bob''s workspace', format('update products set workspace_id=%L', :'wb'));
select pg_temp.denied('Ann cannot link Bob''s supplier', 'update products set supplier_id=''00000000-0000-0000-0000-0000000000b1''');
select pg_temp.denied('Ann cannot approve through the public API', 'update approvals set status=''approved''');
select pg_temp.denied('Ann cannot create an approval through the public API', format('insert into approvals (workspace_id,action_type,title,summary,payload,payload_hash,idempotency_key) values (%L,''issue_refund'',''t'',''s'',''{}'',''h'',''z'')', :'wa'));
select pg_temp.denied('Ann cannot mark a product as published', 'update products set status=''published''');
select pg_temp.denied('Ann cannot set a store product id', 'update products set external_id=''1''');
select pg_temp.denied('Ann cannot mark an order refunded', 'update orders set status=''refunded''');
select pg_temp.denied('Ann cannot record a supplier order without approval', 'update orders set status=''supplier_ordered''');
select pg_temp.denied('Ann cannot upgrade her own plan', 'update subscriptions set plan=''scale''');
select pg_temp.denied('Ann cannot turn off the emergency stop directly', 'update workspaces set emergency_stop=false');
select pg_temp.denied('Ann cannot make herself a member elsewhere', format('insert into workspace_members values (%L,''00000000-0000-0000-0000-00000000000a'',''owner'')', :'wb'));
select pg_temp.denied('Ann cannot read stored credentials', 'select * from integration_credentials');
select pg_temp.denied('Ann cannot write the audit log', format('insert into activity_logs (workspace_id,action,summary) values (%L,''x'',''x'')', :'wa'));
select pg_temp.denied('Ann cannot reset rate limits', 'select consume_rate_limit(''a'',1,1)');
select pg_temp.denied('Ann cannot give herself usage', format('select consume_usage(%L,''ai'',-100,1)', :'wa'));
reset role;
set role anon; set request.jwt.claim.sub='';
select pg_temp.denied('Signed-out visitors cannot read products', 'select * from products');
reset role;
set role service_role;
select pg_temp.denied('Server cannot skip from pending to executing', 'update approvals set status=''executing''');
select pg_temp.denied('Server cannot edit an approval''s payload', 'update approvals set payload=''{"amount":500}''');
select pg_temp.denied('Server cannot approve without a person', 'update approvals set status=''approved''');
select pg_temp.denied('No duplicate open approval for the same item', format('insert into approvals (workspace_id,action_type,title,summary,payload,payload_hash,idempotency_key,entity_id) values (%L,''issue_refund'',''t'',''s'',''{}'',''h'',''k2'',''00000000-0000-0000-0000-0000000000d1'')', :'wa'));
select pg_temp.denied('Audit log cannot be rewritten', 'update activity_logs set summary=''y''');
update approvals set status='approved', decided_by='00000000-0000-0000-0000-00000000000a', decided_at=now();
update approvals set status='executing'; update approvals set status='executed';
select pg_temp.check('The legal approval path works', (select status='executed' from approvals limit 1));
select pg_temp.denied('An executed approval cannot run again', 'update approvals set status=''executing''');
select pg_temp.check('Rate limit blocks the third hit', consume_rate_limit('k',2,60) and consume_rate_limit('k',2,60) and not consume_rate_limit('k',2,60));
select pg_temp.check('Quota blocks over-use and can be refunded', consume_usage(:'wa','ai',2,2) and not consume_usage(:'wa','ai',1,2) and consume_usage(:'wa','ai',-1,2) and consume_usage(:'wa','ai',1,2));
-- marketing
insert into marketing_settings (workspace_id, enabled, paid_enabled, ad_max, ad_month) values (:'wa', true, true, 20, 50);
insert into products (id, workspace_id, title) values ('00000000-0000-0000-0000-0000000000f1', :'wa', 'Ad product');
insert into ad_videos (id, workspace_id, product_id, style, hook, plan) values ('00000000-0000-0000-0000-0000000000f2', :'wa', '00000000-0000-0000-0000-0000000000f1', 'fix', 'h', '{}');
insert into campaigns (id, workspace_id, name, auto, cap, status) select ('00000000-0000-0000-0000-0000000000e'||i)::uuid, :'wa', 'c'||i, true, 20, 'queued' from generate_series(1,3) i;
insert into campaigns (id, workspace_id, name, auto, cap, status) values ('00000000-0000-0000-0000-0000000000e4', :'wa', 'big', true, 21, 'queued');
insert into track_links (code, workspace_id, kind, platform, url) values ('dgaaaaaaaa', :'wa', 'post', 'facebook', 'https://shop.example/x');
select pg_temp.check('The ad budget lets two through and blocks the third', reserve_ads(:'wa','00000000-0000-0000-0000-0000000000e1')='ok' and reserve_ads(:'wa','00000000-0000-0000-0000-0000000000e2')='ok' and reserve_ads(:'wa','00000000-0000-0000-0000-0000000000e3')='over_month');
select pg_temp.check('One ad cannot cost more than one ad may', reserve_ads(:'wa','00000000-0000-0000-0000-0000000000e4')='over_one');
select pg_temp.check('The same ad cannot be set aside twice', reserve_ads(:'wa','00000000-0000-0000-0000-0000000000e1')='busy');
update campaigns set spend=4, settled=true, status='stopped' where id='00000000-0000-0000-0000-0000000000e2';
select pg_temp.check('A finished ad gives back what it did not spend', reserve_ads(:'wa','00000000-0000-0000-0000-0000000000e3')='ok');
select pg_temp.denied('The limit of a paid ad cannot be raised later', 'update campaigns set cap=500 where id=''00000000-0000-0000-0000-0000000000e1''');
select pg_temp.denied('A stopped ad cannot run again', 'update campaigns set status=''running'' where id=''00000000-0000-0000-0000-0000000000e2''');
select pg_temp.denied('Nothing is called published without the platform id', format('insert into social_posts (workspace_id,video_id,product_id,platform,code,scheduled_at,status) values (%L,''00000000-0000-0000-0000-0000000000f2'',''00000000-0000-0000-0000-0000000000f1'',''tiktok'',''c'',now(),''published'')', :'wa'));
insert into social_posts (workspace_id,video_id,product_id,platform,code,scheduled_at) values (:'wa','00000000-0000-0000-0000-0000000000f2','00000000-0000-0000-0000-0000000000f1','tiktok','c',now());
select pg_temp.denied('One video goes to one platform once', format('insert into social_posts (workspace_id,video_id,product_id,platform,code,scheduled_at) values (%L,''00000000-0000-0000-0000-0000000000f2'',''00000000-0000-0000-0000-0000000000f1'',''tiktok'',''c'',now())', :'wa'));
select pg_temp.check('A click leads to the store', count_click('dgaaaaaaaa')='https://shop.example/x' and count_click('nope') is null);
select pg_temp.check('A click is counted once', (select clicks=1 from track_links where code='dgaaaaaaaa'));
update workspaces set emergency_stop=true where id=:'wa'; insert into campaigns (id, workspace_id, name, auto, cap, status) values ('00000000-0000-0000-0000-0000000000e5', :'wa', 'c5', true, 1, 'queued');
select pg_temp.check('The emergency stop blocks new ad money', reserve_ads(:'wa','00000000-0000-0000-0000-0000000000e5')='stopped'); update workspaces set emergency_stop=false where id=:'wa';
reset role;
set role authenticated; set request.jwt.claim.sub='00000000-0000-0000-0000-00000000000a';
select pg_temp.check('Ann sees her own ads', (select count(*)=1 from ad_videos));
select pg_temp.denied('Ann cannot raise the ad budget from her browser', 'update marketing_settings set ad_month=9999');
select pg_temp.denied('Ann cannot start a paid ad from her browser', 'update campaigns set status=''running'' where auto');
select pg_temp.denied('Ann cannot invent a paid ad', format('insert into campaigns (workspace_id,name,auto,cap) values (%L,''x'',true,5)', :'wa'));
select pg_temp.denied('Ann cannot mark a post published', 'update social_posts set status=''published''');
select pg_temp.denied('Ann cannot set aside ad money', format('select reserve_ads(%L,''00000000-0000-0000-0000-0000000000e5'')', :'wa'));
delete from campaigns where auto; reset role; set role service_role;
select pg_temp.check('A paid ad on the books cannot be deleted by a member', (select count(*)=5 from campaigns where auto)); reset role;
set role authenticated; set request.jwt.claim.sub='00000000-0000-0000-0000-00000000000b';
select pg_temp.check('Bob sees none of the marketing that belongs to Ann', (select count(*)=0 from ad_videos) and (select count(*)=0 from social_posts) and (select count(*)=0 from track_links) and (select count(*)=0 from marketing_settings));
reset role; set role service_role;
select pg_temp.check('A second store is made for the same account', add_store('00000000-0000-0000-0000-00000000000a','Two',2) is not null);
select pg_temp.check('It shares the plan of the first store', (select count(*)=1 from workspaces where owner_id='00000000-0000-0000-0000-00000000000a' and billing_workspace_id=:'wa'));
select pg_temp.check('The plan limit on stores holds', add_store('00000000-0000-0000-0000-00000000000a','Three',2) is null);
insert into products (workspace_id,title,external_id) values (:'wa','L1','gid://shopify/Product/5');
select pg_temp.denied('One listing cannot become two products', format('insert into products (workspace_id,title,external_id) values (%L,''L2'',''gid://shopify/Product/5'')', :'wa'));
reset role; set role authenticated; set request.jwt.claim.sub='00000000-0000-0000-0000-00000000000b';
select pg_temp.denied('Bob cannot add stores from his browser', 'select add_store(''00000000-0000-0000-0000-00000000000b'',''X'',9)');
select pg_temp.denied('Bob cannot rewrite what Shopify last said', format('insert into products (workspace_id,title,synced) values (%L,''x'',''{"price":1}'')', :'wb'));
select pg_temp.denied('Browsers cannot read the health of the app', 'select * from system_health');
reset role; set role service_role; insert into manager_settings (workspace_id) values (:'wa'); insert into manager_items (workspace_id, ref, title, stage) values (:'wa','PID1','x','skipped');
select pg_temp.denied('Full autopilot never takes the same item twice', format('insert into manager_items (workspace_id, ref, title, stage) values (%L,''PID1'',''x'',''write'')', :'wa'));
reset role; set role authenticated; set request.jwt.claim.sub='00000000-0000-0000-0000-00000000000b';
select pg_temp.check('Bob sees nothing of the full autopilot of Ann', (select count(*)=0 from manager_settings) and (select count(*)=0 from manager_items));
set request.jwt.claim.sub='00000000-0000-0000-0000-00000000000a';
select pg_temp.check('Ann sees her full autopilot', (select count(*)=1 from manager_settings));
select pg_temp.denied('Ann cannot switch it on from her browser', 'update manager_settings set enabled=true');
select pg_temp.denied('Browsers cannot read the saved keys', 'select * from app_keys');
select pg_temp.denied('Browsers cannot fake the clock', 'insert into system_health (id) values (''clock'')');
reset role;
select case when ok then 'PASS  ' else 'FAIL  ' end || name from results;
select count(*) filter (where ok) || ' passed, ' || count(*) filter (where not ok) || ' failed' from results;
do $$ begin if exists (select 1 from results where not ok) then raise exception 'RLS tests failed'; end if; end $$;
