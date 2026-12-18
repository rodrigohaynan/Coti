export interface Imovel {
  codigo: string;
  titulo: string;
  finalidade: "venda" | "aluguel";
  condicao?: "novo" | "usado" | "planta" | null;
  uf?: string | null;
  tipo?: string | null;
  bairro?: string | null;
  cidade?: string | null;
  valor?: number | string | null;
  quartos?: number | null;
  area_m2?: number | string | null;
  descricao?: string | null;
  foto_url?: string | null;
  link?: string | null;
}

export function formatarValor(valor: number | string | null | undefined): string | null {
  if (valor === null || valor === undefined || valor === "") return null;
  const n = Number(valor);
  if (!Number.isFinite(n)) return null;
  return n.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
}

/** O preço vale pelo cadastro: tira da descrição a linha de valor copiada do anúncio, que pode estar velha. */
export const semPrecoAntigo = (descricao: string | null | undefined) =>
  descricao?.split("\n").filter((l) =>
    !/^[^\p{L}\d]*(valor|preço)(\s+(de venda|do imóvel|à vista|total))?\s*:?\s*R\$\s*[\d.,]+(\s*mil)?[^\p{L}\d]*$/iu.test(l)
  ).join("\n").trim();

/** Ficha do imóvel em texto de WhatsApp (negrito com *asteriscos*). */
export function fichaDoImovel(i: Imovel): string {
  const valor = formatarValor(i.valor);
  const local = [i.bairro, i.cidade].filter(Boolean).join(" – ");
  const linhas = [
    `🏡 *${i.titulo}*`,
    `Cód. ${i.codigo}${i.tipo ? ` · ${i.tipo}` : ""}`,
    local ? `📍 ${local}` : null,
    valor ? `💰 ${valor}${i.finalidade === "aluguel" ? "/mês" : ""}` : null,
    [i.quartos ? `${i.quartos} quarto${i.quartos > 1 ? "s" : ""}` : null, i.area_m2 ? `${Number(i.area_m2)} m²` : null]
      .filter(Boolean).join(" · ") || null,
    i.descricao ? `\n${valor ? semPrecoAntigo(i.descricao) : i.descricao}` : null,
    i.link ? `\n🔗 Mais fotos: ${i.link}` : null,
  ];
  return linhas.filter((l) => l !== null && l !== "").join("\n");
}

const CATEGORIA: Record<string, string> = { novo: "Comprar novo", planta: "Comprar novo", usado: "Comprar usado" };

/** Variáveis do roteiro preenchidas a partir do imóvel pedido por código. */
export function varsDoImovel(i: Imovel): Record<string, string> {
  const v: Record<string, string> = {
    imovel_codigo: i.codigo,
    imovel: `${i.codigo} – ${i.titulo}`,
    interesse: i.finalidade === "aluguel" ? "Alugar imóvel" : "Comprar imóvel",
  };
  if (i.tipo) v.tipo = i.tipo;
  if (i.bairro || i.cidade) v.regiao = (i.bairro ?? i.cidade)!;
  if (i.quartos) v.quartos = `${i.quartos} quarto${i.quartos > 1 ? "s" : ""}`;
  const valor = formatarValor(i.valor);
  if (valor) v.faixa = valor;
  if (i.valor !== null && i.valor !== undefined && i.valor !== "") v.fin_valor = String(Math.round(Number(i.valor)));
  if (i.cidade) v.fin_cidade = [i.cidade, i.uf].filter(Boolean).join("/");
  if (i.tipo && /terreno|lote/i.test(i.tipo)) v.fin_categoria = "Comprar terreno";
  else if (i.condicao && CATEGORIA[i.condicao]) v.fin_categoria = CATEGORIA[i.condicao];
  return v;
}
