import { deepStrictEqual as igual } from "node:assert";
import { nomeDoImovel, semCodigo } from "./nomes.ts";
const im = [{ codigo: "115", tipo: "Casa", bairro: "Jardim Nashville" }, { codigo: "116", tipo: "Apartamento", bairro: "Vila Quito" }, { codigo: "2", tipo: "Terreno" }];
Deno.test("nome no lugar do código, sem mexer em link, valor nem medida", () => {
  igual(nomeDoImovel(im[1]), "apartamento da Vila Quito");
  for (const [de, para] of [
    ["enviei mais 5 fotos da casa 115.", "enviei mais 5 fotos da casa do Jardim Nashville."],
    ["O imóvel 115 é uma casa no Jardim Nashville", "O imóvel é uma casa no Jardim Nashville"],
    ["saber sobre a casa 115 que", "saber sobre a casa do Jardim Nashville que"],
    ["A casa do Jardim Nashville (cód. 115) é boa", "A casa do Jardim Nashville é boa"],
    ["Fotos do imóvel cód. 116", "Fotos do apartamento da Vila Quito"],
    ["casa no Jardim Nashville, cód. 115. É ela?", "casa no Jardim Nashville. É ela?"],
    ["Veja https://s.com/imovel/115 e o terreno de 115 m²", "Veja https://s.com/imovel/115 e o terreno de 115 m²"],
    ["R$ 115.000, 2 quartos, 2 vagas", "R$ 115.000, 2 quartos, 2 vagas"],
    ["um terreno 115 m²; a casa 115, com quintal", "um terreno 115 m²; a casa do Jardim Nashville, com quintal"],
    ["Código 115?", "casa do Jardim Nashville?"],
  ]) igual(semCodigo(de, im), para);
});
