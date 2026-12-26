/** Rotas da equipe: funcionários, cargos, auditoria, avisos, alertas, turnos, comunicados e a busca geral. */
import {
  caixaDeAvisos,
  continuarNoTurno,
  mudarMargemDeTroca,
  verTurnos,
  situacaoDoTurno,
  enviarComunicado,
  listarComunicados,
  marcarVistos,
  resolverAviso,
  desfazerResolucao,
  darCiencia,
  centralDeAlertas,
  buscarNaGestao,
  consultarAuditoria,
  criarUsuario,
  darCargo,
  definirCpfDoUsuario,
  verCpfDoUsuario,
  definirCodigo,
  desbloquearCodigo,
  desligarUsuario,
  ErroDeRegra,
  listarUsuarios,
  reiniciarSegundoFator,
  definirNovaSenha,
  tirarCargo,
  mudarChaveDoDesconto,
} from "@erp/dominio";
import { cookieSessao, corpoJson, corpoJsonLimitado, ipDaRequisicao, json } from "../http";
import { obterBanco, ator, seguro, seguroComId, idDe, recusarOutroSite } from "./base";

// ---------- funcionários ----------

export const verUsuarios = seguro(async (req) => json(await listarUsuarios(obterBanco(), await ator(req))));

export const novoUsuario = seguro(async (req) => {
  const db = obterBanco();
  return json(await criarUsuario(db, await ator(req), await corpoJson(req)), 201);
});

export const darCargoAoUsuario = seguroComId(async (req, p) => {
  await darCargo(obterBanco(), await ator(req), idDe(p), await corpoJson(req));
  return json({ ok: true });
});

export const tirarCargoDoUsuario = seguroComId(async (req, p) => {
  await tirarCargo(obterBanco(), await ator(req), idDe(p), await corpoJson(req));
  return json({ ok: true });
});

export const desligar = seguroComId(async (req, p) => {
  await desligarUsuario(obterBanco(), await ator(req), idDe(p));
  return json({ ok: true });
});

/** A chave "Desconto de funcionário" da pessoa (decisão 0062): só sócios e administrador (funcionarios.desconto). */
export const descontoDoUsuario = seguroComId(async (req, p) => json(await mudarChaveDoDesconto(obterBanco(), await ator(req), idDe(p), await corpoJson(req))));

export const codigoDoUsuario = seguroComId(async (req, p) => {
  await definirCodigo(obterBanco(), await ator(req), idDe(p), await corpoJson(req));
  return json({ ok: true });
});

/**
 * CPF da pessoa (decisão 0063). "Mostrar CPF" (/cpf/ver) mostra inteiro para conferir e grava na auditoria que foi visto:
 * por gravar, é POST (com a conferência de origem de toda rota que não é GET; o cookie Lax iria num GET vindo de outro
 * site). POST em /cpf informa ou corrige. Só quem cadastra funcionários e alcança a pessoa (cargos e unidade); o próprio
 * CPF, pela mesma regra (o administrador e os sócios veem e corrigem o deles; o gerente não, porque não dá o cargo dele).
 */
export const verCpfDoFuncionario = seguroComId(async (req, p) => {
  // Só POST: assim a conferência de origem (protegido) sempre roda antes de gravar a auditoria.
  if (req.method !== "POST") throw new ErroDeRegra("dados_invalidos", "Use o botão Mostrar CPF.");
  return json(await verCpfDoUsuario(obterBanco(), await ator(req), idDe(p)));
});
export const definirCpfDoFuncionario = seguroComId(async (req, p) => json(await definirCpfDoUsuario(obterBanco(), await ator(req), idDe(p), await corpoJson(req))));

export const desbloquearCodigoDoUsuario = seguroComId(async (req, p) => {
  await desbloquearCodigo(obterBanco(), await ator(req), idDe(p));
  return json({ ok: true });
});

export const reiniciarSegundoFatorDoUsuario = seguroComId(async (req, p) => {
  await reiniciarSegundoFator(obterBanco(), await ator(req), idDe(p));
  return json({ ok: true });
});

