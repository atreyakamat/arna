-- 0077: a sign-in ID changes only to the number on its own profile. Rolled back.
\ir fixtures.sql

update public.profiles set phone_e164 = '+919812311111' where id = '00000000-0000-0000-0000-0000000000b3';
update auth.users set email = '919812311111@phone.arna.internal' where id = (select auth_user_id from public.profiles where id = '00000000-0000-0000-0000-0000000000b3');

select test.fails('L1 not to any other ID',
  $$update auth.users set email = '919999999999@phone.arna.internal' where id = (select auth_user_id from public.profiles where id = '00000000-0000-0000-0000-0000000000b3')$$, '42501');
update public.profiles set phone_e164 = '+919812300000' where id = '00000000-0000-0000-0000-0000000000b3';
update auth.users set email = '919812300000@phone.arna.internal' where id = (select auth_user_id from public.profiles where id = '00000000-0000-0000-0000-0000000000b3');
select test.check('L2 to the number on the profile',
  (select u.email = '919812300000@phone.arna.internal' from auth.users u join public.profiles p on p.auth_user_id = u.id where p.id = '00000000-0000-0000-0000-0000000000b3'));

rollback;
