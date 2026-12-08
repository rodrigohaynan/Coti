export interface Imovel {
  codigo: string;
  titulo: string;
  finalidade: "venda" | "aluguel";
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
    i.descricao ? `\n${i.descricao}` : null,
    i.link ? `\n🔗 Mais fotos: ${i.link}` : null,
  ];
  return linhas.filter((l) => l !== null && l !== "").join("\n");
}
