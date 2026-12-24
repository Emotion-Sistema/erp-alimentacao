# 0068: acompanhamento do pedido online (E28 parte 1)

- Data: 17/12/2026
- Status: **aceita** (respostas do responsável em 17/12/2026). Branch `feat/e28-acompanhamento`, PR 344. **Sem migração**
  (nenhuma tabela, coluna ou função nova; só uma permissão de leitura de coluna para a loja, aplicada a cada implantação).
  H1, H2, H4, H5, H6, H8, H9 e H10 **aprovadas**; **H3 mudou** (o endereço da entrega aparece); **H7** fica como está, com a
  devolução automática registrada. Revisão do PR 344: APROVADO COM AJUSTES, ajustes feitos (seção no fim).
- Assunto da sessão: E28 parte 1, acompanhamento do pedido online ("ok" do responsável para iniciar a E28 em 17/12/2026).
  RC-08 itens 6 e 7, "Aplicativo do cliente" e critério de aceite 6; RC-10 §7 e §8.

## Contexto
O RC-08 pede: depois de pagar, o cliente recebe a confirmação com um **link de acompanhamento** e vê as etapas
(recebido → na fila → em preparo → pronto → saiu para entrega / pronto para retirada → entregue), a situação de cada
item, a posição na fila e o horário previsto, **atualizados sozinhos**, sem ver dado de outro cliente (critério 6).

O que já existia (lido antes de construir):
- **O link** (`/pedido/<segredo>`, E27, decisão 0057): cada "Pagar" sorteia 32 bytes; o banco guarda só o resumo SHA-256
  (`loja_pedido_link`); sem o segredo, nada. A página mostrava só o pagamento e o resumo, e parava de perguntar depois de
  pago. "Meu pedido" era uma página "em construção (E28)".
- **A produção**: a situação de cada item vem do último toque que vale no tablet (`producao_item_evento`, E14). A mesa
  pelo QR (RC-20) já mostra "Na fila / Em preparo / Pronto" e a previsão ao cliente.
- **A retirada** (E15): quando a produção termina, abre uma retirada; o atendente toca **Peguei** e **Entregue**; Pago e
  Entregue fecham o pedido (`pedido_fim`). O pedido online já passa por isso (autor técnico da loja).
- **A estimativa** (`estimativa.ts`, E16), com a capacidade por quem entrou nos tablets (decisão 0065): previsão de cada
  rodada enviada, pedidos à frente e o prometido no envio (`rodada_estimativa`).
- **O papel da loja** (`erp_loja`, decisão 0059) já lia tudo isso (pedido, itens, tickets, toques, retiradas, fim do
  pedido, estimativa), porque o pagamento e a mesa precisam.
- A **entrega pelo motoboy** (saída, código de confirmação) é da E29: hoje não existe "saiu para entrega" gravado.

## Decisão
1. **Um link só, o da E27.** Nada de link novo nem de estado novo: a página do pagamento vira também a do acompanhamento.
   O id do pedido nunca abre nada. A confirmação da loja (a própria página do link, logo depois do "Pagar") ganha o
   cartão **"Link do pedido"** (copiar e compartilhar, com o aviso de que quem tem o link vê o pedido).
2. **A etapa é calculada** do que já está gravado (RC-01 e "estados separados"): pagamento confirmado (pago ou na fatura
   do convênio) → `recebido`; alguma parte "Na fila" → `na_fila`; alguma em preparo, ou parte pronta e parte não →
   `em_preparo`; toda a produção pronta → `pronto`; retirada com **Peguei** → `pronto_para_retirada`; **Entregue** (ou o
   pedido fechado) → `entregue` na retirada e `saiu_para_entrega` na entrega (H4). Só o que passa pela cozinha decide a
   etapa (a bebida da geladeira aparece "Pronto" e não adianta o pedido). O título do pagamento ("Pedido confirmado")
   continua separado da etapa, num cartão próprio.
3. **Cada item**: as partes que vão à cozinha (cada parte do combo no seu tipo), com o nome da parte (sem adicionais nem
   observação) e a situação (Recebido, Na fila, Em preparo, Pronto). A leitura é a mesma das telas da cozinha.
