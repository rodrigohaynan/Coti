# Conector do Cotidiana Atende

Liga a assistente ao sistema da empresa (CRM, pedidos, jurídico). O sistema continua dono dos dados: a assistente pergunta na hora e nada é copiado.

## Como funciona

1. No painel, em **Assistente › Sistema**, o dono informa o endereço do sistema e recebe uma **chave**. Ela aparece uma vez só.
2. A chave é guardada no sistema, em variável de ambiente (ex.: `ATENDE_CHAVE`). Nunca no código nem no navegador.
3. Em **Testar ligação**, o Atende chama `apresentar` e liga a assistente às ferramentas informadas. Mudou uma ferramenta? Teste de novo.

Tudo é `POST` com JSON, por HTTPS, com resposta em até 12 segundos e 60 KB.

## Assinatura (obrigatório conferir)

| Cabeçalho | Conteúdo |
| --- | --- |
| `x-atende-momento` | segundos desde 1970 |
| `x-atende-assinatura` | `sha256=` + HMAC-SHA256, em hexadecimal, de `momento + "." + corpo` com a chave |

Recuse com **401** se a assinatura não bater ou se o momento tiver mais de 5 minutos.

## 1. `apresentar`

Recebe `{ "acao": "apresentar", "versao": 1 }` e devolve o que a assistente pode fazer (até 20 ferramentas):

```json
{
  "nome": "Pedidos Ever Clean",
  "ferramentas": [
    {
      "nome": "buscar_produtos",
      "descricao": "Consulta o catálogo com preço e estoque para este cliente. Use antes de falar de qualquer produto.",
      "campos": { "type": "object", "properties": { "busca": { "type": "string", "description": "Nome ou tipo do produto" } } },
      "grava": false,
      "quem": "todos"
    }
  ]
}
```

- `descricao` é o que a IA lê para decidir quando usar. Capriche.
- `campos` é um JSON Schema de objeto.
- `grava: true` (padrão) para o que muda algo. No teste do painel, essas não são chamadas.
- `quem`: `cliente`, `equipe` (só para quem comanda a assistente) ou `todos`.

## 2. `usar`

```json
{
  "acao": "usar", "versao": 1, "ferramenta": "buscar_produtos", "dados": { "busca": "papel toalha" },
  "quem": "cliente",
  "contato": { "telefone": "5567999990000", "canal": "whatsapp", "nome": "João" },
  "conversa": "id da conversa", "teste": false
}
```

Devolva qualquer JSON curto. Para explicar uma falha à assistente, devolva 200 com `{ "erro": "Pedido não encontrado" }`.

### Mandar um PDF

Para a pessoa receber um PDF como documento na conversa, inclua `arquivos` (até 3):

```json
{ "pedido": "EC-25", "pdf_do_pedido": "https://seusistema.com.br/pdf/abc", "arquivos": [{ "url": "https://seusistema.com.br/pdf/abc", "nome": "Pedido EC-25.pdf" }] }
```

- O Atende baixa e envia antes do texto da assistente. O endereço precisa ser do mesmo domínio do conector, em HTTPS, sem redirecionamento, com um PDF de até 10 MB.
- Quem tiver o endereço abre o arquivo: use um código longo e impossível de adivinhar.
- `arquivos` não chega à IA. Ela recebe `arquivos_enviados` ou `arquivos_nao_enviados`. Devolva o link também fora de `arquivos`: é o que ela manda se o envio falhar, no Direct do Instagram e na retomada.
- Só devolva `arquivos` quando for para mandar. Consulta que se repete na conversa mandaria o PDF de novo.

## Regras de segurança

- **Decida o que mostrar por `contato.telefone`**, que vem confirmado pela Meta. O que está em `dados` foi escrito pela IA a partir da conversa e pode ser tentativa de ver dado de outra pessoa.
- `telefone` é `null` no Instagram e no teste: nesse caso, devolva só o que é público.
- O WhatsApp pode entregar o celular sem o nono dígito. Compare o DDD e os 8 últimos dígitos.
- Devolva o mínimo: sem CPF inteiro, senha, custo ou margem.
- Em gravação, use `conversa` e `dados` para não registrar duas vezes o mesmo pedido.

## Exemplo (Netlify Function, Node 20)

```js
import { createHmac, timingSafeEqual } from "node:crypto";

const assinaturaOk = (req, corpo) => {
  const momento = req.headers.get("x-atende-momento") ?? "";
  if (Math.abs(Date.now() / 1000 - Number(momento)) > 300) return false;
  const certa = Buffer.from("sha256=" + createHmac("sha256", process.env.ATENDE_CHAVE).update(`${momento}.${corpo}`).digest("hex"));
  const veio = Buffer.from(req.headers.get("x-atende-assinatura") ?? "");
  return certa.length === veio.length && timingSafeEqual(certa, veio);
};

export default async (req) => {
  const corpo = await req.text();
  if (!process.env.ATENDE_CHAVE || !assinaturaOk(req, corpo)) return new Response("não autorizado", { status: 401 });
  const p = JSON.parse(corpo);
  if (p.acao === "apresentar") return Response.json({ nome: "Meu sistema", ferramentas: [/* ... */] });
  if (p.ferramenta === "buscar_produtos") return Response.json({ itens: await buscar(p.dados.busca, p.contato.telefone) });
  return Response.json({ erro: "Ferramenta desconhecida" });
};
```
