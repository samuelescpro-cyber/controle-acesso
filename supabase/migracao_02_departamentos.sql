-- =====================================================================
-- Migração 02: departamentos
-- Rode no Supabase (SQL Editor) se o banco foi criado antes desta versão.
-- Pode rodar de novo sem problema.
-- =====================================================================
create table if not exists public.departamentos (
  id uuid primary key default gen_random_uuid(),
  nome text not null unique,
  criado_em timestamptz not null default now()
);

alter table public.pessoas
  add column if not exists departamento_id uuid references public.departamentos (id) on delete set null;
create index if not exists pessoas_departamento_idx on public.pessoas (departamento_id);

-- Quem já tinha "setor" preenchido ganha o departamento com o mesmo nome
insert into public.departamentos (nome)
select distinct trim(setor) from public.pessoas where coalesce(trim(setor), '') <> ''
on conflict (nome) do nothing;
update public.pessoas p set departamento_id = d.id
from public.departamentos d
where p.departamento_id is null and trim(p.setor) = d.nome;

-- Mudar departamento não precisa regravar o rosto nos aparelhos:
-- a data de atualização só muda quando algo que vai para o aparelho muda.
drop trigger if exists pessoas_atualizado on public.pessoas;
create trigger pessoas_atualizado
  before update of codigo, nome, ativo, valido_ate, foto_path on public.pessoas
  for each row execute function public.marcar_atualizado();

alter table public.departamentos enable row level security;
drop policy if exists operadores_tudo on public.departamentos;
create policy operadores_tudo on public.departamentos for all to authenticated
  using (public.eh_operador()) with check (public.eh_operador());
grant select, insert, update, delete on public.departamentos to authenticated;
