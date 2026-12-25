-- =====================================================================
-- Migração 03: cópia da lista de usuários de cada aparelho
-- O agente lê a lista do aparelho e grava aqui; o painel mostra e imprime.
-- Pode rodar de novo sem problema.
-- =====================================================================
create table if not exists public.usuarios_aparelho (
  dispositivo_id uuid not null references public.dispositivos (id) on delete cascade,
  user_id text not null,
  nome text,
  tipo int,              -- 0 comum, 1 lista de bloqueio, 2 visitante...
  situacao int,          -- 0 normal, 1 congelado
  autoridade int,        -- 1 administrador, 2 usuário
  valido_de text,
  valido_ate text,
  do_sistema boolean not null default false,   -- cadastrado pelo painel (agente)
  atualizado_em timestamptz not null default now(),
  primary key (dispositivo_id, user_id)
);

alter table public.dispositivos add column if not exists lista_usuarios_em timestamptz;

alter table public.usuarios_aparelho enable row level security;
drop policy if exists operadores_tudo on public.usuarios_aparelho;
create policy operadores_tudo on public.usuarios_aparelho for all to authenticated
  using (public.eh_operador()) with check (public.eh_operador());
grant select, insert, update, delete on public.usuarios_aparelho to authenticated;
