/** Rotas da sessão: entrar, sair, quem sou eu, preferências, menu da pessoa, treino e segundo fator. */
import { type Banco } from "@erp/banco";
import {
  confirmarSegundoFator,
  definirCodigo,
  entrar,
  ErroDeRegra,
  iniciarSegundoFator,
  sair,
  trocarCargoAtivo,
  mudarPreferencias,
  verPreferenciasDoMenu,
  mudarPreferenciasDoMenu,
  conferirSessaoDoMenu,
  numerarMesas,
  marcarTarefaDoTreino,
  meuTreino,
  DIAS_DO_APARELHO,
  registrarAparelhoConhecido,
} from "@erp/dominio";
import QRCode from "qrcode";
import { cookieApagado, cookieAparelho, cookieSessao, corpoJson, corpoJsonLimitado, ipDaRequisicao, json, tokenDoAparelho } from "../http";
import { limitarEntrada, limitarSegundoFator } from "../limites";
import { obterBanco, ator, seguro, resumo } from "./base";

// ---------- sessão ----------

/**
 * Liga o aparelho à pessoa e grava (ou renova) o cookie. Acima do teto de aparelhos novos por dia (revisão do PR 467, 3ª
 * rodada), nada é gravado: a entrada funciona, e o cookie que veio (se veio) continua como estava.
 */
async function gravarAparelho(resposta: Response, db: Banco, usuarioId: number, aparelhoVindo: string | null): Promise<void> {
  const token = await registrarAparelhoConhecido(db, usuarioId, aparelhoVindo);
  if (token) resposta.headers.append("set-cookie", cookieAparelho(token, DIAS_DO_APARELHO));
}

/** Corpo da entrada: login (100), senha (200) e, na troca da provisória, a senha nova (200), com folga para acentos. */
export const CORPO_DA_ENTRADA_BYTES = 4 * 1024;
/**
 * Entrar (a porta pública da gestão; Portão 3, A1 e A2): o limite por endereço (ou por aparelho conhecido) é contado ANTES
 * de ler o corpo e de conferir a senha; o corpo tem teto pequeno. A entrada COMPLETA (sem segundo fator pendente) liga o
 * aparelho à pessoa e grava (ou renova) o cookie do aparelho conhecido: nele, um estranho de fora não tranca a pessoa. Com
 * segundo fator, o cookie só sai depois do código certo (revisão do PR 467, MÉDIO 2).
 */
export const entrarNaSessao = seguro(async (req) => {
  const db = obterBanco();
  const ip = ipDaRequisicao(req);
  const aparelho = tokenDoAparelho(req);
  await limitarEntrada(db, ip, aparelho);
  const r = await entrar(db, await corpoJson(req, CORPO_DA_ENTRADA_BYTES), { ip, agente: req.headers.get("user-agent"), aparelho, portaPublica: true });
  const resposta = json(resumo(r.ator), 200);
  resposta.headers.append("set-cookie", cookieSessao(r.token, r.expiraEm));
  if (r.ator.segundoFator !== "pendente") await gravarAparelho(resposta, db, r.ator.usuarioId, aparelho);
  return resposta;
});

export const sairDaSessao = seguro(async (req) => {
  const a = await ator(req);
  if (a) await sair(obterBanco(), a);
  return json({ ok: true }, 200, { "set-cookie": cookieApagado() });
});

export const quemSouEu = seguro(async (req) => {
  const a = await ator(req);
  if (!a) throw new ErroDeRegra("nao_autenticado", "Entre com seu usuário para continuar.");
  return json(resumo(a));
});

/** A pessoa muda o próprio tema ou letra (decisão 0030). Qualquer cargo; só precisa estar dentro. */
export const mudarMinhasPreferencias = seguro(async (req) => json(await mudarPreferencias(obterBanco(), await ator(req), await corpoJson(req))));
/**
 * Menu da pessoa (decisão 0042): favoritos, escondidos e visitados por último. Qualquer cargo; só as
 * próprias (o servidor usa o usuário da sessão; o corpo nunca diz de quem é).
 */
export const verMeuMenu = seguro(async (req) => json(await verPreferenciasDoMenu(obterBanco(), await ator(req))));
export const mudarMeuMenu = seguro(async (req) => {
  // Confere quem está dentro antes de ler o corpo; o corpo é pequeno (uma mudança por vez).
  const a = await ator(req);
  conferirSessaoDoMenu(a);
  return json(await mudarPreferenciasDoMenu(obterBanco(), a, await corpoJsonLimitado(req, 2 * 1024, "Escolha um item do menu para marcar, esconder ou abrir.")));
});
/** Supervisor e acima escolhem o número das mesas (25/11/2026). Corpo: { numeros: { codigo: número } }. */
export const gravarNumerosDasMesas = seguro(async (req) => json(await numerarMesas(obterBanco(), await ator(req), await corpoJson(req))));
export const trocarCargo = seguro(async (req) => json(resumo(await trocarCargoAtivo(obterBanco(), await ator(req), await corpoJson(req)))));

// ---------- ambiente de treino (E24, decisão 0050): só existe no servidor de treino ----------
/** O roteiro do cargo ativo, com o que a pessoa já marcou. */
export const verMeuTreino = seguro(async (req) => json(await meuTreino(obterBanco(), await ator(req))));
/** Marca ou desmarca uma tarefa do roteiro. Corpo: { tarefa, feita }. Cada toque é uma linha nova (RC-17). */
export const marcarMeuTreino = seguro(async (req) => {
  const a = await ator(req);
  return json(await marcarTarefaDoTreino(obterBanco(), a, await corpoJsonLimitado(req, 512, "Escolha uma tarefa do seu roteiro.")));
});

export const meuCodigo = seguro(async (req) => {
  const a = await ator(req);
  if (!a) throw new ErroDeRegra("nao_autenticado", "Entre com seu usuário para continuar.");
  await definirCodigo(obterBanco(), a, a.usuarioId, await corpoJson(req));
  return json({ ok: true });
});

// ---------- segundo fator ----------

export const novoSegundoFator = seguro(async (req) => {
  const r = await iniciarSegundoFator(obterBanco(), await ator(req));
  const qr = await QRCode.toString(r.uri, { type: "svg", margin: 1, width: 220 });
  return json({ segredo: r.segredo, qrSvg: qr });
});

/**
 * O código do segundo fator: limite por PESSOA (a sessão já passou da senha certa; sem sessão, por endereço) antes de tudo;
 * o domínio ainda conta os erros por pessoa. Corpo pequeno (6 números). O código certo conclui a entrada: o aparelho fica
 * conhecido para a pessoa (revisão do PR 467, MÉDIO 2).
 */
export const confirmarSegundo = seguro(async (req) => {
  const db = obterBanco();
  const a = await ator(req);
  await limitarSegundoFator(db, ipDaRequisicao(req), a?.usuarioId ?? null);
  const ok = await confirmarSegundoFator(db, a, await corpoJson(req, 1024));
  const resposta = json(resumo(ok));
  await gravarAparelho(resposta, db, ok.usuarioId, tokenDoAparelho(req));
  return resposta;
});
