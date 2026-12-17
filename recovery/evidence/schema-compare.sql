select 'column',c.relname,a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull::text,coalesce(pg_get_expr(d.adbin,d.adrelid),'')
from pg_class c join pg_attribute a on a.attrelid=c.oid left join pg_attrdef d on d.adrelid=c.oid and d.adnum=a.attnum
where c.relnamespace='public'::regnamespace and c.relkind='r' and a.attnum>0 and not a.attisdropped and c.relname not in ('users','personal_access_tokens','jobs','job_batches','cache','cache_locks','failed_jobs','migrations')
union all
select 'constraint',c.relname,k.conname,contype::text,convalidated::text,replace(pg_get_constraintdef(k.oid),'REFERENCES auth.users(', 'REFERENCES users(') from pg_constraint k join pg_class c on c.oid=k.conrelid where c.relnamespace='public'::regnamespace and c.relname not in ('users','personal_access_tokens','jobs','job_batches','cache','cache_locks','failed_jobs','migrations')
union all
select 'index',tablename,indexname,'','',indexdef from pg_indexes where schemaname='public' and tablename not in ('users','personal_access_tokens','jobs','job_batches','cache','cache_locks','failed_jobs','migrations')
union all
select 'trigger',c.relname,t.tgname,'','',pg_get_triggerdef(t.oid) from pg_trigger t join pg_class c on c.oid=t.tgrelid where c.relnamespace='public'::regnamespace and not t.tgisinternal
order by 1,2,3;
