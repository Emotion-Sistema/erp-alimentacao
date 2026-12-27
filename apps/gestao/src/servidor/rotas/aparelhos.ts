/** Rotas dos aparelhos, do lado do gestor: estações, totens e aparelhos liberados pelo QR. */
import {
  cadastrarEstacao,
  listarEstacoes,
  revogarEstacao,
  sair,
  cadastrarTotem,
  gerarCodigoDoTotem,
  listarTotens,
  revogarTotem,
  cadastrarTv,
  gerarCodigoDaTv,
  listarTvs,
  revogarTv,
  CAMINHO_DA_LEITURA_DO_QR,
  cancelarQrDoAparelho,
  gerarQrDoAparelho,
  liberarAparelhoPeloQr,
  liberarEsteAparelho,
  listarAparelhos,
  mudarPortaoDosAparelhos,
  revogarAparelho,
  situacaoDoAparelho,
  situacaoDoQrDoAparelho,
  DIAS_DO_APARELHO,
  desligarMaquininhaDoTotem,
  ligarMaquininhaAoTotem,
  maquininhasDosTotens,
  provedorCartaoPresencialDoAmbiente,
} from "@erp/dominio";
import QRCode from "qrcode";
import { cookieApagado, cookieAparelho, cookieEstacao, corpoJson, corpoJsonLimitado, ipDaRequisicao, json, tokenDoAparelho } from "../http";
import { enderecoConfiguradoDaGestao } from "../endereco-da-gestao";
import { limitarLeituraDoQr } from "../limites";
import { obterBanco, ator, seguro, seguroComId, idDe } from "./base";

// ---------- estações (gestor) ----------

export const verEstacoes = seguro(async (req) => json(await listarEstacoes(obterBanco(), await ator(req))));

/** Cadastra ESTE aparelho como estação: o token vai só no cookie dele. */
export const cadastrarEsteAparelho = seguro(async (req) => {
  const db = obterBanco();
  const gestor = await ator(req);
  const r = await cadastrarEstacao(db, gestor, await corpoJson(req));
  // O tablet fica na cozinha: a sessão do gestor nele é encerrada na mesma hora.
  if (gestor) await sair(db, gestor);
  const resposta = json({ id: r.id, nome: r.nome }, 201);
  resposta.headers.append("set-cookie", cookieEstacao(r.token));
  resposta.headers.append("set-cookie", cookieApagado());
  return resposta;
});

export const revogar = seguroComId(async (req, p) => {
  await revogarEstacao(obterBanco(), await ator(req), idDe(p));
  return json({ ok: true });
});

// ---------- totens de autoatendimento (gestor; decisão 0066, PR T1a) ----------
// O código de pareamento vai só na resposta de quem gerou (sem cache). O pareamento em si é do app do totem (PR T3a).

export const verTotens = seguro(async (req) => json(await listarTotens(obterBanco(), await ator(req))));

export const novoTotem = seguro(async (req) => json(await cadastrarTotem(obterBanco(), await ator(req), await corpoJsonLimitado(req, 512, "Dados inválidos.")), 201));

/** Corpo pequeno e opcional (os botões mandam `{}`); o domínio recusa qualquer campo. */
const corpoPequeno = async (req: Request) => (req.body ? corpoJsonLimitado(req, 256, "Dados inválidos.") : {});

export const novoCodigoDoTotem = seguroComId(async (req, p) => json(await gerarCodigoDoTotem(obterBanco(), await ator(req), idDe(p), await corpoPequeno(req))));

export const revogarOTotem = seguroComId(async (req, p) => json(await revogarTotem(obterBanco(), await ator(req), idDe(p), await corpoPequeno(req))));

// ---------- a maquininha de cada totem (gestor; decisão 0066, Totem T5-2b, H291 a H295) ----------
// O provedor é o do servidor (ERP_CARTAO_PRESENCIAL_PROVEDOR), nunca o que a tela manda. Sem provedor: a lista mostra o histórico,
// mas ligar é recusado.

/** O nome do provedor do cartão presencial deste servidor (nulo: desligado). Trocável nos testes. */
let provedorDaMaquininha: () => string | null = () => provedorCartaoPresencialDoAmbiente(obterBanco()).provedor?.nome ?? null;
export function trocarProvedorDaMaquininha(fn: () => string | null) {
  provedorDaMaquininha = fn;
}

export const verMaquininhas = seguro(async (req) => json(await maquininhasDosTotens(obterBanco(), await ator(req), provedorDaMaquininha())));

export const ligarMaquininha = seguroComId(async (req, p) =>
  json(await ligarMaquininhaAoTotem(obterBanco(), await ator(req), provedorDaMaquininha(), { ...(await corpoJsonLimitado(req, 512, "Dados inválidos.")) as object, totemId: idDe(p) })),
);

export const desligarMaquininha = seguroComId(async (req, p) => {
  await corpoPequeno(req);
  return json(await desligarMaquininhaDoTotem(obterBanco(), await ator(req), { totemId: idDe(p) }));
});

// ---------- TVs de retirada (gestor; decisão 0077, ideia 28 PR 4) ----------
// O mesmo molde do totem: o código vai só na resposta de quem gerou (sem cache); o pareamento é do app do totem
// (POST /api/painel/parear, cookie próprio da TV).

