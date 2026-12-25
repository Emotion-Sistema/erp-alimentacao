/**
 * As campanhas do Clube E-MOTION por notificação (parte 6b da decisão 0072; migração 0108): o que a loja, a gestão, o worker
 * e o service worker usam juntos, sem banco (`@erp/dominio/clube-campanhas`). Mandar mensagem a clientes pede a confirmação
 * específica do responsável (CLAUDE.md): nada sai sozinho. A chave geral "Campanhas do Clube" nasce DESLIGADA; só os sócios
 * e o programador ligam (`clube.enviar_campanhas`); o envio é o toque de um deles em "Enviar agora", com a prévia.
 */

/** As chaves do Clube (só de inserção no banco; sem linha, desligada). */
export const CHAVES_DO_CLUBE = ["campanhas", "aviso_vencimento"] as const;
export type ChaveDoClube = (typeof CHAVES_DO_CLUBE)[number];
export const NOME_DA_CHAVE: Readonly<Record<ChaveDoClube, string>> = {
  campanhas: "Campanhas do Clube",
  aviso_vencimento: "Aviso antes de vencer os pontos",
};

/**
 * H39 (aviso antes de vencer): depende da pergunta 15 ao jurídico. Enquanto `false`, a gestão nem tenta ligar (e o banco
 * recusa, migração 0108). Depois da resposta: uma migração tira a trava do banco, isto vira `true` e o texto vai em versão
 * nova, num PR próprio.
 */
export const JURIDICO_RESPONDEU_A_PERGUNTA_15 = false;
export const AVISO_DE_VENCIMENTO_ESPERA_O_JURIDICO =
  "O aviso antes de vencer os pontos espera a resposta do jurídico (pergunta 15). Ele já está pronto e fica desligado até lá.";

/** Quantos dias antes de vencer o aviso sai (H136). */
export const DIAS_DO_AVISO_DE_VENCIMENTO = 7;
/** Quantos aparelhos por conta recebem as ofertas (o mesmo teto do banco). */
export const APARELHOS_DAS_OFERTAS = 5;

/** O título de toda notificação do Clube (a marca, como os avisos do pedido). */
export const TITULO_DAS_OFERTAS = "E-MOTION";
/** O botão da notificação (descadastro em um toque, H134) e o que aparece depois do toque. */
export const BOTAO_PARAR_OFERTAS = "Não quero mais ofertas";
export const OFERTAS_PARADAS = "Pronto: você não recebe mais ofertas do Clube. Para voltar, ligue as ofertas na sua conta.";
/** O descadastro pela notificação que não deu certo (sem internet, código vencido): nunca em silêncio (revisão do PR 412, M2). */
export const OFERTAS_PARAR_NAO_DEU = "Não deu para desligar por aqui. Desligue as ofertas na sua conta, em Clube E-MOTION.";
/**
 * A página do descadastro (revisão do PR 412, M2): no aparelho que não mostra botões na notificação (o iPhone), tocar na
 * oferta abre esta página, com o botão "Não quero mais ofertas" e o código do aviso (no fragmento do endereço, que não vai
 * ao servidor nem ao registro de acesso).
 */
export const CAMINHO_DO_DESCADASTRO = "/ofertas/parar";
export const PAGINA_DO_DESCADASTRO = "Esta é uma oferta do Clube E-MOTION. Se não quer mais receber ofertas no celular, toque no botão abaixo: as ofertas da sua conta param em todos os aparelhos.";

/**
 * O que vai cifrado para o aparelho (nada de nome, CPF, endereço, alergias, valores ou itens): o título e o texto da
 * campanha (ou o texto do vencimento), a etiqueta (o mesmo aviso não toca duas vezes) e o código de descadastro.
 */
export type ConteudoDaOferta = { tipo: "clube"; titulo: string; texto: string; etiqueta: string; parar: string };

/** O texto do aviso antes de vencer: "Seus 120 pontos do Clube vencem em 31/12. Troque por um prêmio num pedido para retirar na loja." */
export const textoDoVencimento = (pontos: number, dia: string) =>
  `${pontos === 1 ? "Seu 1 ponto" : `Seus ${pontos.toLocaleString("pt-BR")} pontos`} do Clube ${pontos === 1 ? "vence" : "vencem"} em ${dia}. Troque por um prêmio num pedido para retirar na loja.`;

/** A prévia que a gestão mostra antes do envio (só números). */
export type PreviaDaCampanha = { destinatarios: number; aparelhos: number; pulados: number };
/** O disparo de uma campanha enviada (quem, quando, quantos) e quantos avisos já saíram. */
export type DisparoDaCampanha = PreviaDaCampanha & { por: string; em: string; entregues: number; pendentes: number };

/** A situação das chaves para a tela da gestão (a última de cada, quem e quando). */
export type ChavesNaGestao = {
  campanhas: { ligada: boolean; por: string | null; em: string | null };
  avisoVencimento: { ligada: boolean; liberada: boolean; por: string | null; em: string | null };
};

/**
 * O worker grava esta batida (processo_batimento) a cada volta em que tem as chaves do Web Push; sem batida nos últimos
 * `OFERTAS_SEM_CHAVES_S`, o "Enviar agora" é recusado (revisão do PR 412, M1): os avisos não ficariam parados no banco.
 */
export const PROCESSO_DAS_OFERTAS = "ofertas-do-clube";
export const OFERTAS_SEM_CHAVES_S = 120;
export const OFERTAS_SEM_CHAVES =
  "O servidor não está pronto para mandar notificações (as chaves do Web Push não estão configuradas ou o worker está parado). Nada foi enviado: avise o programador.";
export const CAMPANHAS_DESLIGADAS = "A chave geral \"Campanhas do Clube\" está desligada. Um sócio liga na aba Campanhas, antes de enviar.";
export const confirmarEnvio = (n: number) =>
  n === 1 ? "Confirmo o envio desta mensagem a 1 cliente." : `Confirmo o envio desta mensagem a ${n.toLocaleString("pt-BR")} clientes.`;

/** As mensagens da loja ("Receber ofertas neste celular"). */
export const OFERTAS_SO_PARA_QUEM_ACEITOU = "Para receber ofertas, ligue as ofertas do Clube na sua conta (com o aceite).";
export const OFERTAS_APARELHOS_DEMAIS = `As ofertas já chegam em ${APARELHOS_DAS_OFERTAS} aparelhos. Pare em um deles para ligar neste.`;
export const OFERTAS_NAVEGADOR = "Não deu para ligar as ofertas neste navegador.";
