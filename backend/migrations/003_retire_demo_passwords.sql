-- The demo accounts used to have fixed passwords that were published with the source code.
-- They now have no password that anybody knows: people enter a demo account through the demo
-- sign-in (POST /api/auth/demo-login), which works only while demo mode is on.
--
-- This replaces the stored hash of every existing demo account with a well-formed value built
-- from random bytes, which no password produces, and ends the sessions that were opened with the
-- old passwords (token_version). The change is written to the audit log. New demo data is created
-- with random passwords from the start (services/demo/seed.ts), so on a new database nothing changes.
with changed as (
  update users
     set password_hash = 'scrypt$32768$8$1$'
           || translate(encode(uuid_send(gen_random_uuid()), 'base64'), E'+/=\n', '-_')
           || '$'
           || translate(encode(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()), 'base64'), E'+/=\n', '-_'),
         token_version = token_version + 1,
         updated_at = now()
   where is_demo
  returning id
)
insert into audit_log (user_name, user_role, action, entity_type, entity_label, summary)
select 'System', 'System', 'update', 'user', 'Demo logins',
       'Replaced the published passwords of the demo logins (' || count(*) || ') with passwords that nobody knows'
  from changed
having count(*) > 0;