4. **Posição e previsão**: as da estimativa da cozinha (`estimarRodadaNoCenario`, capacidade por quem entrou), **mais o
   prazo a mais da casa e, na entrega, o tempo do bairro** (a mesma conta que a loja mostrou antes de pagar). O horário é
   arredondado **para cima de 5 em 5 minutos no relógio** (20:13 vira 20:15), para não ficar pulando a cada leitura; a
   faixa encolhe sozinha. "A previsão mudou" aparece quando a cozinha passou do prometido no envio além do limite da casa
   (o mesmo critério do aviso ao atendente). Pronto na entrega: embalagem + bairro. Saiu: hora da saída + tempo do bairro,
   calculada na leitura em que a página vê "Saiu para entrega"; como ela para de perguntar aí (item 5), fica esse horário
   com a contagem regressiva do próprio aparelho. Quem abrir (ou recarregar) o link depois desse horário vê "Deve chegar a
   qualquer momento". Pronto para retirada e entregue: sem previsão.
5. **Atualiza sozinho por leitura periódica** (H2; `proximaLeituraEmMs`): a cada 5 s enquanto o pedido anda, 3 s
   enquanto o pagamento se resolve, 60 s com dinheiro a devolver ou com o cartão sem confirmação; **para** quando o pedido
   termina (entregue, ou saiu para entrega: até a E29 nada mais muda) e quando não há mais o que acompanhar (devolvido,
   vencido, recusado, cancelado); aba escondida não pergunta (volta na hora ao reaparecer); "muitos toques" espera 1
   minuto. No servidor, a fila da unidade (a leitura pesada) fica até 5 s na memória e serve todos os
   links juntos; a leitura em andamento é dividida. O resto é por pedido (meia dúzia de consultas pequenas).
6. **O que a página mostra** (H3, como respondida): o **primeiro nome**; na entrega, o **endereço** (rua, número,
   complemento e bairro; nada da referência nem do CEP); os itens, as etapas, a fila e a previsão; e os **valores deste
   pedido** (o mesmo link é a tela do Pix e o recibo). Nunca telefone, nome de funcionário, id interno, outro pedido, CPF.
   Um teste fecha a lista de campos: campo novo só entra de propósito. Desde a revisão do PR 353, a lista tem também
   **`logado`** (o pedido é de uma conta: sim ou não; nada de qual conta), para a página do link não guardar no aparelho o
   link de pedido da conta.
7. **Validade do link** (H6 e H7), num trecho SQL só (`linkVale`), na mesma consulta que acha o pedido (vencido responde
   igual a inexistente):
   - vale enquanto o pedido anda e **mais 24 h depois do fim** (fechado ou cancelado);
   - com dinheiro **a devolver**, ou com o cartão **sem confirmação** (`incerto`: pode ter sido cobrado), vale até se
     resolver e mais 24 h depois da devolução (o cliente vê "Pagamento devolvido");
   - **nunca mais de 7 dias** depois do "Pagar" (pedido esquecido aberto);
   - **conta apagada a pedido (LGPD) invalida na hora** todos os links dos pedidos dela.
8. **"Não achei" é uma resposta só** (404, mesma mensagem): código errado, fora do formato, inventado, vencido ou da conta
   apagada. "Não encontramos este pedido. Confira o link: ele vale até 24 horas depois da entrega."
9. **Limites** (H8): por IP (120 por minuto, como antes), **por código** (60 por minuto: o mesmo link aberto em uns 3
   aparelhos) e o fusível geral. Na tabela dos limites vai só um resumo do código, nunca ele.
10. **Meu pedido e a conta** (H9): "Meu pedido" lista os pedidos feitos **neste aparelho** (o link fica guardado só no
    navegador: até 10, por 7 dias) e, com a conta logada, **"Seus pedidos"** (também em Sua conta). Como o banco não
    guarda o segredo puro, o **"Acompanhar" da conta pede um link novo** (só para pedido da própria conta, com o link
    ainda valendo; o mesmo teto de 20 links por pedido do "Pagar", sob a mesma trava); o aparelho guarda o link novo para
    não pedir outro. Pedido de outra conta ou de convidado: "não encontrado". A lista da conta identifica cada pedido por
    um número (`ref`) que só serve, com a sessão da própria conta, para pedir esse link; sozinho, não abre nada.
