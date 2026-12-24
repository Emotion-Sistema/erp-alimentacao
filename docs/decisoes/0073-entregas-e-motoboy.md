# 0073: entregas e aplicativo do motoboy (E29)

- Data: 24/12/2026
- Status: **aceita** (parcial). Parte 3 (prestação de contas, migração 0105) construída na noite de 24/12/2026 com H23 a H32. O responsável autorizou começar a E29 em 24/12/2026 e, na noite de 24/12, autorizou seguir as
  recomendações ("Faça o que for melhor e o que recomenda"). Por isso as hipóteses com recomendação estão **aprovadas pela
  autorização de 24/12, noite**. **Respostas do responsável (24/12/2026)** às que ficaram abertas: H19 (quanto o motoboy
  recebe: os sócios decidem na gestão; o valor devido é calculado sozinho pela regra que eles marcarem), H21 (pagar na
  entrega: **sim**, com dinheiro, maquininha e Pix na maquininha; é a parte 5, PR próprio) e H15 (mapa em tempo real: em
  decisão, fora do escopo agora). A parte 1 foi construída com as recomendações; tudo nela é reversível.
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
tem prova). Fica escrito na skill `publicar`.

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
- **Entregue do atendente** (`entregarRetirada` em `retiradas.ts`): o mesmo desenho do M1 (o Entregue numa transação e o
  fechamento em outra). Não mexido aqui; corrigir num PR próprio, com o mesmo teste de corrida.
- **P4 (B4):** quando o pedido sai pela 2ª vez (depois de um Não entregue), mandar de novo o aviso "saiu para entrega" no
  celular do cliente (hoje o aviso de cada etapa sai uma vez só por inscrição).
- **Limite de 50 tentativas por pedido** (`entrega.tentativa`): folgado para a operação real; se um dia faltar, sobe por
  migração.

### 2b. A parte 3 como foi construída (prestação de contas, migração 0105; 24/12/2026, noite)
Regra crítica de **dinheiro**: tudo em centavos inteiros, só de inserção (ajuste é prestação nova, nunca UPDATE), com quem e
quando (RC-17). Construída com as recomendações das hipóteses H23 a H32 (abaixo), **aprovadas pela autorização de 24/12,
noite**. **H19 respondida pelo responsável (24/12/2026): "deixar para os sócios gerentes decidirem manualmente"**: o sistema
só oferece o cadastro (começa vazio, "a definir"), os sócios marcam o formato e os valores na gestão, e o valor devido de cada
prestação é calculado sozinho pela regra marcada. Nenhum valor nem fórmula foi inventado.
1. **A regra de quanto o motoboy recebe** (Configurações, seção **Motoboys**, "Pagamento dos motoboys"; ação nova
   `motoboys.regra_pagamento`, só os sócios e o programador). **Nasce "A definir"** (nenhuma versão no banco). Formatos, só
   como opção de cadastro: **valor fixo por entrega**, **valor por bairro** (todo bairro ativo da área de entrega precisa de
   valor) e **diária** (uma por motoboy por dia da loja). Nos dois primeiros os sócios escolhem também se a tentativa **não
   entregue** conta (a escolha não vem marcada). Cada salvar é uma **versão nova que vale desde agora** (tabela
   `entrega_regra_versao`, só de inserção, por unidade; salvar igual à vigente não cria versão); a tela mostra o histórico.
2. **A prestação** (tela Motoboys do caixa, bloco "Prestação de contas"; ação de sempre, `motoboys.organizar`): quem voltou
   com entregas terminadas aparece com os botões **por saída** (a saída inteira terminou) e **Fim do turno** (tudo o que ele
   terminou e ainda não prestou, das saídas dos últimos 30 dias). A prévia mostra cada entrega (entregue, não entregue, ou
   **cancelado com ele na rua**), o valor dela pela regra vigente, as diárias e o total; "a definir" mostra as entregas e o
   valor "A definir". O **dinheiro com o motoboy** aparece como R$ 0,00 (pagar na entrega está desligado; é o lugar da P5).
3. **A conferência e o fechamento**: o caixa pode registrar uma **diferença** (a mais ou a menos) só com **justificativa** (10
   a 300 letras), conferida no servidor e no banco (restrição `entrega_prestacao_justificativa`); o devido nunca fica abaixo
   de zero; sem valor (a definir) não há diferença. "Fechar a prestação" grava a **versão da regra**, o valor de cada entrega
   (`entrega_prestacao_item`), as diárias (`entrega_prestacao_diaria`), o total pela regra, a diferença, o devido, quem e
   quando. O banco confere no fim da transação que **o total é a soma das entregas e das diárias**, que o valor de cada
   entrega é o da regra gravada (a mesma conta do domínio, função `entrega_valor_pela_regra`) e que, por saída, nenhuma
   entrega da saída ficou na rua ou de fora.
