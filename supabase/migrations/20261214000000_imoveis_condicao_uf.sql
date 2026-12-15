-- Condição (novo/usado/na planta) e UF do imóvel, usados na simulação de financiamento
alter table public.imoveis
  add column if not exists condicao text check (condicao in ('novo', 'usado', 'planta')),
  add column if not exists uf text;
