// Gera os arquivos do painel que vêm do código do robô:
//   painel/motor.js    -> motor de fluxos (para o simulador e validação)
//   painel/modelos.json -> fluxos padrão por segmento
// Uso: deno task painel
import { FLUXO_GERAL, FLUXO_IMOBILIARIO, FLUXO_JURIDICO } from "../supabase/functions/_shared/fluxos_padrao.ts";

const modelos = { imobiliario: FLUXO_IMOBILIARIO, juridico: FLUXO_JURIDICO, geral: FLUXO_GERAL };
await Deno.writeTextFile(new URL("../painel/modelos.json", import.meta.url), JSON.stringify(modelos, null, 2) + "\n");

const cmd = new Deno.Command(Deno.execPath(), {
  args: ["bundle", "--platform", "browser", "supabase/functions/_shared/motor.ts", "-o", "painel/motor.js"],
  cwd: new URL("..", import.meta.url),
});
const { code } = await cmd.output();
if (code !== 0) throw new Error("Falha ao gerar painel/motor.js");
console.log("painel/motor.js e painel/modelos.json atualizados");
