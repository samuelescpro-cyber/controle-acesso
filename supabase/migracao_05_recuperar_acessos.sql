-- =====================================================================
-- Migração 05: acessos recuperados do aparelho sem duplicar
-- rec_no = número do registro dentro do aparelho. Com ele, o agente pode
-- reenviar os acessos de quando estava desligado sem criar repetidos.
-- Pode rodar de novo sem problema.
-- =====================================================================
alter table public.eventos add column if not exists rec_no bigint;
create unique index if not exists eventos_aparelho_registro_idx on public.eventos (dispositivo_id, rec_no);
