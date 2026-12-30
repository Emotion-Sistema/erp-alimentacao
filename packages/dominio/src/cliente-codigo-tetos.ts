/**
 * Os tetos do ENVIO do código de entrada da loja (Portão 3, parte A, B5; refeito depois da revisão do PR 486, decisão 0053
 * H-B5). Só contam quando o e-mail vai sair DE FATO: o servidor da loja embrulha o enviador, e `pedirCodigoDeEntrada` só chama
 * `enviar` depois de validar o corpo e de passar pelos tetos de cada e-mail. Corpo inválido, e-mail repetido além do teto
 * dele ou loja sem envio não gastam nada daqui. Antes, o teto geral era contado na rota, antes de validar: um corpo `{}`
 * gastava o teto de todos sem mandar e-mail nenhum.
 *
 * Janela de 10 minutos do relógio do banco (`limite_tentativa`), para um bloqueio durar no máximo até o fim dela:
 * - por rede (IPv4, ou IPv6 pela faixa /56, a de uma casa): TETOS_DO_ENVIO_DO_CODIGO.rede;
 * - de todos (o fusível): TETOS_DO_ENVIO_DO_CODIGO.todos. Contado depois do da rede: quem já passou do teto da própria rede
 *   não gasta o de todos. Quando dispara, os gestores recebem um alerta, um por janela.
 */
import { sql, type Banco } from "@erp/banco";
import { criarAlerta } from "./avisos";
import type { EnviadorDeCodigo } from "./cliente-codigo-envio";
import { ErroDeRegra } from "./erros";
import { reservarTentativa, resumoCurto } from "./limite-tentativa";

/** Por janela de 10 minutos (hipótese H-B5 da decisão 0053). */
export const TETOS_DO_ENVIO_DO_CODIGO = { rede: 10, todos: 100 } as const;
export const AVISO_DO_FUSIVEL_DO_CODIGO = "loja_online.codigo_fusivel";
export const MUITOS_CODIGOS_DESTA_REDE = "Muitos códigos pedidos desta rede. Espere alguns minutos e tente de novo, ou peça sem conta.";
export const MUITOS_CODIGOS_AGORA = "Muitos códigos pedidos agora. Espere alguns minutos e tente de novo, ou peça sem conta.";
/** O texto do alerta do fusível (o gatilho da loja, migração 0203, confere este mesmo texto; o teste compara). */
export const TEXTO_DO_FUSIVEL_DO_CODIGO =
  "Muitos códigos de entrada pedidos na loja online: a entrada por código parou por até 10 minutos. Pode ser um ataque à loja. Quem já entrou e o pedido sem conta seguem normais.";

/** As chaves dos tetos (os testes leem). */
export const chaveDoEnvioDaRede = (rede: string) => `cliente:codigo-envio:rede:${resumoCurto("rede", rede)}`;
export const CHAVE_DO_ENVIO_DE_TODOS = "cliente:codigo-envio:todos";

/** O enviador com os tetos do envio na frente. `rede`: o IPv4, ou o IPv6 pela faixa /56 (nulo fora do nosso proxy). */
export function comTetosDoEnvio(db: Banco, base: EnviadorDeCodigo, rede: string | null): EnviadorDeCodigo {
  return {
    nome: base.nome,
    simulacao: base.simulacao,
    async enviar(email: string, codigo: string) {
      if (rede && !(await reservarTentativa(db, [{ chave: chaveDoEnvioDaRede(rede), maximo: TETOS_DO_ENVIO_DO_CODIGO.rede, janela: "10min" }])))
        throw new ErroDeRegra("bloqueado", MUITOS_CODIGOS_DESTA_REDE);
      if (!(await reservarTentativa(db, [{ chave: CHAVE_DO_ENVIO_DE_TODOS, maximo: TETOS_DO_ENVIO_DO_CODIGO.todos, janela: "10min" }]))) {
        await avisarFusivelDoCodigo(db);
        throw new ErroDeRegra("bloqueado", MUITOS_CODIGOS_AGORA);
      }
      await base.enviar(email, codigo);
    },
  };
}

/** Um alerta por janela de 10 minutos para os gestores da unidade da loja online (a trava evita dois ao mesmo tempo). */
async function avisarFusivelDoCodigo(db: Banco): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${AVISO_DO_FUSIVEL_DO_CODIGO}))`.execute(trx);
    const ja = await sql`
      SELECT 1 FROM aviso WHERE tipo = ${AVISO_DO_FUSIVEL_DO_CODIGO}
        AND criado_em >= date_bin(interval '10 minutes', now(), timestamptz '2000-01-01 00:00:00+00') LIMIT 1`.execute(trx);
    if (ja.rows.length) return;
    const u = (await sql<{ id: number }>`SELECT id FROM site_unidade`.execute(trx)).rows[0];
    if (!u) return;
    await criarAlerta(trx, {
      unidadeId: u.id,
      paraCargos: ["dono", "administrador", "gerente_geral", "gerente"],
      tipo: AVISO_DO_FUSIVEL_DO_CODIGO,
      texto: TEXTO_DO_FUSIVEL_DO_CODIGO,
      prioridade: "urgente",
    });
  });
}
