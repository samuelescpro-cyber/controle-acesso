-- Chamadas feitas pelo botão de ligar do facial (o agente é o ramal da portaria)
create table if not exists public.chamadas (
  id uuid primary key default gen_random_uuid(),
  dispositivo_id uuid references public.dispositivos (id) on delete set null,
  status text not null default 'tocando'
    check (status in ('tocando', 'aberta', 'recusada', 'perdida', 'atendida')),
  iniciada_em timestamptz not null default now(),
  encerrada_em timestamptz,
  foto_path text,
  atendida_por uuid references auth.users (id) on delete set null,
  atendida_por_nome text,
  sip_call_id text
);
create index if not exists chamadas_iniciada_idx on public.chamadas (iniciada_em desc);

alter table public.chamadas enable row level security;
drop policy if exists operadores_tudo on public.chamadas;
create policy operadores_tudo on public.chamadas for all to authenticated
  using (public.eh_operador()) with check (public.eh_operador());

do $$ begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chamadas') then
    alter publication supabase_realtime add table public.chamadas;
  end if;
end $$;
