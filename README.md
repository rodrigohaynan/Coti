# Cotidiana Atende

Atendimento por WhatsApp com **robô de triagem + painel para a equipe**, feito para
atender várias empresas no mesmo sistema (corretores, imobiliárias, escritórios de
advocacia…). Usa a **API oficial da Meta (WhatsApp Cloud API)**: sem mensalidade de
plataforma, só o custo por mensagem cobrado pela própria Meta.

## O que já faz

- **Multiempresa**: cada empresa tem seu número, equipe, robô e dados — isolados por RLS no banco.
- **Robô por segmento** pronto para usar:
  - *Imobiliário*: comprar / alugar / anunciar → tipo → região → faixa → forma de pagamento → lead.
  - *Jurídico*: novo atendimento / meu processo → área → nome → lead (sem pedir detalhes do caso, por sigilo).
- **“Cód. 123” no WhatsApp** → o robô responde na hora com a ficha e a foto do imóvel.
  O painel gera o link `wa.me` pronto para bio, posts e stories.
- **Painel** (celular e computador): conversas em tempo real, fila, assumir/devolver ao robô,
  respostas rápidas (`/atalho`), envio de ficha de imóvel, fotos/áudios recebidos,
  funil de leads/casos, cadastro de imóveis, editor do roteiro com **simulador**.
- **Regras da Meta respeitadas**: janela de 24h (fora dela, só modelo aprovado),
  assinatura do webhook validada, reentregas ignoradas, status ✓ ✓✓ lida.
- Comandos do cliente a qualquer momento: `atendente` (chama uma pessoa) e `menu` (recomeça).

## Estrutura

```
supabase/
  migrations/                 banco (tabelas, RLS, funções)
  functions/
    whatsapp-webhook/         recebe mensagens/status da Meta e roda o robô
    enviar-mensagem/          envio pelo painel (texto, ficha de imóvel, template)
    configurar-canal/         liga um número de WhatsApp a uma empresa
    midia/                    entrega ao painel fotos/áudios/documentos recebidos
    _shared/                  motor de fluxos, cliente WhatsApp, fluxos padrão
painel/                       painel web estático (Netlify)
scripts/gerar-painel.ts       gera painel/motor.js e painel/modelos.json
```

## Passo a passo para colocar no ar

