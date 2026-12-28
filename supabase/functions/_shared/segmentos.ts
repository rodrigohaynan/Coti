// Que assistente atende cada tipo de empresa.
import { type Atendente, IMOVEIS_CLIENTE } from "./agente.ts";
import { COMERCIAL, ESCRITORIO } from "./equipe.ts";
import { JURIDICO } from "./juridico.ts";
import { PESSOAL } from "./pessoal.ts";
import { IMOVEIS, type Oficio } from "./secretaria.ts";
import { VENDAS } from "./vendas.ts";

export const atendenteDe = (segmento?: string): Atendente => ({ juridico: JURIDICO, geral: VENDAS } as Record<string, Atendente>)[segmento ?? ""] ?? IMOVEIS_CLIENTE;
export const oficioDe = (segmento: string | undefined, funcao: "negocio" | "pessoal"): Oficio =>
  funcao === "pessoal" ? PESSOAL : ({ juridico: ESCRITORIO, geral: COMERCIAL } as Record<string, Oficio>)[segmento ?? ""] ?? IMOVEIS;
/** Quem assume a conversa, nas frases fixas. */
export const quemAssume = (segmento?: string) => ({ juridico: "o advogado", geral: "a equipe" } as Record<string, string>)[segmento ?? ""] ?? "o corretor";
