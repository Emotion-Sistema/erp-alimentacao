/**
 * Central de alertas (decisão 0042, layout novo da gestão, parte 3): o que o servidor devolve e o catálogo
 * de cada tipo de aviso (ícone, título curto, botão de ação e a tela de destino). Sem banco: serve à tela e
 * ao servidor.
 *
 * Como cada alerta sai da lista em aberto (`ComoSai`):
 * - "mao": aviso simples (estoque, mesa, cozinha, avisos do caixa que só informam). Sai com "Resolver" ou
 *   deslizando, e dá para desfazer logo depois. Grava quem e quando (tabela aviso_resolucao).
 * - "acao": dinheiro e autorização (diferença no fechamento, sangria acima do esperado, autorização pedida).
 *   Só sai quando a ação é feita de verdade: conferir o fechamento, recontar o envelope, responder a
 *   autorização. Não desliza e não tem "Resolver"; o servidor recusa resolver à mão.
 * - "ciencia": dinheiro sem uma ação no sistema que o resolva (diferença achada na recontagem de um envelope ou
 *   numa contagem surpresa) e os padrões do vigia do caixa. Sai com "Dar ciência": quem tem `caixa.conferir`
 *   escreve uma justificativa (10 letras ou mais); fica gravado e vai para a auditoria (decisão do
 *   coordenador, 07/12/2026, hipótese reversível). Sem ciência, vence em 7 dias ("Venceu sem ciência").
 * - "leitura": comunicado da gerência. Sai com "Li e entendi" (a confirmação de leitura), sem desfazer.
 */
import { pode, type Acao } from "./permissoes";

export type SituacaoDoAlerta = "urgente" | "atencao" | "info";
export type ComoSai = "mao" | "acao" | "ciencia" | "leitura";
export type EstadoDoAlerta = "aberto" | "resolvido" | "encerrado";
export type IconeDoAlerta = "dinheiro" | "envelope" | "escudo" | "caixa" | "mesa" | "relogio" | "chama" | "pessoa" | "megafone" | "sino" | "recibo";

/** Justificativa do "Dar ciência": de 10 a 500 letras. */
export const CIENCIA_MINIMO = 10;
export const CIENCIA_MAXIMO = 500;

/** Minutos para "Desfazer" depois de resolver (o botão some da tela antes; o servidor confere de novo). */
export const MINUTOS_PARA_DESFAZER = 10;

export type CartaoDeAlerta = {
  /** Chave estável na tela ("aviso-12", "grupo-estoque.repor", "envelopes"). */
  chave: string;
  /** Avisos do cartão (vários num cartão agrupado; nenhum no cartão dos envelopes, que vem do Cofre). */
  ids: string[];
  tipo: string;
  icone: IconeDoAlerta;
  titulo: string;
  texto: string;
  criadoEm: string;
  situacao: SituacaoDoAlerta;
  estado: EstadoDoAlerta;
  comoSai: ComoSai;
  /** O botão de ação e a tela que faz a ação (só se o cargo pode abrir a tela). */
  acao: { texto: string; caminho: string } | null;
  /** Autorização: quando vence (some da lista sozinha). */
  venceEm: string | null;
  /** Quem resolveu e quando (resolvido); quando venceu (encerrado). */
  resolvidoPor: string | null;
  resolvidoEm: string | null;
  /** Resolvido à mão pela própria pessoa: até quando dá para desfazer. */
  podeDesfazerAte: string | null;
  /** Ainda não visto pela pessoa. */
  novo: boolean;
  /** Alerta de ciência em aberto e a pessoa tem `caixa.conferir`: mostra "Dar ciência". */
  podeDarCiencia: boolean;
  /** A justificativa da ciência dada (só nos alertas de ciência resolvidos). */
  justificativa: string | null;
};

export type CentralDeAlertas = {
  /** Agora, no relógio do servidor (a tela conta o tempo da autorização a partir dele). */
  agora: string;
  cartoes: CartaoDeAlerta[];
  /** Há avisos mais antigos: o id para pedir a próxima página ("Ver mais antigos"); nulo quando acabou. */
  proximo: string | null;
  /** "abertos" é o número da aba Todos e do "N em aberto": só o que está em aberto. */
  contagem: { urgentes: number; abertos: number; resolvidos: number };
};

/** Uma tela de destino: o texto do botão, o endereço e as ações que a página confere no servidor. */
export type DestinoDoAlerta = { texto: string; caminho: string; exige: readonly Acao[] };

type Regra = {
  icone: IconeDoAlerta;
  titulo: string;
  comoSai: ComoSai;
  /** Telas possíveis, na ordem de preferência: vale a primeira que o cargo pode abrir. */
  destinos: readonly DestinoDoAlerta[];
};

