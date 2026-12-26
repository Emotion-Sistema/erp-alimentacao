/**
 * Roteiros de treino por cargo (E24, decisão 0050). FONTE ÚNICA: daqui saem
 *   - os documentos para imprimir ou ver no celular (docs/treinamento/<cargo>.md, `pnpm treino:documentos`; um teste
 *     falha se o documento estiver diferente do que sai daqui);
 *   - a lista que a pessoa marca na tela Meu treino (só no ambiente de treino);
 *   - a conferência automática (apps/gestao/testes-treino/roteiros.spec.ts), que faz cada passo NA TELA, do jeito que
 *     está escrito. Se o nome de um botão, campo ou tela mudar e o roteiro não, o teste falha.
 *
 * Cada passo é uma frase simples que a pessoa lê e, ao mesmo tempo, uma ação que o teste executa:
 *   abrir    "Abra **Receber** no menu."                vai à tela e confere o título dela
 *   tocar    "Toque em **Abrir o caixa**."              toca no botão, link ou aba com esse nome (com `linha`: na
 *                                                       linha, cartão ou item da lista que tem esse texto)
 *   escrever "Em **Valor (R$)**, escreva **50,00**."    escreve no campo com esse nome
 *   marcar   "Marque **Ao ponto**."                     marca a caixinha com esse nome
 *   escolher "Em **Motivo**, escolha **Estragou**."     escolhe a opção (lista, bolinhas ou botões do grupo)
 *   ver      "Confira que aparece **Caixa aberto**."    o texto precisa estar na tela
 *   fazer    texto livre com um executor próprio no teste (pelo `id`); passo sem executor reprova o teste
 *   dica     explicação, sem ação (ex.: "Conte as notas com calma")
 * `texto` troca a frase do passo por outra mais natural; ela precisa ter o nome do botão ou do campo em negrito (um
 * teste confere). Com uma janela aberta, tudo acontece dentro dela, como para quem está usando.
 * Nada de dado real: só as pessoas, produtos e mesas fictícios do treino (semente-treino.ts).
 */
import type { Cargo } from "./permissoes";

export type Passo =
  | { abrir: string; caminho: string; onde?: string }
  | { tocar: string; linha?: string; texto?: string }
  | { escrever: string; em: string; texto?: string }
  | { marcar: string; texto?: string }
  | { escolher: string; em: string; texto?: string }
  | { ver: string; texto?: string }
  | { fazer: string; id: string }
  | { dica: string };

export type Tarefa = {
  /** Código estável (vai para o registro de quem fez): `<cargo>-<assunto>`, só letras minúsculas, números e "-". */
  codigo: string;
  titulo: string;
  /** O que precisa estar pronto antes (ex.: "o caixa aberto"). */
  antes?: string;
  /** Feita no tablet da cozinha (a tela da estação), não no aparelho da pessoa. */
  noTablet?: boolean;
  passos: readonly Passo[];
  /** Como saber que deu certo: a frase e o que precisa aparecer (e o que precisa sumir) da tela no fim. */
  deuCerto: { texto: string; ver: readonly string[]; sumir?: readonly string[] };
  /** Erros comuns e como resolver. */
  erros: readonly { problema: string; solucao: string }[];
};

export type Roteiro = {
  cargo: Cargo;
  /** Nome do documento e da tela (ex.: "Roteiro do caixa"). */
  titulo: string;
  /** Arquivo em docs/treinamento/. */
  arquivo: string;
  /** Com que login fictício entrar no treino (e os outros, para quem treina junto). */
  logins: readonly string[];
  aparelho: string;
  intro: string;
  tarefas: readonly Tarefa[];
};

// ------------------------------------------------------------------ peças repetidas

/**
 * CPFs de exemplo dos roteiros que cadastram funcionário (decisão 0063). Gerados ao acaso, com os dígitos de controle
 * certos: NÃO existe faixa de CPF reservada para teste, então algum deles pode coincidir com o de alguém de verdade. Por
 * isso só servem no treino (que é apagado) e não são usados para consultar nada fora do sistema. O primeiro é o do
 * passo; os outros, para quando outra pessoa já fez o roteiro no mesmo treino (cada pessoa tem um CPF só, e o segundo
 * cadastro com o mesmo CPF é recusado). Um teste confere que são válidos, todos diferentes e fora da semente.
 */
export const CPFS_DE_EXEMPLO = {
  gerente: ["900.063.008-80", "900.063.021-57", "900.063.022-38", "900.063.023-19", "900.063.024-08"],
  administrador: ["900.063.015-09", "900.063.031-29", "900.063.032-00", "900.063.033-90", "900.063.034-71"],
} as const;
const outrosCpfs = (lista: readonly string[]) => lista.slice(1).join(", ");

const ABRIR_RECEBER: Passo = { abrir: "Receber", caminho: "/caixa/receber" };
const UMA_CONTA: Passo = {
  fazer: "Na aba **Esperando pagamento**, toque em **Receber** na linha de uma das mesas (no treino, qualquer uma).",
  id: "receber-uma-conta",
};
const CONTA_PAGA = "conta paga";

/** Os sócios fazem o mesmo roteiro (decisão 0041: os dois veem tudo); cada cargo marca o seu. */
function roteiroDosSocios(cargo: "dono" | "gerente_geral", nome: string, arquivo: string, login: string): Roteiro {
  const p = cargo === "dono" ? "socio-investidor" : "socio-gerente";
  return {
    cargo,
    titulo: `Roteiro do ${nome.toLowerCase()}`,
    arquivo,
    logins: [login],
    aparelho: "Computador ou celular.",
    intro: `O ${nome.toLowerCase()} vê tudo, inclusive o dinheiro da empresa. O treino mostra onde ficam os números do dia e do mês e como o sistema pede a sua confirmação.`,
    tarefas: [
      {
        codigo: `${p}-entrar`,
        titulo: "Entrar com o segundo fator (o código do celular)",
        antes: "o aplicativo autenticador no seu celular (o mesmo que você usa no sistema de verdade; no treino ele cria uma conta separada).",
        passos: [
          { dica: `Na tela de entrada, use o usuário **${login}** e a senha do treino.` },
          { ver: "Código do aplicativo autenticador" },
          { fazer: "Na primeira vez aparece um QR Code: leia com o aplicativo autenticador do celular. Depois, digite os 6 números que o aplicativo mostra em **Código do aplicativo autenticador**.", id: "codigo-do-autenticador" },
          { tocar: "Confirmar" },
        ],
        deuCerto: { texto: "Você chega à tela **Hoje**, com o seu cargo no alto da tela.", ver: ["Precisa de você"] },
        erros: [
          { problema: "Código inválido.", solucao: "O código muda a cada 30 segundos: espere o próximo e digite de novo, sem demorar." },
          { problema: "Perdi o celular com o autenticador.", solucao: "No treino, peça a quem cuida do treino para zerar. No sistema de verdade, o administrador refaz o seu segundo fator." },
        ],
      },
      {
        codigo: `${p}-mes`,
        titulo: "Ver as vendas do mês na tela Hoje",
        passos: [
          { abrir: "Hoje", caminho: "/" },
          { tocar: "Mês" },
          { ver: "Vendas do mês" },
          { dica: "Toque num número (ex.: Pedidos) para ver de onde ele vem." },
        ],
        deuCerto: { texto: "Os números mostram **Vendas do mês**, comparando com o mês passado.", ver: ["Vendas do mês", "mês passado"] },
        erros: [{ problema: "Não aparece o botão Mês.", solucao: "Confira o cargo ativo no alto da tela: só os sócios veem o mês. Troque o cargo na sua conta." }],
      },
      {
        codigo: `${p}-faturamento`,
        titulo: "Ver o faturamento (vem sozinho dos fechamentos do caixa)",
        passos: [
          { abrir: "Faturamento", caminho: "/financeiro/faturamento" },
          { tocar: "Este mês" },
          { ver: "Recebido nos caixas" },
          { dica: "Nada é digitado aqui: cada fechamento de caixa conferido pelo gerente entra sozinho. Fechamento ainda não conferido aparece no aviso do alto." },
        ],
        deuCerto: { texto: "Aparecem **Faturamento** e **Recebido nos caixas** do período.", ver: ["Recebido nos caixas"] },
        erros: [
          { problema: "O faturamento está zerado.", solucao: "Normal no começo do treino: ele só soma depois que o gerente confere o fechamento do caixa." },
          {
            problema: "Alerta de diferença no fechamento antes da recontagem.",
            solucao:
              "Os sócios recebem na hora o alerta de um caixa que fechou com diferença acima da tolerância, com o valor (a gerência recebe depois que os envelopes forem recontados). Se o fechamento só espera o caixa seguinte do mesmo terminal fechar, você pode conferir já em **Fechamentos do caixa**; ele entra no faturamento quando o caixa seguinte fechar e tiver os envelopes recontados. Se o caixa seguinte ficar aberto mais de 12 horas, chega o aviso \"Fechamento do caixa ... esperando o caixa seguinte fechar\".",
          },
        ],
      },
      {
        codigo: `${p}-relatorio`,
        titulo: "Ver o relatório de vendas e os mais vendidos",
        passos: [
          { abrir: "Relatório de vendas", caminho: "/relatorios/vendas" },
          { tocar: "Hoje" },
          { ver: "Mais vendidos" },
          { dica: "**Imprimir** e **Baixar planilha** levam o mesmo relatório para fora do sistema." },
        ],
        deuCerto: { texto: "Aparecem as vendas, os pedidos, o tíquete médio e a lista **Mais vendidos**.", ver: ["Mais vendidos", "Tíquete médio"] },
        erros: [{ problema: "A lista está vazia.", solucao: "Escolha outro período (Hoje, 7 dias, Mês): no treino só há vendas de hoje." }],
      },
    ],
  };
}

