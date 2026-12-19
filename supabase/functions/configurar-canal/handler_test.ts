// deno-lint-ignore-file no-explicit-any
import { deepStrictEqual as igual, ok as assert } from "node:assert";
import { BancoFalso } from "../_shared/teste/banco_falso.ts";
Deno.env.set("WA_GRAPH_BASE", "https://graph.teste");
const { configurar } = await import("./handler.ts");

Deno.test({ name: "número novo: registra, assina o webhook e aposenta o de teste", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const db = new BancoFalso();
  db.linhas("canais_whatsapp").push(
    { id: "velho", empresa_id: "emp", phone_number_id: "11111", waba_id: "99999", ativo: true },
    { id: "insta", empresa_id: "emp", phone_number_id: "22222", tipo: "instagram", ativo: true },
    { id: "alheio", empresa_id: "outra", phone_number_id: "33333", ativo: true },
  );
  let chamadas: string[] = [], recusa = 0;
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: any, init?: any) => {
    const caminho = String(url).replace("https://graph.teste/", "").split("?")[0].split("/").filter((p) => !/^v\d/.test(p)).join("/");
    chamadas.push(`${init?.method ?? "GET"} ${caminho}`);
    if (caminho.endsWith("register") && recusa) return Response.json({ error: { code: recusa, message: "x" } }, { status: 400 });
    return Response.json({ display_phone_number: "+55 67 90000-0000", verified_name: "Rodrigo", success: true });
  }) as any;
  try {
    const corpo = { empresa_id: "emp", phone_number_id: " 44444 ", waba_id: "55555", access_token: "tok", pin: "123456", substituir: true };
    const pedir = (extra: any = {}, papel = "dono") => configurar(db as any, papel, { ...corpo, ...extra });
    igual((await pedir({}, "atendente")).status, 403);
    igual((await pedir({ phone_number_id: "(67) 9000" })).dados.erro, "codigos");
    igual((await pedir({ pin: "12" })).dados.erro, "pin");
    igual((await pedir({ phone_number_id: "33333" })).status, 409);
    igual(chamadas, []); // nada foi pedido à Meta
    recusa = 133005;
    const r = await pedir();
    assert(r.status === 400 && r.dados.mensagem.includes("PIN"));
    igual(db.linhas("canais_whatsapp").filter((c) => c.ativo).length, 3); // o atual continua ligado
    recusa = 0;
    chamadas = [];
    igual((await pedir()).status, 200);
    igual(chamadas, ["GET 44444", "POST 44444/register", "POST 55555/subscribed_apps"]);
    igual(db.linhas("canais_whatsapp").filter((c) => c.empresa_id === "emp" && c.ativo).map((c) => c.phone_number_id), ["22222", "44444"]);
    chamadas = [];
    igual((await pedir({ pin: undefined, substituir: undefined })).status, 200); // só troca do token: não registra de novo
    assert(!chamadas.some((c) => c.includes("register")));
  } finally {
    globalThis.fetch = original;
  }
} });