11. **O papel da loja** não ganha tabela nem função: só a coluna `loja_estorno.estornado_em` (a hora da devolução, para a
    regra do item 7). Nem o valor, nem os identificadores do provedor. Nenhuma função SECURITY DEFINER nova: a loja já
    lia o que o acompanhamento usa (a lista de funções da loja em `papeis-regras.ts` e no `ensaio-local.sh` não muda).

## Respostas do responsável (17/12/2026)
- **H1, H2, H4, H5, H6, H8, H9 e H10: aprovadas.**
- **H3 mudou:** "mostra normal igual quando tiver entrega do motoboy, mostra o que é fundamental". Na entrega, o link mostra
  o endereço completo de entrega (rua, número, complemento, bairro). Telefone, nome de funcionário e número interno
  continuam fora.
- **H7:** ele quer a devolução **na hora e automática**. Já é assim desde a decisão 0058 (o worker devolve sozinho pela
  porta do provedor, sem ninguém da loja tocar em nada); nada mudou no comportamento. O link vale até o cliente ver
  **"Pagamento devolvido"** e mais 24 h.

## Hipóteses (enviadas para o "ok"; respostas acima)
- **H1.** O mesmo link da E27 serve de link de acompanhamento (o cliente já o recebe na tela, logo depois de pagar).
- **H2.** Leitura periódica (5 s) em vez de SSE. Motivos: (a) a previsão muda com o tempo e com os pedidos dos outros,
  então teria de ser recalculada de tempos em tempos mesmo com SSE; (b) as mudanças vêm de vários caminhos (tablet,
  elevador, retirada, pagamento, devolução) e só os tickets avisam pelo banco hoje; (c) uma conexão aberta por cliente
  segura um processo da loja e passa por proxy, celular que dorme e troca de rede; a leitura periódica atravessa tudo isso,
  respeita o limite por código e não precisa de nada além do PostgreSQL (decisão 0003). Os avisos por notificação (parte
  3) cuidam do "avisar sem a página aberta".
- **H3.** A página mostra o **total e os valores deste pedido** (é também a tela do Pix e o recibo) e, na entrega, **só o
  nome do bairro**. Sem rua, número, complemento nem telefone. **Mudou na resposta:** o endereço aparece (ver acima).
- **H4** (revista pela decisão 0073, E29 parte 1, 24/12/2026: no pedido de entrega o Entregue do atendente passou a ser o
  "Levei ao caixa", o "Saiu para entrega" vem do Saí do motoboy e o "Entregue", do Entregue dele; a página continua
  perguntando a cada 20 s enquanto o pedido está na rua). Texto original: até a E29 (motoboy com código de confirmação), o **Entregue da casa num pedido de entrega** quer dizer
  "entregue ao entregador": o cliente vê **"Saiu para entrega"**, nunca "Entregue" (seria mentira com o pedido na rua). A
  etapa "Entregue" da entrega chega com a E29.
- **H5.** Na retirada, **"Pronto para retirada"** começa no **Peguei** do atendente (o pedido saiu da cozinha e está no
  balcão); antes disso é "Pronto".
- **H6.** O link vale **24 h depois do fim** do pedido, e **no máximo 7 dias** depois do "Pagar".
- **H7.** Com dinheiro **a devolver**, o link vale até a devolução e mais 24 h (o cliente acompanha o dinheiro voltando).
- **H8.** Limite **por código: 60 por minuto** (uns 3 aparelhos no mesmo link); por IP continua 120.
- **H9.** "Meu pedido" guarda os links **no navegador** (10, por 7 dias); a conta pede **link novo** a cada aparelho novo.
- **H10.** O horário previsto é arredondado para cima de 5 em 5 minutos **no relógio**, com a faixa ("20 a 30 min").

## Alternativas descartadas
- **SSE (ou WebSocket) com LISTEN/NOTIFY:** ver H2. Fica como evolução se a leitura periódica pesar (medir antes).
- **Um segundo link só para acompanhar, ou guardar o segredo cifrado:** o primeiro duplica o que já existe; o segundo
  pediria a chave do cofre na loja pública (que não a recebe, decisão 0057).
