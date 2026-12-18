// =====================================================================
// Avisos no celular (Web Push), só com WebCrypto: RFC 8291 (cifra) e
// RFC 8292 (VAPID). As chaves são criadas no primeiro uso.
// =====================================================================
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

export interface Aviso {
  titulo: string;
  texto: string;
  cliente?: string; // abre a conversa deste cliente no CRM
}
export interface Aparelho {
  endpoint: string;
  p256dh: string;
  auth: string;
}

type Bytes = Uint8Array<ArrayBuffer>;
const CURVA = { name: "ECDSA", namedCurve: "P-256" };
const texto = (s: string) => new TextEncoder().encode(s) as Bytes;
const b64 = (b: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const deB64 = (s: string) =>
  Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)) as Bytes;
const juntar = (...partes: Uint8Array[]) => {
  const tudo = new Uint8Array(partes.reduce((n, p) => n + p.length, 0));
  let em = 0;
  for (const p of partes) {
    tudo.set(p, em);
    em += p.length;
  }
  return tudo as Bytes;
};

/** Só serviços de aviso conhecidos, para a função não chamar endereços quaisquer. */
export function enderecoValido(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === "https:" && !u.port && !u.username &&
      /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)$/
        .test(u.hostname);
  } catch {
    return false;
  }
}

async function chaves(db: SupabaseClient): Promise<{ publica: string; privada: JsonWebKey }> {
  const ler = () => db.from("avisos_chaves").select("publica, privada").maybeSingle();
  const { data } = await ler();
  if (data) return data;
  const par = await crypto.subtle.generateKey(CURVA, true, ["sign", "verify"]) as CryptoKeyPair;
  const nova = {
    publica: b64(await crypto.subtle.exportKey("raw", par.publicKey)),
    privada: await crypto.subtle.exportKey("jwk", par.privateKey),
  };
  const { error } = await db.from("avisos_chaves").insert(nova);
  if (!error) return nova;
  const { data: outra } = await ler(); // outra requisição criou primeiro
  if (!outra) throw error;
  return outra;
}
export const chavePublica = async (db: SupabaseClient) => (await chaves(db)).publica;

async function derivar(material: Bytes, salt: Bytes, info: Bytes, tamanho: number): Promise<Bytes> {
  const k = await crypto.subtle.importKey("raw", material, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, tamanho * 8));
}

export async function cifrar(conteudo: string, aparelho: Aparelho): Promise<Bytes> {
  const ecdh = { name: "ECDH", namedCurve: "P-256" };
  const destino = deB64(aparelho.p256dh);
  const efemera = await crypto.subtle.generateKey(ecdh, true, ["deriveBits"]) as CryptoKeyPair;
  const origem = new Uint8Array(await crypto.subtle.exportKey("raw", efemera.publicKey));
  const publica = await crypto.subtle.importKey("raw", destino, ecdh, false, []);
  const segredo = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: publica }, efemera.privateKey, 256),
  );
  const ikm = await derivar(segredo, deB64(aparelho.auth), juntar(texto("WebPush: info\0"), destino, origem), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16)) as Bytes;
  const cek = await derivar(ikm, salt, texto("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await derivar(ikm, salt, texto("Content-Encoding: nonce\0"), 12);
  const k = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const cifrado = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, k, juntar(texto(conteudo), new Uint8Array([2]))),
  );
  const registro = new Uint8Array([0, 0, 16, 0]); // 4096
  return juntar(salt, registro, new Uint8Array([origem.length]), origem, cifrado);
}

async function autorizacao(endpoint: string, c: { publica: string; privada: JsonWebKey }): Promise<string> {
  const corpo = b64(texto(JSON.stringify({ typ: "JWT", alg: "ES256" }))) + "." + b64(texto(JSON.stringify({
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: "mailto:cotidianasolucoes@gmail.com",
  })));
  const k = await crypto.subtle.importKey("jwk", c.privada, CURVA, false, ["sign"]);
  const ass = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, k, texto(corpo));
  return `vapid t=${corpo}.${b64(ass)}, k=${c.publica}`;
}

/** Avisa todos os aparelhos da empresa. Nunca lança erro: aviso não pode derrubar o atendimento. */
export async function avisar(db: SupabaseClient, empresaId: string, aviso: Aviso): Promise<number> {
  try {
    const { data } = await db.from("avisos_aparelhos").select("endpoint, p256dh, auth").eq("empresa_id", empresaId);
    const aparelhos = (data ?? []) as Aparelho[];
    if (!aparelhos.length) return 0;
    const c = await chaves(db);
    const conteudo = JSON.stringify({
      titulo: aviso.titulo.slice(0, 80),
      texto: aviso.texto.slice(0, 300),
      cliente: aviso.cliente ?? "",
    });
    const envios = await Promise.all(aparelhos.map(async (a) => {
      if (!enderecoValido(a.endpoint)) return 0;
      const r = await fetch(a.endpoint, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(10000),
        headers: {
          Authorization: await autorizacao(a.endpoint, c),
          "Content-Encoding": "aes128gcm",
          "Content-Type": "application/octet-stream",
          TTL: "86400",
          Urgency: "high",
        },
        body: await cifrar(conteudo, a),
      }).catch(() => null);
      await r?.body?.cancel();
      // aparelho desinstalado ou permissão retirada
      if (r?.status === 404 || r?.status === 410) await db.from("avisos_aparelhos").delete().eq("endpoint", a.endpoint);
      return r?.ok ? 1 : 0;
    }));
    return envios.reduce((n: number, x) => n + x, 0);
  } catch (e) {
    console.error("Falha ao avisar", e);
    return 0;
  }
}
