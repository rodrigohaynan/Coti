// Ícones de linha, no mesmo traço.
const D = {
  chat: "M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5Z",
  leads: "M4 5h16M7 12h10M10 19h4",
  casos: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z",
  casa: "M4 11 12 4l8 7M6 10v9h12v-9M10 19v-5h4v5",
  agenda: "M5 6h14a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1ZM4 10h16M8 3v4M16 3v4",
  assistente: "M12 3v3M7 6h10a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3h-3l-3 3v-3H7a3 3 0 0 1-3-3V9a3 3 0 0 1 3-3ZM9 11v2M15 11v2",
  ajustes: "M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4",
  voltar: "M15 5l-7 7 7 7",
  mais: "M12 5.5v.01M12 12v.01M12 18.5v.01",
  enviar: "M5 12h13M12 5l7 7-7 7",
  sair: "M10 5H6a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h4M14 8l4 4-4 4M18 12H9",
  novo: "M12 5v14M5 12h14",
  link: "M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1",
  seta: "M9 6l6 6-6 6",
  abaixo: "M6 9l6 6 6-6",
  fechar: "M6 6l12 12M18 6 6 18",
  empresa: "M4 20V6l8-3v17M12 9h7a1 1 0 0 1 1 1v10M3 20h18M7 9h2M7 13h2M15 13h2M15 16h2",
  celular: "M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM11 18h2",
  camera: "M7 4h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3ZM12 8.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7ZM16.8 7.2v.01",
  raio: "M13 3 5 13h6l-1 8 8-10h-6Z",
  roteiro: "M6 4h5v4H6ZM13 16h5v4h-5ZM8.500 8v7a3 3 0 0 0 3 3H13M8.500 12H13M13 10h5v4h-5Z",
  chave: "M14.500 9.500a4 4 0 1 0-3.900 5L12 13h2v-2h2l1.500-1.500M8 11v.01M14.500 9.500 20 4v3h-2v2",
  cadeado: "M6 11h12v9H6ZM9 11V8a3 3 0 0 1 6 0v3",
  ajuda: "M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18ZM9.500 9.500a2.500 2.500 0 1 1 3.500 2.300c-.7.3-1 .8-1 1.700M12 16.500v.01",
  sino: "M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15ZM10 21h4",
};
export function ic(nome) {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("class", "ic");
  s.setAttribute("aria-hidden", "true");
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p.setAttribute("d", D[nome]);
  if (nome === "mais") p.setAttribute("stroke-width", "3");
  s.append(p);
  return s;
}
