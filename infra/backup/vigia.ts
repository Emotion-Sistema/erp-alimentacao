// Vigia da operação (E22, decisão 0049): roda dentro da imagem do sistema, chamado pelo infra/backup/vigia.sh (timer
// do systemd, a cada 5 min). Lê os fatos do servidor (JSON na entrada), junta com a saúde do banco e grava os alertas
// para os sócios e o administrador (sem repetir). Saída: uma linha JSON para o registro do servidor.
// Código de saída: 0 tudo bem; 1 há problema (alertado); 2 o banco não respondeu (não há onde alertar).
import { criarBanco } from "../../packages/banco/src/index";
import { avaliarOperacao, lerFatosDoServidor, vigiarOperacao } from "../../packages/dominio/src/index";

const partes: Buffer[] = [];
for await (const p of process.stdin) partes.push(p as Buffer);
const fatos = lerFatosDoServidor(JSON.parse(Buffer.concat(partes).toString("utf8")));

const db = criarBanco(undefined, 1);
try {
  // ERP_VIGIA_CONFIRMAR_S: segundos entre as duas leituras da batida do worker (padrão 10; o ensaio encurta).
  const r = await vigiarOperacao(db, fatos, undefined, { confirmarMs: 1000 * Number(process.env.ERP_VIGIA_CONFIRMAR_S ?? 10) });
  console.log(JSON.stringify({ processo: "vigia", problemas: r.problemas, alertados: r.alertados, normalizados: r.normalizados }));
  process.exitCode = r.problemas.length ? 1 : 0;
} catch (erro) {
  const problemas = avaliarOperacao(fatos, null);
  console.log(JSON.stringify({ processo: "vigia", erro: erro instanceof Error ? erro.message : String(erro), problemas }));
  process.exitCode = 2;
} finally {
  await db.destroy();
}