const FECHAMENTOS: DestinoDoAlerta = { texto: "Ver", caminho: "/fechamentos-do-caixa", exige: ["caixa.fechamentos_ver"] };
const CONFERIR: DestinoDoAlerta = { texto: "Conferir", caminho: "/fechamentos-do-caixa", exige: ["caixa.fechamentos_ver", "caixa.conferir"] };
const RECONTAR: DestinoDoAlerta = { texto: "Recontar", caminho: "/cofre", exige: ["caixa.fechamentos_ver", "caixa.conferir"] };
const COFRE: DestinoDoAlerta = { texto: "Ver", caminho: "/cofre", exige: ["caixa.fechamentos_ver"] };
const REPOR: DestinoDoAlerta = { texto: "Repor", caminho: "/estoque/compras", exige: ["compras.gerenciar"] };
// A compra sem valor (migração 0231; revisão do PR 789, L5): o gerente, que não vê o financeiro, informa o custo nas compras.
const CUSTO_DA_ENTRADA: DestinoDoAlerta = { texto: "Ver as compras", caminho: "/estoque/compras", exige: ["compras.gerenciar", "custos.ver"] };
const ESTOQUE_COZINHA: DestinoDoAlerta = { texto: "Ver", caminho: "/estoque", exige: ["estoque.cozinha"] };
const ESTOQUE_SALAO: DestinoDoAlerta = { texto: "Ver", caminho: "/estoque/salao", exige: ["estoque.salao"] };
// Potes de sorvete (E21 parte 2, decisão 0045): o pedido à franquia é de quem compra; a aba, de quem cuida dos potes.
const PEDIDO_A_FRANQUIA: DestinoDoAlerta = { texto: "Pedir", caminho: "/estoque/sorvete?aba=pedido", exige: ["estoque.salao", "compras.gerenciar"] };
const POTES: DestinoDoAlerta = { texto: "Ver", caminho: "/estoque/sorvete", exige: ["estoque.salao"] };
const PRODUCAO: DestinoDoAlerta = { texto: "Ver", caminho: "/producao", exige: ["producao.ver"] };
const MESAS: DestinoDoAlerta = { texto: "Ver mesa", caminho: "/atendimento", exige: ["pedidos.lancar"] };
const MEUS_PEDIDOS: DestinoDoAlerta = { texto: "Ver", caminho: "/atendimento/pedidos", exige: ["pedidos.lancar"] };
const HISTORICO: DestinoDoAlerta = { texto: "Ver", caminho: "/historico", exige: ["pedidos.cancelar"] };
// Notas fiscais (E20 parte 1, decisão 0048): quem cuida do fiscal corrige e reenvia (ou cancela) na tela das notas.
const NOTAS: DestinoDoAlerta = { texto: "Ver", caminho: "/notas-fiscais", exige: ["fiscal.ver"] };
// Devoluções online (E27 parte 2, decisão 0058): a devolução é automática; a tela mostra a fila e o "Tentar de novo".
// Clube E-MOTION na comanda (decisão 0072, ajuste 5c; revisão do PR 416): a visão "Comandas do Clube" da aba dos sócios.
const COMANDAS_DO_CLUBE: DestinoDoAlerta = { texto: "Ver comandas", caminho: "/clube/membros?visao=comandas", exige: ["clube.ver_membros"] };
const DEVOLUCOES: DestinoDoAlerta = { texto: "Ver", caminho: "/devolucoes-online", exige: ["pagamento_online.ver_devolucoes"] };
// Contas a pagar (E30 PR 5b, H23; revisão do PR 765, L3): o aviso de vencimento leva à agenda das contas.
const CONTAS_A_PAGAR: DestinoDoAlerta = { texto: "Ver contas", caminho: "/financeiro/contas-a-pagar", exige: ["financeiro.ver"] };
const FATURAMENTO: DestinoDoAlerta = { texto: "Ver o faturamento", caminho: "/financeiro/faturamento", exige: ["faturamento.ver"] };
const VALORES_A_RECEBER: DestinoDoAlerta = { texto: "Ver os valores a receber", caminho: "/financeiro/valores-a-receber", exige: ["financeiro.ver"] };
const MOVIMENTO_DOS_SOCIOS: DestinoDoAlerta = { texto: "Ver o movimento dos sócios", caminho: "/financeiro/socios", exige: ["financeiro.socios"] };

/** Marcador: o destino do estoque depende da área do aviso (cozinha ou salão). */
const DA_AREA = "da_area" as const;

