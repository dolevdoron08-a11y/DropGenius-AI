-- The clock: wakes DropGenius AI every 5 minutes so orders keep moving. Not needed if the server has CLOCK=on. Run once in Supabase > SQL Editor.
-- First change the two values marked CHANGE ME. CRON_SECRET must be the same as on your server.
create extension if not exists pg_cron;
create extension if not exists pg_net;
select vault.create_secret('https://CHANGE-ME.example.com', 'dropgenius_url');
select vault.create_secret('CHANGE ME', 'dropgenius_cron_secret');
select cron.schedule('dropgenius-autopilot', '*/5 * * * *', $$
  select net.http_get(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'dropgenius_url') || '/api/cron/autopilot',
    headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'dropgenius_cron_secret')),
    timeout_milliseconds := 280000);
$$);
-- To stop it: select cron.unschedule('dropgenius-autopilot');
