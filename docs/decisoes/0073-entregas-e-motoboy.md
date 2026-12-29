# 0073: entregas e aplicativo do motoboy (E29)

- Data: 24/12/2026
- Status: **aceita** (parcial). Parte 3 (prestação de contas, migração 0105) construída na noite de 24/12/2026 com H30 a H39 e refeita na revisão do PR 409 com H40 a H48. O responsável autorizou começar a E29 em 24/12/2026 e, na noite de 24/12, autorizou seguir as
  recomendações ("Faça o que for melhor e o que recomenda"). Por isso as hipóteses com recomendação estão **aprovadas pela
  autorização de 24/12, noite**. **Respostas do responsável (24/12/2026)** às que ficaram abertas: H19 (quanto o motoboy
  recebe: os sócios decidem na gestão; o valor devido é calculado sozinho pela regra que eles marcarem), H21 (pagar na
  entrega: **sim**, com dinheiro, maquininha e Pix na maquininha; é a parte 5, PR próprio) e H15 (mapa em tempo real: em
  decisão, fora do escopo agora). A parte 1 foi construída com as recomendações; tudo nela é reversível.
- Parte 5 (pagar na entrega, migração 0110; itens 2f a 2h) construída na noite de 24/12/2026 com as hipóteses H60 a H78, **aprovadas pela
  autorização de 24/12, noite** (seguem a resposta do responsável à H21: "Sim, com dinheiro, máquina e pix (na máquina)").
- Assunto da sessão: E29 Entregas (RC-14; ideia nº 23, tempo de rota)

## Contexto
Fatos confirmados no repositório:
- O RC-14 descreve o caminho: pedido de entrega pronto → fila de expedição do caixa → o caixa atribui a um motoboy (uma
  ou mais entregas na mesma saída) → o motoboy aceita, confere e toca **Saí** → o cliente vê "Saiu para entrega" → na
  porta, o **código de 4 dígitos** e **Entregue** → na volta, a **prestação de contas** no caixa.
- A matriz (decisão 0011) já tem as ações: **Organizar motoboys** (`motoboys.organizar`: caixa, sócios, administrador,
  gerente e programador), **Entregas próprias** (`entregas.proprias`: só motoboy e programador, ação de quem faz o
  trabalho) e **Marcar Entregue** (`pedidos.marcar_entregue`: atendente, motoboy e programador). Nenhuma ação nova é
  necessária na parte 1.
- As telas já existem como casca (decisão 0042, parte 12a): **Motoboys** (`/caixa/motoboys`, no aplicativo do caixa) e
  **Minhas entregas** (`/entregas`, o aplicativo do motoboy).
- A loja online (E26, decisão 0051) já tem a área de entrega **por lista de bairros**, cada um com **taxa fixa e tempo de
  entrega** (`loja_online_bairro`, tela Loja online, ação `delivery.configurar`: sócios, administrador e gerente). A
  previsão do cliente já soma o tempo do bairro (decisão 0068, item 4).
- **Pagar na entrega está desligado e travado no banco** (decisão 0051, H7): hoje todo pedido de entrega chega pago
  online (Pix, cartão) ou na fatura do convênio. Não existe dinheiro com o motoboy.
- Hoje (decisão 0068, H4), no pedido de entrega o **Entregue do atendente** quer dizer "entregue ao entregador": o
  cliente vê "Saiu para entrega" e o pedido **fecha** (Pago e Entregue). A 0068 já dizia que a etapa "Entregue" da entrega
  e o "saiu para entrega" com a hora certa viriam com a E29.
- Regras: estados separados (pedido, produção, pagamento, entrega e documento fiscal); o atendente (e o motoboy) marca
  Entregue, só o caixa (ou o programador, ou o provedor) marca Pago; tudo com autor e horário, nada apagado (RC-17).

Ainda não definido pelo responsável (roteiro, "o que depende de você"): área e taxa de verdade (os bairros da semente
são de exemplo), **regras do motoboy** (como ele recebe: por entrega, diária, outra), **pagar na entrega** (sim ou não),
o aparelho do motoboy (pendência 39 do RC-12: o celular é da empresa ou dele).

## Decisão

### 1. As partes da E29 (cada uma é um PR; regras críticas em PRs separados)
| Parte | O que entra | Crítica? |
|---|---|---|
| **P1. Expedição e aplicativo do motoboy** (esta) | Fila de expedição no caixa; montar a saída (1 a 6 pedidos) e atribuir a um motoboy do turno; tirar do motoboy antes de sair; aplicativo do motoboy (só as próprias entregas, aceitar, Saí, Cheguei, Entregue, Não entregue com motivo, abrir no mapa, ligar e WhatsApp só durante a entrega); o cliente vê "Saiu para entrega" no Saí e "Entregue" no Entregue; o pedido de entrega fecha só no Entregue do motoboy. **Sem dinheiro e sem código** | Estado e permissão (testes contra o banco); sem dinheiro |
| **P2. Código de confirmação** | Código de 4 dígitos na página do pedido; o Entregue só com o código certo, conferido no servidor; 3 erros travam e avisam; toque sem sinal guardado no aparelho e enviado uma vez ao reconectar (critérios 2 e 3) | **Sim** (prova de entrega) |
| **P3. Prestação de contas** | Por saída ou no fim do turno: entregas do motoboy, valor devido a ele pela regra da casa, conferência no caixa, diferença com justificativa (critério 4) | **Sim** (dinheiro) |
| **P4. Avisos e o dia do motoboy** | "Problema na entrega" avisa o caixa na hora (RC-18); aviso no celular de saída nova com a tela apagada; Meu dia (entregas, tempo médio); tempo de retorno estimado; ordem sugerida na saída e previsão de cada parada (ideia nº 23, opção grátis); retirada dos motoboys do iFood; linha do tempo do pedido (RC-17) com a saída e a entrega | Não |
| **P5. Pagar na entrega** (só se o responsável ligar) | Dinheiro com troco, cartão na maquininha, Pix gerado pelo sistema; o caixa marca Pago na prestação de contas | **Sim** (dinheiro) |

A P2 vem logo depois da P1. **Trava: a P1 não vai para a produção sem a P2** (sem o código, o Entregue do motoboy não
tem prova). Ficou escrita na skill `publicar` até a P2 ficar pronta; com a P2 (migração 0104), a trava virou "as duas vão
juntas" (a skill confere que a `main` tem a 0104 e a constante `ENTREGA_EXIGE_CODIGO` ligada junto da 0099).

### 2. A parte 1 como foi construída (migração 0099)
1. **Três tabelas, só de inserção** (gatilhos recusam mudar, apagar e esvaziar):
   - `entrega_saida`: a saída (unidade, motoboy, quem montou, quando);
   - `entrega`: cada pedido da saída (ordem na saída, tentativa: 1ª, 2ª... se voltou);
   - `entrega_evento`: aceita, saiu, cheguei, entregue, não entregue (motivo) e tirada pelo caixa, cada um com quem e
     quando, **uma vez só por entrega** (chave única). Um gatilho do banco confere a ordem (não sai sem aceitar, não
     entrega sem sair, não tira depois de sair, nada depois do fim). Outro confere, ao montar a saída, que o pedido é de
     entrega da mesma unidade, não terminou e não está com outro motoboy (com a linha do pedido travada).
2. **Fila de expedição** (Motoboys, no caixa): os pedidos de entrega já confirmados (pagos ou na fatura) e não
   terminados, com o bairro, o primeiro nome, os itens e a hora. A situação de cada um: **Na cozinha** (a produção não
   terminou), **Pronto para buscar** (o aviso saiu, ninguém trouxe), **Para sair** (o atendente trouxe: pode montar a
   saída), **Com Fulano** (atribuído, ainda não saiu), **Na rua** (saiu), **Voltou** (não entregue, com o motivo). Só
   "Para sair" e "Voltou" entram numa saída nova.
3. **O atendente leva o pedido ao caixa** (H2): o aviso de pronto do pedido de entrega continua indo para os atendentes
   (como hoje); o botão "Entregue" desse aviso passa a dizer **"Levei ao caixa"**. Esse toque **não fecha** o pedido nem
   avisa o cliente.
4. **O pedido de entrega só fecha com o Entregue do motoboy** (e Pago, que já veio online). Pedido de mesa, balcão e
   retirada continuam como antes.
5. **O que o cliente vê** (muda a H4 da 0068, como ela previa): até o Saí, "Pronto"; no Saí, **"Saiu para entrega"** com a
   previsão hora do Saí + tempo do bairro; no Entregue do motoboy, **"Entregue"**. A página continua perguntando (a cada
   20 s) enquanto o pedido está na rua, e para no Entregue. O aviso no celular "saiu para entrega" sai no Saí do motoboy.
   Se não entregou, a página volta a "Pronto" (o pedido voltou para a loja).
6. **Montar a saída** (caixa): escolhe 1 a 6 pedidos "Para sair" ou "Voltou" e um motoboy **no turno** (entrou com o
   cargo Motoboy e está dentro do turno). Dois caixas tentando o mesmo pedido: o primeiro leva; o segundo ouve "Este
   pedido já está com Fulano" e nada é gravado.