### 1. Supabase
1. Crie um projeto (região **São Paulo**).
2. Na sua máquina, com a [CLI do Supabase](https://supabase.com/docs/guides/cli):
   ```bash
   supabase link --project-ref SEU_REF
   supabase db push
   cp supabase/functions/.env.exemplo supabase/functions/.env   # preencha
   supabase secrets set --env-file supabase/functions/.env
   supabase functions deploy whatsapp-webhook --no-verify-jwt
   supabase functions deploy enviar-mensagem
   supabase functions deploy configurar-canal
   supabase functions deploy midia
   ```
3. Em *Authentication → Providers*, deixe **Email** ativo.

### 2. Meta (WhatsApp Cloud API)
1. Em **developers.facebook.com** crie um app do tipo *Empresa* e adicione o produto **WhatsApp**.
2. Em *WhatsApp → Configuração da API* anote o **Phone number ID** e o **WABA ID**.
   Para testar, a Meta fornece um número de teste; depois adicione o número definitivo.
3. **Token permanente**: *Configurações do negócio → Usuários do sistema* → crie um usuário
   admin, atribua o app e a conta do WhatsApp e gere um token com as permissões
   `whatsapp_business_messaging` e `whatsapp_business_management`.
4. **Webhook**: em *WhatsApp → Configuração*:
   - URL: `https://SEU_REF.supabase.co/functions/v1/whatsapp-webhook`
   - Token de verificação: o mesmo `WA_VERIFY_TOKEN` do passo 1
   - Assine o campo **messages**.
5. `WA_APP_SECRET` fica em *Configurações do app → Básico → Chave secreta do app*.

> **Número que já usa no celular:** um número cadastrado direto na API deixa de funcionar
> no app. Para usar app + API no mesmo número (Coexistência), o caminho é o cadastro
> incorporado (Embedded Signup) — previsto para a fase de venda a outras empresas.
> No começo, use o número de teste ou um chip novo.

### 3. Painel (Netlify)
1. Novo site a partir deste repositório (o `netlify.toml` já publica a pasta `painel`).
2. Em *Environment variables* crie `SUPABASE_URL` e `SUPABASE_ANON_KEY`.
3. Abra o painel, crie sua conta, cadastre a empresa e, em **Ajustes**, conecte o número
   (Phone number ID, WABA ID e token).

Para rodar o painel localmente: copie `painel/config.exemplo.js` para `painel/config.js`
e rode `deno task servir-painel`.

## Desenvolvimento

```bash
deno task test     # testes (motor, WhatsApp e webhook de ponta a ponta)
deno task check    # checagem de tipos das Edge Functions
deno task painel   # regenera painel/motor.js e painel/modelos.json após mudar o robô
```

## Custos

- **Plataforma**: só o Supabase (plano gratuito atende o começo) e o Netlify (gratuito).
- **Meta**: cobrança por mensagem entregue, conforme a categoria (marketing, utilidade,
  serviço) e o país. Confira a tabela atual em
  [whatsappbusiness.com/pt-br/products/platform-pricing](https://whatsappbusiness.com/pt-br/products/platform-pricing/).

## Próximas fases

- **Instagram**: comentário → DM e respostas de direct no mesmo painel.
- **Venda para outras empresas**: cadastro como Tech Provider da Meta + Embedded Signup
  (o cliente conecta o próprio número com poucos cliques, inclusive em Coexistência).
- Convite de membros da equipe pelo painel, horário de atendimento e mensagem fora do expediente.
- Lembretes por modelo de utilidade (visitas, audiências, prazos).

## Assistentes por tipo de empresa

O segmento da empresa decide quem atende (`_shared/segmentos.ts`):

| Segmento | Atende o cliente | Secretária da equipe |
| --- | --- | --- |
| `imobiliario` | `agente.ts` | `secretaria.ts` |
| `juridico` | `juridico.ts`: acolhe, anota o caso, marca consulta, avisa urgência. Não orienta, não promete, não puxa conversa parada (OAB) | `equipe.ts` |
| `geral` | `vendas.ts`: dúvidas, orçamento, pedido | `equipe.ts` |

- **Quem comanda:** tabela `assistente_pessoas`. Cada telefone tem uma função: `negocio` ou `pessoal` (`pessoal.ts`). O que é pessoal é separado por telefone.
- **Sistema da empresa:** tabela `conectores` e `_shared/conector.ts`. O contrato está em [docs/conector.md](docs/conector.md).
- **Liberar a IA:** ela usa a chave de quem opera o sistema. Quem está em `operadores` ativa pela aba Assistente.
- **Painel:** abas Assistente e Agenda em `painel/assistente.js`.

## Robô com IA (imobiliário)

Com o segredo `ANTHROPIC_API_KEY` no Supabase, o robô das empresas do segmento imobiliário conversa em
texto livre (Claude): consulta imóveis, reserva visita, preenche a ficha do CRM, lê foto e PDF e chama o
corretor com resumo e aviso no celular. Sem a chave, com a IA desligada ou em caso de falha no início da
conversa, segue o roteiro de botões.

| Segredo | Para quê |
| --- | --- |
| `ANTHROPIC_API_KEY` | liga a IA |
| `GROQ_API_KEY` | transcreve áudios (opcional) |
| `IA_MODELO` | troca o modelo (padrão `claude-haiku-5-5`) |
| `IA_ESPERA_MS` | espera para juntar mensagens seguidas (padrão 6000) |

Código: `_shared/agente.ts` (regras e ferramentas), `_shared/conversa_ia.ts` (WhatsApp), `_shared/avisos.ts`
(Web Push) e `robo-ia` (ações do CRM). O roteiro jurídico não usa IA.

A chave é paga por você, então só vale para empresas listadas em `ia_empresas`:
`insert into ia_empresas values ('<id da empresa>');`

## Instagram Direct

As mensagens são lidas pela Conversations API a cada 30 segundos (`instagram-sincronizar`, chamada pelo
`pg_cron`), porque a Meta só entrega webhooks com o app publicado. O token é colado no CRM (Integrações):
o do login unificado não expira, e o do login do Instagram é renovado sozinho. Só entram mensagens posteriores à conexão; quem já conversava antes fica com o corretor.
Se a resposta sai pelo aplicativo do Instagram, o robô deixa a conversa. Código: `_shared/instagram.ts`.

O agendamento é criado uma vez no SQL Editor (a chave fica em `instagram_agendador`):

```sql
insert into instagram_agendador (chave) values (encode(extensions.gen_random_bytes(32), 'hex'));
select cron.schedule('instagram', '30 seconds', $$
  select net.http_post(
    url := 'https://<projeto>.supabase.co/functions/v1/instagram-sincronizar',
    headers := jsonb_build_object('x-chave', (select chave from public.instagram_agendador)),
    body := '{}'::jsonb)
  where exists (select 1 from public.canais_whatsapp where tipo = 'instagram' and ativo) $$);
select cron.schedule('limpar-agendador', '17 4 * * *',
  $$ delete from cron.job_run_details where end_time < now() - interval '2 days' $$);
```