- **Função SECURITY DEFINER para o acompanhamento:** a loja já lê essas tabelas para o pagamento e a mesa; uma função
  não reduziria o que o papel alcança e seria mais uma lista para manter.
- **Mostrar "Entregue" na entrega com o Entregue da casa:** ver H4.
- **Usar o id do pedido na conta como link:** nunca; a conta só pede um link novo, sob a sessão dela.

## Consequências
- A página do link passa a perguntar enquanto o pedido anda (antes parava no "pago"). Com o limite por código e a fila
  guardada por 5 s, o custo é baixo (meia dúzia de consultas pequenas por leitura).
- A etapa "Entregue" da entrega e o "saiu para entrega" com hora exata dependem da E29. A previsão da entrega usa o tempo
  do bairro como estava no "Pagar".
- "Meu pedido" num aparelho logado mostra o pedido pago com a conta só em "Seus pedidos" (o link guardado fica marcado
  como da conta e sai do aparelho quando a conta sai).
- Pendência que continua: a exclusão a pedido do **convidado** (sem conta) não existe ainda (0057); o link dele vence
  sozinho em 24 h depois do fim.
- A parte 2 (aplicativo instalável) está na decisão **0070**; a parte 3 (avisos por notificação) está na decisão **0071**.

## Critério de aceite e evidência
- `packages/dominio/testes/loja-acompanhar.teste.ts` (no papel `erp_loja`): o link certo mostra o pedido com só os
  campos permitidos; código errado, trocado numa letra, só com o número do pedido, de outro formato: nada; o de outro
  pedido mostra só aquele; as etapas avançam com o tablet, o Peguei e o Entregue (retirada e entrega); ler 20 vezes não
  gera baixa nem ticket; validade de 24 h, 7 dias e a devolução; posição e previsão iguais às da estimativa (+ prazo a
  mais + bairro) e a fila que anda; "a previsão mudou"; a conta só abre os próprios pedidos, com o teto de links; a
  exclusão da conta invalida os links; o papel da loja só lê a hora da devolução.
- `apps/loja/testes/acompanhar-api.teste.ts`: a mesma resposta 404 para todo "não achei", sem cache e fora da busca; o
  limite por código (de IPs diferentes e sem IP) e por IP; o código nunca na tabela dos limites; o "Acompanhar" da conta
  (Origin, outra conta, sem conta).
- `apps/gestao/testes-tela/loja-acompanhar.spec.ts` (celular claro/retirada e computador escuro/entrega): a página se
  atualiza sozinha a cada etapa, sem recarregar; com a aba escondida, não pergunta; terminou, para; o link copia; o
  mínimo na tela; link errado; "Meu pedido"; o "Acompanhar" da conta de outro aparelho.
- Mutações (uma por regra de segurança) fazem algum teste falhar (registradas no relatório da sessão).

## Revisão do PR 344 (17/12/2026): APROVADO COM AJUSTES, ajustes feitos
- **M1 (regressão):** o "Pagar" repetido com a chave de um carrinho cujo pedido já tinha o link vencido (8 dias, ou a conta
  apagada) gravava um link a mais que não abria e dava 500 ("Pedido online sumiu depois de gravado"); o aparelho não
  trocava a chave e o carrinho ficava preso. Agora, sob a mesma trava da chave, o "Pagar" confere se o link vale: se não,
  responde 409 com "Este carrinho já virou um pedido, que já terminou. Toque em Pagar de novo para fazer um pedido novo."
  sem gravar nada, e a loja troca a chave do carrinho. A leitura final do "Pagar" também não dá mais 500.
- **M2:** "Sair deste aparelho", "Sair de todos" e "Apagar a conta" tiram do aparelho os links guardados que vieram da conta
  (lista da conta) ou que foram pagos com ela logada. Os pedidos de convidado feitos no aparelho ficam.
- **M3:** os testes passam a pegar o prazo a mais da casa (30 min no teste, conferido por baixo) e a releitura da fila
  guardada quando o pedido ainda não estava nela.
- **B1:** o teste de tela cria a configuração da loja online se o banco não tiver nenhuma.
- **B2:** a página para de perguntar depois de "Saiu para entrega" (até a E29 nada mais muda) e, com dinheiro a devolver,
  pergunta a cada 60 s (antes, a cada 3 s, às vezes por dias).