const REGRAS: Readonly<Record<string, Omit<Regra, "destinos"> & { destinos: readonly (DestinoDoAlerta | typeof DA_AREA)[] }>> = {
  // Dinheiro e autorização: só saem quando a ação é feita.
  "caixa.diferenca": { icone: "dinheiro", titulo: "Diferença no fechamento", comoSai: "acao", destinos: [CONFERIR] },
  "caixa.sangria_alem": { icone: "envelope", titulo: "Sangria acima do esperado", comoSai: "acao", destinos: [RECONTAR] },
  "caixa.autorizacao": { icone: "escudo", titulo: "Autorização para aprovar", comoSai: "acao", destinos: [{ texto: "Aprovar", caminho: "/autorizacoes", exige: ["caixa.autorizar"] }] },
  // Dinheiro sem ação no sistema que o resolva, e os padrões do vigia: "Dar ciência" com justificativa.
  "caixa.envelope": { icone: "envelope", titulo: "Diferença num envelope", comoSai: "ciencia", destinos: [COFRE] },
  "caixa.surpresa": { icone: "dinheiro", titulo: "Diferença na contagem surpresa", comoSai: "ciencia", destinos: [FECHAMENTOS] },
  "caixa.diferenca_repetida": { icone: "dinheiro", titulo: "Diferença repetida no caixa", comoSai: "ciencia", destinos: [FECHAMENTOS] },
  "caixa.estorno_rapido": { icone: "dinheiro", titulo: "Estorno logo depois do pagamento", comoSai: "ciencia", destinos: [FECHAMENTOS] },
  "caixa.muitos_descontos": { icone: "dinheiro", titulo: "Muitos descontos ou estornos", comoSai: "ciencia", destinos: [FECHAMENTOS] },
  // Pix integrado (E19, decisão 0043): dinheiro entrou pelo banco e não virou Pago (valor diferente, cobrança vencida
  // ou cancelada, conta já paga, txid desconhecido). Alguém decide devolver ou aceitar, fora do sistema.
  "caixa.pix": { icone: "dinheiro", titulo: "Pix para conferir", comoSai: "ciencia", destinos: [FECHAMENTOS] },
  // Pagamento online (decisões 0057 e 0058): pagou e não deu para fazer (ou a gerência cancelou): o dinheiro volta sozinho
  // pelo provedor. Só avisa; a falha depois de várias tentativas pede o "Tentar de novo" (ou a devolução pelo banco).
  "loja_online.a_devolver": { icone: "dinheiro", titulo: "Pagamento online a devolver", comoSai: "mao", destinos: [DEVOLUCOES] },
  "loja_online.devolucao_falhou": { icone: "dinheiro", titulo: "Devolução online com falha", comoSai: "mao", destinos: [DEVOLUCOES] },
  // Cartão da loja online sem confirmação nem recusa da operadora até o prazo (revisão da parte 2): conferir no painel.
  "loja_online.cartao_sem_confirmacao": { icone: "dinheiro", titulo: "Cartão online sem confirmação", comoSai: "mao", destinos: [] },
  // Pix online (ou do totem) encerrado e o banco não respondeu até o fim da janela (faxina, defeito 8): conferir no banco.
  "loja_online.pix_sem_confirmacao": { icone: "dinheiro", titulo: "Pix não conferido", comoSai: "mao", destinos: [] },
  // Pagamento online (Pix ou cartão, da loja ou do totem) cuja conferência deu erro até o limite (revisão das filas, PR 461,
  // pendência 3): o sistema desistiu, o pedido não foi feito; conferir no provedor e, se foi pago, devolver por lá.
  "loja_online.pagamento_sem_conferir": { icone: "dinheiro", titulo: "Pagamento online não conferido", comoSai: "mao", destinos: [] },
  // O Pix integrado desligado no worker com Pix online antigos sem conferência (revisão do PR 719, N2): um por episódio.
  "loja_online.pix_desligado": { icone: "dinheiro", titulo: "Pix online sem conferência", comoSai: "mao", destinos: [] },
  // O Pix do totem que o banco disse pago e que continua sem confirmar 30 minutos depois (revisão do PR 719, N3): a gerência confere.
  "totem.pago_sem_confirmacao_gerencia": { icone: "dinheiro", titulo: "Pix do totem sem confirmação há 30 minutos", comoSai: "mao", destinos: [] },
  // Muitos códigos de funcionário errados na loja online (decisão 0061, revisão): o limite total foi atingido e ninguém
  // liga o desconto por até 15 minutos. Só avisa (pode ser um ataque à loja).
  "loja_online.codigo_limite_total": { icone: "escudo", titulo: "Muitos códigos errados na loja online", comoSai: "mao", destinos: [] },
  // O banco recusou o preço do cardápio que o código calculou, com o cardápio parado (decisão 0060): código e banco divergem.
  "loja_online.preco_divergente": { icone: "dinheiro", titulo: "Preço da loja online não conferiu", comoSai: "mao", destinos: [] },
  "loja_online.ficha_divergente": { icone: "dinheiro", titulo: "Ficha técnica da loja online não conferiu", comoSai: "mao", destinos: [] },
  // Avisos do caixa que só informam.
  "caixa.pendencia": { icone: "recibo", titulo: "Caixa fechado com conta pela metade", comoSai: "mao", destinos: [FECHAMENTOS] },
  "caixa.sem_caixa_aberto": { icone: "dinheiro", titulo: "Loja sem caixa aberto", comoSai: "mao", destinos: [FECHAMENTOS] },
  "caixa.tolerancia": { icone: "dinheiro", titulo: "Tolerância do caixa mudou", comoSai: "mao", destinos: [{ texto: "Ver", caminho: "/configuracoes?secao=caixa&tela=caixa", exige: ["caixa.configurar"] }] },
  "caixa.resumo_do_dia": { icone: "recibo", titulo: "Resumo do caixa", comoSai: "mao", destinos: [FECHAMENTOS] },
  "caixa.caixa_aberto_demais": { icone: "relogio", titulo: "Caixa aberto há muito tempo", comoSai: "mao", destinos: [FECHAMENTOS] },
  // Decisão 0069, H12: fechamento esperando o caixa seguinte do terminal fechar (só para os sócios, que podem conferir já).
  "caixa.esperando_seguinte": { icone: "relogio", titulo: "Fechamento esperando o caixa seguinte", comoSai: "mao", destinos: [FECHAMENTOS] },
  "caixa.conta_sem_pagar": { icone: "relogio", titulo: "Conta pedida e não paga", comoSai: "mao", destinos: [FECHAMENTOS] },
  // Estoque (RC-09).
  "estoque.repor": { icone: "caixa", titulo: "Item para repor", comoSai: "mao", destinos: [REPOR] },
  "estoque.emergencia": { icone: "caixa", titulo: "Estoque em emergência", comoSai: "mao", destinos: [REPOR] },
  "estoque.esgotado": { icone: "caixa", titulo: "Item esgotado", comoSai: "mao", destinos: [REPOR, DA_AREA] },
  "estoque.usando_guardado": { icone: "caixa", titulo: "Usando o estoque guardado", comoSai: "mao", destinos: [REPOR] },
  "estoque.abastecer": { icone: "caixa", titulo: "Abastecer a linha", comoSai: "mao", destinos: [DA_AREA] },
  "estoque.subiu": { icone: "caixa", titulo: "Aviso do estoque sem resposta", comoSai: "mao", destinos: [REPOR, DA_AREA] },
  "estoque.contar_acabou": { icone: "caixa", titulo: "Contar o estoque", comoSai: "mao", destinos: [DA_AREA] },
  "estoque.contar_venda_sem_saldo": { icone: "caixa", titulo: "Contar o estoque", comoSai: "mao", destinos: [DA_AREA] },
  "estoque.perto_do_vencimento": { icone: "relogio", titulo: "Perto do vencimento", comoSai: "mao", destinos: [DA_AREA] },
  "estoque.vencido_sem_perda": { icone: "relogio", titulo: "Vencido sem perda lançada", comoSai: "mao", destinos: [DA_AREA] },
  "estoque.validade_curta": { icone: "relogio", titulo: "Entrada com validade curta", comoSai: "mao", destinos: [REPOR, DA_AREA] },
  // Potes de sorvete da 60 Sabores (RC-11; mesma lógica do RC-09).
  "sorvete.repor": { icone: "caixa", titulo: "Sorvete para repor", comoSai: "mao", destinos: [PEDIDO_A_FRANQUIA, POTES] },
  "sorvete.emergencia": { icone: "caixa", titulo: "Sorvete em emergência", comoSai: "mao", destinos: [PEDIDO_A_FRANQUIA, POTES] },
  "sorvete.sem_guardado": { icone: "caixa", titulo: "Sabor sem pote guardado", comoSai: "mao", destinos: [PEDIDO_A_FRANQUIA, POTES] },
  "sorvete.sem_reposicao": { icone: "caixa", titulo: "Sabor em exposição sem reposição", comoSai: "mao", destinos: [PEDIDO_A_FRANQUIA, POTES] },
  "sorvete.vencimento": { icone: "relogio", titulo: "Pote perto do vencimento", comoSai: "mao", destinos: [POTES] },
  // Salão, cozinha e pedidos.
  "mesa.chamado": { icone: "mesa", titulo: "Mesa chamou", comoSai: "mao", destinos: [MESAS] },
  // O reforço do chamado sem resposta (regras 4 e 5 do responsável; migração 0199): também ao gerente da loja.
  "mesa.chamado_reforco": { icone: "mesa", titulo: "Mesa espera resposta", comoSai: "mao", destinos: [MESAS] },
  "mesa.cliente_encerrou": { icone: "mesa", titulo: "Cliente encerrou na mesa", comoSai: "mao", destinos: [MESAS] },
  "estimativa.piorou": { icone: "relogio", titulo: "Pedido vai atrasar", comoSai: "mao", destinos: [MEUS_PEDIDOS] },
  "estimativa.parte_esperando": { icone: "relogio", titulo: "Parte do pedido esperando", comoSai: "mao", destinos: [MEUS_PEDIDOS] },
  "estimativa.fila_longa": { icone: "chama", titulo: "Fila da cozinha longa", comoSai: "mao", destinos: [PRODUCAO] },
  "producao.pedido_parado": { icone: "chama", titulo: "Pedido parado na cozinha", comoSai: "mao", destinos: [PRODUCAO] },
  "producao.ticket_nao_recebido": { icone: "chama", titulo: "Cozinha não recebeu o pedido", comoSai: "mao", destinos: [PRODUCAO] },
  "producao.entrega_falhou": { icone: "chama", titulo: "Pedido não chegou à cozinha", comoSai: "mao", destinos: [PRODUCAO] },
  "pedido.item_cancelado": { icone: "recibo", titulo: "Item cancelado", comoSai: "mao", destinos: [HISTORICO] },
  // Entregas (E29 parte 2, decisão 0073): 3 códigos errados seguidos travaram a entrega. O caixa libera em Motoboys; o
  // supervisor (que não abre Motoboys) vê o pedido no Histórico.
  "entrega.codigo_travado": { icone: "escudo", titulo: "Código da entrega travado", comoSai: "mao", destinos: [{ texto: "Liberar", caminho: "/caixa/motoboys", exige: ["motoboys.organizar", "entregas.liberar_codigo"] }, HISTORICO] },
  // Notas fiscais (decisão 0048): saem à mão (a ação é na tela das notas: reenviar ou cancelar).
  "fiscal.rejeitada": { icone: "recibo", titulo: "Nota fiscal rejeitada", comoSai: "mao", destinos: [NOTAS] },
  "fiscal.cancelamento_recusado": { icone: "recibo", titulo: "Cancelamento de nota recusado", comoSai: "mao", destinos: [NOTAS] },
  "fiscal.conta_reaberta": { icone: "recibo", titulo: "Conta reaberta com nota pedida", comoSai: "mao", destinos: [NOTAS] },
  "fiscal.conta_mudou": { icone: "recibo", titulo: "Conta paga de novo com outro valor", comoSai: "mao", destinos: [NOTAS] },
  "fiscal.sem_resposta": { icone: "relogio", titulo: "Emissor fiscal sem resposta", comoSai: "mao", destinos: [NOTAS] },
  "fiscal.falhou": { icone: "recibo", titulo: "Nota fiscal não criada", comoSai: "mao", destinos: [NOTAS] },
  "fiscal.descartada_autorizada": { icone: "recibo", titulo: "Nota descartada foi autorizada", comoSai: "mao", destinos: [NOTAS] },
  "fiscal.descartada": { icone: "recibo", titulo: "Número de nota a inutilizar", comoSai: "mao", destinos: [NOTAS] },
  "fiscal.numero_diferente": { icone: "recibo", titulo: "Número da nota diferente", comoSai: "mao", destinos: [NOTAS] },
  "empresas.orcamento": { icone: "recibo", titulo: "Pedido de orçamento pelo site", comoSai: "mao", destinos: [{ texto: "Ver", caminho: "/empresas", exige: ["empresas.ver"] }] },
  // Teto da hora do formulário Para empresas (migração 0134): um aviso por hora quando o formulário para de aceitar.
  "empresas.orcamento_teto": { icone: "escudo", titulo: "Muitos pedidos de orçamento pelo site", comoSai: "mao", destinos: [{ texto: "Ver", caminho: "/empresas", exige: ["empresas.ver"] }] },
  // Painel do site (E25.4, decisão 0052): o pedido de publicar chega a quem publica; a devolução e a publicação, a quem pediu.
  "site.pedido_publicacao": { icone: "recibo", titulo: "Pedido para publicar no site", comoSai: "mao", destinos: [{ texto: "Ver", caminho: "/site", exige: ["site.editar", "site.publicar"] }] },
  "site.pedido_devolvido": { icone: "recibo", titulo: "Pedido do site devolvido", comoSai: "mao", destinos: [{ texto: "Ver", caminho: "/site", exige: ["site.editar"] }] },
  // S4 (E25.5, decisão 0054): o horário ou os dados da casa mudaram; atualizar o Perfil da Empresa no Google à mão.
  "site.google": { icone: "sino", titulo: "Atualize também no Google", comoSai: "mao", destinos: [] },
  "site.publicada": { icone: "recibo", titulo: "Página do site publicada", comoSai: "mao", destinos: [{ texto: "Ver", caminho: "/site", exige: ["site.editar"] }] },
  // Clube na comanda (decisão 0072): a 3ª comanda do dia em diante entra sem pontos (ajuste 5c, H109 com teto 2, H154);
  // o tipo antigo da parte 5b (a 6ª comanda recusada) fica para os avisos que já existirem.
  clube_comanda_sem_pontos: { icone: "pessoa", titulo: "Comanda do Clube sem pontos (limite do dia)", comoSai: "mao", destinos: [COMANDAS_DO_CLUBE] },
  clube_comanda_teto: { icone: "pessoa", titulo: "Comanda do Clube recusada (limite do dia)", comoSai: "mao", destinos: [COMANDAS_DO_CLUBE] },
  // Clube no QR da mesa (parte 5e; M2 da revisão do PR 419): uma conta ligada a alguém da equipe usou o Clube fora do serviço.
  clube_mesa_funcionario: { icone: "pessoa", titulo: "Conta de funcionário usou o Clube na mesa", comoSai: "mao", destinos: [COMANDAS_DO_CLUBE] },
  // Clube no totem (PR T3b parte 2a, migração 0141): sem teto diário de pontos; acima de 3 pedidos do totem com pontos no mesmo
  // dia, um alerta por conta (decisão do responsável, 26/12/2026, item 3). Gravado pelo banco, no ganho.
  clube_totem_muitos_pedidos: { icone: "pessoa", titulo: "Muitos pedidos do totem com pontos hoje", comoSai: "mao", destinos: [{ texto: "Ver membros", caminho: "/clube/membros", exige: ["clube.ver_membros"] }] },
  codigo_bloqueado: { icone: "pessoa", titulo: "Código pessoal bloqueado", comoSai: "mao", destinos: [{ texto: "Ver", caminho: "/funcionarios", exige: ["usuarios.ver"] }] },
  // H5 da decisão 0011: alguém mexeu (ou tentou mexer) num sócio investidor ou deu esse cargo. Vai a cada sócio
  // investidor e à pessoa mexida, com qualquer cargo com que ela entre; sem tela de destino (o que fazer está no texto).
  "usuarios.socio_investidor": { icone: "escudo", titulo: "Mudança em sócio investidor", comoSai: "mao", destinos: [] },
  // Saúde da operação (E22, decisão 0049): vigia do servidor, para os sócios e o administrador. Sem tela de destino: o
  // que fazer está no texto e no manual infra/backup/LEIA-ME.md.
  "operacao.restauracao": { icone: "escudo", titulo: "Restauração do banco pendente", comoSai: "mao", destinos: [] },
  "operacao.backup": { icone: "escudo", titulo: "Backup atrasado ou com erro", comoSai: "mao", destinos: [] },
  "operacao.historico": { icone: "escudo", titulo: "Janela do backup com buraco", comoSai: "mao", destinos: [] },
  "operacao.wal": { icone: "escudo", titulo: "Cópia contínua do banco parada", comoSai: "mao", destinos: [] },
  "operacao.disco": { icone: "caixa", titulo: "Disco do servidor quase cheio", comoSai: "mao", destinos: [] },
  "operacao.worker": { icone: "chama", titulo: "Serviço de fundo parado", comoSai: "mao", destinos: [] },
  "operacao.outbox": { icone: "chama", titulo: "Pedidos sem chegar à cozinha", comoSai: "mao", destinos: [] },
  "operacao.normal": { icone: "sino", titulo: "Voltou ao normal", comoSai: "mao", destinos: [] },
  // Avisos no celular da loja online (decisão 0071): o servidor de push recusou duas vezes a chave deste servidor sem
  // nenhum aviso saindo para provar que ela funciona (o par do Web Push não é o do kit de recuperação?). Vem do worker, não
  // do vigia; vai para os mesmos cargos da operação (sócios, gerente geral, administrador e programador).
  "operacao.avisos_chave": { icone: "escudo", titulo: "Avisos no celular recusados", comoSai: "mao", destinos: [] },
  // Um registro da fila interna veio com dados inválidos e o financeiro ou o fiscal desistiu dele. Vem do worker; mesmos cargos.
  // Um tipo para cada um: há um teto de alertas por tipo, e as notas não podem calar os fechamentos.
  "operacao.evento_financeiro": { icone: "chama", titulo: "Fechamento fora do financeiro", comoSai: "mao", destinos: [] },
  "operacao.evento_fiscal": { icone: "chama", titulo: "Nota fiscal não criada (registro com erro)", comoSai: "mao", destinos: [] },
  // Totens de autoatendimento (decisão 0066, PR T1b, H51): o totem parou de bater com a loja aberta, e voltou. Vão aos gerentes
  // e a quem gerencia os totens. Sem tela de destino: o gerente (não sócio) recebe e não abre Configurações, Totens (um
  // destino esconderia o alerta dele); o que fazer está no texto.
  "totem.sem_sinal": { icone: "sino", titulo: "Totem sem sinal", comoSai: "mao", destinos: [] },
  "totem.voltou": { icone: "sino", titulo: "Totem voltou", comoSai: "mao", destinos: [] },
  // "Chamar atendente" do totem (migração 0163, H25): vai aos cargos de atendimento da unidade (atendente e supervisor). Sem tela
  // de destino: a pessoa vai até o totem; "Resolver" marca o chamado como atendido (quem e quando).
  "totem.chamado": { icone: "pessoa", titulo: "Totem chamou", comoSai: "mao", destinos: [] },
  "totem.ficha_divergente": { icone: "dinheiro", titulo: "Ficha técnica do totem não conferiu", comoSai: "mao", destinos: [] },
  // O Pix do totem que o banco disse pago e o sistema ainda não confirmou (decisão 0066, H270 a H274): vai ao atendente e ao
  // supervisor da unidade. Some sozinho (o sistema resolve) quando a cobrança é confirmada ou vai para devolver.
  "totem.pago_sem_confirmacao": { icone: "dinheiro", titulo: "Pix do totem sem confirmação", comoSai: "mao", destinos: [] },
  // Vencimento das contas a pagar (E30 PR 5b, H23): um por conta por dia; some sozinho (o sistema resolve) quando a parcela
  // avisada recebe pagamento, a conta é cancelada ou mudada (revisão do PR 765, L1), e vale até o fim do dia da loja (L5).
  "fin.conta_pagar.atrasada": { icone: "dinheiro", titulo: "Conta a pagar atrasada", comoSai: "mao", destinos: [CONTAS_A_PAGAR] },
  "fin.conta_pagar.vence_hoje": { icone: "dinheiro", titulo: "Conta a pagar vence hoje", comoSai: "mao", destinos: [CONTAS_A_PAGAR] },
  "fin.conta_pagar.vence_amanha": { icone: "relogio", titulo: "Conta a pagar vence amanhã", comoSai: "mao", destinos: [CONTAS_A_PAGAR] },
  // O resumo do dia (migração 0230; "Um aviso para cada e um aviso com resumo.", 31/12/2026): um por loja por dia; some sozinho
  // no fim do dia ou quando não resta nenhuma conta atrasada nem vencendo hoje.
  "fin.conta_pagar.resumo": { icone: "dinheiro", titulo: "Resumo das contas a pagar", comoSai: "mao", destinos: [CONTAS_A_PAGAR] },
  // A compra recebida que vira conta a pagar (E30 PR 6; revisão do PR 768, L4): a entrada desfeita com a conta já paga, o custo
  // corrigido numa conta mudada ou paga, o valor incompleto e a compra que não virou conta. Saem à mão.
  "fin.conta_pagar.compra_desfeita": { icone: "recibo", titulo: "Compra desfeita com conta paga", comoSai: "mao", destinos: [CONTAS_A_PAGAR] },
  "fin.conta_pagar.compra_corrigida": { icone: "recibo", titulo: "Custo da compra corrigido", comoSai: "mao", destinos: [CONTAS_A_PAGAR] },
  "fin.conta_pagar.compra_incompleta": { icone: "recibo", titulo: "Compra com valor incompleto", comoSai: "mao", destinos: [CONTAS_A_PAGAR] },
  "fin.conta_pagar.compra_falhou": { icone: "recibo", titulo: "Compra não virou conta", comoSai: "mao", destinos: [CONTAS_A_PAGAR] },
  // A compra com valor há mais de 24 horas sem conta (revisão do PR 771, B1): continua na fila; sai sozinho quando a conta nasce.
  "fin.conta_pagar.compra_demorando": { icone: "recibo", titulo: "Compra demorando a virar conta", comoSai: "mao", destinos: [CONTAS_A_PAGAR] },
  // O fornecedor sem prazo de pagamento (migração 0231; D37 atualizada): a conta nasceu com 30 dias; sai sozinho quando o
  // financeiro muda a conta à mão, a cancela ou ela é paga inteira (ou pelo sócio). A compra sem valor (D41 atualizada): não virou
  // conta; vai também ao gerente (o botão dele leva às compras do estoque); sai sozinho quando a conta nasce.
  "fin.conta_pagar.compra_sem_prazo": { icone: "relogio", titulo: "Confira o vencimento da compra", comoSai: "mao", destinos: [CONTAS_A_PAGAR] },
  "fin.conta_pagar.compra_sem_valor": { icone: "recibo", titulo: "Compra sem valor", comoSai: "mao", destinos: [CONTAS_A_PAGAR, CUSTO_DA_ENTRADA] },
  // O "já pago" na entrada (E30 PR 6b, migração 0243): o pagamento que não pôde ser registrado na conta da compra (registre nesta
  // mesma conta; não pague de novo) e o aporte do sócio informado na entrada (só aos sócios; se não foi assim, estorne o aporte).
  // A fatura do cartão que fechou (a conta nova) e a que fechou com crédito (sem conta). Saem à mão.
  "fin.conta_pagar.compra_pago_nao_registrado": { icone: "recibo", titulo: "Compra paga sem o registro do pagamento", comoSai: "mao", destinos: [CONTAS_A_PAGAR] },
  "fin.conta_pagar.compra_pago_desfeita": { icone: "recibo", titulo: "Compra paga e desfeita", comoSai: "mao", destinos: [CONTAS_A_PAGAR] },
  "fin.socio.aporte_na_entrada": { icone: "dinheiro", titulo: "Aporte informado na entrada", comoSai: "mao", destinos: [MOVIMENTO_DOS_SOCIOS] },
  "fin.cartao.fatura_fechou": { icone: "recibo", titulo: "Fatura do cartão fechou", comoSai: "mao", destinos: [CONTAS_A_PAGAR] },
  "fin.cartao.fatura_credito": { icone: "recibo", titulo: "Fatura do cartão com crédito", comoSai: "mao", destinos: [CONTAS_A_PAGAR] },
  // A prestação do motoboy que vira conta a pagar (E30 PR 8): não virou conta (3 falhas), demorando (sai sozinho quando a
  // conta nasce), a diferença que pede conferir a mesma conta, e a diferença que não chegou à conta.
  "fin.conta_pagar.motoboy_falhou": { icone: "recibo", titulo: "Prestação do motoboy não virou conta", comoSai: "mao", destinos: [CONTAS_A_PAGAR] },
  "fin.conta_pagar.motoboy_demorando": { icone: "recibo", titulo: "Prestação do motoboy demorando a virar conta", comoSai: "mao", destinos: [CONTAS_A_PAGAR] },
  "fin.conta_pagar.motoboy_diferenca": { icone: "recibo", titulo: "Diferença na prestação do motoboy", comoSai: "mao", destinos: [CONTAS_A_PAGAR] },
  "fin.conta_pagar.motoboy_diferenca_falhou": { icone: "recibo", titulo: "Diferença do motoboy não chegou à conta", comoSai: "mao", destinos: [CONTAS_A_PAGAR] },
  // O mês que o "repetir" da despesa fixa não gerou (E30 PR 7): sai sozinho quando a conta daquele mês nasce (migração 0214).
  "fin.despesa_fixa.falhou": { icone: "recibo", titulo: "Despesa fixa sem a conta do mês", comoSai: "mao", destinos: [CONTAS_A_PAGAR] },
  // O dia do online ou do totem que não entrou no Faturamento (E30 PR 10, migração 0224): 3 tentativas com erro, ou 24 horas
  // sem entrar. O sistema continua tentando (não há lançamento à mão); saem sozinhos quando o dia entra.
  "fin.sem_caixa.falhou": { icone: "recibo", titulo: "Online ou totem fora do Faturamento", comoSai: "mao", destinos: [FATURAMENTO] },
  "fin.sem_caixa.demorando": { icone: "recibo", titulo: "Online ou totem demorando a entrar no Faturamento", comoSai: "mao", destinos: [FATURAMENTO] },
  // As vendas no cartão que não viraram valor a receber (E30 PR 11, migração 0229): 3 tentativas com erro, ou 24 horas sem
  // entrar. O sistema continua tentando (não há valor a receber lançado à mão); saem sozinhos quando nada mais falta. Levam à
  // tela de Valores a receber (E30 PR 12, D83).
  "fin.recebivel.falhou": { icone: "recibo", titulo: "Cartão fora dos Valores a receber", comoSai: "mao", destinos: [VALORES_A_RECEBER] },
  "fin.recebivel.demorando": { icone: "recibo", titulo: "Cartão demorando a entrar nos Valores a receber", comoSai: "mao", destinos: [VALORES_A_RECEBER] },
};