7. **Tirar do motoboy**: o caixa tira um pedido da saída enquanto o motoboy não tocou Saí (o pedido volta para "Para
   sair"). Depois do Saí, só o motoboy encerra (Entregue ou Não entregue).
8. **Aplicativo do motoboy** (Minhas entregas): só as saídas dele (a de outro motoboy responde "não encontrada", igual
   a inexistente). Cada entrega: primeiro nome, itens, endereço completo com referência, bairro, "Pago online" e
   **valor a receber R$ 0,00** (pagar na entrega está desligado). Botões: **Aceitar a saída** → **Saí** (a saída inteira)
   → por entrega **Cheguei**, **Entregue**, **Não entregue** (ausente, endereço errado, recusou, outro com texto). **Abrir
   no mapa** abre o aplicativo de navegação do próprio celular (endereço `geo:`), sem serviço contratado. **Ligar** e
   **WhatsApp**: o telefone só vem do servidor depois do Saí e até o fim da entrega. Pergunta ao servidor a cada 5 s e
   toca dois bipes e vibra quando chega saída nova (como o aviso do atendente).
9. **Repetir não duplica**: Aceitar, Saí, Cheguei, Entregue e Não entregue repetidos devolvem o mesmo resultado, sem
   evento novo, sem fechar de novo. Nada disso baixa estoque nem cria ticket (RC-01).
10. **Não entregue**: o pedido volta para a fila do caixa como "Voltou: <motivo>" (critério 5); o caixa monta outra saída
    (tentativa 2) ou o gerente cancela pelo caminho de sempre (devolução do pagamento online).
11. **Pedido cancelado com o motoboy**: a entrega aparece para ele como "Cancelado pela loja: traga de volta", sem botões.
12. **Papéis do banco**: a loja (`erp_loja`) só **lê** as três tabelas (a página do pedido calcula a etapa); a gestão e o
    worker leem e inserem; ninguém muda nem apaga.

### 2a. Ajustes da revisão do PR 399 (24/12/2026; o revisor aprovou com ressalvas)
- **M1, Entregue e cancelamento ao mesmo tempo:** o Entregue do motoboy trava o pedido antes de gravar o passo e fecha o
  pedido na MESMA transação (antes, o fechamento vinha numa transação depois, e o cancelamento entrava no meio: o revisor
  reproduziu entregue + cancelado com a devolução do Pix). O gatilho do banco também trava o pedido antes do passo. O
  cancelamento do pedido online recusa o pedido que o motoboy já entregou ("fale com o financeiro": a devolução de um pedido
  entregue é estorno feito à mão, fora deste caminho), e a tela de cancelar já mostra o porquê. Teste com 10 rodadas das
  duas coisas ao mesmo tempo.
- **M2, "Entregue, falta fechar":** o motoboy entregou e a conta não está quitada (só acontece com pagar na entrega, que está
  desligado): situação própria na fila (visão "Com motoboy"), fora das que saem de novo, com aviso claro ao tentar montar
  outra saída; o Entregue repetido fecha o pedido quando a conta estiver quitada (e o caixa fecha ao marcar Pago).
- **B1, trava da publicação com critério objetivo:** a constante `ENTREGA_EXIGE_CODIGO` (em `entregas-comum.ts`) fica
  `false` na parte 1; a parte 2 liga junto com a regra. A skill `publicar` confere isso na `main`. Publicar algo urgente
  enquanto a trava valer: perguntar ao responsável (2ª rodada da revisão: o caminho a partir de `producao` mudaria o fluxo do
  CLAUDE.md sem decisão dele, e a `producao` ainda nem existe).
- **B2:** a fila mostra todo pedido de entrega que não terminou, de qualquer dia (o que voltou ou nunca saiu não some depois
  de 24 h). Na 2ª rodada: a fila (que pergunta a cada 5 s) lê só a lista `entrega_pedido_aberto`, mantida pelos gatilhos do
  banco (entra com o pedido de entrega da loja online; sai com o `pedido_fim`), com índice pela unidade; ninguém grava nela
  direto. Um índice parcial não bastava: "sem `pedido_fim`" fica em outra tabela. Os motoboys "com ele" saem das mesmas
  entregas, sem outra leitura do histórico.
- **Impasse de travas (2ª rodada, 40P01):** uma ordem só em todo caminho: **pedido, depois saída, depois entrega** (o
  domínio e o gatilho do banco). Aceitar, Saí e Tirar do motoboy passaram a travar o pedido antes; o impasse que ainda
  acontecer vira "Atualize a tela" (rede de segurança). Testes de corrida Saí × Cheguei, Aceitar × Cheguei e Tirar ×
  Cheguei, 15 rodadas cada.
- **B3:** o worker só lê as tabelas de entrega (REVOKE na migração e em `papeis-regras.ts`; conferido no ensaio da
  homologação).
- **B5:** a conferência "motoboy no turno" foi para dentro da transação de montar a saída.

### Pendências anotadas na revisão (cada uma no seu PR)
- ~~**Entregue do atendente** (`entregarRetirada` em `retiradas.ts`): o mesmo desenho do M1 (o Entregue numa transação e o
  fechamento em outra). Não mexido aqui; corrigir num PR próprio, com o mesmo teste de corrida.~~ **Feito (25/12/2026,
  PR `fix/entregue-atendente-corrida`)**: o Entregue do aviso (`entregarRetirada`) e o da rodada na comanda
  (`marcarRodadaEntregue`) travam o PEDIDO antes de gravar e fecham na MESMA transação (`fecharPedidoNaTransacao`); sem a
  conta quitada fica "entregue, falta o Pago" e fecha no Pago do caixa; repetir não grava nem fecha de novo (nem depois de
  fechado; num pedido CANCELADO depois da primeira marca, o toque de novo é recusado: "Este pedido foi cancelado"). O
  cancelamento do pedido online pago recusa o pedido que o atendente já entregou ao cliente, no todo ou em parte
  ("já foi entregue ao cliente ... fale com o financeiro"; a tela de cancelar já mostra o porquê, antes do "já encerrado").
  O "Levei ao caixa" do pedido de entrega não conta (a comida não saiu da loja: antes do Saí ainda se cancela). Os outros
  caminhos já recusavam: o estorno do caixa, cancelar item e desistir recusam pedido fechado, e cancelar item e desistir
  recusam pedido online. Ordem de travas: pedido, depois retirada ou rodada, depois a conta e a sessão do caixa; o impasse
  (40P01) que ainda acontecer vira "Atualize a tela". Sem migração. Testes em `retiradas-corrida.teste.ts`: determinísticos
  (uma transação segura o pedido; o Entregue do aviso e o da comanda não gravam nada até soltar; com o cancelamento real na
  janela, o Entregue da comanda é recusado), mais as corridas Entregue x cancelamento (aviso e comanda) e Entregue x estorno
  do caixa (12 rodadas cada), sem impasse; convênio sem cobrança online e entrega em partes cobertos. Sabotagem (voltar ao
  desenho antigo, cada Entregue por vez) deixa os determinísticos vermelhos em 5 de 5 execuções (revisão do PR 426).
- **P4 (B4):** quando o pedido sai pela 2ª vez (depois de um Não entregue), mandar de novo o aviso "saiu para entrega" no
  celular do cliente (hoje o aviso de cada etapa sai uma vez só por inscrição).
- **Limite de 50 tentativas por pedido** (`entrega.tentativa`): folgado para a operação real; se um dia faltar, sobe por
  migração.

### 2b. A parte 2 como foi construída (migração 0104; critérios 2 e 3 do RC-14)
1. **O código nasce no Saí**: cada entrega ganha, no mesmo toque do Saí, um código de 4 números. O banco **nunca guarda o
   código**: guarda um sal sorteado (16 bytes) e o resumo do código (HMAC) com a **chave própria das entregas**
   (`ERP_CHAVE_ENTREGA`, no cofre do servidor, fora do banco). O código sai do sal e da chave, então a página do pedido o
   mostra quantas vezes o cliente abrir, sem guardá-lo. Uma cópia do banco sozinha não revela código nenhum. Quatro números
   se adivinham com 10 mil tentativas: a proteção de verdade é o **limite de tentativas no banco** (item 3).
2. **Quem vê o código: só a página do pedido do cliente** (loja), com o pedido na rua ("Saiu para entrega"), em destaque:
   "Mostre ao entregador quando ele chegar". Nem o motoboy, nem o caixa, nem outro cargo recebem o código (o servidor
   não manda; os testes procuram o código nas respostas). Não vai nos avisos no celular nem na lista da conta.
3. **O Entregue exige o código**, conferido pelo banco: a função `entrega_codigo_tentar` (SECURITY DEFINER) trava a
   entrega, compara o resumo do que o motoboy digitou e grava a tentativa (certa ou errada, com quem e quando). O código
   errado **não grava o Entregue** e responde "Código errado. Restam N tentativas". **3 erros seguidos travam** aquela
   entrega: nem o código certo entra (a tentativa travada nem é gravada) e sai um **aviso urgente para o caixa e o
   supervisor** no turno (E05), uma vez por trava. Um gatilho do banco recusa o Entregue sem tentativa certa nem
   liberação do caixa, mesmo gravado direto.
4. **O caixa libera** (ação nova `entregas.liberar_codigo`, H23), sempre depois de falar com o cliente e com o motivo
   escrito (fica com o nome de quem liberou e a hora): **mais 3 tentativas** (só com a entrega travada; o cliente achou o
   código) ou **entregar sem o código** (o cliente confirmou por telefone: está sem o celular, outra pessoa recebe; H26).
   O Entregue continua sendo do motoboy (o caixa não marca Entregue). Dois toques do caixa não gravam duas liberações.
5. **Sem sinal** (critério 3, H27): o celular do motoboy guarda Cheguei, Entregue (com o código digitado) e Não entregue,
   na ordem, cada um com uma **chave sorteada** e a **hora do toque**; envia sozinho quando a conexão volta (e a cada 5 s).
   O servidor aceita cada toque **uma vez só** (a chave é única no banco): o reenvio devolve a mesma resposta, sem contar
   de novo. A hora do aparelho fica registrada junto da hora em que chegou (a que estiver fora do razoável, por relógio
   errado, fica vazia).
6. **Papéis do banco**: a gestão lê o sal (para o resumo do que o motoboy digitou), grava o código no Saí e lê as
   tentativas e as liberações; nunca lê o resumo e nunca grava tentativa direto. O worker não lê nada disso. A loja lê só
   o sal (para mostrar o código ao cliente). Tudo só de inserção (RC-17). **Atenção (revisão do PR 403):** a gestão tem a
   chave e lê o sal, então **poderia** calcular o código; a proteção é que **nenhuma rota da gestão o expõe** (nem ao
   motoboy, nem ao caixa), e isso é coberto por teste. Mantido assim por decisão do coordenador: o caixa já pode liberar
   "entregar sem o código", com registro, então saber o código não lhe daria poder novo. **Opção futura:** o código
   sorteado por uma função do banco e legível só pelo papel da loja (a gestão só confere pela função, sem a chave).
7. **Sem a chave no servidor** (H24): o Saí funciona, mas a entrega sai sem código; a página diz "Se o entregador pedir um
   código, fale com a loja" e o motoboy só entrega com a liberação "sem o código" do caixa. O registro do servidor diz por
   quê (nunca o valor da chave). Na homologação e no treino a chave é gerada sozinha pelo atualizador (`atualizar.sh`,
   `preparar-servidor.sh`, `treino.sh`).
8. **Quem está com a entrega não libera o próprio código** (revisão do PR 403): a pessoa com os cargos Motoboy e Caixa (ou
   gerente) que troca o cargo ativo para liberar a própria entrega é recusada no domínio e no gatilho do banco ("Quem está
   com a entrega não pode liberar o próprio código"), com a recusa na auditoria. Outra pessoa do caixa libera.
9. **A hora que vale é a do servidor**: a prestação de contas (P3) e o dia do motoboy (P4) usam sempre `recebido_em` (a
   hora em que o toque chegou ao servidor) e a hora dos eventos do banco, **nunca** `tocado_em` (a hora do aparelho, que o
   motoboy controla; fica só como registro).
10. **A fila sem sinal no celular é de cada pessoa** (revisão do PR 403): os toques guardados ficam separados por usuário
    (o toque de um motoboy nunca vai com a sessão de outro no mesmo aparelho). Sessão vencida, cargo trocado ou limite de
    pedidos (401, 403, 429) não apagam o toque: o aplicativo pede para entrar de novo e envia depois; só uma recusa
    definitiva da regra (código errado, travado, entrega terminada) tira o toque da fila.

### 2c. A parte 3 como foi construída (prestação de contas, migração 0105; 24/12/2026, noite; refeita na revisão do PR 409)
Regra crítica de **dinheiro**: tudo em centavos inteiros, só de inserção (ajuste é movimento novo, nunca UPDATE), com quem e
quando (RC-17). Construída com as hipóteses H30 a H39 e refeita na revisão do PR 409 (o revisor aprovou com ressalvas: 5 MÉDIO)
com as hipóteses H40 a H48, **aprovadas pela autorização de 24/12, noite** (decisões do coordenador, seguindo a recomendação do
revisor). **H19 respondida pelo responsável (24/12/2026): "deixar para os sócios gerentes decidirem manualmente"**; a leitura
"cadastro da regra pelos sócios, com o cálculo automático" é a H48, **confirmada pelo responsável em 24/12/2026 ("É a primeira
opção")**.
1. **A regra de quanto o motoboy recebe** (Configurações, seção **Motoboys**, "Pagamento dos motoboys"; ação nova
   `motoboys.regra_pagamento`, só os sócios e o programador). **Nasce "A definir"** (nenhuma versão no banco). Formatos, só
   como opção de cadastro: **valor fixo por entrega**, **valor por bairro** (todo bairro ativo precisa de valor ao salvar) e
   **diária**. Nos dois primeiros os sócios escolhem também se a tentativa **não entregue** conta. Cada salvar é uma **versão
   nova que vale desde aquele instante** (hora do servidor); a tela mostra o histórico.
2. **O caixa confere as entregas, sem valores** (H40; RC-12: o caixa não vê nem lança dinheiro). Tela Motoboys, bloco
   "Prestação de contas" (`motoboys.organizar`): **por saída** (a saída inteira terminou) ou **Fim do turno** (tudo o que o
   motoboy terminou e ainda não prestou, **de qualquer data**; as de mais de 30 dias aparecem em destaque, H44). A prévia mostra
   quantas e quais entregas (entregue, não entregue, cancelada com ele na rua), sem valor nenhum; "Fechar a prestação" grava
   as entregas com quem e quando.
3. **O sistema grava o valor de cada entrega** pela versão da regra que valia na hora do **fim daquela entrega** (hora do
   servidor: o Entregue, o Não entregue ou o cancelamento do pedido; H42). A diária: uma por motoboy por **dia da loja** (o dia do
   Saí, no fuso da unidade), com a versão da primeira entrega daquele dia (pelo fim) que caiu numa versão diária, **entre todas
   as entregas do motoboy naquele dia, prestadas ou não** (H43; 2ª rodada, Q8: a saída da tarde prestada antes não muda o
   valor do dia, e a diária nunca sai em dobro; função `entrega_versao_da_diaria`). O banco confere tudo de novo
   (as mesmas funções `entrega_regra_vigente_em`, `entrega_valor_pela_regra` e `entrega_dia_da_loja`): o resultado, as horas, a
   versão, o valor, e que cada diária é de um dia de uma entrega da prestação (B1) e todo dia em regra diária tem a sua.
4. **Bairro sem valor** numa regra por bairro (H45): a prestação **não fecha** ("Falta o valor do bairro X na regra dos
   motoboys: peça a um sócio") e os sócios recebem um alerta (uma vez por bairro por dia). O banco também recusa. Nada de
   prestação inteira "a definir" por causa de um bairro. Para destravar, o sócio salva a regra com o valor do bairro: a
   entrega que esperava passa a valer pela primeira versão **por bairro** salva depois do fim dela que **traz aquele bairro**
   (função `entrega_regra_da_entrega`); uma versão de outro formato salva no meio (por entrega, diária) não destrava (2ª rodada
   da revisão: senão a entrega podia sair mais cara, ou pagar diária de um dia passado). As outras entregas continuam pela
   versão do fim delas. Em "A pagar aos motoboys" a prestação mostra quantas entregas tiveram o valor de uma versão posterior.
5. **"A definir"** (regra não cadastrada, ou marcada "a definir", no fim da entrega): a prestação fecha (as entregas), o valor
   fica "A definir" com o motivo, **nunca R$ 0,00** (B4), e não entra no total.
6. **O dinheiro fica com o financeiro** (H41): **"A pagar aos motoboys"** (`/financeiro/motoboys`, `financeiro.ver`) mostra o
   valor pela regra, as diferenças e o devido de cada prestação; os **totais por motoboy são somados no banco**, de todas as
   prestações do período, sem limite; a lista mostra as 200 mais novas, com aviso de corte (H46). Quem só tem prestações "a
   definir" aparece com o devido "A definir", nunca R$ 0,00. A **diferença em dinheiro**
   (a mais ou a menos) é um **ajuste** registrado ali por quem tem `financeiro.gerenciar` (financeiro, sócios, administrador,
   programador), com **justificativa de ao menos 10 letras** (espaços, invisíveis, números e sinais não contam; nem os
   preenchimentos coreanos U+115F, U+1160, U+3164 e U+FFA0, que o Unicode chama de letra), a **soma das diferenças** da
   prestação até R$ 10.000,00 para mais ou para menos (2ª rodada), o devido nunca abaixo de zero, **nunca pelo próprio motoboy**, um ajuste depois do outro (a prestação travada);
   conferido no servidor e no banco. O caixa e o gerente (não sócio) não veem nem ajustam.
7. **Idempotência e concorrência**: a chave do toque (a mesma enquanto a gaveta está aberta) devolve a mesma prestação e o
   mesmo ajuste. **Uma entrega entra numa prestação só** (chave primária). Dois caixas com as mesmas entregas: o primeiro fecha;
   o segundo ouve "Estas entregas já foram prestadas por Fulano às HH:MM". **Ordem de travas**: pedido, saída, entrega (cada
   grupo pelo id); depois a trava da regra da unidade (compartilhada no fechamento, exclusiva ao salvar a regra; H47, B7);
   depois a do motoboy. Testado com rodadas de corrida (dois caixas; prestação × Entregue repetido; prestação × Entregue de
   outra entrega; prestação × regra nova; dois ajustes que, juntos, deixariam o devido negativo), sem nenhum 40P01.
8. **Ninguém confere a própria prestação nem ajusta a própria** (a mesma pessoa pode ter os cargos Motoboy e Caixa, ou Motoboy
   e Financeiro): recusado no domínio e no banco (`entrega_prestacao_nao_a_propria` e o gatilho do ajuste).
9. **Horas só do servidor**: o `em` de cada passo (`entrega_evento`), o fim do pedido e o `fechada_em`; nunca a hora vinda do
   aparelho (`tocado_em` da parte 2 não é lido).
10. **Não marca Pago** de pedido nenhum nem mexe no estoque (RC-01). O "Dinheiro com o motoboy" (R$ 0,00) é o lugar da parte 5.
11. **Papéis do banco**: a gestão lê e grava (só inserção); o worker e a loja não têm nada nas seis tabelas. **A volta da 0105
   é recusada se houver qualquer linha** (B6).

### Pendências da parte 3
- **Cadastrar a regra**: enquanto os sócios não marcarem a regra em Configurações › Motoboys, toda prestação fica "a definir".
- **Bairros, taxa e tempo** (resposta do responsável de 24/12/2026: definidos manualmente pelos sócios): a P3 **reaproveita** o
  cadastro de bairros da loja online (E26), sem duplicar. Hoje esse cadastro é de quem tem `delivery.configurar` (sócios,
  administrador e gerente, H14). Se a resposta quer dizer **só os sócios**, é mudança de permissão: PR próprio, a confirmar.
- **Pagar o motoboy dentro do sistema** (contas a pagar, baixa do que foi pago): não existe no financeiro (E21); "A pagar aos
  motoboys" é para conferir e ajustar.
- **Prestação fechada "a definir"** continua "a definir" mesmo depois que a regra for cadastrada (o passado não é
  recalculado). Se o responsável quiser acertar pelo sistema, entra um acerto como movimento novo (PR próprio).
- **P5 (pagar na entrega, H21 respondida: sim):** dinheiro, maquininha e Pix na maquininha. PR próprio, depois da P3.
- **Desempenho (anotado na 2ª rodada da revisão):** a lista das entregas sem prestação (`entregasSemPrestacao`) percorre todas
  as entregas da unidade (sem a janela de 30 dias, M4). Com muitos anos de entregas, criar um índice parcial ou uma marca
  "pendente" mantida pelos gatilhos (como a `entrega_pedido_aberto` da parte 1).
- **B8 (anotado na revisão):** uma versão da regra gravada numa transação que demorou a confirmar pode ter a hora de criação
  um pouco antes do fim de uma entrega e só aparecer depois; o domínio e o banco usam a mesma conta (a hora gravada), então não
  divergem. Se um dia importar, a versão passa a valer pela hora da confirmação.

### 2d. A parte 4 como foi construída (avisos e o dia do motoboy, migração 0109; 24/12/2026, noite; sem dinheiro)
1. **Saída nova avisa o motoboy** (RC-18, "entrega atribuída"): montar a saída grava, na MESMA transação, um aviso urgente da
   central (E05) só para o motoboy dela: "Saída nova: N entregas. Abra Minhas entregas e toque em Aceitar a saída." Sem nome
   do cliente nem endereço (aparece na tela bloqueada). Saída recusada não avisa; uma saída, um aviso.
2. **Aviso no celular, mesmo com a tela apagada** (H54): no Minhas entregas, o cartão "Aviso no celular" com **"Avisar neste
   celular"** (a permissão do navegador só é pedida no toque). É Web Push com o MESMO par de chaves e a mesma lista de
   servidores de push da loja online (0071); a gestão recebe só a chave pública (compose da homologação e do treino). A
   inscrição fica no banco (`equipe_aviso_inscricao`) ligada à **sessão** de quem ligou: "Sair", sessão vencida ou revogada
   param os avisos (o worker encerra e esvazia o endereço e as chaves do aparelho). Um aparelho, uma inscrição: outro motoboy
   que liga no mesmo celular encerra a anterior. O worker (na volta dos avisos da loja, a cada 5 s) cria UM envio por aviso e
   por aparelho (`equipe_aviso_envio`, chave única: duas voltas e dois workers não repetem), só dos tipos da lista
   (`entrega.saida_nova`), só para quem age com o cargo do aviso (quem trocou para outro cargo não recebe), com validade de
   15 min; 404/410 encerra a inscrição; outro erro tenta de novo (até 4 vezes); 401/403 não encerra (o alerta da chave
   recusada já vem dos avisos da loja, que usam o mesmo par). O toque no aviso abre Minhas entregas. Sem a chave no servidor
   ou sem suporte no navegador, o cartão explica e o aplicativo continua com os dois bipes da tela aberta.
3. **"Problema na entrega"** (H53; RC-14): botão em cada entrega em andamento, com o problema (Não acho o endereço, O cliente
   não atende, Problema na moto, Acidente, Trânsito ou atraso, Outro com texto). Avisa **o caixa e o supervisor** no turno,
   urgente, na hora (urgente não visto sobe para o superior, como todo aviso da E05). Registrado em `entrega_problema` (só de
   inserção, com quem e quando). O mesmo toque (chave sorteada pelo aparelho) grava uma vez; o mesmo problema na mesma
   entrega em menos de 3 minutos não avisa de novo ("O caixa já recebeu este aviso há instantes"). Só o motoboy da saída
   (outro: "não encontrada"), só com a entrega em andamento; o gatilho do banco confere de novo, travando o pedido e depois a
   entrega (a ordem do projeto: pedido, saída, entrega, prestação). Teste de 10 rodadas com o Não entregue ao mesmo tempo:
   nenhum impasse (40P01).
4. **Meu dia** (H55): no Minhas entregas, as entregas do dia da loja (fuso da unidade), entregues e não entregues, as saídas,
   os problemas avisados e o **tempo médio do Saí ao Entregue**, sempre pela hora do servidor (`entrega_evento.em`), nunca
   pela do aparelho (`tocado_em`, §2b item 9; teste com a hora do aparelho diferente). Sem valores (parte 3 e 5).
5. **Tempo de rota grátis, sem mapa** (ideia nº 23; H50, H51, H52; `entregas-rota-comum.ts`, a MESMA conta na gestão e na
   loja):
   - **O tempo de cada bairro**: o **real**, pelo histórico (o do meio, a mediana, do Saí ao Entregue da primeira parada
     terminada de cada saída, nos últimos 60 dias, com pelo menos 5 entregas, até 180 min; hora do servidor); senão o
     **cadastrado** na Loja online; senão **sem tempo** (zero no cadastro é sem tempo). O caixa vê na coluna Bairro (ex.: "15
     min (cadastrado)", "12 min (real, de 8 entregas)").
   - **A ordem sugerida** (H50), em "Montar a saída": o bairro mais perto primeiro, os do mesmo bairro juntos, os sem tempo
     no fim, com quanto tempo depois do Saí cada parada chega e a volta à loja. O caixa decide: "Usar a ordem sugerida" só
     troca a ordem marcada (a H7 continua: vale a ordem do caixa).
   - **A previsão de cada parada** (H52): a 1ª, o tempo do bairro dela; cada seguinte no mesmo bairro, +5 min; em outro
     bairro, o tempo desse bairro; a parada terminada vale a hora do fim, o Cheguei conta 3 min na porta, e a parada
     atrasada faz as seguintes contarem de agora. A volta: o tempo do último bairro. O motoboy vê a previsão de cada parada e
     da volta; o **cliente vê a previsão da sua parada** na página do pedido (antes: a hora do Saí mais o tempo do bairro);
     com um bairro sem tempo nesta parada ou antes, a página não mostra previsão (antes, com zero, dizia "a qualquer
     momento"). A loja lê para isso só a saída (o número) e a ordem da parada, nunca quem é o motoboy.
   - **A volta estimada de cada motoboy** no caixa (H56; RC-14, sugestão 2): "Volta por volta das 20:45" na lista dos
     motoboys no turno, pela última saída dele (6 h), na rua ou "Voltando" (as paradas terminaram e a hora prevista ainda
     não passou); "Volta sem previsão" com bairro sem tempo.
   - **Nada de serviço de mapa** (H15 continua aberta: "Mapa fica para depois").
6. **Motoboys do iFood** (H57; RC-14): na tela Motoboys, o caixa registra a retirada (o código do pedido no iFood, quem
   retirou e a hora do servidor; `entrega_ifood_retirada`, só de inserção, o mesmo toque uma vez). Registrado por engano:
   "Anular", com o motivo (um registro novo, uma vez; nada se apaga). Lista do dia. Sem integração com o iFood (o pedido do
   iFood continua lançado à mão).
7. **"Saiu de novo para entrega"** (H58; nota B4 da revisão do PR 399): o aviso no celular do cliente sai também na 2ª saída
   (depois de um Não entregue), um por saída (`loja_aviso_envio.saida` entra na chave única), com etiqueta própria (o aparelho
   toca de novo). A inscrição do pedido de entrega passa a terminar só no Entregue ou no fim do pedido (antes terminava no
   Saí). O "saiu" de uma saída que já voltou não sai mais.
8. **Linha do tempo do pedido** (RC-17): a saída montada (para quem, a tentativa, a parada e quem montou), o aceite, o Saí,
   o Cheguei, o Entregue e o Não entregue (com o motivo, em destaque), o tirado pelo caixa, o problema avisado, o código
   errado e a liberação do caixa (com o motivo), cada um com quem e quando. Nunca o código.
9. **Treino** (H59; 0050, H7; "Treino deve simular tudo"): o roteiro do motoboy (`docs/treinamento/motoboy.md`: aceitar e
   sair, problema na entrega, não entregue, entregar com a liberação do caixa, Meu dia) e duas tarefas novas no do caixa
   (montar a saída e liberar a entrega sem o código), conferidos na tela pelo `pnpm teste:treino`. O treino nasce com dois
   pedidos de entrega da loja online, pagos pelo Pix de simulação e já em Para sair (Joana Treino e Pedro Treino); o aviso no
   celular do motoboy usa o par de chaves do treino.
10. **Papéis do banco**: a gestão grava e lê o problema e a retirada do iFood (ninguém muda); liga e para o aviso do próprio
    aparelho sem ler o endereço nem as chaves, nem os envios; o worker lê o problema, lê e termina as inscrições (não cria) e
    anda os envios, e não lê a retirada do iFood; a loja lê só a saída e a ordem da parada (conferido no ensaio da
    homologação).

### 2e. Ajustes da revisão do PR 415 (parte 4; o revisor aprovou com ressalvas)
- **M1, a volta da 0109 não reescreve histórico:** a volta é RECUSADA (como as das 0105 a 0108) se houver problema na entrega,
  retirada do iFood (ou anulação), inscrição do aviso no celular da equipe ou aviso "saiu de novo para entrega" que já saiu,
  desistiu ou ficou sem inscrição. Sem isso, só o aviso da 2ª saída ainda pendente (nunca saiu) vira "superado". Teste na
  `migracao-0109.teste.ts`.
- **B2, ligar os avisos com o pedido já na 2ª saída:** não manda mais um "saiu de novo" falso na hora. A saída que já tinha saído
  quando a pessoa ligou (contada pela hora do Saí no servidor) conta como vista; só uma saída depois do toque avisa. Teste em
  `loja-avisos.teste.ts`.
- **B3, trocar o problema depois de falha de rede:** o aparelho sorteia chave nova quando o motoboy muda o problema ou o texto, e o
  servidor recusa ("Atualize a tela") a mesma chave com outro motivo ou texto, em vez de devolver o problema antigo.
- **B4:** o toque no aviso da gestão traz o aplicativo para a frente mesmo se a navegação falhar.
- **B5:** o worker roda o aviso da equipe independente dos avisos da loja (cada um com o seu registro de erro).
- **B6:** o tempo real dos bairros (a mediana do histórico) fica guardado por unidade, em cada processo, por 1 minuto (o cadastro
  não). Nos testes começa desligado; um teste liga e confere que vale o guardado até o prazo.
- **B7 (informação, sem mudança):** possível excesso de avisos. A janela de 3 minutos não se burla com toques ao mesmo tempo (a
  conferência é com o pedido travado), mas são 6 motivos por entrega e até 6 entregas por saída; cada aviso é urgente e sobe
  para o superior se ninguém vê; não há limite por motoboy. Se acontecer na operação, um limite por motoboy entra num PR próprio.

### 2f. A parte 5 como foi construída (pagar na entrega, migração 0110; 24/12/2026, noite)
Regra crítica de **dinheiro e de pagamento**. **Só o caixa marca Pago** (ou o programador): nem o motoboy, nem a loja, nem o
cliente. Tudo em centavos inteiros, só de inserção, com quem e quando (RC-17). **Nada fala com a maquininha** (não há API nem
modelo definidos): o motoboy registra o que recebeu e o caixa confere.
1. **A chave geral** (Configurações › Loja online, bloco "Pagar na entrega"; ação nova `delivery.pagar_na_entrega`, só os
   sócios e o programador; H60): **nasce desligada**. A trava da 0068 (o CHECK que só aceitava "desligado") saiu; um gatilho
   do banco recusa a linha nova da configuração que muda a chave ou os limites gravada por quem não tem cargo de sócio (ou
   programador). Com ela, os limites contra pedido falso (H62): **valor máximo** do pedido (padrão R$ 150,00, de R$ 10,00 a
   R$ 1.000,00) e **pedidos concluídos antes** (padrão 1; 0 = qualquer conta). As outras regras da loja online continuam com
   `delivery.configurar` e não mexem na chave.
2. **A loja** (só na entrega, com a chave ligada): o cliente escolhe "Pagar na entrega" e a forma (**dinheiro** com "troco
   para quanto", **cartão na maquininha**, **Pix na maquininha**; H61). Só quem **entrou na conta** (o e-mail confirmado pelo
   código de entrada), com os **pedidos concluídos** que a casa pede, **até o valor máximo**, **um em aberto por vez** (por
   conta e por telefone), sem a fatura da empresa do convênio e sem troca por prêmio (H62; RC-07 O23). Troco para mais que o
   total e com no máximo R$ 200,00 de troco (H63). O servidor confere tudo de novo no "Pagar", sob as travas, e o banco confere
   outra vez ao gravar (`loja_pedido_na_entrega_confere`).
3. **O pedido vai para a cozinha no "Pagar"**, sem pagamento online (H64): a reserva vira consumo (**uma baixa**, RC-01), os
   tickets e a outbox, como no convênio pago pela empresa. O banco só deixa a rodada ir para a cozinha sem cobrança online, sem
   Pago e com o valor do pedido (a função da 0095 ganhou esse caminho). **Nada é Pago aqui.** A página do pedido diz "Você paga
   R$ X na entrega, em dinheiro (troco para R$ Y: o entregador leva R$ Z de troco). Nada foi cobrado agora."
4. **O motoboy** vê o que receber (a forma, o valor e o troco a levar; H65). No **Entregue** (com o código da parte 2, ou
   liberado sem código), ele diz como o cliente pagou (pode ter mudado na porta) e, no dinheiro, quanto o cliente deu (o troco
   aparece na hora). Isso fica em `entrega_recebimento` e **não é Pago**: o pedido fica "Entregue, falta o Pago". O recebimento
   é conferido **antes** do código (um valor errado não gasta tentativa). O banco exige o recebimento junto do Entregue de um
   pedido para pagar na entrega (e o contrário), só pelo motoboy da saída, com o valor do pedido. O toque sem sinal guarda o
   recebimento junto e o reenvio não grava outro.
5. **O caixa recebe e marca Pago** (H66; `pagamento.marcar_pago`, com o caixa aberto): na tela Motoboys, o bloco **"Dinheiro
   dos clientes com os motoboys"** (e o mesmo na gaveta da prestação) mostra cada pedido entregue (a forma que o motoboy
   registrou, o valor, o troco que ele deu). "Receber e marcar Pago": a forma que o caixa confere (dinheiro, Pix, cartão de
   débito ou de crédito com a bandeira e o número do comprovante da maquininha, como a maquininha avulsa do RC-13), pelo valor
   do pedido. Grava o pagamento **na sessão de caixa dele** (o dinheiro entra na gaveta e no fechamento cego, pelo valor: o
   troco o motoboy já devolveu), a conta "quitada" (que pede a nota fiscal, como no caixa, E20) e, com o Entregue, **o pedido
   fecha**. O mesmo toque (a chave) devolve o mesmo; outro toque ouve "já foi marcado Pago por Fulano às HH:MM". O banco recusa
   qualquer Pago de pedido para pagar na entrega que não venha de um recebimento do motoboy, com o valor dele, e a conta
   "quitada" sem esse Pago.
6. **Separado do que a casa deve ao motoboy**: o caixa vê o dinheiro **dos clientes** que o motoboy trouxe; o que a casa deve
   a ele continua só no financeiro ("A pagar aos motoboys", H40).
7. **A prestação não fecha** com dinheiro de cliente sem Pago nem falta (H67): "Receba do motoboy o dinheiro dos clientes e
   marque Pago (ou registre a falta) antes de fechar".
8. **A falta** (H68): o dinheiro não veio ou não bate (faltou, comprovante que não aparece): o caixa (`motoboys.organizar`)
   registra com justificativa de ao menos 10 letras; a gerência, os sócios, o administrador e o financeiro recebem um alerta
   urgente. Não marca Pago nem apaga nada: o pedido continua "Entregue, falta o Pago" e o caixa ainda recebe depois. A prestação
   pode fechar.
9. **Quem entregou não confere o próprio dinheiro** (H69): a mesma pessoa com os cargos Motoboy e Caixa não vê os próprios
   recebimentos, não marca Pago nem registra a falta deles (domínio, com a recusa na auditoria, e banco:
   `pedido_pagamento_na_entrega_nao_o_proprio`, `entrega_recebimento_falta_nao_a_propria`).
10. **Cancelamento** (H70): antes do Saí, a gerência cancela pelo caminho de sempre (nada cobrado; o material volta ao estoque
    por movimento compensatório). **Com o motoboy na rua, não cancela** (ele pode já ter recebido sem sinal): ele toca Não
    entregue e traz de volta. **Depois de entregue**, não cancela por aqui (revisão do PR 399, M1): o recebimento continua e o
    caixa recebe; devolver dinheiro de pedido entregue é estorno à mão com o financeiro. Nada se apaga.
11. **Concorrência**: ordem de travas pedido, saída, entrega (a de sempre), depois a sessão do caixa. Dois caixas no mesmo
    pedido: um Pago só. O Pago, o Entregue repetido e a prestação ao mesmo tempo: sem impasse. Dois "Pagar na entrega" da mesma
    conta: um passa. O sócio desligando a chave enquanto pedem: a trava da configuração (compartilhada no "Pagar", exclusiva ao
    salvar) faz um esperar o outro, e o pedido grava a versão que o permitiu.
12. **Papéis do banco**: a loja grava e lê o pedido para pagar na entrega (nunca o recebimento nem a falta); a gestão lê o
    pedido e grava (só inserção) o recebimento e a falta; o worker não tem nada das três tabelas. **A volta da 0110 é recusada**
    com qualquer pedido para pagar na entrega, recebimento, falta, Pago de recebimento ou a chave ligada em alguma linha.

### 2g. Ajustes da revisão do PR 414 (24/12/2026, noite; o revisor aprovou com ressalvas: 2 MÉDIO)
Decisões do coordenador, seguindo a recomendação do revisor (H73 a H77, **aprovadas pela autorização de 24/12**):
- **M1, a forma do caixa diferente da do motoboy (H73):** o motoboy registra dinheiro e o caixa marca Pix (a gaveta não muda):
  agora só com a **justificativa** (ao menos 10 letras, a mesma regra da falta), gravada antes do Pago
  (`entrega_recebimento_forma_diferente`, só de inserção, nunca por quem entregou), e um **alerta urgente** para a gerência, os
  sócios, o administrador e o financeiro ("confira a gaveta e a maquininha"). O banco recusa o Pago numa forma que não confere
  sem essa justificativa (`pedido_pagamento_na_entrega_forma`). O **Pix da maquininha pede o número do comprovante**, como o
  cartão (domínio e banco: `pedido_pagamento_na_entrega_comprovante`); o dinheiro não.
- **M2, pedido falso em série (H74):** um pedido para pagar na entrega com **Não entregue** (em qualquer tentativa) ou
  **cancelado** suspende a **conta e o telefone** para pagar na entrega até um **sócio liberar** aquele pedido (Configurações ›
  Loja online › Pagar na entrega › "Contas suspensas"; `delivery.pagar_na_entrega`, com o motivo de ao menos 10 letras e a
  auditoria; `loja_na_entrega_liberacao`, só de inserção). Conferido no servidor (a revisão e o "Pagar" dizem "suspenso para
  esta conta") e no banco (`loja_pedido_na_entrega_suspensa`, pela função estreita `loja_na_entrega_suspensa`, que a loja só
  chama para saber sim ou não). A lista dos sócios mostra só o primeiro nome, o bairro, o porquê e a hora (nunca o telefone).
- **BAIXO 1 (H75):** o pedido para pagar na entrega grava **0 pontos do Clube** (a conferência da 0094 aceita o 0; um adiado
  confere que o 0 com pontos esperados só vale nesse pedido). A cópia dos dados mostra o que de fato foi gravado.
- **BAIXO 2 (H76):** a trava "a prestação não fecha com dinheiro de cliente sem Pago nem falta" também no banco
  (`entrega_prestacao_item_sem_receber`).
- **BAIXO 3 (H77):** o número do comprovante com cara de número de cartão é recusado (o mesmo teste da loja).
- **BAIXO 6:** testado: o pedido em aberto é entregue, pago e prestado depois de a chave ser desligada.
- **BAIXO 7:** o texto do histórico ficou "primeiro pedido concluído (pago e entregue)" (o pedido para pagar na entrega concluído
  também conta); o caixa fechado entre a leitura e o Pago vira "Este caixa foi fechado agora. Abra o caixa de novo para receber."
- **BAIXO 4 (anotado):** depois que um sócio ligar a chave uma vez, **a volta da 0110 fica impossível** sem tratamento à mão (a
  linha da configuração com a chave ligada fica no histórico, RC-17).
- **BAIXO 5 (anotado):** a 0110 foi numerada antes da 0109 (parte 4) entrar. Num banco que já tenha a 0110, a 0109 é aplicada
  depois dela (o executor aplica as pendentes em ordem de número, sem exigir sequência); as duas não mexem nas mesmas funções.
  Na homologação, conferir que as duas ficaram aplicadas.

### 2h. 2ª rodada da revisão do PR 414 (aprovado, 3 BAIXO)
- **Sem culpa do cliente, não suspende (H78):** só contam o **Não entregue por motivo do cliente** (ausente, recusou, endereço
  errado) **sem entrega depois** (o pedido não fechou com o Pago e o Entregue numa tentativa seguinte) e o **cancelamento a pedido
  do cliente**. O "outro motivo" do Não entregue e o cancelamento **por motivo da loja** (faltou item, a loja fechou) não suspendem.
  No cancelamento de um pedido para pagar na entrega, a gerência diz quem pediu (Devoluções online › Cancelar pedido online;
  obrigatório no servidor e no banco: `loja_na_entrega_cancelamento` e o adiado `pedido_fim_na_entrega_quem_pediu`).
- **Os pontos do membro (H75):** testado o caminho positivo: o membro do Clube com os pontos ligados paga na entrega e o pedido
  grava 0 pontos pelo adiado; o mesmo 0 fora do pagar na entrega é recusado.
- **A justificativa da forma diferente é uma por recebimento** (a primeira fica, RC-17). Se outro caixa já justificou (só
  acontece se o Pago dele for desfeito depois), a mensagem diz "Já há justificativa de outro caixa para este recebimento
  (Fulano). Fale com a gerência."

### 2i. 3ª rodada da revisão do PR 414 (os 3 BAIXO; migração 0113, PR próprio, 25/12/2026)
- **O "outro motivo" vai para os sócios decidirem (H79):** o Não entregue com "Outro motivo" num pedido para pagar na entrega
  continua **sem suspender sozinho** (H78), mas agora **avisa a gerência** (gerente, gerente geral, sócios e administrador, com o
  que o motoboy escreveu) e entra na lista **"Não entregues por outro motivo: decida se suspende"** em Configurações › Loja online
  (só os sócios e o programador veem). O sócio escolhe **Suspender** ou **Não suspender**, com o motivo (ao menos 10 letras).
  A decisão é uma por pedido, fica gravada com autor e hora (`loja_na_entrega_decisao`, só de inserção) e na auditoria.
  "Suspender" vale como os outros incidentes: a conta e o telefone ficam suspensos até um sócio liberar aquele pedido.
  Se o pedido acaba **entregue e pago numa tentativa seguinte** (fecha), sai da lista: não há o que decidir (H78).
- **A auditoria do cancelamento guarda quem pediu:** no cancelamento de um pedido para pagar na entrega, a auditoria
  (`pagamento_online.devolver`, `cancelar_pedido_online`) passa a ter `aPedidoDoCliente`.
- **O banco confere a linha de quem pediu (H80):** o gatilho adiado `loja_na_entrega_cancelamento_confere` só aceita a linha
  de um pedido para pagar na entrega, gravada por quem cancela pedido online (sócios, administrador, gerente, programador), e
  junto do fim "cancelado" do pedido na mesma transação (pelo número da transação, `xmin`, não pela hora: imune a ajuste de
  relógio; revisão do PR 421).

### 2j. Os pontos do Clube no Pago do caixa (pendência H71; migração 0190, 29/12/2026)
- **A regra é a de todo pedido online** (decisão 0072, H36 e H37; nenhuma regra nova): os pontos e a versão das regras ficam
  gravados no pedido no "Pagar" e entram na confirmação do pagamento, que no pagar na entrega é o **Pago do caixa** (o caixa
  recebe do motoboy). Por isso o pedido para pagar na entrega passa a gravar os **pontos exatos** no "Pagar" (sai o 0 da H75,
  que valia só enquanto o ganho não existia; o banco volta a recusar o 0 com pontos esperados em qualquer pedido online), e a
  loja não diz mais "os pontos só entram no pagamento online".
- **O ganho:** no Pago do caixa (o evento "quitada" da conta, na mesma transação do pagamento do recebimento), com os pontos e a
  versão gravados no "Pagar" (a regra mudando antes do Pago não muda nada), com **o caixa que marcou Pago como autor** e a
  validade da versão (RC-17). **Uma vez só por pedido** (a chave única de um ganho por pedido da 0094): o toque repetido, outro
  caixa, dois caixas ao mesmo tempo e um "quitada" a mais não dão outro ganho. Sem Clube, com os pontos desligados no "Pagar"
  (sem retroativo, H42) ou com a conta apagada antes do Pago (H37), nada entra; o Pago passa normalmente.
- **O banco confere** (`clube_ponto_movimento_confere`): o ganho de um pedido para pagar na entrega só entra com o Pago do caixa
  de pé (o pagamento do recebimento sem estorno e a conta quitada) e pelo mesmo caixa que o marcou
  (`loja_na_entrega_pago_do_caixa`); a gestão continua sem gravar no extrato.
- **Cancelamento e estorno:** o caminho de sempre dos pedidos online. Antes do Pago, o pedido cancelado não ganha nada. Depois
  do Pago (o pedido já foi entregue e fechou), ele não cancela pelo sistema (H70; o estorno é à mão, com o financeiro, como no
  pedido online entregue); se um cancelamento for gravado, o gatilho de sempre (`loja_pedido_cancelamento_tira_pontos`) tira o
  que o pedido deu e ainda não venceu (H16, H40).
- **Estorno ou reabertura sem cancelamento não tiram os pontos:** o estorno do Pago e a conta reaberta não passam pelo
  cancelamento gravado, que é o único caminho que tira os pontos do pedido online. Hoje isso só acontece por banco direto: o
  caixa não estorna pagamento de pedido online (canal delivery) e o pedido pago na entrega já fechou no Pago. Se um dia houver
  esse caminho, ele precisa do estorno dos pontos (regra a decidir).
- **A ordem da publicação** (revisão do PR 714): o banco e a loja entram juntos, o banco primeiro (`infra/homologacao/
  atualizar.sh` migra antes de trocar os apps). Na janela curta, o membro com pontos no "Pagar na entrega" recebe "O total
  mudou agora..." (nada é gravado). Se a versão nova voltar sozinha, desligar a chave do pagar na entrega ou consertar para a
  frente. A loja nova com o banco antigo grava os pontos e o Pago não dá nada. Na skill `publicar`.
- **A cópia dos dados do cliente** (`cliente-copia.ts`, LGPD) passa a mostrar em "pontos ganhos" os pontos do extrato (o
  ganho menos o estorno), não os previstos no pedido: o pedido não pago ou cancelado mostra 0 (revisão do PR 714, L5; o
  mesmo valia para o online).
- **Boas-vindas (decidido pelo responsável em 29/12/2026; migração 0201):** o Pago do caixa no pagar na entrega também dá o
  presente de boas-vindas do Clube, com a mesma regra do online (uma vez por conta, no primeiro pedido enviado à cozinha, sem
  os cancelados; sem retroativo; e "Ganha no próximo" quando só um pedido anterior em aberto segurava, decisão do responsável
  de 29/12/2026). Detalhes e hipóteses H209 e H210 na decisão 0072, seção "As boas-vindas no Pago do caixa".

### Pendências da parte 5
- **Perguntas ao contador** (nenhuma regra fiscal nova foi inventada; a nota é pedida no Pago do caixa, o mesmo gatilho da
  E20, na forma que o caixa marcou; H72):
  1. No pagar na entrega, a NFC-e sai no Pago (na volta do motoboy, na prestação de contas). Pode ser assim, ou ela precisa sair
     antes de o pedido sair da loja (a mercadoria circula sem a nota)?
  2. Cartão na maquininha avulsa do motoboy (sem integração): o caixa digita a bandeira e o número do comprovante. O que mais a
     nota pede (o tipo "não integrado", o CNPJ da credenciadora)?
  3. Pix na maquininha: na nota vai como Pix ou como cartão?
  4. Dinheiro com troco: o cliente deu mais e o motoboy devolveu o troco na porta; o caixa registra só o valor do pedido. A nota
     precisa do troco?
  5. A taxa de entrega recebida na porta entra na nota como nos pedidos online pagos?
- **Pontos do Clube** (H71): o pedido para pagar na entrega de um membro não ganha os pontos nesta parte (o ganho de hoje é na
  confirmação do pagamento online); a loja avisa. O crédito no Pago do caixa fica para um PR próprio, junto do Clube.
  **Feito em 29/12/2026 (migração 0190; seção 2j).**
- **Fundo de troco do motoboy**: quanto ele leva de troco do caixa (sangria ou suprimento para ele) fica fora do sistema nesta
  parte; ele devolve ao caixa o valor de cada pedido (o troco dado sai do fundo e volta com o que o cliente deu).
- **Maquininha do motoboy no fechamento**: o fechamento cego confere só o dinheiro (decisão 0039); conferir o relatório da
  maquininha do motoboy com os Pagos de cartão marcados na prestação fica para a integração com a maquininha (RC-13).
- **Pix gerado pelo sistema no celular do motoboy** (sugestão do RC-14): futuro, com o provedor Pix (a resposta do responsável
  foi o Pix na maquininha).
- **Estorno de pedido para pagar na entrega já pago e fechado**: à mão, com o financeiro (como na M1).
- **Treinamento**: acrescentar o pagar na entrega aos roteiros do caixa e do motoboy (`docs/treinamento/`) depois que a parte 4
  (que cria o do motoboy) entrar.
- **Ligar em produção**: a chave nasce desligada; ligar é escolha dos sócios na gestão (sem migração), de preferência depois das
  respostas do contador.

### 3. Tempo de rota (ideia nº 23): o que existe, a opção grátis e as futuras
- **Opção grátis, já existe:** o **tempo fixo por bairro**, cadastrado na tela Loja online (cada bairro tem taxa e tempo
  de entrega). A previsão do cliente depois do Saí é a hora do Saí + o tempo do bairro. **Nada foi contratado nem
  cadastrado nesta sessão.** Hoje quem cadastra é quem tem `delivery.configurar` (sócios, administrador e gerente); se o
  responsável quiser só os sócios, é mudança de permissão (H14).
- **Parte 4 (grátis, sem mapa):** ordem sugerida na saída pelo tempo do bairro (o mais perto primeiro) e a previsão de
  cada parada somando as anteriores; ajuste pelo histórico (a média real de cada bairro, das entregas feitas). **Construída na parte 4 (§2d, item 5).**
- **Opções futuras com mapa (para o responsável decidir; nenhuma contratada; preço e condições "a confirmar" com cada
  empresa):**
  | Serviço | O que faz | Observação |
  |---|---|---|
  | Google Maps Platform (rotas e matriz de distâncias) | Tempo de trajeto com trânsito; ordem de paradas | Pago por uso, com conta e cartão; preço a confirmar |
  | Mapbox (direções e otimização de rota) | Tempo de trajeto; ordem de paradas | Pago por uso; preço a confirmar |
  | HERE (roteamento) | Tempo de trajeto com trânsito | Pago por uso; preço a confirmar |
  | TomTom (roteamento) | Tempo de trajeto com trânsito | Pago por uso; preço a confirmar |
  | OpenRouteService | Rotas e matriz sobre o mapa aberto OpenStreetMap | Tem cota gratuita com chave; limites a confirmar; sem trânsito em tempo real (a confirmar) |
  | OSRM ou GraphHopper no nosso servidor | Rotas sobre o OpenStreetMap, sem pagar por consulta | Programa aberto; precisa de servidor com memória e manutenção; sem trânsito em tempo real |
  Qualquer um deles recebe o endereço do cliente: antes de ligar, perguntar ao jurídico (LGPD, envio a terceiro) e
  registrar a escolha numa decisão nova. Nenhuma API foi testada; nada aqui garante compatibilidade.

### 4. Hipóteses (a recomendação está em cada uma; marcadas como aprovadas ou abertas em 24/12, noite)
- **H1. As 5 partes** da tabela do item 1, nessa ordem (P1, P2, P3, P4; P5 só se ligar pagar na entrega). Recomendo: sim. **Aprovada pela autorização de 24/12, noite.**
- **H2. O atendente leva o pedido pronto ao caixa** e toca "Levei ao caixa"; só então o caixa monta a saída. Alternativa:
  o caixa monta a saída assim que a cozinha termina, sem o toque do atendente. Recomendo o toque: o caixa sabe que a
  sacola está na mão dele. **Aprovada pela autorização de 24/12, noite.**
- **H3. O pedido de entrega só fecha com o Entregue do motoboy.** Recomendo: sim (é o "Entregue" de verdade). **Aprovada pela autorização de 24/12, noite.**
- **H4. Montar a saída**: quem tem "Organizar motoboys" (caixa, sócios, administrador, gerente, programador), como na
  matriz. Recomendo: manter. **Aprovada pela autorização de 24/12, noite.**
- **H5. Só motoboy no turno** recebe saída (entrou no aparelho com o cargo Motoboy e está dentro do turno). Recomendo: sim
  (senão a entrega fica com quem não está trabalhando). **Aprovada pela autorização de 24/12, noite.**
- **H6. Até 6 pedidos por saída.** Recomendo: 6 (ajustável). **Aprovada pela autorização de 24/12, noite.**
- **H7. A ordem da saída** é a escolhida pelo caixa (a ordem dos toques). A ordem sugerida chega na P4. Recomendo: sim. **Aprovada pela autorização de 24/12, noite.**
- **H8. Tirar do motoboy** só antes do Saí; depois, só o motoboy encerra. Recomendo: sim. **Aprovada pela autorização de 24/12, noite.**
- **H9. Aceitar é da saída inteira** (um toque) e o Saí também; Cheguei, Entregue e Não entregue são de cada pedido.
  Recomendo: sim. **Aprovada pela autorização de 24/12, noite.**
- **H10. Motivos do Não entregue**: ausente, endereço errado, recusou, outro (com texto). A foto opcional do RC-14 fica para
  depois (guardar foto do cliente pede cuidado de LGPD). Recomendo: sim. **Aprovada pela autorização de 24/12, noite.**
- **H11. O que o motoboy vê**: primeiro nome, itens, endereço completo com referência e "valor a receber R$ 0,00 (pago
  online)". Telefone só depois do Saí e até o fim. Recomendo: sim. **Aprovada pela autorização de 24/12, noite.**
- **H12. Mensagem ao cliente pelo WhatsApp** (o botão abre a conversa no WhatsApp do aparelho) e Ligar pelo telefone.
  Recomendo: sim (a casa já atende pelo WhatsApp). **Aprovada pela autorização de 24/12, noite.**
- **H13. Abrir no mapa** pelo aplicativo de navegação que estiver no celular (sem serviço contratado). Recomendo: sim. **Aprovada pela autorização de 24/12, noite.**
- **H14. Tempo fixo por bairro**: continua na tela Loja online, com a permissão de hoje (sócios, administrador e
  gerente). Se quiser só os sócios, avise. Recomendo: manter. **Aprovada pela autorização de 24/12, noite.**
- **H15. Serviço de mapa**: nenhum por enquanto; decidir depois de ver a P4 funcionando com o tempo por bairro.
  Recomendo: esperar. **Resposta do responsável (24/12/2026): mapa em tempo real em decisão, fora do escopo agora.** Nada
  contratado.
- **H16. Trava da publicação**: a P1 só vai para a produção junto com a P2 (código). Recomendo: sim. **Aprovada pela autorização de 24/12, noite.**
- **H17 (P2). Código**: 4 dígitos sorteados por entrega, mostrados só na página do pedido do cliente; 3 erros seguidos
  travam o Entregue daquela entrega e avisam o caixa e o supervisor; o caixa libera depois de falar com o cliente.
  Recomendo: sim. **Aprovada pela autorização de 24/12, noite.**
- **H18 (P2). Sem sinal**: o aparelho guarda o toque (Entregue com o código) e envia ao reconectar; o servidor aceita uma
  vez só. Recomendo: sim. **Aprovada pela autorização de 24/12, noite.**
- **H19 (P3). Quanto o motoboy recebe** por entrega: **regra do responsável** (valor fixo por entrega, parte da taxa de
  entrega, diária, ou outra). Sem essa resposta, a P3 pode ser construída com a regra como cadastro dos sócios (valor fixo por entrega, começando vazio: "a definir"), sem valor inventado; o acerto em dinheiro só vale depois que o valor for cadastrado. **Respondida pelo responsável (24/12/2026): "deixar para os
  sócios gerentes decidirem manualmente".** Vira "regra definida pelos sócios na gestão": o cadastro (Configurações ›
  Motoboys) é dos sócios (dono e sócio gerente; e o programador), começa vazio, e o valor devido é calculado sozinho pela regra
  marcada (ex.: "valor por bairro" usa o valor de cada bairro). Os bairros, a taxa e o tempo também são dos sócios, no cadastro
  que já existe na loja online (reaproveitado, sem duplicar).
- **H20 (P3). Quando presta contas**: por saída ou no fim do turno (os dois, como o RC-14). Diferença só com
  justificativa, e fica registrada. Recomendo: sim. **Aprovada pela autorização de 24/12, noite.**
- **H21 (P5). Pagar na entrega**: continua desligado até o responsável decidir (pendência 15). Se ligar: dinheiro com
  troco, cartão na maquininha e Pix gerado pelo sistema, nunca comprovante por foto. **Respondida pelo responsável
  (24/12/2026): sim, com dinheiro, maquininha e Pix na maquininha.** É a parte 5, num PR separado depois da P3 (a P3 deixa o
  lugar pronto e continua sem marcar Pago). Até a P5 entrar, o banco continua travado (pagar na entrega desligado).
- **H23 (P2). Quem libera o código**: ação própria `entregas.liberar_codigo`, com quem organiza os motoboys (o caixa, os
  sócios, o administrador, o gerente e o programador). O supervisor recebe o aviso da trava (vê o pedido no Histórico) mas
  não libera; o motoboy nunca libera a própria entrega. Recomendo: sim (é o caixa que fala com o cliente e acompanha a
  entrega). **Aprovada pela autorização de 24/12, noite.**
- **H24 (P2). Onde fica o segredo do código**: o banco guarda só o sal e o resumo; o código sai de uma chave própria das
  entregas (`ERP_CHAVE_ENTREGA`), no cofre, na gestão e na loja (a loja pública continua sem a chave geral, decisão 0059).
  Alternativas descartadas: guardar o código no banco (uma cópia do banco o revelaria); mostrar o código só uma vez (o
  cliente que recarrega a página o perderia). Recomendo: sim. **Aprovada pela autorização de 24/12, noite.**
- **H25 (P2). Quem tem o link vê o código**, também no pedido feito com conta aberto em outro aparelho (quem recebe pelo
  cliente pode mostrar). O endereço continua só para a conta dona (decisão 0068). Recomendo: sim. **Aprovada pela
  autorização de 24/12, noite.**
- **H26 (P2). Cliente sem acesso ao celular**: o caixa liga para o cliente e, se ele confirmar, libera "entregar sem o
  código", com o motivo; o motoboy toca Entregue. Alternativa descartada: o caixa ler o código para o motoboy (o caixa não
  vê o código, de propósito). Recomendo: sim. **Aprovada pela autorização de 24/12, noite.**
- **H27 (P2). Sem sinal**: guardar no aparelho Cheguei, Entregue (com o código) e Não entregue; Aceitar e Saí não (são na
  loja, com sinal). Se o código guardado estiver errado, o motoboy só descobre ao reconectar: liga para o caixa (H26).
  Recomendo: sim. **Aprovada pela autorização de 24/12, noite.**
- **H28 (P2). A trava**: 3 erros seguidos; "mais 3 tentativas" sem limite de vezes, cada uma com o motivo e o nome de quem
  liberou (o aviso de cada trava chega ao supervisor). Recomendo: sim. **Aprovada pela autorização de 24/12, noite.**
- **H29 (P2). O código é por entrega**: a 2ª tentativa (o pedido voltou e saiu de novo) ganha código novo. Recomendo: sim.
  **Aprovada pela autorização de 24/12, noite.**
- **H22. Aparelho do motoboy**: o celular Android da empresa, com login próprio (como pede o RC-12); se for o celular dele,
  é a pendência 39 (a decidir). **Aprovada pela autorização de 24/12, noite.**
- **H30 (P3). Quem cadastra a regra**: só os sócios (investidor e gerente) e o programador, ação nova
  `motoboys.regra_pagamento`, nas Configurações (seção Motoboys); por unidade. Recomendo: sim (é dinheiro da empresa, como o
  valor do aviso da conta do funcionário). **Aprovada pela autorização de 24/12, noite.**
- **H31 (P3). Os formatos possíveis** (só cadastro; o valor é dos sócios, H19): valor fixo por entrega, valor por bairro e diária, cada
  um com os seus campos; a "não entregue conta?" é escolha dos sócios, sem resposta marcada. Recomendo: estes três (os mais
  comuns); outro formato entra depois, se o responsável pedir. **Aprovada pela autorização de 24/12, noite.**
- **H32 (P3). Quem presta contas**: quem tem "Organizar motoboys" (caixa, sócios, administrador, gerente e programador).
  Recomendo: sim (é quem recebe o motoboy na volta). **Aprovada pela autorização de 24/12, noite.**
- **H33 (P3). O que entra na prestação**: entregue, não entregue e o pedido cancelado com o motoboy já na rua. Tirado pelo
  caixa antes do Saí e cancelado antes do Saí não entram (ele não saiu). Recomendo: sim. **Aprovada pela autorização de 24/12, noite.**
- **H34 (P3). A diferença**: o valor combinado diferente da regra (a mais ou a menos), só com justificativa de 10 a 300
  letras; o devido nunca fica negativo; com o valor a definir não há diferença. Recomendo: sim. **Aprovada pela autorização de 24/12, noite.**
- **H35 (P3). O lançamento**: a prestação com valor é a conta a pagar ao motoboy, vista em "A pagar aos motoboys" por quem
  tem o financeiro; o caixa não paga da gaveta (pagar da gaveta seria uma sangria e mexeria no fechamento cego). Recomendo:
  sim; pagar e dar baixa pelo sistema fica para a etapa de contas a pagar. **Aprovada pela autorização de 24/12, noite.**
- **H36 (P3). Diária**: uma por motoboy por dia da loja (fuso da unidade), na primeira prestação que tem uma saída daquele
  dia. Recomendo: sim. **Aprovada pela autorização de 24/12, noite.**
- **H37 (P3). Regra mudou no meio da conferência**: o fechamento recusa e pede para conferir de novo (a versão gravada é a que
  o caixa viu). Recomendo: sim. **Aprovada pela autorização de 24/12, noite.**
- **H38 (P3). A prestação "a definir" não é recalculada** quando a regra for cadastrada (o passado não muda). Recomendo: sim;
  o acerto, se o responsável quiser, entra como movimento novo. **Aprovada pela autorização de 24/12, noite.**
- **H39 (P3). Fim do turno olha 30 dias**: as saídas dos últimos 30 dias (a saída pelo número abre inteira). Recomendo: sim
  (folgado; o caixa vê quem ficou para trás). **Aprovada pela autorização de 24/12, noite.**
- **H40 (P3, revisão do PR 409, M1 e B5). O caixa não vê valores**: confere e fecha só as entregas (quantas, quais,
  entregues e não entregues); o valor devido e a diferença em dinheiro ficam com quem tem o financeiro e os sócios. Substitui a
  diferença no caixa da H34. Recomendo: sim (RC-12). **Aprovada pela autorização de 24/12, noite.**
- **H41 (P3). A diferença é um ajuste do financeiro** (`financeiro.gerenciar`): a mais ou a menos, até R$ 10.000,00 por ajuste,
  com justificativa de ao menos 10 letras de verdade, nunca pelo próprio motoboy, só de inserção; o devido nunca abaixo de zero.
  **Aprovada pela autorização de 24/12, noite.**
- **H42 (P3, M3). A versão da regra de cada entrega** é a que valia no fim dela (hora do servidor), gravada por entrega.
  Substitui a H37 (o caixa não escolhe nem vê a versão). **Aprovada pela autorização de 24/12, noite.**
- **H43 (P3, M3). A diária** usa a versão da primeira entrega do dia (o dia do Saí, no fuso da unidade) em versão diária,
  entre todas as entregas do motoboy naquele dia (2ª rodada, Q8).
  Ajusta a H36. **Aprovada pela autorização de 24/12, noite.**
- **H44 (P3, M4). Nada some com o tempo**: a prestação vê as entregas sem prestação de qualquer data; as de mais de 30 dias
  aparecem em destaque. Substitui a H39. **Aprovada pela autorização de 24/12, noite.**
- **H45 (P3, M5). Bairro sem valor**: recusa o fechamento com o nome do bairro e avisa os sócios (dono, sócio gerente e
  programador); quando o sócio cadastra o valor do bairro, a entrega que esperava usa a primeira versão por bairro salva depois
  do fim dela que traz esse bairro (nunca outro formato). Recomendo: sim (senão a entrega ficaria presa para sempre). **Aprovada pela autorização de 24/12, noite.**
- **H46 (P3, M2). Totais do financeiro** somados no banco, sem limite; a lista com até 200 prestações e o aviso de corte.
  **Aprovada pela autorização de 24/12, noite.**
- **H47 (P3, B7). Trava da regra no fechamento**: a prestação pega a trava da regra da unidade (compartilhada), depois das
  entregas e antes da do motoboy; salvar a regra pega a mesma trava (exclusiva). **Aprovada pela autorização de 24/12, noite.**
- **H48 (P3). Leitura da H19**: "deixar para os sócios gerentes decidirem manualmente" = os sócios cadastram a regra na gestão e
  o sistema calcula sozinho o valor de cada entrega pela regra marcada. **Confirmada pelo responsável em 24/12/2026 ("É a
  primeira opção")**: os sócios cadastram a regra uma vez e o sistema calcula sozinho; mudar a regra só vale dali em diante; o
  caixa não vê valores.
- **H60 (P5). A chave geral**: "Pagar na entrega" desligado por padrão, numa ação nova (`delivery.pagar_na_entrega`) só dos
  sócios e do programador, conferida também no banco. Recomendo: sim (é dinheiro que sai sem pagamento online). **Aprovada pela
  autorização de 24/12, noite.**
- **H61 (P5). As formas**: dinheiro (com troco), cartão na maquininha e Pix na maquininha, todas com a mesma chave; sem
  integração com a maquininha. Recomendo: sim (resposta do responsável à H21). **Aprovada pela autorização de 24/12, noite.**
- **H62 (P5). Contra pedido falso**: só com conta (e-mail confirmado), com pedidos concluídos antes (padrão 1), até um valor
  máximo (padrão R$ 150,00), um em aberto por conta e por telefone; não no convênio com fatura nem com troca por prêmio.
  Recomendo: sim (RC-07 O23: "pagar na entrega só para quem já pediu"); os sócios ajustam o máximo e os pedidos antes. **Aprovada
  pela autorização de 24/12, noite.**
- **H63 (P5). O troco**: "troco para quanto" opcional, maior que o total, com no máximo R$ 200,00 de troco por pedido.
  Recomendo: sim (o motoboy não sai com muito dinheiro). **Aprovada pela autorização de 24/12, noite.**
- **H64 (P5). O pedido vai para a cozinha no "Pagar"**, sem esperar pagamento, com a baixa (RC-01), como o convênio pago pela
  empresa. Recomendo: sim (é o que "pagar na entrega" quer dizer; a trava são as regras da H62). **Aprovada pela autorização de
  24/12, noite.**
- **H65 (P5). O motoboy registra o que recebeu** no Entregue (a forma e, no dinheiro, quanto o cliente deu), e isso não é Pago.
  Recomendo: sim. **Aprovada pela autorização de 24/12, noite.**
- **H66 (P5). O Pago é do caixa**, por pedido, com o caixa aberto, pelo valor do pedido, na tela Motoboys; o dinheiro entra na
  gaveta dele; no cartão, débito ou crédito com a bandeira e o comprovante; o caixa pode corrigir a forma pelo que tem na mão.
  Recomendo: sim (RC-14: "o caixa confere, recebe o dinheiro e marca Pago"). **Aprovada pela autorização de 24/12, noite.**
- **H67 (P5). A prestação não fecha** com dinheiro de cliente sem Pago nem falta. Recomendo: sim. **Aprovada pela autorização de
  24/12, noite.**
- **H68 (P5). A falta**: com justificativa de 10 letras, alerta para a gerência, os sócios, o administrador e o financeiro; não
  marca Pago; o pedido espera. Recomendo: sim (RC-14: "diferença exige justificativa e fica registrada"). **Aprovada pela
  autorização de 24/12, noite.**
- **H69 (P5). Quem entregou não confere o próprio dinheiro** (dois cargos). Recomendo: sim. **Aprovada pela autorização de
  24/12, noite.**
- **H70 (P5). Cancelamento**: antes do Saí, sim; com o motoboy na rua, não; depois de entregue, não (M1). Recomendo: sim.
  **Aprovada pela autorização de 24/12, noite.**
- **H71 (P5). Pontos do Clube**: não entram no pagar na entrega nesta parte (a loja avisa); o crédito no Pago do caixa num PR
  próprio. Recomendo: sim (o Clube está em obra nas partes 5b e 6). **Aprovada pela autorização de 24/12, noite.** **O crédito
  no Pago do caixa foi feito em 29/12/2026 (migração 0190, seção 2j).**
- **H73 (P5, revisão do PR 414, M1). Forma diferente**: só com justificativa de 10 letras e alerta à gerência e ao financeiro;
  o Pix da maquininha com o comprovante. **Aprovada pela autorização de 24/12.**
- **H74 (P5, M2). Conta suspensa**: Não entregue ou cancelado suspende a conta e o telefone até um sócio liberar, com motivo.
  **Aprovada pela autorização de 24/12.**
- **H75 (P5, BAIXO 1). 0 pontos** no pedido para pagar na entrega. **Aprovada pela autorização de 24/12.** **Substituída em
  29/12/2026 pela migração 0190 (seção 2j):** com o ganho no Pago do caixa (H71), o pedido grava os pontos exatos do "Pagar".
- **H76 (P5, BAIXO 2). A trava da prestação no banco.** **Aprovada pela autorização de 24/12.**
- **H77 (P5, BAIXO 3). Comprovante sem cara de cartão.** **Aprovada pela autorização de 24/12.**
- **H78 (P5, 2ª rodada da revisão do PR 414). Só a culpa do cliente suspende**: o Não entregue por motivo do cliente sem entrega
  depois, ou o cancelamento a pedido do cliente (a gerência diz no cancelamento). **Aprovada pela autorização de 24/12.**
- **H79 (P5, 3ª rodada da revisão do PR 414). O "outro motivo" os sócios decidem**: avisa a gerência e espera a decisão do
  sócio (suspender ou não, com o motivo); não suspende sozinho. Recomendo: sim. **Aprovada pela autorização de 24/12.**
- **H80 (P5, 3ª rodada da revisão do PR 414). Quem pediu o cancelamento, conferido no banco**: só de pedido para pagar na
  entrega, por quem cancela pedido online, junto do cancelamento na mesma transação. Recomendo: sim. **Aprovada pela
  autorização de 24/12.**
- **H72 (P5). Fiscal**: nenhuma regra nova; a nota é pedida no Pago do caixa, como na E20; as dúvidas vão ao contador
  (pendências da parte 5). Recomendo: sim. **Aprovada pela autorização de 24/12, noite.**

- **H50 (P4). A ordem sugerida**: o bairro de menor tempo primeiro, os do mesmo bairro juntos, os sem tempo no fim; o caixa
  decide com "Usar a ordem sugerida" (a H7 continua). Alternativa: reordenar sozinho ao montar. Recomendo sugerir: o caixa
  conhece a rua. **Aprovada pela autorização de 24/12.**
- **H51 (P4). O tempo do bairro**: o real (mediana do Saí ao Entregue da primeira parada terminada de cada saída, 60 dias,
  pelo menos 5 entregas, até 180 min) vale no lugar do cadastrado; sem os dois, "sem tempo" (zero no cadastro é sem tempo).
  A mediana, e não a média simples: um Entregue esquecido por uma hora não puxa a conta. Recomendo: sim. **Aprovada pela
  autorização de 24/12.**
- **H52 (P4). A conta das paradas**: mesmo bairro +5 min; outro bairro, o tempo dele (sem mapa, a conta de quem sai da loja:
  promete um pouco a mais, nunca a menos); Cheguei, 3 min na porta; atrasado, as seguintes contam de agora; a volta, o tempo
  do último bairro. Sem tempo: sem previsão (a página do cliente não promete hora). Recomendo: sim; os 5 e os 3 minutos são
  ajustáveis no código. **Aprovada pela autorização de 24/12.**
- **H53 (P4). Problema na entrega**: os 6 motivos (com "Outro" e texto), aviso urgente ao caixa e ao supervisor no turno, o
  mesmo problema da mesma entrega não avisa de novo por 3 min; da saída recebida até o fim da entrega. Foto: não (LGPD, como
  a H10). Recomendo: sim. **Aprovada pela autorização de 24/12.**
- **H54 (P4). Aviso no celular do motoboy**: o mesmo par de chaves da loja (sem chave nova no cofre), só com o toque, ligado
  à sessão, um aparelho uma inscrição, só a saída nova, sem nome nem endereço do cliente, 15 min de validade. Se o celular for
  do motoboy (pendência 39 do RC-12), vale igual: o aviso sai com a sessão. Recomendo: sim. **Aprovada pela autorização de
  24/12.**
- **H55 (P4). Meu dia**: o dia da loja, entregues, não entregues, saídas, problemas e o tempo médio do Saí ao Entregue, pela
  hora do servidor; sem valores (os valores são da prestação de contas, P3, e de pagar na entrega, P5). Recomendo: sim.
  **Aprovada pela autorização de 24/12.**
- **H56 (P4). A volta estimada no caixa**: pela última saída do motoboy (até 6 h), na rua ou "Voltando" até a hora prevista.
  Recomendo: sim. **Aprovada pela autorização de 24/12.**
- **H57 (P4). Motoboys do iFood**: quem organiza os motoboys registra o código do pedido no iFood (2 a 30 letras e números,
  com # e -), quem retirou (o nome que ele disse) e a hora; anula com motivo; sem integração (o RC-14 pede só o registro).
  Recomendo: sim. **Aprovada pela autorização de 24/12.**
- **H58 (P4). "Saiu de novo para entrega"** na 2ª saída, um aviso por saída; a inscrição do pedido de entrega termina só no
  Entregue (ou no fim do pedido). Recomendo: sim. **Aprovada pela autorização de 24/12.**
- **H59 (P4). Treino**: o roteiro do motoboy com 5 tarefas e 2 tarefas novas do caixa; o treino nasce com 2 pedidos de
  entrega para sair. Recomendo: sim. **Aprovada pela autorização de 24/12.**

## Alternativas descartadas
- **O motoboy marcar Pago na porta** (P5): quebra a regra "só o caixa marca Pago"; o dinheiro só é da casa quando chega à gaveta.
- **Pagar na entrega para qualquer um** (P5): sem conta nem histórico, um pedido falso vai para a cozinha e gasta estoque (H62).
- **O caixa marcar Entregue no lugar do motoboy**: o Entregue é de quem entrega (matriz); o caixa organiza.
- **Fechar o pedido de entrega no toque do atendente, como antes**: o cliente veria "Entregue" com o pedido na rua.
- **Uma tabela só com a situação da entrega mudando (UPDATE)**: perderia o histórico (RC-17); os eventos só de inserção
  guardam quem e quando de cada passo.
- **Contratar um serviço de mapa já**: não há decisão nem contrato; o tempo por bairro resolve a P1.
- **Mostrar o telefone do cliente o tempo todo**: o RC-14 pede só durante a entrega.

## Consequências
- O "Saiu para entrega" do cliente passa a ser verdade (a hora do Saí do motoboy), e o "Entregue" chega com a E29.
- Muda o significado do "Entregue" do atendente no pedido de entrega ("Levei ao caixa"); a tela do atendente diz isso.
- Até a P2, o Entregue do motoboy não tinha prova (sem código): por isso a trava da publicação, cumprida com a P2.
- Com a P2, uma chave nova no cofre (`ERP_CHAVE_ENTREGA`), gerada sozinha na homologação e no treino; a produção (E23)
  precisa dela também (sem ela, as entregas saem sem código e só o caixa libera).
- Pedido de entrega que ninguém atribuir fica aberto (aparece na fila do caixa); não fecha sozinho.

## Critério de aceite e evidência (parte 1)
- Testes contra o PostgreSQL: a ordem dos estados (não sai sem aceitar, não entrega sem sair, nada depois do fim, não
  tira depois do Saí), o gatilho do banco recusando a ordem errada mesmo sem o código, o pedido de entrega fechando só no
  Entregue do motoboy, o Não entregue voltando para a fila com o motivo, a tentativa 2.
- Permissões pela API: cada rota nova no teste da matriz (cargo sem a ação recebe 403 e fica na auditoria); motoboy não
  vê nem mexe na saída de outro motoboy.
- Concorrência: dois caixas atribuindo o mesmo pedido ao mesmo tempo, um só leva.
- Idempotência: Entregue duas vezes (e Saí, Aceitar) não cria evento novo nem fecha duas vezes.
- Página do cliente: "Pronto" depois do "Levei ao caixa", "Saiu para entrega" no Saí, "Entregue" no Entregue.
- Testes de tela (Chromium, `channel: "chromium"`): o caixa monta a saída e o motoboy aceita, sai e entrega, no celular.
- Sabotagens: tirar cada regra e ver o teste correspondente falhar.

## Critério de aceite e evidência (parte 2)
- Testes contra o PostgreSQL (`entregas-codigo.teste.ts`, com a gestão no papel `erp_app` e a loja no `erp_loja`): o código
  nasce no Saí e só a página o mostra; o certo entrega e fecha; o errado não entrega e conta; 3 erros travam, avisam o caixa
  e o supervisor uma vez e nem o certo passa; o caixa libera (mais 3 tentativas ou sem o código) com motivo, uma vez; o
  mesmo toque reenviado conta uma vez; toques guardados chegam na ordem com a hora do aparelho; dois Entregue ao mesmo
  tempo gravam um; o banco recusa a tentativa direta e o Entregue sem código; cada papel lê só o necessário; nenhum cargo
  indevido libera; sem a chave, a entrega sai sem código e só o caixa libera.
- Migração 0104 com ida, volta e ida (`migracao-0104.teste.ts`); a rota nova no teste da matriz pela API.
- Testes de tela (`entregas.spec.ts`): código errado e certo no celular; sem sinal, o Entregue guardado e enviado uma vez ao
  reconectar; 3 erros, o caixa libera sem o código com ajuda nos campos.
- Sabotagens: tirar cada regra (a trava, a chave do toque, o gatilho do Entregue, a permissão, a conferência do código) e
  ver o teste correspondente falhar.

## Critério de aceite e evidência (parte 4)
- Testes contra o PostgreSQL (`entregas-p4.teste.ts`, a loja no papel `erp_loja`): a saída nova avisa o motoboy uma vez; o
  Web Push com o servidor de push falso (cifrado, assinado, uma vez com duas voltas juntas, sai com a sessão, outro motoboy no
  mesmo aparelho, cargo trocado não recebe, 410 encerra, erro passageiro tenta de novo); o problema avisa o caixa e o
  supervisor uma vez (o mesmo toque, o mesmo problema seguido, outro motoboy, depois do fim, o gatilho do banco); problema e
  Não entregue ao mesmo tempo sem impasse (10 rodadas); o Meu dia pela hora do servidor, nunca `tocado_em`; a previsão da
  parada do cliente (2ª parada soma a 1ª; bairro sem tempo sem previsão; terminou a 1ª, a 2ª conta do fim); a volta no caixa;
  o tempo real com 5 entregas no lugar do cadastrado; a retirada do iFood; a linha do tempo. A conta pura das paradas em
  `entregas-rota.teste.ts`; o "saiu de novo para entrega" em `loja-avisos.teste.ts`.
- Migração 0109 com ida, volta e ida (`migracao-0109.teste.ts`); as rotas novas no teste da matriz pela API; os papéis no
  ensaio da homologação.
- Testes de tela (`entregas-p4.spec.ts`, Chromium inteiro): a ordem sugerida e "Usar a ordem sugerida"; a previsão de cada
  parada no celular do motoboy e na página do cliente; o Problema na entrega com toque duplo gravando um só; o Meu dia; a
  volta no caixa; a retirada do iFood e a anulação; o aviso no celular ligado, a saída nova na bandeja e "Parar os avisos".
- Sabotagens: tirar cada regra e ver o teste correspondente falhar (relato no PR).

## Critério de aceite e evidência (parte 5)
- Testes contra o PostgreSQL (`entregas-na-entrega.teste.ts`, com a loja no papel `erp_loja`): a chave desligada recusa na loja,
  no servidor e no banco, e só um sócio liga; as regras contra pedido falso (conta, troco, máximo, histórico, um em aberto por
  conta e por telefone) no servidor e no banco; o pedido vai para a cozinha com uma baixa e nenhum Pago; o motoboy registra o
  que recebeu (centavos, troco), conferido antes do código, sem Pago; o reenvio não grava outro; o caixa recebe e marca Pago
  (dinheiro na gaveta pelo valor; cartão com bandeira e comprovante), o pedido fecha; a loja, o motoboy e o caixa sem o caixa
  aberto não marcam Pago; a pessoa com os cargos Motoboy e Caixa não confere o próprio (domínio e banco); a falta avisa e não
  apaga; a prestação não fecha sem receber; cancelado na rua e depois de entregue recusado, antes do Saí cancela; concorrência
  (dois caixas, Pago × Entregue repetido × prestação, dois "Pagar" da mesma conta, a chave desligando) sem 40P01.
- Migração 0110 com ida, volta recusada com dados, volta (a trava da 0068 e a função da 0095 de volta) e ida
  (`migracao-0110.teste.ts`); as rotas novas no teste da matriz pela API; os papéis no ensaio da homologação.
- Sabotagens: tirar cada regra (o gatilho do Pago, o do recebimento, o da chave dos sócios, a conferência de quem entregou, a
  trava da prestação, a chave desligada) e ver o teste correspondente falhar.