4. **Idempotência e concorrência**: o toque leva uma chave (a mesma enquanto a gaveta está aberta): repetir, ou dois toques
   ao mesmo tempo, devolve a mesma prestação. **Uma entrega entra numa prestação só** (chave primária). Dois caixas com as
   mesmas entregas: o primeiro fecha; o segundo ouve "Estas entregas já foram prestadas por Fulano às HH:MM". Uma entrega que
   terminou depois da prévia, ou a regra que mudou no meio, pedem para conferir de novo (nada é gravado). **Ordem de travas**:
   a regra única do projeto, pedido, saída, entrega (cada grupo pelo id), e a trava da prestação do motoboy depois; o
   gatilho do item trava o pedido e depois a entrega. Testado com várias rodadas de corrida (dois caixas; prestação ×
   Entregue repetido na mesma entrega; prestação × Entregue de outra entrega; prestação × regra nova), sem nenhum 40P01.
5. **O financeiro** (H28): a prestação fechada com valor é o que a casa deve ao motoboy. Quem tem `financeiro.ver` (sócios,
   administrador, financeiro, programador) vê em **"A pagar aos motoboys"** (`/financeiro/motoboys`, só leitura): o total
   por motoboy e cada prestação com a regra, a diferença e a justificativa. As "a definir" aparecem à parte, fora do total.
   O caixa **não paga da gaveta** e não vê o financeiro; o gerente (não sócio) presta contas, mas não vê "A pagar".
6. **Não marca Pago** de pedido nenhum nem mexe no estoque (RC-01): os pedidos de entrega já vêm pagos online.
6a. **Ninguém confere a própria prestação** (pedido da coordenação, 24/12, noite): a mesma pessoa pode ter os cargos Motoboy
   e Caixa; com o cargo Caixa ela não vê, não confere nem fecha a prestação das próprias entregas (outra pessoa do caixa
   fecha). Recusado no domínio e no banco (restrição `entrega_prestacao_nao_a_propria`), com teste de uma pessoa de dois
   cargos.
6b. **Horas só do servidor**: a prestação usa a hora gravada pelo servidor em cada passo (`em` de `entrega_evento`) e a do
   fechamento (`fechada_em`, do banco), nunca a hora vinda do aparelho do motoboy (a parte 2 guarda a hora do toque sem
   sinal à parte; a prestação não a lê).
7. **Papéis do banco**: a gestão lê e grava (só inserção); o worker e a loja não têm nada nas cinco tabelas
   (`papeis-regras.ts` e o ensaio da homologação).

### Pendências da parte 3
- **Cadastrar a regra** (H19 respondida: os sócios decidem): enquanto os sócios não marcarem a regra em Configurações ›
  Motoboys, toda prestação fica "a definir".
- **Bairros, taxa e tempo** (resposta do responsável de 24/12/2026: definidos manualmente pelos sócios): a P3 **reaproveita** o
  cadastro de bairros da loja online (E26, `loja_online_bairro`, Configurações › Loja online), sem duplicar; "valor por
  bairro" usa esses bairros. Hoje esse cadastro é de quem tem `delivery.configurar` (sócios, administrador e gerente, H14).
  Se a resposta quer dizer **só os sócios**, é mudança de permissão (matriz, decisão 0011): PR próprio, a confirmar.
- **Pagar o motoboy dentro do sistema** (contas a pagar, baixa do que foi pago): não existe no financeiro (E21); hoje "A pagar
  aos motoboys" é só para conferir. Etapa própria do financeiro, quando o responsável quiser.
- **Prestação fechada "a definir"** continua "a definir" mesmo depois que a regra for cadastrada (o passado não é
  recalculado). Se o responsável quiser acertar essas pelo sistema, entra um "acerto" como movimento novo (PR próprio).
- **P5 (pagar na entrega, H21 respondida: sim):** dinheiro, maquininha e Pix na maquininha; o dinheiro com o motoboy, o troco
  e o Pago na prestação. PR próprio, depois da P3; o lugar está pronto (a prévia já mostra "Dinheiro com o motoboy").
- **Prazo de 30 dias** no Fim do turno: a saída pedida pelo número abre inteira, de qualquer data.

### 3. Tempo de rota (ideia nº 23): o que existe, a opção grátis e as futuras
- **Opção grátis, já existe:** o **tempo fixo por bairro**, cadastrado na tela Loja online (cada bairro tem taxa e tempo
  de entrega). A previsão do cliente depois do Saí é a hora do Saí + o tempo do bairro. **Nada foi contratado nem
  cadastrado nesta sessão.** Hoje quem cadastra é quem tem `delivery.configurar` (sócios, administrador e gerente); se o
  responsável quiser só os sócios, é mudança de permissão (H14).
