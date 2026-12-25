-- =====================================================================
-- Migração 04: horários de acesso
-- Cada horário vira uma "faixa de horário" (AccessTimeSchedule) nos aparelhos.
-- O rosto só abre a porta nas janelas de entrada: chegada (com antecedência
-- até o início + tolerância) e volta do almoço. Sem horário = acesso total.
-- Pode rodar de novo sem problema.
-- =====================================================================
create sequence if not exists public.horario_indice_seq start 1 maxvalue 120;

create table if not exists public.horarios (
  id uuid primary key default gen_random_uuid(),
  nome text not null unique,
  indice int not null unique default nextval('public.horario_indice_seq'), -- posição no aparelho
  dias int[] not null default '{1,2,3,4,5}',   -- 0 domingo ... 6 sábado
  entrada time not null,                       -- início do expediente
  saida time,                                  -- fim do expediente (informativo; saída é pelo botão)
  antecedencia_min int not null default 60,    -- pode chegar até X min antes da entrada
  tolerancia_min int not null default 0,       -- atraso aceito depois da entrada
  almoco_inicio time,
  almoco_fim time,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

drop trigger if exists horarios_atualizado on public.horarios;
create trigger horarios_atualizado before update on public.horarios
  for each row execute function public.marcar_atualizado();

alter table public.pessoas
  add column if not exists horario_id uuid references public.horarios (id) on delete set null;

-- Trocar o horário da pessoa precisa regravá-la no aparelho
drop trigger if exists pessoas_atualizado on public.pessoas;
create trigger pessoas_atualizado
  before update of codigo, nome, ativo, valido_ate, foto_path, horario_id on public.pessoas
  for each row execute function public.marcar_atualizado();

alter table public.horarios enable row level security;
drop policy if exists operadores_tudo on public.horarios;
create policy operadores_tudo on public.horarios for all to authenticated
  using (public.eh_operador()) with check (public.eh_operador());
grant select, insert, update, delete on public.horarios to authenticated;
grant usage on sequence public.horario_indice_seq to authenticated;