export const ROTEIROS: readonly Roteiro[] = [
  // ---------------------------------------------------------------- caixa
  {
    cargo: "caixa",
    titulo: "Roteiro do caixa",
    arquivo: "caixa.md",
    logins: ["caixa", "caixa2", "caixa3"],
    aparelho: "Computador do caixa.",
    intro: "O caixa abre e fecha o próprio caixa, recebe as contas e é o único que marca Pago. Faça as tarefas na ordem: a primeira abre o caixa e a última fecha.",
    tarefas: [
      {
        codigo: "caixa-abrir",
        titulo: "Abrir o caixa com o fundo de troco",
        antes: "nenhum caixa aberto com o seu usuário.",
        passos: [
          { abrir: "Início do turno", caminho: "/caixa" },
          { tocar: "Caixa 1", texto: "Em **Terminal**, toque em **Caixa 1** (se outra pessoa do treino já estiver nele, use o Caixa 2)." },
          { marcar: "Conferir os horários do dia (loja, delivery e categorias)" },
          { marcar: "Maquininha ligada, com bateria e papel" },
          { marcar: "Troco contado e guardado na gaveta" },
          { dica: "Conte o dinheiro da gaveta, nota por nota. No treino, faça de conta que há 2 notas de R$ 50 e 5 notas de R$ 10." },
          { escrever: "2", em: "Quantidade: quantas de R$ 50" },
          { escrever: "5", em: "Quantidade: quantas de R$ 10" },
          { ver: "R$ 150,00", texto: "Confira o total: **R$ 150,00**." },
          { tocar: "Abrir o caixa" },
        ],
        deuCerto: { texto: "Aparece **Caixa aberto. Bom turno!** e os botões Suprimento, Sangria e Fechar o caixa.", ver: ["Caixa aberto. Bom turno!", "Fechar o caixa"] },
        erros: [
          { problema: "Aparece \"Confira todos os itens da lista antes de abrir\".", solucao: "Marque as três caixinhas da lista do início do turno." },
          { problema: "O sistema pede um motivo para o fundo.", solucao: "O último fechamento deixou outro valor de troco. Escreva o que aconteceu (ex.: \"troco diferente do deixado\") e toque em Abrir o caixa de novo." },
          { problema: "O terminal está ocupado.", solucao: "Outra pessoa abriu nele. Escolha outro terminal." },
        ],
      },
      {
        codigo: "caixa-dinheiro",
        titulo: "Receber em dinheiro, com troco",
        antes: "o caixa aberto e uma mesa esperando pagamento (o treino já começa com algumas).",
        passos: [
          ABRIR_RECEBER,
          UMA_CONTA,
          { tocar: "Dinheiro" },
          { escrever: "100,00", em: "O cliente deu (R$)" },
          { ver: "Troco", texto: "Confira o **Troco** que o sistema calculou e devolva ao cliente." },
          { tocar: "Receber" },
        ],
        deuCerto: { texto: "Aparece **conta paga e pedido fechado** e a mesa sai da lista Esperando pagamento.", ver: [CONTA_PAGA] },
        erros: [
          { problema: "Não aparece o botão Receber.", solucao: "O seu caixa está fechado. Faça a tarefa 1 (abrir o caixa)." },
          { problema: "Recebi o valor errado.", solucao: "Com a conta aberta, toque em Estornar no pagamento errado (pede a senha do supervisor) e receba de novo." },
        ],
      },
      {
        codigo: "caixa-misto",
        titulo: "Pagamento misto: parte em dinheiro, parte no cartão",
        antes: "o caixa aberto e uma mesa esperando pagamento.",
        passos: [
          ABRIR_RECEBER,
          UMA_CONTA,
          { tocar: "Dinheiro" },
          { escrever: "10,00", em: "Valor a pagar nesta forma (R$)" },
          { escrever: "10,00", em: "O cliente deu (R$)" },
          { tocar: "Receber" },
          { ver: "Dinheiro de R$ 10,00 recebido." },
          { tocar: "Débito" },
          { escolher: "Visa", em: "Bandeira" },
          { escrever: "123456", em: "Número do comprovante", texto: "Em **Número do comprovante**, escreva o número que sai no papel da maquininha (no treino: **123456**)." },
          { tocar: "Receber" },
        ],
        deuCerto: { texto: "Os dois pagamentos aparecem na conta e, no fim, **conta paga e pedido fechado**.", ver: [CONTA_PAGA] },
        erros: [
          { problema: "O sistema pede a bandeira.", solucao: "No cartão, escolha a bandeira que aparece na maquininha (Visa, Mastercard, Elo...)." },
          { problema: "Falta pagar continua com valor.", solucao: "Cada forma paga só o valor escrito nela. Escolha a próxima forma e receba o que falta." },
        ],
      },
      {
        codigo: "caixa-pix",
        titulo: "Receber por Pix (no treino, o Pix é de mentira)",
        antes: "o caixa aberto e uma mesa esperando pagamento.",
        passos: [
          ABRIR_RECEBER,
          UMA_CONTA,
          { tocar: "Pix" },
          { tocar: "Gerar Pix" },
          { ver: "Pix de teste: este código não vale em banco nenhum." },
          { dica: "Na loja, o cliente lê o QR Code e paga no aplicativo do banco; a confirmação chega sozinha." },
          { tocar: "Simular pagamento (teste)", texto: "No treino não há cliente pagando de verdade: toque em **Simular pagamento (teste)**, que faz o papel do banco." },
        ],
        deuCerto: { texto: "O Pix aparece como recebido e a conta fica **conta paga e pedido fechado**. Nenhum dinheiro de verdade se mexeu.", ver: [CONTA_PAGA] },
        erros: [
          { problema: "O Pix venceu (passou o tempo).", solucao: "Toque em Gerar outro: o código vale 15 minutos." },
          { problema: "O cliente diz que pagou e a tela não mudou.", solucao: "Espere alguns segundos. Se não chegar, peça o comprovante e chame o gerente: nunca marque como pago sem a confirmação." },
        ],
      },
      {
        codigo: "caixa-sangria",
        titulo: "Sangria com a senha do supervisor ao lado",
        antes: "o caixa aberto e o supervisor perto de você.",
        passos: [
          { abrir: "Início do turno", caminho: "/caixa" },
          { tocar: "Sangria" },
          { escrever: "40,00", em: "Valor (R$)" },
          { escrever: "Gaveta cheia", em: "Motivo" },
          { escrever: "S1", em: "Número do envelope", texto: "Em **Número do envelope**, escreva o número do envelope que vai para o cofre (no treino: **S1**)." },
          { dica: "Chame o supervisor: ele mesmo digita o usuário e a senha dele no seu computador." },
          { escrever: "supervisor", em: "Usuário de quem autoriza" },
          { escrever: "treino1234", em: "Senha de quem autoriza" },
          { tocar: "Lançar sangria" },
        ],
        deuCerto: { texto: "Aparece **Sangria de R$ 40,00 lançada.** O valor some da tela do caixa (só o gerente confere).", ver: ["Sangria de R$ 40,00 lançada."] },
        erros: [
          { problema: "Aparece \"Quem autoriza precisa ser outra pessoa\".", solucao: "Você não pode autorizar a sua própria sangria. Chame o supervisor ou o gerente." },
          { problema: "O envelope já foi usado.", solucao: "Cada envelope tem um número só. Use outro (S2, S3...)." },
        ],
      },
      {
        codigo: "caixa-autorizacao",
        titulo: "Pedir autorização ao gerente pelo celular",
        antes: "o caixa aberto e o supervisor (ou o gerente) com o celular na mão, em outro lugar da loja.",
        passos: [
          { abrir: "Início do turno", caminho: "/caixa" },
          { tocar: "Sangria" },
          { escrever: "30,00", em: "Valor (R$)" },
          { escrever: "Troco para o cofre", em: "Motivo" },
          { escrever: "S2", em: "Número do envelope" },
          { tocar: "Pedir ao gerente pelo celular" },
          { ver: "Esperando a resposta" },
          { fazer: "Peça ao supervisor (ou ao gerente) para abrir **Autorizações** no celular e tocar em **Aprovar**. A tela do caixa segue sozinha.", id: "supervisor-aprova" },
        ],
        deuCerto: { texto: "Assim que a aprovação chega, a sangria entra sozinha: aparece **Sangria de R$ 30,00 lançada.**", ver: ["Sangria de R$ 30,00 lançada."] },
        erros: [
          { problema: "Ninguém respondeu.", solucao: "A aprovação vale 10 minutos. Ligue para o supervisor ou use a senha de quem está ao lado." },
          { problema: "Mudei o valor depois de pedir.", solucao: "O pedido vale só para aquele valor. Peça de novo." },
        ],
      },
      {
        codigo: "caixa-saida",
        titulo: "Montar a saída do motoboy",
        antes: "pedidos de entrega em Para sair (o treino já começa com dois: Joana Treino e Pedro Treino) e o motoboy com o aplicativo aberto no celular dele.",
        passos: [
          { fazer: "Peça ao motoboy para entrar no aplicativo dele com o cargo Motoboy (no treino, o login **motoboy**): só quem está no turno recebe saída.", id: "motoboy-no-turno" },
          { abrir: "Motoboys", caminho: "/caixa/motoboys" },
          { tocar: "Marcar", linha: "Entrega: Joana" },
          { tocar: "Marcar", linha: "Entrega: Pedro" },
          { ver: "Ordem sugerida", texto: "Confira a **Ordem sugerida**: o bairro mais perto primeiro, com o tempo de cada parada desde a saída." },
          { escolher: "Motoboy próprio Treino", em: "Motoboy" },
          { tocar: "Montar a saída" },
        ],
        deuCerto: { texto: "Aparece **Saída montada para Motoboy próprio Treino** e o celular dele toca (e avisa mesmo com a tela apagada, se ele ligou o aviso).", ver: ["Saída montada para Motoboy próprio Treino"] },
        erros: [
          { problema: "O motoboy não aparece na lista.", solucao: "Ele precisa entrar no aplicativo com o cargo Motoboy. Peça para ele sair e entrar de novo." },
          { problema: "O pedido não tem o botão Marcar.", solucao: "Ainda não chegou ao caixa: o atendente precisa trazer a sacola e tocar Levei ao caixa." },
        ],
      },
      {
        codigo: "caixa-sem-codigo",
        titulo: "Liberar a entrega quando o cliente está sem o código",
        antes: "o motoboy na rua com a entrega da Joana (roteiro do motoboy) e o cliente sem o celular para mostrar o código.",
        passos: [
          { abrir: "Motoboys", caminho: "/caixa/motoboys" },
          // A aba leva a contagem no nome ("Com motoboy 1"), que chega depois da tela: o teste toca pelo começo do nome.
          { fazer: "Toque na aba **Com motoboy**.", id: "aba-com-motoboy" },
          { tocar: "Cliente sem o código", linha: "Entrega: Joana" },
          { dica: "Na loja de verdade, ligue para o cliente ANTES: ele confirma que pode entregar sem o código. Você nunca vê o código." },
          { escolher: "Entregar sem o código (o cliente confirmou por telefone)", em: "O que fazer" },
          { escrever: "Liguei para a cliente: ela está sem bateria", em: "O que o cliente disse" },
          { tocar: "Confirmar" },
        ],
        deuCerto: { texto: "Aparece que a entrega foi **liberada sem o código**: o motoboy já pode tocar Entregue.", ver: ["liberada sem o código"] },
        erros: [{ problema: "O botão Confirmar não liga.", solucao: "Escreva o que o cliente disse (ao menos 3 letras)." }],
      },
      {
        codigo: "caixa-fechar",
        titulo: "Fechar o caixa às cegas",
        antes: "o caixa aberto.",
        passos: [
          { abrir: "Início do turno", caminho: "/caixa" },
          { tocar: "Fechar o caixa" },
          { dica: "Conte TODO o dinheiro da gaveta. O sistema não mostra quanto deveria haver: quem confere é o gerente." },
          { escrever: "2", em: "Contei: quantas de R$ 50" },
          { escrever: "2", em: "Fica de troco: quantas de R$ 50" },
          { escrever: "F1", em: "Número do envelope do cofre", texto: "Em **Número do envelope do cofre**, escreva o número do envelope (no treino: **F1**)." },
          { tocar: "Fechar o caixa", texto: "Confira e toque em **Fechar o caixa** (o botão da janela)." },
        ],
        deuCerto: { texto: "Aparece **Caixa fechado.** e a tela volta para abrir o caixa.", ver: ["Caixa fechado."] },
        erros: [
          { problema: "Contei errado e já fechei.", solucao: "Não dá para desfazer. Avise o gerente: ele vê a diferença ao conferir o fechamento." },
          { problema: "O sistema pede o envelope.", solucao: "O dinheiro que não fica de troco vai para o cofre num envelope numerado." },
        ],
      },
    ],
  },

  // ---------------------------------------------------------------- atendente
  {
    cargo: "atendente",
    titulo: "Roteiro do atendente",
    arquivo: "atendente.md",
    logins: ["atendente", "atendente2", "atendente3"],
    aparelho: "Celular da loja.",
    intro: "O atendente abre a mesa, lança e envia o pedido, busca o que fica pronto e marca Entregue. Faça junto com quem treina a cozinha: a tarefa 3 espera a cozinha marcar Pronto.",
    tarefas: [
      {
        codigo: "atendente-lancar",
        titulo: "Abrir uma mesa e enviar o pedido para a cozinha",
        passos: [
          { abrir: "Mesas", caminho: "/atendimento" },
          { fazer: "Toque numa mesa **Livre**.", id: "mesa-livre" },
          { tocar: "Abrir pedido" },
          { tocar: "X-Salada" },
          { marcar: "Ao ponto", texto: "Em Ponto da carne, marque **Ao ponto**." },
          { tocar: "Lançar" },
          { tocar: "Café expresso" },
          { tocar: "Enviar" },
        ],
        deuCerto: { texto: "Aparece **Enviado para a cozinha** e a previsão de quando fica pronto.", ver: ["Enviado para a cozinha"] },
        erros: [
          { problema: "O botão Lançar não acende.", solucao: "Falta escolher algo obrigatório (ex.: o ponto da carne)." },
          { problema: "Produto não aparece no cardápio.", solucao: "Ele acabou ou está fora do horário: o estoque decide sozinho. Ofereça outro." },
        ],
      },
      {
        codigo: "atendente-alterar",
        titulo: "Tirar um item que o cliente trocou",
        antes: "o pedido da tarefa 1 enviado.",
        passos: [
          { abrir: "Mesas", caminho: "/atendimento" },
          { fazer: "Toque na mesa do seu pedido.", id: "minha-mesa" },
          { tocar: "Ver a comanda" },
          { tocar: "Alterar Café expresso", texto: "No **Café expresso**, toque em **Alterar**." },
          { escolher: "Cliente trocou", em: "Motivo" },
          { escolher: "Ainda não começou: volta ao estoque", em: "A cozinha já começou?" },
          { tocar: "Tirar 1x", texto: "Toque em **Tirar 1x** (o botão mostra o valor)." },
        ],
        deuCerto: { texto: "O café aparece como **1 tirado**, com R$ 0,00 na conta; o supervisor recebe o aviso da alteração.", ver: ["1 tirado"] },
        erros: [
          { problema: "O item já foi preparado.", solucao: "Escolha \"Já foi preparado ou começou: vira perda\"." },
          { problema: "Quero cancelar o pedido inteiro.", solucao: "Cancelar é do supervisor: chame ele." },
        ],
      },
      {
        codigo: "atendente-entregar",
        titulo: "Buscar o pedido pronto e marcar Entregue",
        antes: "a cozinha marcou Pronto no seu pedido.",
        passos: [
          { abrir: "Mesas", caminho: "/atendimento" },
          { ver: "Pronto para buscar", texto: "Quando a cozinha terminar, aparece no alto da tela **Pronto para buscar**." },
          { fazer: "O aviso abre sozinho, em tela cheia, com o que buscar e onde. Se ele não abrir, toque na sua mesa na faixa **Pronto para buscar**.", id: "pronto-minha-mesa" },
          { tocar: "Peguei" },
          { dica: "Vá buscar onde a tela mandou (cozinha, cafeteria ou elevador) e leve à mesa. A mesa fica na faixa A entregar até você terminar." },
          { tocar: "Entregue", texto: "Depois de deixar na mesa, toque em **Entregue** (se a janela fechou, toque na mesa em A entregar)." },
        ],
        deuCerto: { texto: "A mesa sai da faixa **A entregar**. Entregue não é Pago: quem marca Pago é só o caixa.", ver: ["Mesas"], sumir: ["A entregar"] },
        erros: [
          { problema: "Outra pessoa já pegou.", solucao: "Tudo bem: quem tocou Peguei leva e marca Entregue." },
          { problema: "O aviso não aparece para mim.", solucao: "O aviso vai primeiro para quem enviou o pedido; depois de 1 minuto, vai para todos os atendentes." },
        ],
      },
      {
        codigo: "atendente-conta",
        titulo: "Pedir a conta da mesa",
        antes: "o pedido da mesa entregue.",
        passos: [
          { abrir: "Mesas", caminho: "/atendimento" },
          { fazer: "Toque na mesa do seu pedido.", id: "minha-mesa" },
          { tocar: "Ver a comanda" },
          { tocar: "Pedir a conta" },
        ],
        deuCerto: { texto: "Aparece **Conta pedida: o caixa já vê esta comanda em destaque.**", ver: ["Conta pedida"] },
        erros: [{ problema: "Cliente quer dividir a conta.", solucao: "Quem divide é o caixa, na hora de receber." }],
      },
    ],
  },

  // ---------------------------------------------------------------- cozinheira
  {
    cargo: "cozinheira",
    titulo: "Roteiro da cozinheira",
    arquivo: "cozinheira.md",
    logins: ["cozinheira", "cozinheira2"],
    aparelho: "Tablet da cozinha (a tela da estação, cadastrada pelo gerente) e, para o estoque, o celular da loja.",
    intro: "A cozinheira entra no tablet com o código pessoal, prepara os pedidos, avisa quando algo acaba e cuida do estoque da cozinha. Código do treino: 2580.",
    tarefas: [
      {
        codigo: "cozinheira-entrar",
        titulo: "Entrar no tablet da cozinha com o seu código",
        antes: "o gerente cadastrou o tablet como estação (roteiro do gerente, tarefa 2).",
        noTablet: true,
        passos: [
          { tocar: "Cozinheira Treino", texto: "Em **Equipe da cozinha**, toque na sua foto (no treino: **Cozinheira Treino**)." },
          { fazer: "Digite o seu código de 4 números (no treino: **2580**). Ele entra sozinho no último número.", id: "codigo-da-cozinha" },
        ],
        deuCerto: { texto: "A sua foto fica no alto da tela, com **(ativa)**. Todo toque em Iniciar e Pronto sai no seu nome.", ver: ["(ativa)"] },
        erros: [
          { problema: "Errei o código.", solucao: "Toque em Apagar e digite de novo. Três erros bloqueiam: o supervisor desbloqueia." },
          { problema: "Duas pessoas no mesmo tablet.", solucao: "Para assumir, só toque na sua foto (sem código)." },
        ],
      },
      {
        codigo: "cozinheira-preparar",
        titulo: "Iniciar o preparo e marcar Pronto",
        antes: "você entrou no tablet e há um pedido na fila (faça junto com quem treina o atendimento).",
        noTablet: true,
        passos: [
          { fazer: "No cartão do pedido, toque em **Iniciar** em cada item.", id: "iniciar-pedido" },
          { ver: "Em preparo", texto: "O item passa para **Em preparo**, com o tempo correndo." },
          { fazer: "Quando terminar, toque em **Pronto** em cada item.", id: "pronto-pedido" },
        ],
        deuCerto: { texto: "O cartão mostra **Tudo pronto** e o atendente recebe o aviso para buscar.", ver: ["Tudo pronto"] },
        erros: [
          { problema: "Toquei Pronto sem querer.", solucao: "Toque em Desfazer no item (logo depois do toque)." },
          { problema: "Os botões estão apagados.", solucao: "Ninguém entrou no tablet: toque na sua foto e digite o código." },
        ],
      },
      {
        codigo: "cozinheira-acabou",
        titulo: "Avisar que um produto acabou (e que voltou)",
        passos: [
          { dica: "Entre com o seu usuário no celular da loja." },
          { abrir: "Visão geral", caminho: "/producao" },
          { tocar: "Acabou", linha: "Coxinha de frango" },
          { ver: "saiu de todos os canais" },
          { tocar: "Voltou", linha: "Coxinha de frango", texto: "Quando a coxinha voltar, na linha **Coxinha de frango**, toque em **Voltou**." },
        ],
        deuCerto: { texto: "Aparece que a coxinha **voltou**: o estoque volta a decidir sozinho se ela está à venda.", ver: ["voltou"] },
        erros: [{ problema: "Não aparece o botão Acabou.", solucao: "Só a cozinheira marca Acabou. Confira o cargo ativo no alto da tela." }],
      },
      {
        codigo: "cozinheira-perda",
        titulo: "Lançar uma perda no estoque da cozinha",
        passos: [
          { abrir: "Estoque da cozinha", caminho: "/estoque" },
          { tocar: "Tomate", texto: "Toque no item que se perdeu (no treino: **Tomate**)." },
          { tocar: "Perda" },
          { escolher: "Em uso", em: "Onde está" },
          { escrever: "0,2", em: "Quantidade" },
          { escolher: "Quilos (kg)", em: "Unidade" },
          { escolher: "Estragou", em: "Motivo" },
          { tocar: "Gravar" },
        ],
        deuCerto: { texto: "A perda aparece no **Histórico** do item, com o seu nome e a hora, e o estoque diminui.", ver: ["Perda"] },
        erros: [
          { problema: "Escolhi a unidade errada.", solucao: "Confira kg ou g antes de gravar. Gravou errado? Avise o gerente: ele desfaz com um movimento contrário." },
          { problema: "Motivo Outro.", solucao: "Com Outro, a observação é obrigatória." },
        ],
      },
      {
        codigo: "cozinheira-sair",
        titulo: "Sair do tablet no fim do turno",
        noTablet: true,
        passos: [
          { tocar: "Opções de Cozinheira Treino", texto: "No alto da tela, toque no seu nome (**Cozinheira Treino (ativa)**)." },
          { tocar: "Sair" },
        ],
        deuCerto: { texto: "A sua foto sai do alto da tela. Se ninguém mais estiver no tablet, aparece **Ninguém entrou ainda**.", ver: ["Ninguém entrou ainda"] },
        erros: [{ problema: "Esqueci de sair.", solucao: "O tablet tira todo mundo sozinho às 00h30." }],
      },
    ],
  },

  // ---------------------------------------------------------------- auxiliar de cozinha
  {
    cargo: "auxiliar_cozinha",
    titulo: "Roteiro do auxiliar de cozinha",
    arquivo: "auxiliar-de-cozinha.md",
    logins: ["auxiliar.cozinha"],
    aparelho: "Tablet da cozinha (a tela da estação).",
    intro: "O auxiliar ajuda na produção: entra no tablet com o código, inicia e marca Pronto. Código do treino: 2580.",
    tarefas: [
      {
        codigo: "auxiliar-entrar",
        titulo: "Entrar no tablet da cozinha com o seu código",
        antes: "o gerente cadastrou o tablet como estação.",
        noTablet: true,
        passos: [
          { tocar: "Auxiliar de cozinha Treino", texto: "Em **Equipe da cozinha**, toque na sua foto (no treino: **Auxiliar de cozinha Treino**)." },
          { fazer: "Digite o seu código de 4 números (no treino: **2580**).", id: "codigo-da-cozinha" },
        ],
        deuCerto: { texto: "A sua foto fica no alto da tela, com **(ativa)**.", ver: ["(ativa)"] },
        erros: [{ problema: "Três códigos errados.", solucao: "O código fica bloqueado: chame o supervisor para desbloquear." }],
      },
      {
        codigo: "auxiliar-preparar",
        titulo: "Iniciar o preparo e marcar Pronto",
        antes: "você entrou no tablet e há um pedido na fila.",
        noTablet: true,
        passos: [
          { fazer: "No pedido mais antigo da fila (o primeiro de cima), toque em **Iniciar**.", id: "iniciar-mais-antigo" },
          { ver: "Em preparo" },
          { fazer: "Quando terminar, toque em **Pronto**.", id: "pronto-mais-antigo" },
        ],
        deuCerto: { texto: "O cartão mostra **Tudo pronto**.", ver: ["Tudo pronto"] },
        erros: [{ problema: "Toquei no item errado.", solucao: "Toque em Desfazer logo depois." }],
      },
      {
        codigo: "auxiliar-sair",
        titulo: "Sair do tablet",
        noTablet: true,
        passos: [
          { tocar: "Opções de Auxiliar de cozinha Treino", texto: "No alto da tela, toque no seu nome (**Auxiliar de cozinha Treino**)." },
          { tocar: "Sair" },
        ],
        deuCerto: { texto: "A sua foto sai do alto da tela.", ver: ["Equipe da cozinha"], sumir: ["Auxiliar de cozinha Treino (ativa)"] },
        erros: [{ problema: "Saí sem querer.", solucao: "Toque na sua foto e digite o código de novo." }],
      },
    ],
  },

  // ---------------------------------------------------------------- supervisor
  {
    cargo: "supervisor",
    titulo: "Roteiro do supervisor",
    arquivo: "supervisor.md",
    logins: ["supervisor"],
    aparelho: "Celular da loja.",
    intro: "O supervisor cuida do salão: autoriza o caixa, acompanha as alterações de pedido e o estoque de bebidas, cafeteria e potes de sorvete. A cozinha ele só vê. No tablet da cafeteria ele pode trabalhar (Iniciar e Pronto), entrando com o próprio código de 4 números, que ele define em Minha conta (decisão 0064).",
    tarefas: [
      {
        codigo: "supervisor-autorizar",
        titulo: "Aprovar pelo celular um pedido do caixa",
        antes: "o caixa pediu autorização (roteiro do caixa, tarefa 6). Façam juntos.",
        passos: [
          { abrir: "Autorizações", caminho: "/autorizacoes" },
          { ver: "Esperando você" },
          { tocar: "Aprovar", texto: "Leia o pedido (o que é e o valor) e toque em **Aprovar**." },
        ],
        deuCerto: { texto: "O pedido sai de Esperando (aparece **Nenhum pedido esperando**) e vai para Respondidos; o caixa segue sozinho.", ver: ["Nenhum pedido esperando"] },
        erros: [
          { problema: "O valor está diferente do que o caixa falou.", solucao: "Toque em Recusar e fale com o caixa." },
          { problema: "O pedido venceu.", solucao: "Cada aprovação vale 10 minutos: o caixa pede de novo." },
        ],
      },
      {
        codigo: "supervisor-alteracao",
        titulo: "Ver o aviso de um pedido alterado pelo atendente",
        antes: "um atendente alterou um pedido (roteiro do atendente, tarefa 2).",
        passos: [
          { abrir: "Alertas", caminho: "/avisos" },
          { ver: "Café expresso", texto: "Confira o aviso da alteração: o item (**Café expresso**), quem alterou e o motivo." },
        ],
        deuCerto: { texto: "O aviso mostra o que mudou e quem mudou. O gerente vê tudo em Alterações de pedidos.", ver: ["Café expresso"] },
        erros: [{ problema: "Não aparece nada.", solucao: "Os avisos chegam a quem está no turno. Confira se o atendente enviou e alterou o pedido." }],
      },
      {
        codigo: "supervisor-perda",
        titulo: "Lançar a perda de uma bebida que caiu",
        passos: [
          { abrir: "Estoque do salão", caminho: "/estoque/salao" },
          { tocar: "Refrigerante lata", texto: "Toque no item (no treino: **Refrigerante lata**)." },
          { tocar: "Perda" },
          { escolher: "Em uso", em: "Onde está" },
          { escrever: "1", em: "Quantidade" },
          { escolher: "Caiu ou quebrou", em: "Motivo" },
          { tocar: "Gravar" },
        ],
        deuCerto: { texto: "A perda aparece no **Histórico** da bebida, com o seu nome e a hora.", ver: ["Perda"] },
        erros: [{ problema: "Não acho o item.", solucao: "O supervisor vê só bebidas do salão, cafeteria e potes de sorvete. Alimento da cozinha é com a cozinheira." }],
      },
    ],
  },

  // ---------------------------------------------------------------- gerente
  {
    cargo: "gerente",
    titulo: "Roteiro do gerente",
    arquivo: "gerente.md",
    logins: ["gerente"],
    aparelho: "Computador (e o tablet da cozinha na tarefa 2).",
    intro: "O gerente (que não é sócio) cuida da loja: confere o caixa, as compras do estoque, a cozinha e a equipe. Não vê o dinheiro da empresa (financeiro).",
    tarefas: [
      {
        codigo: "gerente-hoje",
        titulo: "Ver o que precisa de você hoje",
        passos: [
          { abrir: "Hoje", caminho: "/" },
          { ver: "Precisa de você" },
          { dica: "Cada linha de Precisa de você tem um botão que leva direto à tela certa (Conferir, Repor, Recontar)." },
        ],
        deuCerto: { texto: "Aparecem as vendas do dia e a lista **Precisa de você**.", ver: ["Precisa de você", "Vendas de hoje"] },
        erros: [{ problema: "Não aparece o mês.", solucao: "Normal: o mês (faturamento) é só dos sócios." }],
      },
      {
        codigo: "gerente-tablet",
        titulo: "Cadastrar o tablet da cozinha como estação",
        antes: "você está com o tablet da cozinha na mão.",
        noTablet: true,
        passos: [
          { dica: "Entre com o seu usuário NO TABLET da cozinha." },
          { abrir: "Configurações", caminho: "/configuracoes" },
          { tocar: "Cozinha e previsão" },
          { escrever: "Cozinha do treino", em: "Nome da estação (ex.: Cozinha 1)" },
          { tocar: "Cadastrar ESTE aparelho como estação" },
        ],
        deuCerto: { texto: "O tablet sai do seu usuário e passa a mostrar a tela da estação, com **Equipe da cozinha**.", ver: ["Cozinha do treino", "Equipe da cozinha"] },
        erros: [{ problema: "Cadastrei no aparelho errado.", solucao: "Em Configurações, Cozinha e previsão, desligue a estação e cadastre no tablet certo." }],
      },
      {
        codigo: "gerente-conferir",
        titulo: "Conferir um fechamento de caixa com diferença",
        antes: "um fechamento com diferença (o treino já começa com um: Caixa do treino, falta de R$ 20,00; nenhum aluno abre esse terminal).",
        passos: [
          {
            dica: "Primeiro o envelope: enquanto ele espera no cofre, o fechamento não mostra o esperado, o contado nem a diferença (com eles daria para saber o valor do envelope).",
          },
          { abrir: "Cofre", caminho: "/cofre" },
          { tocar: "Recontar o envelope", linha: "Caixa do treino", texto: "Na aba **Para recontar**, toque no envelope do **Caixa do treino**." },
          { escrever: "1", em: "Contei: quantas de R$ 50", texto: "Conte o envelope cédula por cédula (no treino: **1** de R$ 50, **1** de R$ 20 e **1** de R$ 10)." },
          { escrever: "1", em: "Contei: quantas de R$ 20" },
          { escrever: "1", em: "Contei: quantas de R$ 10" },
          { tocar: "Gravar a recontagem" },
          { abrir: "Fechamentos do caixa", caminho: "/fechamentos-do-caixa" },
          { tocar: "Ver o fechamento do Caixa do treino", texto: "Na aba **Para conferir**, toque no fechamento (no treino: **Caixa do treino**)." },
          { ver: "Falta R$ 20,00", texto: "Veja o esperado, o contado e a diferença (no treino: **Falta R$ 20,00**)." },
          { escrever: "Troco dado a mais (treino)", em: "Justificativa" },
          { tocar: "Conferir o fechamento" },
        ],
        deuCerto: { texto: "Aparece **Fechamento conferido.** e ele entra sozinho no faturamento.", ver: ["Fechamento conferido."] },
        erros: [
          { problema: "Não aparece o botão Conferir.", solucao: "Quem fechou o caixa nunca confere o próprio fechamento." },
          {
            problema: "Aparece \"Recontar o envelope antes\".",
            solucao:
              "A janela diz o motivo: um envelope deste caixa ainda no cofre (reconte no Cofre), um envelope do caixa anterior do mesmo terminal, ou o caixa seguinte do terminal ainda aberto ou com envelope no cofre (também depois de caixas que não mandaram nada ao cofre e ainda não foram conferidos: o troco passa por eles até o caixa aberto). Quem autorizou a sangria ou já viu o valor dela pede a outro gerente. Um sócio pode ter conferido antes, quando só o caixa seguinte segura: a conferência dele aparece para você quando o caixa seguinte fechar e tiver os envelopes recontados.",
          },
        ],
      },
      {
        codigo: "gerente-repor",
        titulo: "Ver o que precisa comprar",
        passos: [
          { abrir: "Compras do estoque", caminho: "/estoque/compras" },
          { tocar: "Reposição" },
          { ver: "Queijo mussarela", texto: "Na lista aparece o que está abaixo do mínimo (no treino: **Queijo mussarela**) e quanto pedir." },
          { dica: "Marque os itens e gere o pedido de cada fornecedor. Quando a mercadoria chegar, use Dar entrada." },
        ],
        deuCerto: { texto: "A lista mostra o item, o fornecedor e a sugestão **Pedir**.", ver: ["Queijo mussarela", "Pedir"] },
        erros: [{ problema: "A lista está vazia.", solucao: "Nada abaixo do mínimo: as linhas de cada item se ajustam no estoque, em Mudar linhas." }],
      },
      {
        codigo: "gerente-funcionario",
        titulo: "Cadastrar um funcionário",
        passos: [
          { abrir: "Funcionários", caminho: "/funcionarios" },
          { tocar: "Novo funcionário" },
          { escrever: "Pessoa Exemplo", em: "Nome", texto: "Em **Nome**, escreva **Pessoa Exemplo** (no treino, nunca o nome de alguém de verdade)." },
          {
            escrever: CPFS_DE_EXEMPLO.gerente[0],
            em: "CPF",
            texto: `Em **CPF**, escreva o CPF de exemplo **${CPFS_DE_EXEMPLO.gerente[0]}** (no treino, nunca escreva o CPF de alguém de verdade).`,
          },
          { escrever: "exemplo.atendente1", em: "Usuário (para entrar)" },
          { escrever: "senha-treino-1", em: "Senha inicial" },
          { escolher: "Atendente", em: "Cargo" },
          { tocar: "Criar funcionário" },
        ],
        deuCerto: { texto: "A pessoa aparece na lista de funcionários com o cargo escolhido e a **matrícula** que o sistema deu (a mensagem diz o número).", ver: ["Pessoa Exemplo", "Matrícula"] },
        erros: [
          { problema: "O usuário já existe.", solucao: "Cada usuário é único: use outro número (exemplo.atendente2...)." },
          { problema: "A senha é recusada.", solucao: "A senha precisa de pelo menos 10 letras ou números." },
          {
            problema: "O CPF é recusado.",
            solucao: `Confira os 11 números. Se a tela disser que o CPF já é de alguém (outra pessoa já fez este roteiro neste treino; cada pessoa tem um CPF só), use outro CPF de exemplo: ${outrosCpfs(CPFS_DE_EXEMPLO.gerente)}.`,
          },
          {
            problema: "Aparece \"Esta pessoa já trabalhou aqui\".",
            solucao: "O CPF é de alguém desligado. Se for a mesma pessoa, toque em **Trazer de volta**: ela volta com a mesma matrícula.",
          },
        ],
      },
    ],
  },

  // ---------------------------------------------------------------- sócios
  roteiroDosSocios("gerente_geral", "Sócio gerente", "socio-gerente.md", "gerente.geral"),
  roteiroDosSocios("dono", "Sócio investidor", "socio-investidor.md", "dono"),

  // ---------------------------------------------------------------- financeiro
  {
    cargo: "financeiro",
    titulo: "Roteiro do financeiro",
    arquivo: "financeiro.md",
    logins: ["financeiro"],
    aparelho: "Computador.",
    intro: "O financeiro acompanha o dinheiro da empresa: contas, faturamento, fechamentos do caixa e o cofre. Ele vê os fechamentos, mas quem confere é o gerente. Entra sempre com o segundo fator.",
    tarefas: [
      {
        // Desde 26/12/2026 o financeiro também entra com o segundo fator (decisão 0041, item 9).
        codigo: "financeiro-entrar",
        titulo: "Entrar com o segundo fator (o código do celular)",
        antes: "o aplicativo autenticador no seu celular.",
        passos: [
          { dica: "Na tela de entrada, use o usuário **financeiro** e a senha do treino." },
          { ver: "Código do aplicativo autenticador" },
          { fazer: "Na primeira vez aparece um QR Code: leia com o aplicativo autenticador do celular. Depois, digite os 6 números que o aplicativo mostra em **Código do aplicativo autenticador**.", id: "codigo-do-autenticador" },
          { tocar: "Confirmar" },
        ],
        deuCerto: { texto: "Você chega ao início do sistema, com o Financeiro no menu.", ver: ["Financeiro"] },
        erros: [{ problema: "Código inválido.", solucao: "O código muda a cada 30 segundos: espere o próximo e digite de novo." }],
      },
      {
        codigo: "financeiro-faturamento",
        titulo: "Ver o faturamento do mês",
        passos: [
          { abrir: "Faturamento", caminho: "/financeiro/faturamento" },
          { tocar: "Este mês" },
          { ver: "Recebido nos caixas" },
        ],
        deuCerto: { texto: "Aparecem **Faturamento**, **Recebido nos caixas** e as contas pagas do período.", ver: ["Recebido nos caixas", "Contas pagas"] },
        erros: [{ problema: "Falta um fechamento.", solucao: "Só entra o fechamento conferido pelo gerente. O aviso no alto diz qual espera a conferência." }],
      },
      {
        codigo: "financeiro-fechamentos",
        titulo: "Ver um fechamento do caixa",
        passos: [
          { abrir: "Fechamentos do caixa", caminho: "/fechamentos-do-caixa" },
          { tocar: "Todos" },
          { tocar: "Ver o fechamento do Caixa do treino", texto: "Toque num fechamento (no treino: **Caixa do treino**)." },
          { ver: "Esperado" },
        ],
        deuCerto: {
          texto: "A janela mostra o relatório: o esperado, o contado e a diferença (antes da recontagem dos envelopes no Cofre, o aviso de que eles aparecem depois).",
          ver: ["Esperado"],
        },
        erros: [{ problema: "Não aparece o botão para conferir.", solucao: "Normal: quem confere é o gerente. O financeiro só vê." }],
      },
      {
        codigo: "financeiro-cofre",
        titulo: "Ver os envelopes do cofre",
        passos: [
          { abrir: "Cofre", caminho: "/cofre" },
          { tocar: "Todos" },
          { ver: "Envelope", texto: "Veja a lista de **Envelope**s do cofre e a situação de cada um." },
        ],
        deuCerto: { texto: "Os envelopes aparecem com a situação (para recontar ou conferido).", ver: ["Envelope"] },
        erros: [{ problema: "O valor do envelope não aparece.", solucao: "Normal antes da recontagem: ela é às cegas." }],
      },
      {
        codigo: "financeiro-contas",
        titulo: "Ver as contas dos funcionários",
        passos: [
          { abrir: "Contas", caminho: "/financeiro" },
          { ver: "A receber dos funcionários" },
        ],
        deuCerto: { texto: "A tela mostra quanto cada funcionário deve na conta da loja (vazia no começo do treino).", ver: ["A receber dos funcionários"] },
        erros: [{ problema: "Está vazia.", solucao: "Só aparece depois que o caixa lança uma compra na conta do funcionário." }],
      },
    ],
  },

  // ---------------------------------------------------------------- administrador
  {
    cargo: "administrador",
    titulo: "Roteiro do administrador",
    arquivo: "administrador.md",
    logins: ["administrador"],
    aparelho: "Computador.",
    intro: "O administrador cuida do sistema: pessoas e cargos, configurações e a auditoria. Entra sempre com o segundo fator.",
    tarefas: [
      {
        codigo: "administrador-entrar",
        titulo: "Entrar com o segundo fator (o código do celular)",
        antes: "o aplicativo autenticador no seu celular.",
        passos: [
          { dica: "Na tela de entrada, use o usuário **administrador** e a senha do treino." },
          { ver: "Código do aplicativo autenticador" },
          { fazer: "Na primeira vez aparece um QR Code: leia com o aplicativo autenticador do celular. Depois, digite os 6 números que o aplicativo mostra em **Código do aplicativo autenticador**.", id: "codigo-do-autenticador" },
          { tocar: "Confirmar" },
        ],
        deuCerto: { texto: "Você chega à tela **Hoje**.", ver: ["Precisa de você"] },
        erros: [{ problema: "Código inválido.", solucao: "O código muda a cada 30 segundos: espere o próximo e digite de novo." }],
      },
      {
        codigo: "administrador-funcionario",
        titulo: "Cadastrar um funcionário do caixa",
        passos: [
          { abrir: "Funcionários", caminho: "/funcionarios" },
          { tocar: "Novo funcionário" },
          { escrever: "Pessoa Exemplo Caixa", em: "Nome", texto: "Em **Nome**, escreva **Pessoa Exemplo Caixa** (no treino, nunca o nome de alguém de verdade)." },
          {
            escrever: CPFS_DE_EXEMPLO.administrador[0],
            em: "CPF",
            texto: `Em **CPF**, escreva o CPF de exemplo **${CPFS_DE_EXEMPLO.administrador[0]}** (no treino, nunca escreva o CPF de alguém de verdade).`,
          },
          { escrever: "exemplo.caixa1", em: "Usuário (para entrar)" },
          { escrever: "senha-treino-1", em: "Senha inicial" },
          { escolher: "Caixa", em: "Cargo" },
          { tocar: "Criar funcionário" },
        ],
        deuCerto: { texto: "A pessoa aparece na lista de funcionários.", ver: ["Pessoa Exemplo Caixa"] },
        erros: [
          { problema: "O usuário já existe.", solucao: "Use outro número (exemplo.caixa2...)." },
          {
            problema: "O CPF é recusado.",
            solucao: `Confira os 11 números. Se a tela disser que o CPF já é de alguém (outra pessoa já fez este roteiro neste treino; cada pessoa tem um CPF só), use outro CPF de exemplo: ${outrosCpfs(CPFS_DE_EXEMPLO.administrador)}.`,
          },
        ],
      },
      {
        codigo: "administrador-limite",
        titulo: "Mudar o limite da gaveta do caixa",
        passos: [
          { abrir: "Configurações", caminho: "/configuracoes" },
          { tocar: "Caixa" },
          { escrever: "600,00", em: "Limite da gaveta (R$)" },
          { ver: "Alterações não salvas", texto: "Embaixo aparece **Alterações não salvas**, com o que mudou." },
          { tocar: "Salvar" },
        ],
        deuCerto: { texto: "Aparece **Salvo: Limite da gaveta.** A mudança fica registrada na auditoria, com o seu nome.", ver: ["Salvo: Limite da gaveta."] },
        erros: [{ problema: "Saí sem salvar.", solucao: "A tela avisa \"Alterações não salvas\": volte e toque em Salvar." }],
      },
      {
        codigo: "administrador-auditoria",
        titulo: "Procurar na auditoria quem fez o quê",
        passos: [
          { abrir: "Auditoria", caminho: "/auditoria" },
          { escrever: "usuarios.gerenciar", em: "Buscar nos registros carregados", texto: "Em **Buscar nos registros carregados**, escreva **usuarios.gerenciar** (cadastros de pessoas)." },
          { ver: "Administrador Treino" },
        ],
        deuCerto: { texto: "Aparece o registro do funcionário que você cadastrou, com o seu nome e a hora. Nada aqui pode ser apagado.", ver: ["usuarios.gerenciar"] },
        erros: [{ problema: "Não acho o registro.", solucao: "Use Ação e período para filtrar pelo dia." }],
      },
    ],
  },

  // ---------------------------------------------------------------- motoboy (E29 parte 4, decisão 0073; H7 da 0050)
  {
    cargo: "motoboy",
    titulo: "Roteiro do motoboy",
    arquivo: "motoboy.md",
    logins: ["motoboy"],
    aparelho: "Celular Android da empresa, com o aplicativo Minhas entregas.",
    intro:
      "O motoboy vê só as próprias entregas: aceita a saída, toca Saí e, na porta, pede ao cliente o código de 4 números. Se algo der errado, avisa o caixa pelo botão Problema na entrega. Para a saída nova chegar mesmo com a tela apagada, toque uma vez em Avisar neste celular (no treino, o aviso também funciona). Faça as tarefas na ordem, junto com o caixa.",
    tarefas: [
      {
        codigo: "motoboy-saida",
        titulo: "Aceitar a saída e sair",
        antes: "o caixa montou uma saída para você (roteiro do caixa, “Montar a saída do motoboy”).",
        passos: [
          { abrir: "Minhas entregas", caminho: "/entregas" },
          { dica: "Confira os itens de cada entrega na sacola e a previsão de chegada de cada parada." },
          { tocar: "Aceitar a saída" },
          { tocar: "Saí" },
        ],
        deuCerto: { texto: "Aparece **Boa entrega! O cliente já vê que o pedido saiu.** e cada entrega fica A caminho.", ver: ["Boa entrega! O cliente já vê que o pedido saiu."] },
        erros: [{ problema: "Não aparece nenhuma saída.", solucao: "Confira com o caixa se a saída foi montada para você. Ela chega com dois bipes." }],
      },
      {
        codigo: "motoboy-problema",
        titulo: "Avisar o caixa de um problema na entrega",
        antes: "a saída na rua (tarefa anterior).",
        passos: [
          { tocar: "Problema na entrega", linha: "Joana" },
          { escolher: "Não acho o endereço", em: "Qual o problema" },
          { tocar: "Avisar o caixa" },
        ],
        deuCerto: { texto: "Aparece **Avisamos o caixa e o supervisor.** O caixa e o supervisor recebem um aviso urgente na hora.", ver: ["Avisamos o caixa e o supervisor."] },
        erros: [{ problema: "Toquei duas vezes.", solucao: "Não tem problema: o caixa recebe um aviso só." }],
      },
      {
        codigo: "motoboy-nao-entregue",
        titulo: "Marcar Não entregue, com o motivo",
        antes: "a saída na rua.",
        passos: [
          { tocar: "Não entregue", linha: "Pedro" },
          { escolher: "Cliente ausente", em: "Motivo" },
          { tocar: "Confirmar" },
        ],
        deuCerto: { texto: "Aparece **Não entregue: Pedro. O pedido volta para o caixa.** Traga a sacola de volta.", ver: ["O pedido volta para o caixa."] },
        erros: [{ problema: "Sem sinal na rua.", solucao: "O toque fica guardado no celular e vai sozinho quando a conexão voltar." }],
      },
      {
        codigo: "motoboy-entregar",
        titulo: "Entregar com a liberação do caixa",
        antes: "o caixa liberou a entrega da Joana sem o código (roteiro do caixa). Na loja de verdade, peça ao cliente o código de 4 números da página do pedido.",
        passos: [
          { ver: "pode tocar Entregue sem o código", texto: "Confira que aparece **pode tocar Entregue sem o código** (o caixa liberou)." },
          { tocar: "Entregue", linha: "Joana" },
        ],
        deuCerto: { texto: "Aparece **Entregue: Joana.** e o cliente vê Entregue na página do pedido.", ver: ["Entregue: Joana."] },
        erros: [{ problema: "Aparece Código errado.", solucao: "Confira os 4 números com o cliente. Com 3 erros seguidos trava: ligue para o caixa." }],
      },
      {
        codigo: "motoboy-dia",
        titulo: "Ver o Meu dia",
        antes: "alguma entrega feita hoje.",
        passos: [
          { dica: "Role a tela até Meu dia, embaixo das entregas." },
          { ver: "Entregas feitas" },
        ],
        deuCerto: { texto: "Aparecem as **Entregas feitas** e o **Tempo médio** do Saí até o Entregue, pela hora do sistema.", ver: ["Meu dia", "Tempo médio"] },
        erros: [{ problema: "Os valores a receber não aparecem.", solucao: "Os valores são acertados na prestação de contas, no caixa." }],
      },
    ],
  },
];

export function roteiroDoCargo(cargo: string | null | undefined): Roteiro | undefined {
  return ROTEIROS.find((r) => r.cargo === cargo);
}

/** Texto do passo, como sai no documento e na tela (negrito em Markdown). */
export function textoDoPasso(p: Passo): string {
  if ("texto" in p && p.texto) return p.texto;
  if ("abrir" in p) return `Abra **${p.abrir}**${p.onde ? ` ${p.onde}` : " no menu"}.`;
  if ("tocar" in p) return p.linha ? `Na linha **${p.linha}**, toque em **${p.tocar}**.` : `Toque em **${p.tocar}**.`;
  if ("escrever" in p) return `Em **${p.em}**, escreva **${p.escrever}**.`;
  if ("marcar" in p) return `Marque **${p.marcar}**.`;
  if ("escolher" in p) return `Em **${p.em}**, escolha **${p.escolher}**.`;
  if ("ver" in p) return `Confira que aparece **${p.ver}**.`;
  if ("fazer" in p) return p.fazer;
  return p.dica;
}