- **Parte 4 (grátis, sem mapa):** ordem sugerida na saída pelo tempo do bairro (o mais perto primeiro) e a previsão de
  cada parada somando as anteriores; ajuste pelo histórico (a média real de cada bairro, das entregas feitas).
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
- **H22. Aparelho do motoboy**: o celular Android da empresa, com login próprio (como pede o RC-12); se for o celular dele,
  é a pendência 39 (a decidir). **Aprovada pela autorização de 24/12, noite.**
- **H23 (P3). Quem cadastra a regra**: só os sócios (investidor e gerente) e o programador, ação nova
  `motoboys.regra_pagamento`, nas Configurações (seção Motoboys); por unidade. Recomendo: sim (é dinheiro da empresa, como o
  valor do aviso da conta do funcionário). **Aprovada pela autorização de 24/12, noite.**
- **H24 (P3). Os formatos possíveis** (só cadastro; o valor é dos sócios, H19): valor fixo por entrega, valor por bairro e diária, cada
  um com os seus campos; a "não entregue conta?" é escolha dos sócios, sem resposta marcada. Recomendo: estes três (os mais
  comuns); outro formato entra depois, se o responsável pedir. **Aprovada pela autorização de 24/12, noite.**
- **H25 (P3). Quem presta contas**: quem tem "Organizar motoboys" (caixa, sócios, administrador, gerente e programador).
  Recomendo: sim (é quem recebe o motoboy na volta). **Aprovada pela autorização de 24/12, noite.**
- **H26 (P3). O que entra na prestação**: entregue, não entregue e o pedido cancelado com o motoboy já na rua. Tirado pelo
  caixa antes do Saí e cancelado antes do Saí não entram (ele não saiu). Recomendo: sim. **Aprovada pela autorização de 24/12, noite.**
- **H27 (P3). A diferença**: o valor combinado diferente da regra (a mais ou a menos), só com justificativa de 10 a 300
  letras; o devido nunca fica negativo; com o valor a definir não há diferença. Recomendo: sim. **Aprovada pela autorização de 24/12, noite.**
- **H28 (P3). O lançamento**: a prestação com valor é a conta a pagar ao motoboy, vista em "A pagar aos motoboys" por quem
  tem o financeiro; o caixa não paga da gaveta (pagar da gaveta seria uma sangria e mexeria no fechamento cego). Recomendo:
  sim; pagar e dar baixa pelo sistema fica para a etapa de contas a pagar. **Aprovada pela autorização de 24/12, noite.**
- **H29 (P3). Diária**: uma por motoboy por dia da loja (fuso da unidade), na primeira prestação que tem uma saída daquele
  dia. Recomendo: sim. **Aprovada pela autorização de 24/12, noite.**
- **H30 (P3). Regra mudou no meio da conferência**: o fechamento recusa e pede para conferir de novo (a versão gravada é a que
  o caixa viu). Recomendo: sim. **Aprovada pela autorização de 24/12, noite.**
- **H31 (P3). A prestação "a definir" não é recalculada** quando a regra for cadastrada (o passado não muda). Recomendo: sim;
  o acerto, se o responsável quiser, entra como movimento novo. **Aprovada pela autorização de 24/12, noite.**
- **H32 (P3). Fim do turno olha 30 dias**: as saídas dos últimos 30 dias (a saída pelo número abre inteira). Recomendo: sim
  (folgado; o caixa vê quem ficou para trás). **Aprovada pela autorização de 24/12, noite.**

## Alternativas descartadas
- **O caixa marcar Entregue no lugar do motoboy**: o Entregue é de quem entrega (matriz); o caixa organiza.
- **Fechar o pedido de entrega no toque do atendente, como antes**: o cliente veria "Entregue" com o pedido na rua.
- **Uma tabela só com a situação da entrega mudando (UPDATE)**: perderia o histórico (RC-17); os eventos só de inserção
  guardam quem e quando de cada passo.
- **Contratar um serviço de mapa já**: não há decisão nem contrato; o tempo por bairro resolve a P1.
- **Mostrar o telefone do cliente o tempo todo**: o RC-14 pede só durante a entrega.

## Consequências
- O "Saiu para entrega" do cliente passa a ser verdade (a hora do Saí do motoboy), e o "Entregue" chega com a E29.
- Muda o significado do "Entregue" do atendente no pedido de entrega ("Levei ao caixa"); a tela do atendente diz isso.
- Até a P2, o Entregue do motoboy não tem prova (sem código): por isso a trava da publicação.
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