/** Tipos que só saem da lista com a ação feita ou com "Dar ciência" (o servidor recusa "Resolver"). */
export const TIPOS_SEM_RESOLVER_A_MAO: readonly string[] = Object.entries(REGRAS)
  .filter(([, r]) => r.comoSai === "acao" || r.comoSai === "ciencia")
  .map(([t]) => t);

/** Como o aviso sai da lista em aberto. Comunicado: "Li e entendi". Tipo sem regra: à mão. */
export function comoSaiDoAviso(tipo: string, natureza: string): ComoSai {
  if (natureza === "comunicado") return "leitura";
  return REGRAS[tipo]?.comoSai ?? "mao";
}

/** Ícone e título curto do tipo (tipo sem regra: "Aviso"). */
export function aparenciaDoAviso(tipo: string, natureza: string): { icone: IconeDoAlerta; titulo: string } {
  if (natureza === "comunicado") return { icone: "megafone", titulo: "Comunicado" };
  const r = REGRAS[tipo];
  return r ? { icone: r.icone, titulo: r.titulo } : { icone: "sino", titulo: "Aviso" };
}

/** A tela de estoque da área do aviso (cozinha ou salão). Sem área, as duas, cozinha primeiro. */
function destinosDaArea(area: unknown): DestinoDoAlerta[] {
  if (area === "cozinha") return [ESTOQUE_COZINHA];
  if (typeof area === "string") return [ESTOQUE_SALAO];
  return [ESTOQUE_COZINHA, ESTOQUE_SALAO];
}

