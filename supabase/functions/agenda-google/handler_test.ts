// deno-lint-ignore-file no-explicit-any
import { deepStrictEqual as igual, ok as assert } from "node:assert";
import { BancoFalso } from "../_shared/teste/banco_falso.ts";
const { tratar } = await import("./handler.ts");
const { sincronizarTudo } = await import("./agenda.ts");

const par = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]) as CryptoKeyPair;
const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey("pkcs8", par.privateKey))))}\n-----END PRIVATE KEY-----\n`;

Deno.test({ name: "agenda google: liga, cria, muda, cancela e apaga sem duplicar", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const db = new BancoFalso(), eventos = new Map<string, any>(), pedidos: string[] = [];
  let papel = "reader", falhar = 0;
  const original = globalThis.fetch;
  globalThis.fetch = (async (u: any, i: any = {}) => {
    const url = String(u), id = url.split("/events/")[1], m = i.method ?? "GET";
    if (url.includes("oauth2")) {
      const [a, b, s] = String(i.body.get("assertion")).split(".");
      const bytes = Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (x) => x.charCodeAt(0));
      assert(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", par.publicKey, bytes, new TextEncoder().encode(`${a}.${b}`)));
      return Response.json({ access_token: "tk" });
    }
    assert(url.includes("eu%40gmail.com"));
    if (m !== "GET") pedidos.push(m);
    if (falhar) return Response.json({ error: { message: "x" } }, { status: falhar });
    if (m === "GET") return Response.json({ accessRole: papel });
    if (m === "DELETE") return eventos.delete(id) ? new Response(null, { status: 204 }) : Response.json({}, { status: 410 });
    const c = JSON.parse(i.body);
    if (m === "POST") {
      if (eventos.has(c.id)) return Response.json({}, { status: 409 });
      eventos.set(c.id, c);
    } else if (!eventos.has(id)) return Response.json({}, { status: 404 });
    else eventos.set(id, { ...eventos.get(id), ...c });
    return Response.json({});
  }) as any;
  const agir = (acao: string, x: any = {}) => tratar(db as any, "dono", { empresa_id: "emp", acao, ...x });
  const dia = new Date(Date.now() + 2 * 86400_000).toISOString().slice(0, 10);
  db.linhas("empresas").push({ id: "emp", config: { site: "https://s.com" } });
  db.linhas("crm_clientes").push({ id: "f", empresa_id: "emp", nome: "Ana", telefone: "(67) 99999-0000" });
  db.linhas("imoveis").push({ id: "i", empresa_id: "emp", codigo: "113", titulo: "Casa", bairro: "Centro", cidade: "Campo Grande" });
  const visita: any = { id: "aaaa-bbbb-1", empresa_id: "emp", cliente_id: "f", imovel_id: "i", data: dia, hora: "09:00:00", duracao: 60, status: "A confirmar" };
  db.linhas("crm_visitas").push(visita, { ...visita, id: "velha-1", data: "2020-01-01" });
  try {
    igual((await tratar(db as any, "atendente", { empresa_id: "emp", acao: "conectar" })).status, 403);
    igual((await agir("conectar", { calendario: "eu@gmail.com" })).dados.erro, "chave");
    Deno.env.set("GOOGLE_AGENDA_CHAVE", JSON.stringify({ client_email: "robo@p.iam.gserviceaccount.com", private_key: pem }));
    igual((await agir("situacao")).dados, { email: "robo@p.iam.gserviceaccount.com", conta: null });
    igual((await agir("conectar", { calendario: "nada" })).dados.erro, "email");
    assert((await agir("conectar", { calendario: "eu@gmail.com" })).dados.mensagem.includes("só para leitura"));
    papel = "writer";
    igual((await agir("conectar", { calendario: " Eu@gmail.com " })).dados, { ok: true, erro: null });
    igual([...eventos.keys()], ["aaaabbbb1"]); // a visita antiga não vai
    const e = () => eventos.get("aaaabbbb1");
    igual([e().summary, e().start.dateTime, e().end.dateTime], ["A confirmar: visita Ana · cód. 113", `${dia}T09:00:00`, `${dia}T10:00:00`]);
    pedidos.length = 0;
    await sincronizarTudo(db as any);
    igual(pedidos, []); // nada mudou
    Object.assign(visita, { hora: "14:00:00", status: "Confirmada" });
    falhar = 503;
    await sincronizarTudo(db as any);
    assert(db.linhas("agenda_google_contas")[0].erro);
    falhar = 0;
    await sincronizarTudo(db as any); // a repescagem conserta
    igual([e().summary, e().start.dateTime, db.linhas("agenda_google_contas")[0].erro], ["Visita Ana · cód. 113", `${dia}T14:00:00`, null]);
    await agir("desconectar");
    igual((await agir("conectar", { calendario: "eu@gmail.com" })).dados.erro, null);
    igual(eventos.size, 1); // religar não duplica
    visita.status = "Cancelada";
    await sincronizarTudo(db as any);
    igual(eventos.size, 0);
    visita.status = "Confirmada";
    await sincronizarTudo(db as any);
    igual(eventos.size, 1);
    db.linhas("crm_lembretes").push({ id: "le-1", empresa_id: "emp", texto: "Ligar para a Ana", data: dia, hora: "09:00:00", cancelado: false, cliente_id: "f" });
    await sincronizarTudo(db as any);
    igual([eventos.size, eventos.get("le1").summary, eventos.get("le1").end.dateTime], [2, "⏰ Ligar para a Ana", `${dia}T09:15:00`]);
    db.linhas("crm_lembretes")[0].cancelado = true;
    await sincronizarTudo(db as any);
    igual(eventos.size, 1);
    db.tabelas.crm_visitas = [];
    await sincronizarTudo(db as any);
    igual([eventos.size, db.linhas("agenda_google_eventos").length], [0, 0]);
  } finally {
    globalThis.fetch = original;
    Deno.env.delete("GOOGLE_AGENDA_CHAVE");
  }
} });