- **B3:** aceito como está (item 10 desta decisão: "Meu pedido" guarda os links no navegador e a conta pede um link novo
  por uma referência que só vale com a sessão da própria conta).
- **B4:** o cartão sem confirmação (`incerto`) com o pedido encerrado há mais de 24 h fazia o link vencer e voltar a valer
  quando ele virava "a devolver". Agora conta como pendente (vale até se resolver, com o teto de 7 dias).

## Revisão do PR 344, 2ª rodada (18/12/2026): APROVADO COM AJUSTES, ajustes feitos
1. **(médio)** Os links da conta (agora com rua e número) voltavam a aparecer em "Meu pedido" nos OUTROS aparelhos quando a
   sessão terminava por fora ("Sair de todos" em outro aparelho, sessão vencida). Agora, sempre que "Meu pedido" ou "Sua
   conta" veem que a conta não está mais no aparelho, os links dela saem dali; "Sair" e "Sair de todos" apagam os links
   ANTES de falar com o servidor (vale com erro na resposta). Sem resposta do servidor, os links da conta não aparecem.
2. O cartão sem confirmação continua sendo perguntado (a cada 60 s), porque ainda pode mudar (B4).
3. Itens 4 e 5 desta decisão alinhados com o comportamento (para depois de "Saiu para entrega").
4. A loja reconhece o "carrinho encerrado" por um código na resposta (`motivo: "carrinho_encerrado"`, de uma lista fechada
   de motivos públicos; os outros dados do erro nunca saem da loja), não pelo texto. Teste de tela: depois do 409, a chave
   do carrinho muda e o próximo "Pagar" faz outro pedido.
5. O "carrinho encerrado" só sai no caminho da chave REPETIDA. O pedido recém-gravado pelo próprio "Pagar" sempre recebe a
   resposta (com o Pix), mesmo que o link deixe de valer no mesmo instante (ex.: a conta apagada ao mesmo tempo): trocar a
   chave com a cobrança já criada deixaria o cliente pagar duas vezes.
6. Texto neutro: "Este carrinho já virou um pedido. Toque em Pagar de novo para fazer um pedido novo." (nem sempre o
   pedido terminou: a conta pode ter sido apagada ou ter passado do teto de 7 dias).
7. O aviso do cartão "Link do pedido" diz, na entrega, que quem tiver o link vê também o endereço.
8. **A chave do carrinho funciona como senha do pedido** (registro, sem mudança de código): quem tem a chave e repete o
   "Pagar" recebe um link novo do mesmo pedido (a idempotência da E27), e o link mostra, na entrega, o endereço. A chave é
   sorteada pelo gerador seguro do navegador (`crypto.randomUUID`, cerca de 122 bits; sem ele, 24 bytes
   sorteados), fica só no aparelho (no banco, em
   texto, como a idempotência pede) e troca depois de cada "Pagar" que deu certo. O servidor aceita chaves a partir de 8
   letras: uma tela que não seja a nossa poderia escolher uma chave fraca, mas só exporia o próprio pedido dela.


## Revisão do PR 344, 3ª rodada (18/12/2026): itens baixos, em PR próprio (`fix/e28-aparelho-compartilhado`)
1. **Teste da borda da loja:** um erro com um `motivo` fora da lista e outro campo junto não manda nenhum dos dois; o
   `motivo` da lista sai sozinho, sem o resto dos dados (antes, trocar o filtro por "manda tudo" não quebrava nenhum teste).
2. **Teste de tela:** com a resposta 409 trocada para outro texto e o mesmo `motivo`, a chave do carrinho troca do mesmo
   jeito (a tela usa o código, não o texto).
3. **Link de convidado que era da conta:** a tela marcava o link como "da conta" pelo que leu ao abrir; com a conta
   entrando em outra aba, o pedido ficava ligado à conta e o link sobrevivia ao "Sair". Agora a resposta do "Pagar" diz
   (`logado`) se o pedido ficou ligado a uma conta (a que o servidor usou, pelo cookie; na chave repetida, a do primeiro
   "Pagar"), e a tela guarda o link por ela.
