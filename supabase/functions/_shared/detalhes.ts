// Ficha completa do imóvel (imoveis.crm.details e crm.internal). Os nomes são os de dist/ficha.js, no CRM.
import { normalizar } from "./motor.ts";
// deno-lint-ignore no-explicit-any
type Qualquer = any;
type Campo = [chave: string, tipo: "int" | "num" | "sim" | "texto"];

/** Pode ser dito ao cliente */
export const DETALHES: Record<string, Campo> = {
  "Suítes": ["suites", "int"],
  "Lavabos": ["lavabos", "int"],
  "Vagas de garagem": ["parking", "int"],
  "Vagas cobertas": ["parkingCovered", "int"],
  "Área do terreno (m²)": ["landArea", "num"],
  "Frente do terreno (m)": ["front", "num"],
  "Andar": ["floor", "texto"],
  "Ano de construção": ["yearBuilt", "int"],
  "Estado do imóvel": ["condition", "texto"],
  "Mobília": ["furnished", "texto"],
  "Posição solar": ["sun", "texto"],
  "Condomínio (R$ por mês)": ["condoFee", "num"],
  "IPTU (R$ por ano)": ["iptu", "num"],
  "Aceita financiamento": ["financing", "sim"],
  "Minha Casa Minha Vida": ["mcmv", "sim"],
  "Aceita FGTS": ["fgts", "sim"],
  "Aceita permuta": ["trade", "sim"],
  "Aceita pets": ["pets", "sim"],
  "Disponível a partir de": ["availableFrom", "texto"],
  "Garantias do aluguel": ["guarantee", "texto"],
  "Documentação": ["docs", "texto"],
  "Habite-se": ["habitese", "sim"],
  "Ocupação": ["occupancy", "texto"],
  "CEP": ["cep", "texto"],
  "Complemento": ["complement", "texto"],
  "Nome do condomínio": ["condoName", "texto"],
  "Ponto de referência": ["reference", "texto"],
};
/** Só do corretor: nunca chega ao robô que atende clientes */
export const INTERNOS: Record<string, Campo> = {
  "Proprietário": ["owner", "texto"],
  "Telefone do proprietário": ["ownerPhone", "texto"],
  "Valor mínimo aceito": ["minPrice", "num"],
  "Comissão": ["commission", "texto"],
  "Exclusividade": ["exclusive", "sim"],
  "Onde estão as chaves": ["keys", "texto"],
  "Matrícula": ["registry", "texto"],
  "Anotações internas": ["notes", "texto"],
};
export const numeroBR = (v: unknown): number => {
  const s = String(v ?? "").replace(/[^\d.,]/g, "");
  const n = Number(s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : /^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, "") : s) * (/\bmil\b/i.test(String(v)) ? 1000 : 1);
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const comRotulo = (campos: Record<string, Campo>, dados: Qualquer) =>
  Object.fromEntries(Object.entries(campos).map(([rotulo, [k]]) => [rotulo, dados?.[k]]).filter(([, v]) => v));

export const mapaDe = (crm: Qualquer): string | null =>
  Number(crm?.details?.lat) && Number(crm?.details?.lng) ? `https://www.google.com/maps?q=${Number(crm.details.lat)},${Number(crm.details.lng)}` : null;
/** Para o robô: endereço, mapa e detalhes, sem nada interno. */
export function paraCliente(crm: Qualquer) {
  const d = crm?.details ?? {}, detalhes = comRotulo(DETALHES, d);
  return {
    endereco: crm?.address || null,
    mapa: crm?.address || d.geo === "gps" ? mapaDe(crm) : null,
    detalhes: Object.keys(detalhes).length ? detalhes : null,
    caracteristicas: Array.isArray(d.features) && d.features.length ? d.features.join(", ") : null,
  };
}
export const internosDe = (crm: Qualquer) => comRotulo(INTERNOS, crm?.internal);

/** [{campo, valor}] da secretária -> { details, internal } só com o que veio. Valor vazio apaga. */
export function lerCampos(lista: unknown): { details: Qualquer; internal: Qualquer; linhas: string[] } {
  const r = { details: {} as Qualquer, internal: {} as Qualquer, linhas: [] as string[] };
  for (const x of Array.isArray(lista) ? lista.slice(0, 40) : []) {
    const interno = x?.campo in INTERNOS, campo = DETALHES[x?.campo] ?? INTERNOS[x?.campo];
    if (!campo) continue;
    const bruto = String(x.valor ?? "").trim();
    const v = campo[1] === "int" ? Math.round(numeroBR(bruto)) : campo[1] === "num" ? numeroBR(bruto) : campo[1] === "sim" ? (/^s/i.test(bruto) ? "Sim" : /^n/i.test(bruto) ? "Não" : "") : bruto.slice(0, 300);
    (interno ? r.internal : r.details)[campo[0]] = v || "";
    r.linhas.push(`${x.campo}${interno ? " (só você vê)" : ""}: ${v || "vazio"}`);
  }
  return r;
}
export const juntarCampos = (antes: Qualquer, novos: Qualquer) => Object.fromEntries(Object.entries({ ...(antes ?? {}), ...novos }).filter(([, v]) => v !== "" && v !== null && !(Array.isArray(v) && !v.length)));
export function juntarCaracteristicas(antes: unknown, novas: unknown): string[] {
  const saida = Array.isArray(antes) ? [...antes] : [];
  for (const n of Array.isArray(novas) ? novas : []) {
    const t = String(n).trim().slice(0, 60);
    if (t && !saida.some((x) => normalizar(x) === normalizar(t))) saida.push(t);
  }
  return saida.slice(0, 60);
}

const simples = (v: unknown) => normalizar(String(v ?? "")).replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
/** Ponto no mapa a partir do endereço (OpenStreetMap). Falha não impede de salvar: devolve null. */
export async function localizar(i: { endereco?: string; bairro?: string; cidade?: string; uf?: string }): Promise<Qualquer | null> {
  if (!i.endereco || !i.cidade) return null;
  const num = i.endereco.match(/(?:,|\s)\s*(?:n[ºo°.]?\s*)?(\d{1,5})\b/)?.[1] ?? "";
  const rua = i.endereco.replace(/,.*$/, "").replace(num ? new RegExp(`\\s+(?:n[ºo°.]?\\s*)?${num}\\b.*$`) : /$^/, "").trim();
  const q = new URLSearchParams({ format: "jsonv2", limit: "5", countrycodes: "br", addressdetails: "1", street: [num, rua].filter(Boolean).join(" "), city: i.cidade, ...(i.uf ? { state: i.uf } : {}) });
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/search?${q}`, { headers: { "User-Agent": "CRM Rodrigo Amaral Imoveis (rodrigoamaralimoveis.com.br)" }, signal: AbortSignal.timeout(8000) });
    const l = r.ok ? await r.json() : [];
    if (!Array.isArray(l) || !l.length) return null;
    const b = simples(i.bairro).split(" ").at(-1);
    const x = (b && l.find((y: Qualquer) => simples(y.display_name).includes(b))) || l[0];
    return { lat: Number(Number(x.lat).toFixed(6)), lng: Number(Number(x.lon).toFixed(6)), geo: x.address?.house_number ? "numero" : "rua" };
  } catch {
    return null;
  }
}
