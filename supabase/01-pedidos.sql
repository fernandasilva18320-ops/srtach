-- =========================================================
-- SRTA. CHIC — PEDIDOS E PAGAMENTOS
-- Cole TUDO isto no Supabase: SQL Editor > New query > Run
-- Pode rodar mais de uma vez sem problema.
-- =========================================================

-- 1) Pedidos
create table if not exists public.orders (
  id               uuid primary key default gen_random_uuid(),
  public_token     uuid not null default gen_random_uuid(),   -- "senha" para o cliente ver o status do pedido
  status           text not null default 'pending'
                   check (status in ('pending','paid','failed','canceled')),
  customer_name    text not null,
  customer_email   text not null,
  customer_phone   text not null,
  address_zip        text,
  address_street     text,
  address_number     text,
  address_complement text,
  address_district   text,
  address_city       text,
  address_state      text,
  subtotal_cents   integer not null check (subtotal_cents >= 0),
  shipping_cents   integer not null default 0 check (shipping_cents >= 0),
  shipping_label   text,
  shipping_company text,
  total_cents      integer not null check (total_cents >= 0),     -- produtos + frete
  payment_provider text,            -- 'mock' ou 'pagarme'
  payment_link_id  text,            -- id do link de pagamento (pl_...)
  payment_url      text,
  provider_order_id text,           -- id do pedido no Pagar.me (or_...)
  created_at       timestamptz not null default now(),
  paid_at          timestamptz
);

-- 2) Itens de cada pedido (o preço fica "congelado" no momento da compra)
create table if not exists public.order_items (
  id               bigint generated always as identity primary key,
  order_id         uuid not null references public.orders(id) on delete cascade,
  product_id       text not null,
  name             text not null,
  unit_price_cents integer not null check (unit_price_cents >= 0),
  quantity         integer not null check (quantity > 0)
);

-- 3) Registro de tudo que o Pagar.me nos avisa (para conferir e depurar)
create table if not exists public.payment_events (
  id               bigint generated always as identity primary key,
  provider         text,
  event_type       text,
  matched_order_id uuid,
  note             text,
  payload          jsonb,
  created_at       timestamptz not null default now()
);

-- (se você já tinha rodado uma versão anterior deste arquivo, estas linhas completam a tabela)
alter table public.orders add column if not exists shipping_cents   integer not null default 0;
alter table public.orders add column if not exists shipping_label   text;
alter table public.orders add column if not exists shipping_company text;

create index if not exists orders_payment_link_idx on public.orders (payment_link_id);
create index if not exists order_items_order_idx   on public.order_items (order_id);

-- 4) SEGURANÇA: ninguém pelo navegador lê nem escreve nestas tabelas.
--    Só as funções do servidor (Vercel), que usam a chave service_role.
alter table public.orders          enable row level security;
alter table public.order_items     enable row level security;
alter table public.payment_events  enable row level security;

revoke all on public.orders         from anon, authenticated;
revoke all on public.order_items    from anon, authenticated;
revoke all on public.payment_events from anon, authenticated;

-- 5) Marcar pedido como pago + baixar estoque, tudo de uma vez e sem repetir.
--    Se o aviso de pagamento chegar duas vezes, o estoque só baixa uma vez.
create or replace function public.mark_order_paid(p_order_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rows integer;
begin
  update public.orders
     set status = 'paid', paid_at = now()
   where id = p_order_id
     and status in ('pending','failed');

  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    return false;   -- já estava pago (ou não existe)
  end if;

  update public.products p
     set stock = greatest(0, coalesce(p.stock, 0) - oi.quantity),
         updated_at = now()
    from public.order_items oi
   where oi.order_id = p_order_id
     and p.id::text = oi.product_id;

  return true;
end;
$$;

revoke execute on function public.mark_order_paid(uuid) from public, anon, authenticated;
grant  execute on function public.mark_order_paid(uuid) to service_role;
