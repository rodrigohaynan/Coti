// Como a assistente chama um imóvel ao falar com o cliente: pelo tipo e pelo bairro, nunca pelo código.
// deno-lint-ignore no-explicit-any
type Qualquer = any;
const FEMININO = /^(casa|kitnet|chácara|chacara|sala|loja|cobertura|fazenda)/i;
const FIM = "(?!\\w|[.,]\\d|\\s*(?:m²|m2|metros|mil\\b|%))"; // "115 m²" e "115.000" não são código
const doBairro = (b: string) => (/^(vila|chácara|chacara|cohab|nova|santa|moreninha|avenida)\b/i.test(b) ? "da" : "do");
/** "casa do Jardim Nashville" */
export function nomeDoImovel(i: Qualquer): string {
  const tipo = ({ Comercial: "ponto comercial", Rural: "imóvel rural" } as Record<string, string>)[i.tipo] ?? String(i.tipo || "imóvel").toLowerCase();
  return i.bairro ? `${tipo} ${doBairro(i.bairro)} ${i.bairro}` : tipo;
}
const artigo = (i: Qualquer) => (FEMININO.test(nomeDoImovel(i)) ? "a" : "o");
export const comArtigo = (i: Qualquer) => `${artigo(i)} ${nomeDoImovel(i)}`;

/** Garantia final: se a IA citar o código, troca pelo nome do imóvel. Links ficam como estão. */
export function semCodigo(texto: string, imoveis: Qualquer[]): string {
  let t = texto;
  for (const i of [...imoveis].sort((a, b) => String(b.codigo).length - String(a.codigo).length)) {
    if (!/^[\w-]+$/.test(String(i.codigo ?? "")) || !new RegExp(`(^|[^\\w/])${i.codigo}${FIM}`).test(t)) continue;
    const cod = `(?:c[óo]d(?:igo)?\\.?\\s*(?:n[ºo°.]?\\s*)?)`, nome = nomeDoImovel(i), sabe = () => !!i.bairro && t.toLowerCase().includes(String(i.bairro).toLowerCase());
    t = t.replace(new RegExp(`\\s*\\(\\s*${cod}?${i.codigo}\\s*\\)`, "gi"), "")
      .replace(new RegExp(`\\(\\s*${cod}${i.codigo}\\s*,\\s*`, "gi"), "(")
      .replace(new RegExp(`\\s*,\\s*${cod}${i.codigo}${FIM}`, "gi"), "");
    // "a casa 115", "o imóvel cód. 115", "do imóvel de código 115"
    t = t.replace(new RegExp(`(?<![\\w/])((?:d|n|pel)?[oa]\\s+)?(im[óo]vel|casa|apartamento|sobrado|terreno|kitnet)\\s+(?:(?:de\\s+)?${cod})?${i.codigo}${FIM}`, "gi"), (_, art = "", tipo) => {
      if (sabe()) return `${art}${tipo}`;
      const g = artigo(i), prefixo = art.trim().toLowerCase().slice(0, -1);
      const novo = art ? `${prefixo}${g} ` : "";
      return (/^[A-ZÀ-Ý]/.test(art || tipo) ? (novo + nome).replace(/^./, (c) => c.toUpperCase()) : novo + nome);
    });
    t = t.replace(new RegExp(`(?<![\\w/])${cod}${i.codigo}${FIM}`, "gi"), nome);
  }
  return t;
}