/**
 * "Definir nova senha" de outra pessoa (decisão 0011, 19/12/2026): a senha provisória vai só nesta resposta (sem cache),
 * uma vez. O domínio confere a ação (`usuarios.nova_senha`), o alcance, as travas e avisa os sócios investidores.
 */
export const definirNovaSenhaDoUsuario = seguroComId(async (req, p) => json(await definirNovaSenha(obterBanco(), await ator(req), idDe(p))));

// ---------- auditoria e avisos ----------

export const verAuditoria = seguro(async (req) => {
  const filtros = Object.fromEntries(new URL(req.url).searchParams);
  return json(await consultarAuditoria(obterBanco(), await ator(req), filtros));
});

// A consulta também entrega os avisos novos (grava "recebeu"): só vale vinda do próprio aplicativo.
export const verAvisos = seguro(async (req) => {
  recusarOutroSite(req);
  const filtro = Object.fromEntries(new URL(req.url).searchParams);
  return json(await caixaDeAvisos(obterBanco(), await ator(req), filtro));
});

export const marcarAvisosVistos = seguro(async (req) => json({ marcados: await marcarVistos(obterBanco(), await ator(req), await corpoJson(req)) }));

export const resolverUmAviso = seguroComId(async (req, p) => {
  await resolverAviso(obterBanco(), await ator(req), idDe(p));
  return json({ ok: true });
});

/**
 * Central de alertas (decisão 0042, parte 3): os cartões da pessoa no cargo ativo, cada um só com a tela que o
 * cargo abre. Também entrega os avisos novos (grava "recebeu"): só vale vinda do próprio aplicativo.
 */
export const verCentralDeAlertas = seguro(async (req) => {
  recusarOutroSite(req);
  // ?antesDe=<id>: "Ver mais antigos" (os 100 avisos anteriores).
  return json(await centralDeAlertas(obterBanco(), await ator(req), Object.fromEntries(new URL(req.url).searchParams)));
});

/**
 * "Dar ciência" num alerta de dinheiro sem ação no sistema: só com caixa.conferir (conferido no domínio antes de
 * ler o corpo), com justificativa de 10 a 500 letras. Fica na auditoria.
 */
export const darCienciaNoAviso = seguroComId(async (req, p) => {
  // O domínio confere a permissão (e registra a recusa uma vez) antes de ler o corpo.
  await darCiencia(obterBanco(), await ator(req), idDe(p), () => corpoJsonLimitado(req, 4 * 1024, "Justificativa longa demais."));
  return json({ ok: true });
});

/** "Desfazer" logo depois de resolver: só o aviso simples da própria pessoa, até 10 minutos depois. */
export const desfazerUmAviso = seguroComId(async (req, p) => {
  await desfazerResolucao(obterBanco(), await ator(req), idDe(p));
  return json({ ok: true });
});

/** Busca geral (Ctrl+K): ?q=termo. Cada grupo de resultado com a permissão dele, no domínio. */
export const buscarGeral = seguro(async (req) => {
  // Conta no limite de buscas por minuto: só vale vinda do próprio aplicativo.
  recusarOutroSite(req);
  const q = new URL(req.url).searchParams.get("q");
  return json(await buscarNaGestao(obterBanco(), await ator(req), { q: q ?? "" }));
});

export const verMeuTurno = seguro(async (req) => json(await situacaoDoTurno(obterBanco(), await ator(req))));

export const continuarMeuTurno = seguro(async (req) => {
  const r = await continuarNoTurno(obterBanco(), await ator(req), await corpoJson(req), { ip: ipDaRequisicao(req), agente: req.headers.get("user-agent") });
  return json(await situacaoDoTurno(obterBanco(), r.ator), 200, { "set-cookie": cookieSessao(r.token, r.expiraEm) });
});

export const verTurnosDaUnidade = seguro(async (req) => json(await verTurnos(obterBanco(), await ator(req))));

export const mudarMargem = seguro(async (req) => json(await mudarMargemDeTroca(obterBanco(), await ator(req), await corpoJson(req))));

export const verComunicados = seguro(async (req) => json(await listarComunicados(obterBanco(), await ator(req))));

export const novoComunicado = seguro(async (req) => json(await enviarComunicado(obterBanco(), await ator(req), await corpoJson(req)), 201));
