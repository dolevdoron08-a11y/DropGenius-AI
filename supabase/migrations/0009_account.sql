-- Accounts: when someone confirms a new sign-in email, the app's own copy follows, so reports go to the right address.
create or replace function private.handle_email_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin update public.users set email = new.email where id = new.id; return new; end $$;
revoke execute on function private.handle_email_change() from public;
drop trigger if exists on_auth_user_email on auth.users;
create trigger on_auth_user_email after update of email on auth.users
  for each row when (new.email is not null and new.email is distinct from old.email) execute function private.handle_email_change();
update public.users u set email = a.email from auth.users a where a.id = u.id and a.email is not null and a.email is distinct from u.email;
