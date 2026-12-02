-- Run after both hostnames serve the same CAPI Worker and Durable Objects.
-- To roll back, exchange old_endpoint and new_endpoint below.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '15s';

do $domain$
declare
  old_endpoint constant text := 'https://capi.enkaelectronics.com.ge/server/order-created';
  new_endpoint constant text := 'https://capi.enkashop.ge/server/order-created';
  definition text := pg_get_functiondef('enka.dispatch_purchases()'::regprocedure);
  old_matches integer := (length(definition) - length(replace(definition, quote_literal(old_endpoint), ''))) / length(quote_literal(old_endpoint));
  new_matches integer := (length(definition) - length(replace(definition, quote_literal(new_endpoint), ''))) / length(quote_literal(new_endpoint));
begin
  if old_matches = 0 and new_matches = 1 then return; end if;
  if old_matches <> 1 or new_matches <> 0 then
    raise exception 'Unexpected purchase dispatcher endpoint. Review the installed definition before retrying.';
  end if;
  execute replace(definition, quote_literal(old_endpoint), quote_literal(new_endpoint));
end
$domain$;

commit;
