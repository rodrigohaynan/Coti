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
