// Só nos testes de tela e do treino: faz o papel do WORKER nas conferências pedidas pela loja (Portão 3, M2). A loja pública
// não confirma pagamento (o banco recusa o "pago" gravado por ela): no cartão logo depois de cobrar e no "Simular
// pagamento" ela pede a conferência e espera o worker. O worker inteiro não roda nos testes de tela (os testes fazem o
// papel dele em cada parte); esta volta faz só esta parte, no papel erp_worker, com os provedores de SIMULAÇÃO.
// Responde "ok" em http://localhost:<PORTA_DO_CONFERENTE>/ (o Playwright espera por ele). Nunca mexe em outro banco.
import { createServer } from "node:http";
import { criarBanco, ligarLoginDoWorker, sql, type Banco } from "../../../packages/banco/src/index";
import { PERMISSOES_DAS_TABELAS } from "../../../packages/banco/src/papeis-regras";
import { ProvedorCartaoSimulado } from "../../../packages/dominio/src/cartao-simulador";
import { conferirPagamentosPedidos } from "../../../packages/dominio/src/loja-pagamento";
import { ProvedorPixSimulado } from "../../../packages/dominio/src/pix-simulador";

const url = process.env.DATABASE_URL ?? "";
if (!/_teste(\?|$)/.test(url)) throw new Error("DATABASE_URL precisa apontar para um banco que termina em _teste.");
const porta = Number(process.env.PORTA_DO_CONFERENTE);
if (!Number.isInteger(porta) || porta <= 0) throw new Error("PORTA_DO_CONFERENTE inválida.");

// As permissões do worker, como a implantação aplica (o banco de tela é recriado a cada rodada). Os papéis podem não existir
// no PostgreSQL de teste (o CI sobe um novo). O worker entra com o LOGIN dele (Segurança S11c, revisão do PR 812, L3), não
// com o superusuário trocando de papel.
const dono = criarBanco(url, 1);
await sql`DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF;
  END $$`.execute(dono);
await sql.raw(PERMISSOES_DAS_TABELAS).execute(dono);
await dono.destroy();
const urlDoWorker = await ligarLoginDoWorker(url);
const comoWorker = () => criarBanco(urlDoWorker, 2);

let db: Banco = comoWorker();
let parar = false;
async function voltas() {
  while (!parar) {
    try {
      await conferirPagamentosPedidos(db, new ProvedorPixSimulado(db), { cartao: new ProvedorCartaoSimulado(db) });
    } catch (e) {
      console.error(JSON.stringify({ nivel: "erro", mensagem: "conferente de teste", erro: (e as Error)?.message }));
      // A conexão pode ter caído (o banco de tela recriado): conexões novas na próxima volta.
      await db.destroy().catch(() => undefined);
      db = comoWorker();
    }
    await new Promise((ok) => setTimeout(ok, 250));
  }
}
const rodando = voltas();
const servidor = createServer((_req, res) => {
  res.writeHead(200, { "content-type": "text/plain" });
  res.end("ok");
}).listen(porta, "127.0.0.1");
for (const sinal of ["SIGINT", "SIGTERM"] as const)
  process.on(sinal, async () => {
    parar = true;
    servidor.close();
    await rodando;
    await db.destroy().catch(() => undefined);
    process.exit(0);
  });