4. **O carrinho sai com a conta (escolha: limpar TUDO).** "Sair", "Sair de todos" e "Apagar a conta" apagam do aparelho o
   carrinho inteiro: os itens, o endereço, o nome, o telefone e a chave do carrinho (que funciona como senha do pedido,
   item 8 da 2ª rodada). O próximo carrinho nasce vazio, com chave nova. Limpar só o endereço e os dados pessoais deixaria
   os itens escolhidos pela conta para quem pegar o aparelho e pediria regras de "o que fica"; limpar tudo é mais simples
   e mais seguro, e a conta guarda o último carrinho ("Pedir de novo") para quando ela voltar.
   - Vale também quando a sessão termina **por fora** ("Sair de todos" em outro aparelho, sessão vencida), no mesmo ponto
     em que os links da conta saem: ao abrir o cardápio, "Meu pedido" ou "Sua conta". Para não apagar o carrinho de quem
     sempre pediu como convidado, o aparelho guarda uma marca "uma conta esteve aqui" (posta quando a tela vê a conta
     logada ou quando o "Pagar" diz que o pedido ficou com uma conta); sem a marca, só os links da conta saem.

## Revisão do PR 353 (18/12/2026): REPROVADO; ajustes feitos (outras abas e o "Voltar")
1. **A página do link não devolve o link da conta.** Ela guardava o link a cada releitura; depois do "Sair" em outra aba,
   ele voltava como de convidado, com nome e endereço. Agora a página do link guarda UMA vez (na primeira leitura) e só o
   de pedido de **convidado**: o link responde se o pedido é de uma conta (`logado`). O link de pedido da conta é guardado
   pelo "Pagar" (com a conta) ou pela lista da conta, e sai com ela. As releituras nunca acrescentam. De quebra, a página
   do link apaga o carrinho do aparelho uma vez só, ao ver o pedido confirmado (antes, a cada leitura: apagava o carrinho
   NOVO que a pessoa montasse em outra aba).