export const verTvs = seguro(async (req) => json(await listarTvs(obterBanco(), await ator(req))));

export const novaTv = seguro(async (req) => json(await cadastrarTv(obterBanco(), await ator(req), await corpoJsonLimitado(req, 512, "Dados inválidos.")), 201));

export const novoCodigoDaTv = seguroComId(async (req, p) => json(await gerarCodigoDaTv(obterBanco(), await ator(req), idDe(p), await corpoPequeno(req))));

export const revogarATv = seguroComId(async (req, p) => json(await revogarTv(obterBanco(), await ator(req), idDe(p), await corpoPequeno(req))));

// ---------- aparelho liberado pelo QR do sócio (decisão 0075; migração 0152) ----------
// O código do QR vai só na resposta de quem gerou (sem cache). A leitura é pública (o aparelho novo ainda não entrou): limite
// por minuto antes de tudo, corpo pequeno, a mesma recusa para todo erro, e a resposta só com o nome e o cookie novo.

/**
 * O endereço da gestão que o QR abre: o configurado no servidor (ENDERECO_DA_GESTAO, no compose da homologação e do treino;
 * revisão do PR 574, L8) ou, sem ele (desenvolvimento), o que o navegador de quem gerou pediu.
 */
function enderecoDaGestao(req: Request): string {
  // Torto: erro (a gestão nem sobe assim; instrumentation.ts). Sem a variável: o Host pedido.
  const fixo = enderecoConfiguradoDaGestao();
  if (fixo) return fixo;
  const url = new URL(req.url);
  const host = req.headers.get("host") || url.host;
  return `${process.env.NODE_ENV === "production" ? "https:" : url.protocol}//${host}`;
}

/** A tela de entrada pergunta: este aparelho está liberado, e "Exigir aparelho liberado" está ligado? Sem sessão. */
export const verSituacaoDoAparelho = seguro(async (req) => json(await situacaoDoAparelho(obterBanco(), tokenDoAparelho(req), (await ator(req)) !== null)));

/** O aparelho novo lê o QR (ou digita o código). Pública: o limite por minuto vem antes de ler o corpo. */
export const lerQrDoAparelho = seguro(async (req) => {
  const db = obterBanco();
  const ip = ipDaRequisicao(req);
  await limitarLeituraDoQr(db, ip);
  const r = await liberarAparelhoPeloQr(db, await corpoJsonLimitado(req, 512, "Leia o QR ou digite o código."), { ip, agente: req.headers.get("user-agent"), aparelho: tokenDoAparelho(req) });
  const resposta = json({ liberado: true, nome: r.nome, jaEstava: r.jaEstava });
  resposta.headers.append("set-cookie", cookieAparelho(r.token, DIAS_DO_APARELHO));
  return resposta;
});

/** "Liberar este aparelho" (só em preparação; aparelhos.liberar). */
export const liberarOEsteAparelho = seguro(async (req) => {
  const a = await ator(req);
  const r = await liberarEsteAparelho(obterBanco(), a, await corpoJsonLimitado(req, 512, "Dados inválidos."), { aparelho: tokenDoAparelho(req), agente: req.headers.get("user-agent") });
  const resposta = json({ liberado: true, nome: r.nome, id: r.aparelhoId });
  resposta.headers.append("set-cookie", cookieAparelho(r.token, DIAS_DO_APARELHO));
  return resposta;
});

/** Configurações, Aparelhos: a lista e o portão (aparelhos.gerenciar). */
export const verAparelhos = seguro(async (req) => json(await listarAparelhos(obterBanco(), await ator(req), { aparelho: tokenDoAparelho(req) })));

/** Gera o QR de liberação (aparelhos.liberar): o código, o desenho do QR e o endereço que ele abre. */
export const novoQrDeAparelho = seguro(async (req) => {
  const qr = await gerarQrDoAparelho(obterBanco(), await ator(req), await corpoJsonLimitado(req, 512, "Dados inválidos."));
  const endereco = `${enderecoDaGestao(req)}${CAMINHO_DA_LEITURA_DO_QR}#${qr.codigoNaTela}`;
  const qrSvg = await QRCode.toString(endereco, { type: "svg", margin: 1, width: 260, errorCorrectionLevel: "M" });
  return json({ ...qr, endereco, qrSvg }, 201);
});

/** A gaveta pergunta se o QR já foi lido (aparelhos.liberar; só o QR da própria pessoa; revisão do PR 616, L2). */
export const verOQrDeAparelho = seguroComId(async (req, p) => json(await situacaoDoQrDoAparelho(obterBanco(), await ator(req), idDe(p))));

export const cancelarOQrDeAparelho = seguroComId(async (req, p) => json(await cancelarQrDoAparelho(obterBanco(), await ator(req), idDe(p), await corpoPequeno(req))));

export const revogarOAparelho = seguroComId(async (req, p) =>
  json(await revogarAparelho(obterBanco(), await ator(req), idDe(p), await corpoJsonLimitado(req, 1024, "Dados inválidos."), { aparelho: tokenDoAparelho(req) })),
);

export const mudarOPortaoDosAparelhos = seguro(async (req) =>
  json(await mudarPortaoDosAparelhos(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."), { aparelho: tokenDoAparelho(req) })),
);