/**
 * O botão de ação do aviso para o cargo: a primeira tela de destino que o cargo pode abrir.
 * - `{ visivel: false }`: o tipo tem destino, mas o cargo não abre nenhum (o alerta não aparece para ele);
 * - `{ visivel: true, destino: null }`: o tipo não tem tela de destino (comunicado, tipo sem regra).
 */
export function destinoDoAviso(
  cargoAtivo: string | null | undefined,
  tipo: string,
  natureza: string,
  dados: Record<string, unknown>,
): { visivel: boolean; destino: DestinoDoAlerta | null } {
  if (natureza === "comunicado") return { visivel: true, destino: null };
  const r = REGRAS[tipo];
  if (!r || r.destinos.length === 0) return { visivel: true, destino: null };
  const candidatos = r.destinos.flatMap((d) => (d === DA_AREA ? destinosDaArea(dados.area) : [d]));
  const destino = candidatos.find((d) => d.exige.every((a) => pode(cargoAtivo, a)));
  return destino ? { visivel: true, destino } : { visivel: false, destino: null };
}

/** Destino do cartão dos envelopes para recontar (vem do Cofre, não de um aviso). */
export const DESTINO_DOS_ENVELOPES = RECONTAR;

/** Prioridade do aviso vira a situação do selo (sempre com a palavra). */
export function situacaoDaPrioridade(prioridade: string): SituacaoDoAlerta {
  return prioridade === "urgente" ? "urgente" : prioridade === "informativo" ? "info" : "atencao";
}

export const PALAVRA_DA_SITUACAO: Readonly<Record<SituacaoDoAlerta, string>> = { urgente: "Urgente", atencao: "Atenção", info: "Informação" };

/** Todos os tipos do catálogo (para os testes conferirem as telas de destino). */
export const TIPOS_DO_CATALOGO: readonly string[] = Object.keys(REGRAS);

/** Todas as telas de destino do catálogo (endereço e ações), para os testes. */
export const DESTINOS_DO_CATALOGO: readonly DestinoDoAlerta[] = [
  ...new Map(
    [...Object.values(REGRAS).flatMap((r) => r.destinos.flatMap((d) => (d === DA_AREA ? [ESTOQUE_COZINHA, ESTOQUE_SALAO] : [d]))), RECONTAR].map((d) => [`${d.caminho}|${d.exige.join(",")}`, d]),
  ).values(),
];
