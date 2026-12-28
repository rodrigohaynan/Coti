// Banco em memória que imita o subconjunto do supabase-js usado pelas
// Edge Functions. Serve só para testes automatizados.
// deno-lint-ignore-file no-explicit-any

type Linha = Record<string, any>;

const FK_DE: Record<string, string> = {
  empresas: "empresa_id",
  contatos: "contato_id",
  canais_whatsapp: "canal_id",
  conversas: "conversa_id",
};

const UNICOS: Record<string, string[][]> = {
  contatos: [["empresa_id", "wa_id"]],
  mensagens: [["wa_message_id"]],
  canais_whatsapp: [["phone_number_id"]],
  canais_segredos: [["canal_id"]],
  crm_clientes: [["empresa_id", "contato_id"]],
  avisos_aparelhos: [["endpoint"]],
  crm_config: [["empresa_id"]],
  assistente_pessoas: [["empresa_id", "fone"]],
  conectores: [["empresa_id"]],
  agenda_google_contas: [["empresa_id"], ["calendario"]],
  agenda_google_eventos: [["visita_id"]],
};

export class BancoFalso {
  tabelas: Record<string, Linha[]> = {};
  rpcs: { nome: string; args: any }[] = [];
  arquivos: Record<string, Uint8Array> = {};
  storage = {
    from: (balde: string) => ({
      upload: (c: string, b: Uint8Array) => (this.arquivos[`${balde}/${c}`] = b, Promise.resolve({ error: null })),
      remove: (cs: string[]) => (cs.forEach((c) => delete this.arquivos[`${balde}/${c}`]), Promise.resolve({ error: null })),
    }),
  };
  private seq = 0;

  linhas(t: string) {
    return (this.tabelas[t] ??= []);
  }
  novoId() {
    return `id-${++this.seq}`;
  }

  from(tabela: string) {
    return new Consulta(this, tabela);
  }

  rpc(nome: string, args: any) {
    this.rpcs.push({ nome, args });
    if (nome === "registrar_entrada") {
      const c = this.linhas("conversas").find((r) => r.id === args.p_conversa);
      if (c) {
        Object.assign(c, {
          ultima_mensagem: args.p_texto,
          ultima_mensagem_em: args.p_quando,
          ultima_entrada_em: args.p_quando,
          nao_lidas: (c.nao_lidas ?? 0) + 1,
        });
      }
    }
    if (nome === "atualizar_status_mensagem") {
      const m = this.linhas("mensagens").find((r) => r.wa_message_id === args.p_wamid);
      if (m) m.status = args.p_status;
    }
    if (nome === "ocupar_robo") {
      const c = this.linhas("conversas").find((r) => r.id === args.p_conversa)!;
      const livre = !c.robo_ocupado_ate || Date.parse(c.robo_ocupado_ate) < Date.now();
      if (livre) c.robo_ocupado_ate = new Date(Date.now() + args.p_segundos * 1000).toISOString();
      return Promise.resolve({ data: livre, error: null });
    }
    if (nome === "somar_uso_robo") {
      const uso = this.linhas("robo_uso");
      const u = uso.find((r) => r.empresa_id === args.p_empresa && r.dia === args.p_dia);
      if (u) u.respostas++;
      else uso.push({ empresa_id: args.p_empresa, dia: args.p_dia, respostas: 1 });
    }
    return Promise.resolve({ data: null, error: null });
  }
}

class Consulta {
  private filtros: ((r: Linha) => boolean)[] = [];
  private colunas = "*";
  private op: "select" | "insert" | "update" | "upsert" | "delete" = "select";
  private dados: Linha | null = null;
  private opcoes: any = {};
  private retornar = false;
  private ordem: [string, number][] = [];
  private maximo = Infinity;

  constructor(private db: BancoFalso, private tabela: string) {}

