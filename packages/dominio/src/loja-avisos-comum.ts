/**
 * Avisos no celular do pedido online (Web Push; E28 parte 3, decisão 0071): as partes sem banco, usadas pelo servidor, pelo
 * worker, pela página do link e pelo service worker. Nada aqui guarda estado.
 */

/**
 * O "passo" do pedido para os avisos, na ordem. Sai da situação do pagamento e da etapa calculada (decisão 0068): antes
 * de confirmar, `aguardando`; confirmado (pago ou na fatura do convênio), recebido ou na fila, `pago`; depois as etapas
 * da cozinha e da saída. `entregue` encerra (na retirada, a pessoa está no balcão: nenhum aviso).
 */
export const PASSOS_DO_AVISO = ["aguardando", "pago", "em_preparo", "pronto", "pronto_para_retirada", "saiu_para_entrega", "entregue"] as const;
export type PassoDoAviso = (typeof PASSOS_DO_AVISO)[number];

/** A ordem de cada passo (o aviso só anda para a frente; pronto para retirada e saiu para entrega são o mesmo degrau). */
export const ORDEM_DO_PASSO: Record<PassoDoAviso, number> = {
  aguardando: 0,
  pago: 1,
  em_preparo: 2,
  pronto: 3,
  pronto_para_retirada: 4,
  saiu_para_entrega: 4,
  entregue: 5,
};

/** As etapas que viram aviso (hipótese H2 da decisão 0071). */
export const ETAPAS_COM_AVISO = ["pago", "em_preparo", "pronto", "pronto_para_retirada", "saiu_para_entrega"] as const;
export type EtapaComAviso = (typeof ETAPAS_COM_AVISO)[number];

/**
 * Quais etapas avisam em cada jeito de receber (H2): na entrega, pago, em preparo, pronto e saiu para entrega; na retirada,
 * pago, em preparo e pronto para retirada (o "pronto" da cozinha vira "pronto para retirada" no Peguei do balcão, logo
 * depois; dois avisos seguidos seriam barulho).
 */
export function etapaAvisa(receber: "entrega" | "retirada", passo: PassoDoAviso): passo is EtapaComAviso {
  if (passo === "pago" || passo === "em_preparo") return true;
  if (receber === "entrega") return passo === "pronto" || passo === "saiu_para_entrega";
  return passo === "pronto_para_retirada";
}

/** O fim da frase de cada aviso ("Pedido de Ana: saiu para entrega"). */
export const FRASE_DO_AVISO: Record<EtapaComAviso, string> = {
  pago: "pagamento confirmado",
  em_preparo: "em preparo",
  pronto: "pronto",
  pronto_para_retirada: "pronto para retirada",
  saiu_para_entrega: "saiu para entrega",
};

/** O título do aviso (o nome da casa, como no ícone do aplicativo). */
export const TITULO_DO_AVISO = "E-MOTION";

/**
 * O texto do aviso: só o primeiro nome (o que o link mostra para qualquer pessoa que o tenha) e a etapa. Nada de endereço,
 * telefone, valores, itens nem nome de funcionário (H3). No convênio (a empresa paga na fatura), "pedido confirmado".
 */
export function textoDoAviso(nome: string | null, etapa: EtapaComAviso, naFatura = false, novaSaida = false, senha: string | null = null): string {
  // Plano da senha para todos, PR 10 (S6): o "pronto para retirada" do pedido com senha do dia leva a senha (a mesma que o link
  // e a TV mostram): "Pedido de Ana: senha 047 pronta para retirada".
  const frase =
    etapa === "pago" && naFatura
      ? "pedido confirmado"
      : etapa === "saiu_para_entrega" && novaSaida
        ? "saiu de novo para entrega"
        : etapa === "pronto_para_retirada" && senha
          ? `senha ${senha} pronta para retirada`
          : FRASE_DO_AVISO[etapa];
  return nome ? `Pedido de ${nome}: ${frase}` : `Seu pedido: ${frase}`;
}

/**
 * O que vai DENTRO do aviso (cifrado para o aparelho, RFC 8291): o título, o texto, a etapa, a `ref` da inscrição (o
 * aparelho acha por ela o link do pedido, que só ele guarda), a marca de pedido da conta (sai do aparelho com a conta) e
 * a etiqueta (o aviso novo do mesmo pedido substitui o anterior, sem tocar de novo se for repetido).
 */
