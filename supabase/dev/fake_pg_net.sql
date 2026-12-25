-- DEV / CI ONLY. A stand-in for the pg_net extension: keeps the requests instead of sending them, like the real one only
-- once the transaction commits. `net.broken = on` makes http_post fail.
create schema net;
create table net.http_request_queue (id bigint generated always as identity primary key, url text, body jsonb);
create table net._http_response (id bigint, status_code int, content text, timed_out boolean, error_msg text, created timestamptz default now());
create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000)
returns bigint language plpgsql as $$
declare r bigint;
begin
  if current_setting('net.broken', true) = 'on' then raise exception 'pg_net is down'; end if;
  insert into net.http_request_queue(url, body) values (http_post.url, http_post.body) returning id into r;
  return r;
end $$;