  select(colunas = "*") {
    this.colunas = colunas;
    this.retornar = true;
    return this;
  }
  insert(dados: Linha) {
    this.op = "insert";
    this.dados = dados;
    return this;
  }
  update(dados: Linha) {
    this.op = "update";
    this.dados = dados;
    return this;
  }
  upsert(dados: Linha, opcoes: any = {}) {
    this.op = "upsert";
    this.dados = dados;
    this.opcoes = opcoes;
    return this;
  }
  eq(c: string, v: any) {
    this.filtros.push((r) => r[c] === v);
    return this;
  }
  neq(c: string, v: any) {
    this.filtros.push((r) => r[c] !== v);
    return this;
  }
  in(c: string, v: any[]) {
    this.filtros.push((r) => v.includes(r[c]));
    return this;
  }
  is(c: string, v: any) {
    this.filtros.push((r) => (r[c] ?? null) === v);
    return this;
  }
  gt(c: string, v: any) {
    this.filtros.push((r) => r[c] != null && r[c] > v);
    return this;
  }
  lt(c: string, v: any) {
    this.filtros.push((r) => r[c] != null && r[c] < v);
    return this;
  }
  ilike(c: string, v: string) {
    const [ini, fim, meio] = [v.startsWith("%"), v.endsWith("%"), v.replace(/^%|%$/g, "").toLowerCase()];
    this.filtros.push((l) => {
      const t = String(l[c] ?? "").toLowerCase();
      return ini && fim ? t.includes(meio) : ini ? t.endsWith(meio) : fim ? t.startsWith(meio) : t === meio;
    });
    return this;
  }
  delete() {
    this.op = "delete";
    return this;
  }
  order(c = "criado_em", o: any = {}) {
    this.ordem.push([c, o.ascending === false ? -1 : 1]);
    return this;
  }
  limit(n: number) {
    this.maximo = n;
    return this;
  }
  maybeSingle() {
    return this.executar("maybe");
  }
  single() {
    return this.executar("single");
  }
  then(res: any, rej: any) {
    return this.executar("many").then(res, rej);
  }

  private embutir(r: Linha): Linha {
    const saida = { ...r };
    for (const m of this.colunas.matchAll(/(\w+)\(([^)]*)\)/g)) {
      const t = m[1];
      const fk = FK_DE[t];
      saida[t] = this.db.linhas(t).find((x) => x.id === r[fk]) ?? null;
    }
    return saida;
  }

  private async executar(modo: "maybe" | "single" | "many"): Promise<any> {
    const linhas = this.db.linhas(this.tabela);
    let afetadas: Linha[] = [];

    if (this.op === "select") {
      const numero = (v: any) => Number(/^id-(\d+)$/.exec(String(v))?.[1] ?? NaN);
      afetadas = linhas.filter((r) => this.filtros.every((f) => f(r)));
      if (this.ordem.length) {
        afetadas.sort((a, b) => {
          for (const [c, s] of this.ordem) {
            const dif = c === "id" ? numero(a.id) - numero(b.id) : a[c] < b[c] ? -1 : a[c] > b[c] ? 1 : 0;
            if (dif) return dif * s;
          }
          return 0;
        });
      }
      afetadas = afetadas.slice(0, this.maximo);
    } else if (this.op === "delete") {
      afetadas = linhas.filter((r) => this.filtros.every((f) => f(r)));
      this.db.tabelas[this.tabela] = linhas.filter((r) => !afetadas.includes(r));
    } else if (this.op === "insert") {
      const nova = { id: this.db.novoId(), criado_em: new Date().toISOString(), ...this.dados };
      if (this.conflito(nova)) return { data: null, error: { message: "duplicate key" } };
      linhas.push(nova);
      afetadas = [nova];
    } else if (this.op === "update") {
      afetadas = linhas.filter((r) => this.filtros.every((f) => f(r)));
      afetadas.forEach((r) => Object.assign(r, this.dados));
    } else {
      const existente = this.conflito(this.dados!);
      if (existente) {
        if (this.opcoes.ignoreDuplicates) afetadas = [];
        else {
          Object.assign(existente, this.dados);
          afetadas = [existente];
        }
      } else {
        const nova = { id: this.db.novoId(), criado_em: new Date().toISOString(), ...this.dados };
        linhas.push(nova);
        afetadas = [nova];
      }
    }

    const data = afetadas.map((r) => this.embutir(r));
    if (modo === "many") return { data: this.retornar || this.op === "select" ? data : null, error: null };
    if (modo === "single" && data.length !== 1) return { data: null, error: { message: "não é linha única" } };
    return { data: data[0] ?? null, error: null };
  }

  private conflito(d: Linha): Linha | undefined {
    const chaves = UNICOS[this.tabela] ?? [];
    return this.db.linhas(this.tabela).find((r) =>
      (d.id && r.id === d.id) ||
      // índice conversas_aberta_unica
      (this.tabela === "conversas" && r.status !== "encerrada" && r.contato_id === d.contato_id && r.canal_id === d.canal_id) ||
      chaves.some((cols) => cols.every((c) => d[c] != null && r[c] === d[c]))
    );
  }
}