export type ConteudoDoAviso = { titulo: string; texto: string; etapa: EtapaComAviso; ref: string; conta: boolean; etiqueta: string };

/**
 * Onde o aparelho guarda a ligação "inscrição -> link do pedido" (o Cache do navegador, que a página e o service worker
 * leem). O nome não começa com o prefixo dos caches da montagem ("emotion-loja-"): trocar de versão não apaga.
 */
export const CACHE_DOS_AVISOS = "emotion-avisos-v1";
/** A chave de cada ligação no cache (só um nome; nunca vai à rede). */
export const caminhoDoAviso = (ref: string) => `/__avisos/${ref}`;
/** Sem a ligação (apagada, ou outro aparelho), o toque no aviso abre "Meu pedido". */
export const ABRIR_SEM_LIGACAO = "/meu-pedido";
/**
 * A geração do aparelho (guardados.ts, PR 353), copiada pela página para o cache dos avisos a cada saída da conta: o
 * service worker não lê o localStorage. A ligação de um pedido da conta de outra geração não vale (revisão do PR 363,
 * item 5). Não é uma `ref` (não tem o formato de uma): nunca se confunde com uma ligação.
 */
export const CAMINHO_DA_GERACAO = "/__avisos/geracao";
/**
 * O aviso de um pedido da CONTA que chega depois de a conta sair do aparelho (um aviso atrasado no servidor de push): o
 * Chrome exige mostrar algo a cada aviso que chega (`userVisibleOnly`), então aparece este, sem nome nem etapa, e o toque
 * abre "Meu pedido" (revisão do PR 363, item 5; decisão 0071).
 */
export const AVISO_SEM_LIGACAO = "Você tem uma atualização de pedido.";
/** A etiqueta do aviso genérico (um só na bandeja, por mais que cheguem). */
export const ETIQUETA_SEM_LIGACAO = "pedido-sem-ligacao";

/** As mensagens da tela. */
export const AVISOS_BLOQUEADOS =
  "Os avisos estão bloqueados neste navegador. Para receber, permita as notificações deste site nas configurações do navegador. O link continua atualizando sozinho.";
export const AVISOS_NAO_PERMITIDOS = "Você não permitiu os avisos. O link continua atualizando sozinho.";
export const AVISOS_NO_IPHONE = "No iPhone, os avisos só funcionam com o aplicativo na Tela de Início (Compartilhar, Adicionar à Tela de Início).";
export const AVISOS_LIGADOS = "Pronto: você vai receber um aviso neste aparelho a cada etapa do pedido.";
export const AVISOS_PARADOS = "Os avisos deste pedido foram desligados neste aparelho.";
export const AVISOS_FALHARAM = "Não deu para ligar os avisos agora. O link continua atualizando sozinho; tente de novo daqui a pouco.";
export const AVISOS_SO_NA_CONTA = "Para receber avisos deste pedido, entre na conta que fez o pedido.";
export const AVISOS_TERMINADOS = "Este pedido não tem mais etapas para avisar.";
/** A inscrição deste aparelho acabou (o servidor trocou de chave ou o navegador desfez a inscrição; PR 363, item 3). */
export const AVISOS_ACABARAM = "Os avisos deste pedido pararam neste aparelho. Para receber de novo, toque em “Avisar no celular”.";

/**
 * A página do link oferece "Avisar no celular" enquanto ainda há etapa para avisar: esperando o pagamento, ou confirmado e
 * antes de sair para entrega (entrega) ou de ficar pronto para retirada (retirada).
 */
export function pedidoAindaAvisa(p: { situacao: string; acompanhamento: { etapa: string } | null }): boolean {
  if (p.situacao === "gerando" || p.situacao === "aguardando_pagamento" || p.situacao === "sem_confirmacao") return true;
  if (p.situacao !== "pago" && p.situacao !== "na_fatura") return false;
  const e = p.acompanhamento?.etapa;
  return e !== "entregue" && e !== "saiu_para_entrega" && e !== "pronto_para_retirada";
}