2. **Geração da sessão do aparelho.** Um contador guardado no navegador aumenta quando a conta sai ("Sair", "Sair de
   todos", "Apagar", sessão terminada por fora com conta no aparelho). Cada aba lê a geração ao abrir; toda gravação
   (carrinho, link, marca da conta) confere antes e, se mudou, não grava e recarrega a aba. As abas ouvem o evento
   `storage` (recarregam na hora quando outra aba sai) e o `pageshow` com `persisted` (recarregam a página que volta da
   memória do navegador pelo "Voltar"). Tirar da lista vale sempre, também numa aba de antes.
3. **Carrinho só depois da conta.** Com a marca de conta no aparelho, o cardápio espera a resposta da conta antes de
   mostrar o carrinho guardado ("Carregando o cardápio…" durante esse instante). Conta confirmada: o carrinho aparece; a
   conta saiu: carrinho vazio; sem resposta: os itens aparecem, sem endereço, nome e telefone. Sem marca (convidado), o
   carrinho aparece na hora, como antes.
4. **"Sair" sem rede:** "Não conseguimos sair da conta. Você continua conectado neste aparelho; tente de novo.", e a
   tela da conta (com os botões) continua. Os dados da conta já saíram do aparelho antes do pedido ao servidor.
5. **Os dois casos raros:**
   - (a) "Pagar" repetido sem login, com a chave de um pedido da conta: a resposta separa as duas coisas. `logado` diz se
     ESTE "Pagar" veio com a conta (só ele marca o aparelho); `pedido.logado` diz se o pedido é de uma conta (o link é
     guardado como da conta). Corrigido.
   - (b) Item tocado antes da resposta da conta: com a marca de conta, o carrinho só aparece depois da resposta (item 3),
     então não há item para perder; sem a marca, nada é trocado na resposta. Corrigido pelo item 3.

## Revisão do PR 353, 2ª rodada (18/12/2026): APROVADO COM AJUSTES, ajustes feitos
1. **A corrida do "Sair":** entre limpar o aparelho e o servidor encerrar a sessão, outra aba podia recarregar, receber
   ainda "conta A" (pelo cookie) e gravar de novo a marca e o carrinho dela. Agora, quando o servidor confirma a saída
   ("Sair" e "Sair de todos"), o aparelho é limpo de novo e a geração sobe outra vez, sempre: o que a outra aba gravar com
   a resposta atrasada é de geração antiga. Teste de tela força a corrida (a outra aba pergunta da conta antes da saída e
   recebe a resposta depois).
2. **Conferir e gravar não é um passo só entre abas:** a geração vai gravada dentro do carrinho, de cada link da conta e
   da marca da conta; na leitura, o que for de geração antiga é descartado. Os links de pedido de convidado não levam
   geração e continuam depois da saída.
3. **Se a geração não subir** (a gravação falhou e a remoção, não), o carrinho e todos os links saem inteiros.
4. **Cada proteção tem o seu teste:** a conferência na gravação (a geração sobe na própria aba, sem evento `storage`: a
   gravação é recusada), o ouvinte de `storage` (a outra aba larga o carrinho sem ninguém tocar nela) e a limpeza depois
   da confirmação (a corrida). Cada uma, tirada sozinha, quebra o seu teste.
5. **Limitação: o histórico do navegador. DECISÃO DO RESPONSÁVEL: respondida em 18/12/2026 (seção abaixo).** Depois do "Sair", quem pegar o aparelho
   pode tocar em "Voltar" ou abrir o histórico, cair em `/pedido/<segredo de A>` e ver o primeiro nome, o endereço da
   entrega e os itens do pedido de A (o link é a senha do pedido e continua valendo até 24 h depois do fim). O sistema não
   consegue apagar o histórico do navegador. O comportamento fica como está até o responsável decidir (o coordenador vai
   perguntar a ele). Caminhos possíveis, nenhum feito: o "Sair" invalidar os links dos pedidos da conta (o link
   compartilhado com outra pessoa também pararia de abrir), ou o link de pedido da conta passar a pedir a conta logada
   para mostrar o endereço.

## Resposta do responsável sobre o histórico do navegador (18/12/2026): "ok" ao endereço só na conta; feito
Branch `fix/e28-endereco-so-na-conta` (sem migração). Fecha o item 5 da 2ª rodada da revisão do PR 353.
1. **Pedido feito COM conta:** a página pública do link (`/pedido/<segredo>`) mostra rua, número e complemento **só para
   quem está logado na conta dona do pedido** (o cookie da sessão do aparelho, conferido no servidor a cada leitura).
   Quem tem só o link (outro aparelho, outra conta, ou o mesmo celular depois do "Sair", pelo "Voltar" ou pelo histórico)
   vê o **bairro**, com a frase "A rua e o número aparecem para quem entrar na conta que fez o pedido.". Como a página
   pergunta de novo a cada poucos segundos, o endereço some também da página que já estava aberta quando a conta sai.
2. **Pedido feito SEM conta (convidado):** nada muda; o link continua mostrando o endereço completo (ele é a única chave
   do pedido).
3. **A regra fica no servidor** (`verPedidoOnline`, opção `contaId`: a conta da sessão de quem lê): a rota do link, a
   resposta do "Pagar" e a do "Simular pagamento" passam a conta do cookie. A lista fechada de campos não muda (`endereco`
   já podia ser nulo); o teste confere que, sem a conta dona, nem `rua`, `numero` e `complemento` aparecem, nem o texto
   deles.
4. O aviso do cartão "Link do pedido", no pedido da conta, passa a dizer que quem tiver o link vê o bairro (a rua e o
   número, só quem entrar na conta). No de convidado, continua "inclusive o endereço de entrega".
5. Evidência: `loja-acompanhar.teste.ts` (sem sessão, `null`, outra conta e a dona; "Pagar" repetido com e sem a conta;
   convidado), `acompanhar-api.teste.ts` (sem cookie, cookie inválido, outra conta, a dona, a dona depois do "Sair", o
   "Simular" com e sem a conta, convidado) e `loja-acompanhar.spec.ts` (a dona vê; outro aparelho vê o bairro; depois do
   "Sair", o "Voltar" e o endereço digitado de novo mostram só o bairro). Mutações vermelhas: endereço para todos (domínio,
   API e tela), qualquer conta logada vê, a rota sem a conta (a dona deixa de ver), convidado sem endereço.

