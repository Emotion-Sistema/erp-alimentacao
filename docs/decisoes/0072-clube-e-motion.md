# 0072: Clube E-MOTION (S12, RC-21): membro, desconto do app, pontos e o resto, em partes

- Data: 19/12/2026
- Status: proposta. Autorizada pelo responsável em 19/12/2026 ("Posso começar o S12 Clube? SIM!"). **Partes 1 a 4 na
  `main` (migrações 0090, 0091, 0094 e 0095, PRs 365, 371, 381, 385 e 393). Respostas do responsável em 22/12/2026 (H36 a
  H43 "todas OK") e em 23/12/2026 (H44 a H59 DECIDIDAS; seção "Respostas do responsável à parte 4"); os ajustes delas na
  `main` (migração 0097, PR 396). Decisões finais de 24/12/2026 (troca só na loja, cortesia pedida, reconferência; H60 a
  H70 e H72 aprovadas, H71 mudada): seção "Decisões finais do responsável (24/12/2026)", branch
  `feat/s12-clube-troca-na-loja`, migração 0098, PR 398; H73 a H78 respondidas em 24/12/2026; H79 aceita pelo responsável em 24/12, com o aval do jurídico. H32 a H34
  APROVADAS pela autorização de 24/12/2026, noite ("Faça o que for melhor e o que recomenda"). **Parte 7 (a aba dos sócios,
  "Clube: membros") na `main` (migração 0100, PR 401); H28 respondida em 22/12; H29, H30 e H31 aprovadas pela autorização de
  24/12, noite; H80 a H89 e H110 aplicadas como recomendado (seção "Parte 7 em detalhe"). Parte 5a (alergias no pedido e na
  cozinha, cópia dos dados; migração 0102, branch `feat/s12-clube-p5a-alergias`, PR 404) com as hipóteses H90 a H97,
  seguidas como recomendado. Parte 5b (o Clube na mesa e no balcão; migração 0106, branch
  `feat/s12-clube-p5b-mesa`) com as hipóteses H98 a H109, também seguidas como recomendado. Parte 6a (o presente de desconto
  em produto) construída em 24/12/2026, noite, migração 0107; H120 a H128 aprovadas pela autorização de 24/12, noite (seção
  "Parte 6a em detalhe"). Parte 6b (as campanhas por notificação) construída em seguida, migração 0108; H129 a H139
  aprovadas pela autorização de 24/12, noite (seção "Parte 6b em detalhe"); nenhuma campanha é enviada sem a chave geral, que
  nasce desligada, e o toque de um sócio. Ajuste 5c (H109 aprovada pelo responsável em 24/12/2026 com o teto de 2 comandas
  com pontos por dia e o registro para os sócios; migração 0111, branch `feat/s12-clube-p5c-limite-registro`; hipóteses H150
  a H156, a regra da 3ª comanda confirmada pelo responsável em 24/12). Decisão do responsável de 25/12/2026 sobre o pedido
  com o atendente ("Plano da mesa ok"): o código do Clube na comanda serve só para o alerta de alergia e a cortesia; pontos,
  troca e desconto só nos pedidos pelo app (inclusive pelo QR Code da mesa); substitui a parte da H99/H100 sobre pontos e
  troca pelo atendente; hipóteses H160 a H167 (seção "Pedido com o atendente"). Parte 5e (o Clube no QR da mesa; migração
  0112, branch `feat/s12-clube-p5e-qr-mesa`, PR 419, juntado em 4a2bad4; hipóteses H170 a H196; ajuste do "para depois" na migração 0114, H197). O presente de desconto em produto também no QR Code da mesa (migração
  0115, branch `feat/s12-clube-presente-na-mesa`, PR 427; responsável, 25/12/2026, "Recomendações ok"; hipóteses H198 a H208).** Nada no ar.
- Assunto da sessão: S12 Clube E-MOTION (RC-21; RC-07 S12; RC-13 §3a; RC-17; RC-06; ideias 12 e 21)
- Continua: 0024 (base do Clube e o adendo de 17/12: só os sócios mudam, cada troca vale daqui para frente), 0053 (conta
  do cliente), 0057 a 0060 (pagamento online, convênio e papel da loja), 0061 e 0062 (desconto de funcionário), 0066
  (totens; H13 e H14 aprovadas), 0068 e 0070 (acompanhamento e aplicativo instalável). Números: a 0069 é do PR 352 e a 0071
  do PR 363 (abertos); a migração 0085 é do PR 352, a 0087 do PR 363 e a 0089 foi avisada como ocupada por outra branch:
  por isso a 0090.

## Contexto
Fatos (código em `main`, 1cd148f):
- A conta do cliente existe (E26, 0053): entra sem senha por código no e-mail (envio real ainda pendente; homologação com
  simulador), guarda nome, e-mail, telefone, último endereço e último carrinho, e se apaga a pedido (LGPD).
- O desconto da conta é calculado num lugar só, `descontoDaConta` (`cliente-conta.ts`): funcionário (0061/0062) e convênio
  (0059), não acumulam, vale o maior. O "Pagar" (`loja-pagamento.ts`) refaz a revisão dentro da transação e grava o
  desconto em `loja_pedido` (`desconto_centavos`, `desconto_tipo`); um gatilho do banco confere o de funcionário.
- O Clube só tem as regras na gestão (0024, migração 0018): uma linha `clube_regras` que o salvar sobrescreve, mais
  categorias e horários. `descontoDoClube` e `pontosDoPagamento` existem em `clube-comum.ts`, mas nenhum pedido os usa.
  Não há membro, saldo de pontos nem versão das regras.
- O RC-21 já decidiu (19/11/2026): cadastro com nome, CPF (cifrado, um por conta), CEP com endereço automático, data de
  nascimento, alergias (dado sensível, aceite próprio), e-mail para o código, Clube a partir de 18 anos, campanhas só por
  notificação do aplicativo. Os sócios decidem percentual, pontos e prêmios na gestão (16 e 17/12); o resgate usa o preço
  em pontos do dia do resgate (18/12). No totem valem o desconto do Clube e os pontos, com um registro só por conta, e o
  convênio fica de fora (0066, H13 e H14 aprovadas em 18/12).
- A loja pública roda com o papel restrito `erp_loja` (0059) e **não recebe a chave do cofre** (`ERP_CHAVE_SEGREDOS`).
- Serviço público de CEP: a **BrasilAPI** (`https://brasilapi.com.br/api/cep/v1/<cep>`) respondeu nesta sessão em
  19/12/2026 (200 com `cep`, `state`, `city`, `neighborhood`, `street`; 404 quando não acha). A ViaCEP não abriu daqui (a
  rede da sessão corta a conexão). Nada mais foi presumido sobre o serviço.

## Desenho completo
1. **Um aplicativo só** (RC-21): o Clube mora na conta do cliente da loja (`apps/loja`, "Sua conta"). Entrar no Clube é
   opcional e nunca obrigatório para pedir; o convidado pede como sempre.
2. **Membro do Clube** = uma conta com o cadastro completo e o aceite do Clube:
   - CPF (dígitos conferidos no servidor; **um por conta**), cifrado (AES-256-GCM) e com um resumo com chave (HMAC) para
     o "um por conta". A chave é **própria do Clube** (`ERP_CHAVE_CLUBE`, no cofre), só na loja: a gestão não lê o CPF.
     Na tela, mascarado (`***.456.789-**`).
   - Data de nascimento, **18 anos ou mais** pela data da loja.
   - CEP e endereço (rua, bairro, cidade, UF pelo CEP; número e complemento pela pessoa). Sem resposta do serviço de CEP,
     a pessoa digita; o servidor confere só o formato. Só o CEP sai do servidor, nunca com nome ou CPF.
   - Alergias (opcional), da lista de alergênicos da casa (os mesmos do cardápio) mais "outra", **só com o aceite próprio
     e destacado**; "Tirar minhas alergias" apaga na hora.
   - Ofertas por notificação (opcional, aceite próprio; só guarda a escolha nesta etapa: as campanhas vêm na parte 6).
   - Sair do Clube apaga CPF, nascimento, endereço do Clube e alergias; a marca de que foi membro fica, sem dado pessoal.
     Apagar a conta faz o mesmo e mais o que a 0053 já apaga.
3. **Regras em versões** (adendo da 0024): cada salvar das regras gera uma versão só de inserção, com "vale desde".
   O pedido grava a versão que usou. O passado nunca é recalculado.
4. **Desconto do aplicativo**: o membro logado tem o desconto do Clube nos itens que participam (categorias e horários da
   versão vigente), arredondado para baixo, com o teto por pedido. Só sobre os produtos (não sobre a entrega). Entra no
   "vale o maior" de `descontoDaConta` como terceiro candidato; nunca soma com funcionário nem convênio (nem, depois, com
   cupom ou promoção). Calculado só no servidor, na revisão e de novo no "Pagar", e gravado no pedido com a versão; o
   banco confere (membro ativo, versão vigente, Clube ligado, nunca acima do percentual nem do teto).
5. **Pontos são dinheiro** (parte 3): extrato só de inserção por conta, em pontos inteiros; ganho uma vez por pedido
   pago (chave única pelo pedido), compensatório no cancelamento e na devolução, nada apagado (RC-17), nenhum ponto
   ficando de pedido cancelado ou estornado; resgate idempotente (chave do resgate); validade por lote. Um registro só por
   conta para todos os canais (loja online, mesa, totem; ideia 21).
6. **Nota fiscal**: o desconto do Clube vai como desconto, como os outros; o resgate de prêmio também aparece como
   desconto no item. **Não decidimos regra fiscal**: é pergunta ao contador (H19).
7. **LGPD**: dado mínimo, finalidade clara, aceites separados e versionados (texto preso à versão por teste), alergia só
   com aceite e só para avisar, exclusão a pedido. A gestão vê só números (quantos membros), nunca a lista.
8. **Totem (ideia 21)**: o totem usa a mesma conta (QR que muda, 0066 H11), o mesmo `descontoDaConta` com
   `{ convenio: false }` (o Clube entra) e, na parte 3, o mesmo extrato de pontos. Nada separado por canal.

## As partes (como na E27 e na E28)
| Parte | O que entra | Migração |
|---|---|---|
| **1 (esta)** | Cadastro do membro (CPF cifrado, nascimento, CEP, alergias com aceite, ofertas), entrar e sair do Clube, desconto do app no servidor com "vale o maior", versões das regras, banco conferindo o desconto, exclusão LGPD estendida, porta do CEP (BrasilAPI + simulador) | 0090 |
| 2 | **Só os sócios mudam o Clube** (`clube.gerenciar` para sócio investidor, sócio gerente e programador; a tela fica só leitura para os outros), **agendar** uma versão ("vale a partir de" no futuro) e o **horário do desconto no gatilho** do banco (revisão do PR 365, rodada 2). Fica à parte porque é regra de permissão (RC-12) e não se junta com regra de dinheiro no mesmo PR | pequena ou nenhuma |
| **3 (construída)** | **Pontos**: extrato, ganho no pagamento confirmado, compensatório, validade, saldo na conta, idempotência, concorrência | 0094 |
| **4 (construída)** | **Prêmios e resgate** (preço do dia), **presentes automáticos** (boas-vindas, aniversário, sentimos sua falta), versões dos prêmios. **24/12/2026:** troca só na retirada, cortesia de aniversário só pedida, reconferência ao mudar endereço ou telefone | 0095, 0097, 0098 |
| 5 | **Mesa** (faixa "Entrar no Clube", desconto só nos itens que o membro marca, alerta de alergia na comanda, sair ao pagar), cardápio marcando o que a pessoa evita, baixar uma cópia dos dados; **totem T3** junto da frente dos totens. **Desde 24/12/2026 também:** a troca de pontos por prêmio e a cortesia de aniversário lançadas pelo atendente, na mesa e no balcão (consumo na loja; desde o ajuste 5c, o atendente só alerta e cortesia). **5e (25/12/2026):** o Clube no QR da mesa (desconto, pontos, troca e alergias nos itens que cada membro pede pelo app na mesa) | sim (0106, 0111, 0112) |
| 6 | **Campanhas** por notificação (depende da 0071, Web Push) e "Novidades". Mandar mensagem a clientes pede confirmação específica do responsável. **Presente "desconto em % ou em produto"** entra aqui (H45, responsável, 23/12/2026); **presente ou desconto em R$ nunca** (proibido para sempre). **6a (o presente de desconto em produto) e 6b (as campanhas, a chave geral, o descadastro em um toque e o aviso antes de vencer, travado até o jurídico) construídas em 24/12/2026, noite** (seções "Parte 6a em detalhe" e "Parte 6b em detalhe") | 0107 (6a), 0108 (6b) |
| 7 | **Aba de membros para os sócios** (decisão do responsável, 22/12/2026, que muda a H25): lista dos membros e a ficha de cada um com compras, uso de pontos e carrinhos que não viraram compra; só `dono`, `gerente_geral` e `programador`; toda abertura de ficha na auditoria; o carrinho passa a ficar guardado no servidor; o aceite tem de dizer isso (texto ao jurídico). **Construída em 24/12/2026, noite** (seção "Parte 7 em detalhe") | 0100 |

Por que esta ordem: o desconto (parte 1) é a base do motivo para instalar e não depende de pontos. A permissão (parte 2)
vem logo depois e antes de qualquer coisa ir ao ar. Os pontos (parte 3) são a regra crítica seguinte, sozinha num PR.

## Parte 1 em detalhe (construída)
- **Banco (migração 0090, reversível):**
  - `clube_regras_versao` (só inserção): o retrato completo das regras (ligado, percentual, todas as categorias ou a
    lista, teto, pontos por real, os 7 horários), `vale_desde`, quem criou. A migração grava a versão 1 a partir das
    regras de hoje. A função `clube_versao_vigente()` dá a versão que vale agora.
  - `clube_membro` e `clube_membro_fim` (só inserção, sem dado pessoal): quando a conta entrou e saiu (motivo: cliente
    ou conta apagada). Um membro ativo por conta (o gatilho trava a conta e confere).
  - `clube_membro_dados` (dado pessoal, apagado ao sair e na exclusão): resumo do CPF (único: um CPF por conta), CPF
    cifrado, nascimento (o gatilho confere 18 anos pela data da loja), CEP, endereço, ofertas sim/não.
  - `clube_membro_alergia` (dado sensível, apagado ao tirar, ao sair e na exclusão): códigos do catálogo de alergênicos
    e "outra". O gatilho só aceita com o membro ativo e com o aceite de alergias depois da última retirada.
  - `cliente_aceite.tipo` ganha `clube`, `alergias` e `ofertas`; `cliente_evento.tipo` ganha os eventos do Clube (sem
    o dado).
  - `loja_pedido`: `desconto_tipo` aceita `clube`, com a coluna `clube_versao_id` (obrigatória só no `clube`). O gatilho
    `loja_pedido_desconto_clube` recusa o pedido com desconto do Clube de conta que não é membro ativo, com versão que não
    é a vigente ou desligada, ou acima do percentual sobre os produtos ou do teto.
  - Papéis: a loja lê as versões; insere membro, fim e aceites; muda e apaga os dados do membro e as alergias. O
    `erp_app` também apaga essas duas (exclusão). As versões não mudam nem se apagam (gatilho).
- **Concorrência:** salvar as regras na gestão pega a trava exclusiva `clube_regras`; o "Pagar" pega a mesma trava
  compartilhada antes de reler a versão. Uma troca de regra no meio do "Pagar" espera o pedido, ou o pedido vê a versão
  nova e recusa com "O total mudou" (nada gravado nem cobrado). Entrar e sair do Clube travam a conta.
- **Domínio:** `clube-membro.ts` (entrar, ver, corrigir endereço e ofertas, alergias, sair, desconto da conta) e
  `clube-membro-comum.ts` (textos e versões dos aceites, idade mínima, lista de UFs); `cep.ts` (porta, BrasilAPI e
  simulador). `descontoDaConta` ganha o candidato do Clube (opção `{ clube }` para quem não quiser).
- **Loja (pública):** ações novas em `POST /api/loja/conta/<ação>`: `clube-entrar`, `clube-endereco`, `clube-alergias`,
  `clube-ofertas`, `clube-sair` e `cep`. Origin obrigatório, corpo pequeno, limites por IP, aparelho e fusível geral, e os
  tetos por conta no domínio (H21). O CEP só para conta logada (a loja não vira proxy aberto). Nenhum dado interno na
  resposta: o CPF só mascarado, nunca o resumo nem o cifrado.
- **Tela da loja:** em "Sua conta", o bloco "Clube E-MOTION": entrar (CPF, nascimento, CEP com "Buscar endereço",
  endereço, alergias com o aceite destacado, ofertas, aceite do Clube com link da privacidade); membro: CPF mascarado,
  endereço, alergias, ofertas, "Tirar minhas alergias" e "Sair do Clube". No resumo do pedido, "Clube E-MOTION (X% no
  app)".
- **Gestão:** o salvar das regras grava a versão; a tela do Clube mostra "Vale desde ... (versão N)" e o número de
  membros (só o número).

## Respostas do responsável (22/12/2026)
- **"ok":** H1 a H12, H16, H18 a H24, H26 e H27. A H3 continua como **sugestão inicial** (5% e teto de R$ 10,00); quem
  define e muda são os sócios, na gestão.
- **H13, H14 e H15 (pontos por real, valor do ponto, validade): "Sócios decidem, deixe para ser manual".** Não há valor
  padrão: os sócios definem na gestão e, **enquanto não definirem, os pontos ficam desligados**. Entra na parte 3. As
  partes 1 e 2 não gravam pontos nem usam valor de pontos; o padrão antigo "1 ponto por real" das regras (migração 0018,
  decisão 0024) sai na parte 2 (os pontos começam em 0 = desligados, até os sócios definirem).
- **H17 mudou: "Pedido devolvido usando pontos, os pontos não voltam (deixar claro nas regras)".** Na parte 3: os pontos
  USADOS num pedido que depois é devolvido se perdem (não voltam ao saldo), e o regulamento do Clube diz isso com clareza.
  (Os pontos GANHOS com um pedido devolvido continuam saindo por movimento compensatório, H16.)
  **Complemento (22/12/2026, opção "A"):** se os pontos ganhos num pedido devolvido já foram gastos, o compensatório entra
  inteiro, **o saldo fica negativo** e os próximos pontos ganhos cobrem a diferença (sem resgate enquanto negativo). Parte 3.
- **H25 mudou: "Sócios poderão ver quem são as pessoas e um relatório com toda a movimentação delas: compras, uso de
  pontos, itens que estavam no carrinho e não viraram compra. Com uma aba só para isso".** Vira a **parte 7** (tabela
  acima). Até ela, a gestão continua vendo só o número de membros.
  **Detalhes do responsável (22/12/2026), decididos:**
  - **Finalidade:** apenas consulta, para entender o uso do app e pensar melhorias (nada de campanha ou contato a partir
    daí).
  - **Campos:** nome, endereço, telefone, compras, pontos e carrinhos sem compra. **Sem CPF inteiro e sem alergias.**
  - **Carrinhos sem compra:** guardados por **6 meses** (responde a H28, que sugeria 90 dias).
  - **Quem sai do Clube:** continua no relatório, com a marca "saiu".
  - **Quem apaga a conta:** sai de tudo do relatório (como a exclusão da 0053).
  - **H35 (depende do jurídico; a pergunta já está no PDF):** manter no relatório quem SAIU do Clube conflita com a parte
    1, que apaga o cadastro do Clube na saída (CPF, nascimento, endereço do Clube, alergias). Se o jurídico aceitar, a
    parte 7 guarda, para quem saiu, só o que o relatório usa (nome, endereço, telefone da conta, compras, pontos e
    carrinhos) com a marca "saiu", e o aceite diz isso. **Até a resposta, a parte 1 continua apagando na saída.**
  Hipóteses da parte 7 que seguem abertas (a H28 foi respondida acima: 6 meses):
  - **H28. Prazo de guarda do carrinho abandonado:** ~~90 dias~~ **respondida: 6 meses** (22/12/2026); depois, apagado
    de vez.
  - **H29. Exclusão a pedido:** apagar a conta apaga também os carrinhos guardados e tira a pessoa do relatório na hora
    (decidido em 22/12); as compras ficam só como pedidos sem nome (como hoje, 0053). Sair do Clube: ver a H35.
    **Aprovada pela autorização de 24/12, noite** ("Faça o que for melhor e o que recomenda").
  - **H30. Quem vê e o registro:** só `dono`, `gerente_geral` e `programador`, com cada abertura de ficha na auditoria
    (quem, quando, de quem, sem o dado). A lista mostra nome, e-mail e telefone; o CPF sempre mascarado; as alergias
    nunca aparecem na aba (só como alerta na comanda, RC-21 §5a). **Recomendação:** sim. (Os campos e a ausência do CPF
    inteiro e das alergias foram confirmados em 22/12; segue aberto só o registro de cada abertura de ficha.)
    **Aprovada pela autorização de 24/12, noite**: cada abertura de ficha (e da lista, H81) vai para a auditoria.
  - **H31. Aceite:** o aceite do Clube passa a dizer que os sócios veem as compras, os pontos e os carrinhos (versão
    nova do texto, revisada pelo jurídico; os membros antigos aceitam de novo ao entrar). **Recomendação:** sim.
    **Aprovada pela autorização de 24/12, noite**: versão **2026-12-24b** (no código e no banco, migração 0100). Os membros
    que já entraram **não** aceitam de novo agora: o sistema ainda é teste (resposta do responsável à H75); no lançamento,
    a pergunta P4 de `docs/juridico/clube-socios/` decide.
- **Ideia nova sobre a H11 (alergias), para a parte 5 ("algo completo"):** uma pessoa pode pedir para outras. Antes de
  fechar o pedido, se a conta tem alergia registrada, o sistema pergunta se o pedido é para o titular ou para outra
  pessoa; para outra pessoa, o alerta de alergia não vai para a cozinha. Hipóteses da parte 5:
  - **H32. Pergunta por item ou pelo pedido:** por item (cada linha do carrinho: "para mim" ou "para outra pessoa"), com
    o atalho "tudo para mim"; padrão marcado "para mim" (na dúvida, a cozinha é avisada). **Recomendação:** por item.
  - **H33. O que a cozinha vê:** no ticket, só nos itens do titular, "ALERGIA: glúten, ovos" (os nomes, nunca o nome da
    pessoa nem o resto do cadastro); "outra alergia" aparece como "ALERGIA: perguntar ao cliente". **Recomendação:** sim.
  - **H34. Registro da resposta:** a escolha fica gravada no item do pedido (para quem foi cada item, sem dado de saúde
    da outra pessoa), com a hora, e não muda depois de enviada à cozinha. **Recomendação:** sim.
  - **H32, H33 e H34 APROVADAS como recomendado** pela autorização do responsável de 24/12/2026, noite ("Faça o que for
    melhor e o que recomenda"). Construídas na parte 5a (abaixo).
- **Textos dos aceites:** o PDF para o jurídico está sendo preparado por outra frente; os textos no código não mudam até a
  resposta do jurídico.

## Hipóteses para o "ok" do responsável
Já decididas antes (só confirmar que continuam):
- **H1.** Código de entrada por **e-mail** (19/11). O envio de verdade continua pendente; até lá, Clube só na
  homologação e no treino. **Recomendação:** manter.
- **H2.** **18 anos ou mais**, conferido no servidor pela data da loja; menor pede como convidado. **Recomendação:**
  manter.

Pendentes:
- **H3. Percentual do desconto do app.** Os sócios preenchem na gestão (nada fixo no código). **Recomendação para
  começar:** 5% em todas as categorias, teto de R$ 10,00 por pedido, todo o horário de venda. Com os pontos (H13 e H14),
  o membro recebe perto de 10% de volta; o funcionário (15%) continua levando o dele, que é maior.
- **H4.** O desconto do Clube vale **só sobre os produtos**, não sobre a taxa de entrega (o do funcionário vale sobre os
  dois, RC-13). **Recomendação:** sim.
- **H5. Empate no "vale o maior"**: vence o primeiro na ordem funcionário, convênio, Clube. **Recomendação:** sim.
- **H6.** Com o Clube **desligado** pelos sócios, ninguém entra (a conta mostra "O Clube ainda não começou") e quem já é
  membro fica sem desconto. **Recomendação:** sim.
- **H7.** CPF e nascimento **não mudam** pela loja (evita trocar para repetir presente de aniversário). Para corrigir:
  sair do Clube e entrar de novo, ou pedir à loja (ferramenta do encarregado de dados, pendência). Endereço e ofertas
  mudam a qualquer hora. **Recomendação:** sim.
- **H8. CPF já em outra conta:** a resposta é "Este CPF já está no Clube em outra conta. Entre nela ou fale com a loja."
  Isso diz que o CPF tem conta, por isso as tentativas são poucas (H21). **Risco:** quem usou o CPF de outra pessoa
  primeiro trava a dona; a loja resolve à mão (pendência). **Recomendação:** aceitar.
  **Mudou em 23/12/2026 (H44, H64):** a frase é a única da conferência ("Não conseguimos confirmar sua entrada no Clube.
  Fale com o gerente da loja."), e a entrada fica na lista "Entradas no Clube para conferir", onde o gerente resolve.
- **H9. Chave própria do Clube** (`ERP_CHAVE_CLUBE`, 32 bytes, no cofre), só na loja; a gestão não decifra o CPF nesta
  etapa. Sem a chave, a loja diz que o Clube não está disponível. **Recomendação:** sim; o "CPF na nota" (RC-06) usa a
  mesma chave quando vier.
- **H10. CEP pela BrasilAPI** (gratuita, conferida nesta sessão), com até 3 segundos de espera; sem resposta, a pessoa
  digita. Liga com `ERP_CEP_PROVEDOR=brasilapi`; nos testes, o simulador. **Recomendação:** sim, e conferir no servidor de
  homologação se ele alcança a BrasilAPI.
- **H11. Alergias** da lista de alergênicos da casa (glúten, crustáceos, ovos, peixes, amendoim, soja, leite, castanhas,
  látex, lactose) e "outra", sem texto livre (dado de saúde escrito à mão pode ter mais do que precisamos). Nesta parte
  só ficam guardadas; o aviso no cardápio e na comanda vem na parte 5. **Recomendação:** sim.
- **H12. Textos dos aceites** (Clube, alergias e ofertas, versão 2026-12-19): **provisórios**, marcados para revisão
  jurídica antes do ar. **Recomendação:** usar na homologação e mandar ao jurídico.
- **H13. Pontos por real** (parte 3): 1 ponto por R$ 1,00 pago em produtos, só reais inteiros, depois do desconto, sem a
  taxa de entrega e sem a parte paga pela empresa do convênio. **Recomendação:** sim.
- **H14. Valor de referência do ponto:** R$ 0,05 (só para o relatório do que está "devido" aos membros e para sugerir o
  preço dos prêmios; o cliente vê pontos, nunca dinheiro). **Recomendação:** sim, e perguntar ao contador se precisa
  aparecer na contabilidade.
- **H15. Validade dos pontos:** 12 meses desde o ganho, vencendo por lote; o resgate gasta os mais antigos primeiro;
  vencer é um movimento compensatório. **Recomendação:** sim.
- **H16. Quando entram:** no pagamento confirmado (como a H14 da 0066), e saem por compensatório no cancelamento ou na
  devolução. **Recomendação:** sim.
- **H17. Saldo negativo:** se um pedido que deu pontos for devolvido depois de os pontos serem gastos, o compensatório
  entra inteiro e o saldo pode ficar negativo; com saldo negativo, sem resgate até voltar. **Recomendação:** sim.
- **H18.** Sair do Clube **congela** os pontos com a conta (voltam se a pessoa entrar de novo dentro da validade); apagar
  a conta zera por um movimento "conta apagada". **Recomendação:** sim.
- **H19. Nota fiscal** (pergunta ao contador): o desconto do Clube e o resgate de prêmio vão como desconto no item? O
  ponto precisa de algum registro fiscal? **Recomendação:** perguntar; até a resposta, desconto comum na nota, como os
  outros descontos da loja online. **RESPONDIDA pelo contador ao responsável em 25/12/2026:** "O desconto do Clube e o
  prêmio trocado por pontos aparecem na nota fiscal como desconto no item? **Sim!**"; "Os pontos que o cliente ainda não
  usou precisam aparecer na contabilidade? **Não!**". Feito (branch `fix/nota-desconto-por-item`, migração 0117; decisão
  0048, seção "Desconto no item"): na nota, o desconto do Clube vai nos itens do membro (mesa) ou nos itens das categorias
  da versão (loja online), o prêmio no item do prêmio e o presente no produto do presente. Os pontos em aberto continuam só
  como número na gestão (H14, H57), fora da contabilidade.
- **H20. Totem e mesa:** o mesmo desconto e o mesmo extrato por conta (ideia 21; H13 e H14 da 0066). **Recomendação:**
  sim.
- **H21. Limites:** entrar no Clube 5 por 10 minutos e 10 por dia por conta, 20 por dia por IP; mudar endereço,
  alergias e ofertas 60 por minuto por IP e aparelho; CEP 30 por minuto por IP e aparelho e 60 por hora por conta.
  **Recomendação:** sim.
- **H22. Versões:** cada salvar vale **a partir de agora**; agendar para depois vem na parte 2. **Recomendação:** sim.
- **H23.** **Só os sócios mudam o Clube** já está decidido (adendo da 0024); entra na parte 2, logo depois desta, antes
  de ir ao ar. **Recomendação:** sim.
- **H24. Direitos do titular:** ver e corrigir (feito: na conta), tirar alergias, sair do Clube, apagar a conta (feito);
  baixar uma cópia vem na parte 5. **Recomendação:** sim.
- **H25.** A gestão vê **só o número** de membros, sem lista (como a 0053). **Recomendação:** sim. **Mudou em 22/12: os
  sócios vão ver a lista e a ficha de cada membro (parte 7, acima).**
- **H27 (revisão do PR 365, rodadas 1 e 2). Clube contra convênio pago pela empresa:** primeiro se escolhe entre o
  desconto de funcionário e o do convênio, sem o Clube (vale o maior). Se vencer o convênio **pago pela empresa**, o Clube
  não entra, mesmo que dê mais, e o membro vê o aviso "Neste pedido vale o convênio da sua empresa: o desconto do Clube
  não entra junto." (sem isso, a pessoa pagaria tudo online e perderia a parte que a empresa paga na fatura). Se vencer o
  funcionário, ou se não houver convênio da empresa (ou o convênio for pago pela própria pessoa), o Clube disputa e vale o
  maior. **Recomendação:** sim (já construído assim; reversível).
- **H26.** Quem sai do Clube pode entrar de novo (com o mesmo CPF). O presente de boas-vindas da parte 4 vai uma vez por
  CPF, o que pede guardar um resumo do CPF depois da saída: fica para decidir na parte 4. **Recomendação:** decidir lá.
  **Decidida na parte 4 (H44):** uma vez por conta, sem guardar nada do CPF depois da saída, até o jurídico responder. **Em
  23/12/2026 (H44 decidida):** além disso, a entrada que bate com outra conta do Clube (CPF, ou 2 entre nascimento, endereço e
  telefone) fica para o gerente conferir; guardar um resumo depois da saída continua com o jurídico (P1).

## Parte 2 em detalhe (construída na branch `feat/s12-clube-p2`, migração 0091)
- **Só os sócios mudam o Clube:** `clube.gerenciar` fica entre as ações exclusivas, só para `dono` (sócio investidor),
  `gerente_geral` (sócio gerente) e `programador`. O administrador e o gerente (não sócio) continuam com `clube.ver`: a tela
  fica só leitura (sem botões de gravar) e a API responde 403, com a recusa na auditoria. Tabela da 0011 atualizada.
- **Agendar uma troca:** "Começa a valer em" (opcional) na aba do desconto, no relógio da loja, de 5 minutos a 90 dias à
  frente (como as campanhas). A versão nasce com `vale_desde` no futuro; até lá valem as regras de agora. **Uma troca
  agendada por vez:** com uma esperando a hora, salvar outra troca (agora ou agendada) é recusado com "Já há uma troca
  agendada para ... Cancele a troca agendada antes de salvar outra." O limite de campanhas por semana não é versão e segue
  livre. Só se agenda troca do desconto, dos pontos ou do horário.
- **Cancelar a troca agendada** antes de valer, com motivo obrigatório (`clube_regras_versao_cancelada`, só inserção: quem,
  quando e por quê; o banco recusa cancelar o que já começou). A tela volta às regras de agora. Rota `POST
  /api/clube/regras/cancelar`. A versão vigente ignora as canceladas.
- **Horário no gatilho:** o gatilho do pedido online confere agora o dia e a janela da versão no relógio da loja, no mesmo
  instante que o domínio usa (o começo da transação do "Pagar"). O risco aceito da 0072 sobre o horário acabou.
- **Pontos desligados** (respostas de 22/12, H13 a H15): o padrão das regras passa a 0 ponto por real, e a linha que ninguém
  salvou fica com 0. Nenhum pedido usa pontos ainda (parte 3).
- **Revisão do PR 371 (APROVADO COM AJUSTES), corrigida na mesma branch:**
  - a troca cancelada nunca vale (teste que agenda para daqui a 2 s, cancela e espera a hora);
  - a regra do horário virou a função do banco `clube_horario_vale(horarios, momento)` (dia ISO, janela com início
    incluído e fim não; **janela sem início ou sem fim não vale**), testada em qualquer dia e hora (domingo, as fronteiras);
    o gatilho passa o momento no fuso da loja do pedido (teste com uma janela curta em volta da hora local, fora dela em UTC);
  - **pontos desligados de verdade:** se nenhuma pessoa salvou as regras, a 0091 grava uma versão nova igual à vigente
    com 0 ponto. **A parte 3 trata os pontos como desligados até um sócio salvar** um valor de pontos;
  - o painel mostra separado o que **vale agora** (as abas, lidas da versão vigente) e a **troca agendada** (a caixa, com
    as regras dela); agendar não mexe mais na linha das regras, e todo salvar parte da versão vigente (uma troca que
    começou a valer nunca é desfeita por uma mudança parcial depois);
  - o banco confere o agendamento em toda versão nova (gatilho `clube_regras_versao_confere`): nada antes do começo da
    transação, ou vale já, ou de 5 minutos a 90 dias, e uma troca pendente por vez;
  - corridas testadas: duas trocas agendadas ao mesmo tempo (uma entra) e uma troca que começa a valer no meio de um
    "Pagar" (o banco recusa: "O total mudou").
  - **Fuso (anotado para rever com mais de uma unidade):** a hora da troca agendada usa o fuso da **primeira unidade**
    (`site_unidade`, a da loja online); o gatilho do pedido usa o fuso da **unidade do pedido**. Hoje há uma unidade só, e
    os dois coincidem; com mais de uma, decidir se o Clube (que é da empresa) agenda pelo relógio de uma unidade só.
- **Testes:** `clube-socios.teste.ts` (cada cargo, agendar, uma por vez, cancelar, prazos, a hora chegando, o banco
  recusando cancelar o passado, o padrão dos pontos), `clube-membro.teste.ts` (o horário no gatilho), `matriz.teste.ts`,
  `matriz-api.teste.ts` (a rota nova; 403 para quem não é sócio), `migracao-0091.teste.ts` (ida, volta letra por letra,
  recusa com cancelamento, ida) e a tela `clube.spec.ts` (sócio gerente com dois fatores; administrador e gerente só leem e
  recebem 403; agendar e cancelar pela tela).

## Parte 3 em detalhe (construída na branch `feat/s12-clube-p3`, migração 0094)
Regras do responsável (22/12/2026) que esta parte segue: os pontos são **manuais e começam desligados** até um sócio
definir (H13 a H15); **pontos usados num pedido devolvido não voltam**, dito com clareza nas regras mostradas ao cliente
(H17); **o saldo pode ficar negativo** (H17, resposta "A"); H16 e H18 (entram no pagamento confirmado, saem por
compensatório; sair do Clube congela, apagar a conta zera).
- **Ligar os pontos:** na aba "Pontos e prêmios" da gestão, os sócios escolhem **pontos por real** (0 a 100) e a
  **validade em meses** (1 a 36, nova). Os pontos só valem com o Clube ligado, pontos por real acima de 0 **e** a validade
  escolhida; sem a validade, a gestão recusa ("Para ligar os pontos, escolha também por quantos meses eles valem.") e o
  banco também (versão nova com pontos e sem validade não entra). Versões antigas com pontos e sem validade não dão pontos.
- **Banco (migração 0094, reversível):**
  - `clube_regras.pontos_validade_meses` e `clube_regras_versao.pontos_validade_meses` (a versão guarda a validade).
  - `loja_pedido.clube_pontos` e `clube_pontos_versao_id`: o que o pedido vai dar e a versão que valeu. O gatilho
    `loja_pedido_pontos_clube` recusa o pedido cujos pontos não são exatamente os da conta (membro ativo) pela versão que
    vale agora: reais inteiros de (total - parte da empresa - taxa de entrega) x pontos por real. O pedido online já é
    imutável (0074).
  - `clube_ponto_movimento`, o extrato, **só de inserção** (RC-17), sem dado pessoal: `ganho` (o lote de um pedido, com
    quando vence), `estorno` (pedido cancelado ou devolvido), `vencimento` (o que sobrou de um lote na data), `conta_apagada`
    (zera) e `resgate` (parte 4; o banco ainda recusa). Chaves únicas: um ganho por pedido, um estorno e um vencimento por
    lote, uma conta apagada por conta. O autor é o técnico da loja online nos automáticos e quem cancelou no estorno.
  - **Quem grava é o banco:** o ganho, pelo gatilho da cobrança online que passa a "pago" (o aviso do provedor, a consulta
    do worker ou a confirmação do cartão), **adiado para o fim da mesma transação** e só com o Pago do pedido gravado e o
    pedido liberado para a cozinha (revisão do PR 381: mudar só o estado da cobrança não dá pontos); o estorno, pelo gatilho do cancelamento gravado; o
    vencimento, pela função `clube_pontos_vencer(conta)`; o zerar, pela função da exclusão. Todos SECURITY DEFINER e com a
    conta travada; a gestão e o worker não inserem nem mudam o extrato (permissão retirada), a loja só lê. O gatilho
    `clube_ponto_movimento_confere` confere cada movimento (o pedido pago e o número; o cancelamento e o valor; o lote
    vencido e o que sobrou; a conta apagada e o saldo) e recusa qualquer movimento numa conta apagada.
  - `clube_pontos_lotes(conta)`: o que sobra de cada lote, **os mais antigos primeiro**. O lote estornado depois de usado
    deixa de segurar o uso, que passa para o lote seguinte: é assim que "os próximos pontos cobrem a diferença" do saldo
    negativo.
- **Domínio:** `clube-pontos.ts` (os pontos do pedido para o resumo e o "Pagar", o saldo, a conta, o vencimento do worker)
  e `clube-pontos-comum.ts` (os textos das regras dos pontos, presos à versão 2026-12-22 por teste, e os tipos). O resumo
  do pedido ganha `pontosDoClube`; o "Pagar" grava os pontos com a versão, sob a mesma trava compartilhada das regras.
- **Loja:** na conta, "Seus pontos" (saldo, o próximo vencimento, o extrato com o número do pedido e "Regras dos pontos");
  antes de entrar no Clube, as mesmas regras; no resumo do pedido, "Este pedido dá N pontos do Clube E-MOTION, quando o
  pagamento for confirmado.". Quem saiu do Clube continua vendo os pontos parados.
- **Worker:** de hora em hora (e ao subir), vence os lotes que passaram da data. A conta da pessoa também vence ao abrir.
- **Gestão:** a aba "Pontos e prêmios" mostra se os pontos estão ligados, com os pontos por real e a validade. A gestão
  não vê saldo nem extrato de ninguém nesta parte (H41).
- **Textos para o cliente:** provisórios, no dossiê do jurídico (`docs/juridico/clube-pontos/`, com as perguntas P1 a P6).
- **Saldo negativo nesta parte:** como a troca por prêmios só vem na parte 4, nada nesta parte usa pontos; o banco já faz
  a conta do saldo negativo (H17 "A") e o teste confere com um uso gravado à parte, só no banco de teste.

### Hipóteses da parte 3: **aprovadas pelo responsável em 22/12/2026 ("todas OK", H36 a H43)**
- **H36. Quem ganha e sobre o quê:** todo pedido online pago de quem é membro ativo no "Pagar", **seja qual for o desconto
  que valeu** (Clube, funcionário ou convênio); a base é o que a pessoa paga online menos a taxa de entrega inteira (a parte
  da empresa nunca conta). É o que o regulamento enviado ao jurídico já diz. **Recomendação:** sim. **Alternativa:** sem
  pontos quando vale o desconto de funcionário (o funcionário já tem o desconto maior).
- **H37. A regra do pedido é a do "Pagar":** o número de pontos e a versão ficam gravados no pedido quando ele é feito; os
  pontos entram na confirmação do pagamento, mesmo que nesse meio tempo a regra mude ou a pessoa saia do Clube (aí ficam
  parados). Conta apagada antes da confirmação: não entram. **Recomendação:** sim.
- **H38. Validade:** os sócios escolhem de 1 a 36 meses, obrigatória para ligar os pontos (não há "nunca vencem"). A data
  de cada lote fica fixa no ganho: mudar a validade vale só para os pontos ganhos depois. **Recomendação:** sim.
- **H39. Aviso antes de vencer:** não nesta parte (depende da pergunta 15 ao jurídico e das notificações da parte 6); a
  conta mostra "N pontos vencem em DD/MM/AAAA". **Recomendação:** sim.
- **H40. Cancelamento depois do vencimento:** sai só o que o pedido deu e ainda não venceu (o que venceu já saiu). Só a
  gerência cancela pedido online pago (0058); a loja online não tem devolução parcial. **Recomendação:** sim. **Aprovada
  em 22/12/2026; o texto abaixo foi aplicado na parte 4 (versão 2026-12-22b das regras dos pontos). A pergunta P2 do
  jurídico segue aberta: o texto ainda pode mudar depois da resposta, com versão nova.**
  **Texto (revisão do PR 381, item 4):** se a H40 for aprovada (e a pergunta P2 do jurídico não pedir outra coisa), o texto
  `TEXTO_DOS_PONTOS_CANCELADO` (`clube-pontos-comum.ts`) passa a dizer "Se um pedido for cancelado ou devolvido, os pontos
  que ele deu e que ainda não venceram saem do seu saldo.", com a versão nova das regras dos pontos (o teste do resumo do
  texto obriga). Até lá o texto fica como está.
- **H41. Gestão:** nesta parte a gestão não vê saldo nem extrato de ninguém (a lista vem na parte 7); o valor de
  referência do ponto (H14) e o "devido aos membros" ficam para a parte 4, com os prêmios. **Recomendação:** sim.
- **H42. Sem retroativo:** pedidos feitos antes de os sócios ligarem os pontos não dão pontos depois. **Recomendação:** sim.
- **Ordem dos lotes (DECIDIDA na parte 4: os que vencem primeiro vão primeiro; ver H51):** os pontos eram usados na ordem em que foram
  **ganhos** (o lote mais antigo primeiro, pela data do ganho), não pela data em que vencem. Hoje dá no mesmo enquanto a
  validade não muda; com uma validade menor para os pontos novos, um lote mais novo pode vencer antes de um mais antigo.
  A parte 4 (o resgate) decide se continua assim ou passa a usar primeiro o que vence primeiro (melhor para o cliente),
  com teste e, se mudar, o texto da validade ("ao usar pontos, os mais antigos vão primeiro") com versão nova.
- **H43. Mesa e totem:** os pontos desta parte são só da loja online; a mesa e o totem usam o mesmo extrato quando
  chegarem (parte 5 e a frente dos totens). **Recomendação:** sim.

### Evidência da parte 3 (22/12/2026)
- `packages/dominio/testes/clube-pontos.teste.ts` (PostgreSQL real; o "Pagar" e a conta pelo papel `erp_loja`; a
  confirmação, o cancelamento e o vencimento pelo `erp_app`; duas conexões nas disputas): os textos presos à versão;
  desligados (0 por real, Clube desligado, quem não é membro, o convidado, versão antiga sem validade); o número no resumo
  e no pedido (reais inteiros, sem a taxa); o ganho só na confirmação, com a validade da versão; aviso repetido, dois
  avisos ao mesmo tempo e a conferência do worker (um ganho só); a troca de regra no meio do "Pagar"; o banco recusando o
  forjado (pedido e ganho); a loja e a gestão sem gravar no extrato; o extrato só de inserção; o cancelamento (dois toques,
  outra chave); o saldo negativo e o lote seguinte cobrindo a diferença; o vencimento por lote, os mais antigos primeiro,
  duas conferências ao mesmo tempo, o worker sozinho; sair do Clube (parados) e voltar; apagar a conta (zerados, nada mais
  entra), também ao mesmo tempo que a confirmação do pagamento.
- `packages/banco/testes/migracao-0094.teste.ts`: ida, volta letra por letra da função da exclusão, recusa com validade
  nas regras, com pedido que gravou pontos e com movimento, e ida de novo.
- Ajustados: `clube.teste.ts` (a validade obrigatória), `clube-socios.teste.ts`, `clube-membro.teste.ts`,
  `migracao-0090.teste.ts`, `loja-papel.teste.ts` (as funções novas da loja) e o ensaio da homologação (as listas).
- Telas: `clube.spec.ts` (a validade na aba dos pontos: sem ela recusa, fora de 1 a 36 recusa, salva e volta a desligar),
  `ajuda-nos-campos.spec.ts` e `loja-clube.spec.ts` (os pontos na conta e as regras antes de entrar).
- **Revisão do PR 381 (APROVADO COM AJUSTES), corrigida na mesma branch:** (1) o worker só pega conta com lote vencido que
  ainda tem pontos (antes, uma conta com o lote vencido já todo usado voltava toda hora e 500 delas travavam as outras),
  com o limite por volta como parâmetro e teste; (2) o ganho exige o Pago do pedido e o pedido liberado (gatilho adiado),
  com teste da cobrança mudada para "pago" à mão pela gestão e pela loja; (3) testes de cancelar e vencer ao mesmo tempo, do
  worker sem gravar no extrato e, no ensaio da homologação, da gestão e do worker tentando gravar direto; (4) e (5) acima,
  na H40 e na ordem dos lotes.
- **Revisão 2 do PR 381 (APROVADO COM AJUSTES, só testes):** três mutações do revisor passavam com a suíte verde (a
  conferência sem exigir o Pago do pedido, a conferência sem exigir o pedido liberado e o gatilho do ganho sem exigir o
  pedido liberado), porque o teste da cobrança forjada faltava as duas coisas ao mesmo tempo. Entraram o caso A (cobrança
  "pago" com o Pago do pedido gravado e o pedido não liberado) e o caso B (pedido liberado e cobrança "pago" sem o Pago),
  montados pelo superusuário com os gatilhos desligados só na montagem; nos dois, o banco recusa o ganho gravado direto e o
  gatilho do fim da transação não dá pontos. O teste de cancelar e vencer ao mesmo tempo agora espera ver as duas conexões
  paradas na trava da conta (`pg_locks`), em vez de um tempo fixo.
- 37 mutações, cada uma deixou ao menos um teste vermelho: 29 da construção, 5 da revisão 1 (o worker sem filtrar o que
  sobra, o gatilho do ganho sem conferir o Pago, a conferência só com o estado "pago", o worker gravando no extrato, o
  cancelamento sem a trava da conta) e 3 da revisão 2 (a conferência sem o Pago do pedido, a conferência sem o pedido
  liberado e o gatilho sem o pedido liberado). As 29 da construção: no banco, o ganho sem conferir a conta apagada, sem o número,
  sem o pagamento confirmado; o extrato sem bloquear a conta apagada; o estorno sem descontar o vencido (no gatilho e na
  conferência); o cancelamento sem tirar; o vencimento antes da data (na função e na conferência); os lotes sem a ordem dos
  usos; o pedido sem conferir os pontos, contando a taxa, sem exigir a validade ou o membro; a exclusão sem zerar; sem o
  ganho único; a validade fixa; o resgate aceito antes da parte 4; a gestão gravando no extrato; versão nova com pontos e
  sem validade; no domínio, os pontos com a taxa, o "Pagar" gravando 0, a conta sem vencer ao abrir, sem exigir a validade,
  a gestão salvando pontos sem validade, o worker sem vencer, a versão sem a validade, o Clube desligado dando pontos e as
  regras sem a frase do saldo negativo.

## Parte 4 em detalhe (construída na branch `feat/s12-clube-p4`, migração 0095)
Regras do responsável que esta parte segue: prêmios, o preço em pontos de cada um e o valor de referência do ponto são dos
**sócios**, na gestão, e tudo começa **vazio ou desligado** (H13 a H15); **pontos usados num pedido devolvido não voltam**
(H17), dito igual nas regras dos pontos e nas regras dos prêmios; o saldo pode ficar negativo e, negativo, não troca; só
`clube.gerenciar` (sócio investidor, sócio gerente e programador) muda prêmios, presentes e a referência.
- **Prêmios em versões:** o catálogo (`clube_premio`, 0018) continua sendo a ficha de agora; cada gravação vira, **pelo
  banco** (gatilho `clube_premio_versionar`, SECURITY DEFINER), uma versão só de inserção em `clube_premio_versao`, com o
  retrato e quem gravou (o banco recusa gravar sem o autor). A versão que vale é a última. Os prêmios que já existiam viram a
  versão 1 (sem autor: da migração). A gravação pega a trava `clube_regras` (a mesma do "Pagar", compartilhada): uma troca de
  preço no meio de um "Pagar" espera o pedido. O produto do prêmio tem de sair como é (sem tamanho nem combo).
- **A troca (resgate) no pedido online:** o carrinho manda só `premios: [{ premioId }]` (até 3) e, no "Pagar", os
  `pontosVistos`. O servidor revisa com a versão que vale agora (o "preço do dia"), o preço do produto no cardápio do
  delivery, a situação de venda, o membro ativo, o Clube ligado e o saldo que dá para trocar (o vencido ainda não gravado
  não conta). No "Pagar", dentro da mesma transação: o prêmio vira um **item comum** do pedido (1 unidade, sem escolha, no
  preço do cardápio, na mesma rodada: a mesma reserva e a **mesma baixa da ficha técnica na liberação**, RC-01), com a linha
  `clube_resgate_item` (versão e pontos); o pedido online grava `resgate_pontos` e `resgate_centavos`; e o banco tira os
  pontos (movimento `resgate`, gatilho `loja_pedido_resgata_pontos`, depois de gravar o vencimento devido). Nada disso a
  loja grava no extrato: ela só insere o item de prêmio, que o banco confere.
- **O banco confere:** o item de prêmio (o pedido sem pedido online ainda, delivery, 1 unidade, sem escolha, o produto e os
  pontos da versão vigente e ativa, o preço do cardápio, no máximo 3); o pedido online (a troca é a soma dos itens de prêmio,
  versões ainda vigentes, membro ativo, Clube ligado); o movimento `resgate` (o pedido da conta, o número, o membro, o Clube
  ligado, nada vencido por gravar e o saldo que cobre a troca, com a conta travada: duas trocas ao mesmo tempo passam uma
  de cada vez e a segunda não passa do saldo); e a ida para a cozinha (gatilho da 0078, trocado: os itens vivos somam o
  subtotal mais a troca, a troca é exatamente os itens de prêmio, os pontos saíram e não voltaram, e nenhum item de prêmio
  está no desconto do convênio).
- **Troca desfeita:** a cobrança que sai de "criando" ou "aguardando" para vencida, falhou, incerta ou a devolver (nada foi
  para a cozinha) devolve os pontos (`resgate_desfeito`, uma por pedido). Da cobrança **paga** que depois é devolvida
  (pedido feito), nunca (H17). Conta apagada no meio: nada.
- **Na conta e na nota:** o prêmio é item no preço do cardápio e a troca entra como desconto junto do desconto da loja
  online ("Clube E-MOTION (loja online) e Prêmio do Clube E-MOTION (pontos)"), como os outros descontos (H19, contador).
- **Presentes:** só em pontos (H45), desligados até um sócio ligar. Boas-vindas no fim da transação da confirmação do
  primeiro pedido online pago desde a entrada (gatilho adiado; um presente que não confere nunca derruba a confirmação);
  aniversário e "sentimos sua falta" pelo worker, de hora em hora (`clube_presentes_dar`, SECURITY DEFINER). Cada presente é
  um lote com a validade em dias do presente. O banco confere cada um (`clube_ponto_movimento_confere`): o presente ligado
  com o mesmo número, o membro ativo, o Clube ligado e a referência certa (conta; ano; último pedido).
- **Ordem dos lotes:** os que vencem primeiro vão primeiro (H51). Um lote pode vencer mais de uma vez (H50).
- **Gestão:** a aba "Pontos e prêmios" ganha o valor de referência do ponto (só de inserção, `clube_ponto_referencia`;
  rota `POST /api/clube/referencia`, `clube.gerenciar`), os pontos em aberto de todos (só o número) e quanto valem, a
  coluna "Versão" e a sugestão de pontos na gaveta do prêmio. A aba "Presentes" só liga em pontos.
- **Loja:** em "Sua conta", "Prêmios" (o que dá para trocar, com o saldo) e "Regras dos prêmios"; no carrinho, "Trocar
  pontos por prêmio" (só membro, com a troca disponível), as linhas "Prêmio do Clube" e "Troca de pontos (N pontos)" e o
  aviso de quando os pontos saem; no link do pedido, o item "(prêmio do Clube)" e a linha da troca; o extrato com a troca, a
  troca desfeita e os presentes. "Pedir de novo" não traz o prêmio.
- **Papéis:** a loja insere e lê `clube_resgate_item`, lê só algumas colunas de `clube_premio_versao` (sem o autor) e de
  `clube_presente` (sem a mensagem); nenhuma função nova para a loja. A gestão e o worker não gravam versões nem itens de
  prêmio; o worker não lê o valor de referência; a loja também não. `erp_site` não recebe nada.

### Hipóteses da parte 4 (para o "ok" do responsável)
- **H44 (decide a H26, conservadora). Boas-vindas uma vez por conta; nada do CPF fica depois da saída.** O aceite do Clube
  (versão 2026-12-19) diz que sair apaga o CPF; guardar um resumo do CPF depois da saída precisa de texto novo aprovado pelo
  jurídico (pergunta P1 de `docs/juridico/clube-premios/`). Enquanto isso: uma vez por conta, e o CPF continua único entre
  os membros ativos. **Risco aceito:** quem sai do Clube, cria outra conta (outro e-mail) e entra com o mesmo CPF ganha as
  boas-vindas de novo (perde os pontos da conta antiga, que ficam parados). **Se o jurídico aceitar:** uma tabela só com um
  resumo derivado do CPF (sem conta, sem data exata), consultada nas boas-vindas, e o aceite em versão nova.
  **Recomendação:** assim até o jurídico responder.
- **H45. Presentes só em pontos nesta parte.** O cadastro de 2018 tinha desconto em %, em R$ e produto grátis; ligar com eles
  é recusado (tela, servidor e banco). Produto grátis = cadastrar o prêmio e dar pontos. A validade continua de 1 a 90 dias.
  **Recomendação:** sim.
- **H46. O prêmio é 1 unidade de um produto do cardápio do delivery, sem escolha** (sem tamanho, sem combo). Prêmio sem
  produto não aparece na loja (a gestão mostra "Sem produto: não aparece na loja"). **Recomendação:** sim.
- **H47. Até 3 prêmios por pedido, e só junto de pelo menos um item pago** (o pedido online precisa de algum valor; sem
  pedido "só prêmio"). **Recomendação:** sim.
- **H48. Como a troca aparece:** o prêmio é um item do pedido no preço do cardápio, e a troca é a linha "Troca de pontos (N
  pontos) − R$ X" (no carrinho, no link do pedido, na conta do caixa e, como desconto, na nota). O "vale o maior"
  (funcionário, convênio ou Clube) é calculado só sobre os itens pagos; o prêmio não entra nele, nem no mínimo, no frete
  grátis, nos pontos ganhos ou no convênio (RC-13: "resgate de prêmio não é desconto, é prêmio, e pode ser usado junto").
  **Recomendação:** sim; a forma na nota segue a pergunta ao contador (H19).
- **H49. Os pontos saem no "Pagar"; o pedido que não chega a ser feito devolve.** Vencido, falhou, cartão incerto ou pago
  e não feito (faltou insumo, valor diferente, loja fechada): os pontos voltam ("Troca desfeita"). Feito e depois cancelado
  ou devolvido: não voltam (H17). **Recomendação:** sim.
- **H50. Troca desfeita depois de o lote vencer:** os pontos voltam ao lote de onde saíram e vencem logo em seguida (o
  worker também acha). **Recomendação:** sim. **Alternativa:** dar alguns dias a mais nesse caso (pergunta P5 ao jurídico).
- **H51. Ordem dos lotes: os que vencem primeiro vão primeiro** (antes, os mais antigos). Com presentes de validade curta e
  com a validade mudada pelos sócios, é o que não deixa a pessoa perder pontos. O texto da validade mudou (versão 2026-12-22b
  das regras dos pontos, junto do texto da H40). **Recomendação:** sim.
- **H52. A troca só com o Clube ligado e o membro ativo.** Quem saiu do Clube, ou com o Clube desligado: os pontos ficam
  parados. Pontos por real em 0 (sem ganhar) não impede trocar os já ganhos. **Recomendação:** sim.
- **H53. Preço do dia:** os pontos que a tela mostrou vão no "Pagar"; se o sócio mudou o preço no meio, o "Pagar" recusa
  ("A troca agora pede N pontos") sem gravar nem cobrar. **Recomendação:** sim.
- **H54. Boas-vindas no primeiro pedido online pago desde a entrada**, na confirmação do provedor; quem já tinha pedido
  antes de o presente ser ligado não ganha (sem retroativo); o pedido pago todo pela empresa do convênio (sem cobrança
  online) não dá o presente. **Recomendação:** sim.
- **H55. Aniversário:** no mês do aniversário (data da loja), uma vez por ano por conta, pelo worker; quem entra no Clube já
  no mês ganha no mesmo mês. **Risco:** a pessoa digitar outra data ao entrar (CPF e nascimento não mudam pela loja, H7).
  **Recomendação:** sim.
- **H56. Sentimos sua falta:** depois dos dias escolhidos (7 a 365) desde o último pedido online feito desde a entrada (ou
  desde a entrada, sem pedido), uma vez por "último pedido". **Recomendação:** sim.
- **H57. Valor de referência:** decimal exato (até R$ 1.000,00 por ponto, até 4 casas), só na gestão, vazio no começo; a
  sugestão é o preço do delivery ÷ a referência, arredondada para cima; "pontos em aberto" = a soma dos saldos positivos das
  contas não apagadas, só o número (H41). **Recomendação:** sim, e perguntar ao contador se precisa ir para a contabilidade
  (H14).
- **H58. "Pedir de novo" não traz o prêmio** (a troca se escolhe de novo no carrinho, com o preço do dia).
  **Recomendação:** sim.
- **H59 (decisão do coordenador, 23/12/2026; revisão do PR 385, item 7). Boas-vindas de pedido cancelado:** se o pedido que
  deu o presente de boas-vindas for cancelado ou devolvido, os pontos do presente que ainda não venceram saem junto, por
  movimento compensatório (o estorno do lote do presente, como o do ganho); a pessoa volta a poder ganhar as boas-vindas no
  próximo pedido pago (o pedido cancelado não conta como "primeiro pedido", e só há um presente de boas-vindas de pé por
  conta). O texto do presente diz isso (regras dos prêmios, versão 2026-12-23). Se os pontos do presente já foram usados,
  o saldo fica negativo e os próximos pontos cobrem (H17 "A"). **Recomendação:** sim.

### Respostas do responsável à parte 4 (23/12/2026): DECIDIDAS
- **Aprovadas como estavam:** H46, H47, H48, H49, H50, H51, H52, H53, H54, H56, H58 e H59.
- **H57 (mantida):** o valor de referência do ponto é só interno, na gestão; o cliente nunca vê. O responsável lembrou que
  "não existe prêmio em dinheiro", e isso já é verdade. Conferido: nenhum texto do Clube para o cliente fala em valor do
  ponto ou em prêmio em dinheiro (teste nas regras dos prêmios e presentes); os únicos "R$" das regras são o de quanto da
  compra vira ponto (H13/H36: "a cada R$ 1,00 pago em produtos") e o "Pontos não são dinheiro". A linha "Troca de pontos
  (N pontos) − R$ X" do carrinho é o preço do cardápio do item que o prêmio cobre (H48, aprovada), não um valor do ponto.
- **H45: "nunca prêmio em dinheiro, sempre em pontos ou desconto em produtos".** Os presentes continuam só em pontos. O
  presente "desconto em produto" (e em %) fica para a **parte 6 (campanhas)**, sem implementar agora. **"Desconto em R$"
  é proibido para sempre:** o banco recusa que um presente passe a ser em R$ (gatilho `clube_presente_sem_reais`, migração
  0097) e a gestão também (`PRESENTE_SEM_DINHEIRO`); ligar fora de pontos continua recusado (`clube_presente_so_pontos`,
  0095). O que estiver guardado em R$ do cadastro antigo (0018) fica como está, desligado, e só muda para pontos (nada se
  apaga, RC-17). Conferido: nada no sistema dá presente em dinheiro, crédito ou desconto em R$ no pedido (o desconto do
  pedido online só é de funcionário, de convênio ou do Clube em %, e o prêmio é um produto pago com pontos).
- **H55: o presente de aniversário vale na semana do aniversário.** Fica disponível do dia do aniversário até 6 dias depois
  e vence no fim do 6º dia, no relógio da loja (o fuso de `hoje_na_loja`). Aparece no dia do aniversário (o worker, de hora
  em hora; quem entra no Clube dentro da semana ganha na hora, na entrada ou na liberação da conferência, com a validade até
  o fim da semana). Uma vez por ano por conta: a referência é o ano do dia do aniversário (a semana de 28/12 a 03/01 conta
  no ano em que começou). A validade em dias do presente não vale para o aniversário (a gestão mostra a semana). Texto das
  regras dos prêmios: versão **2026-12-23b**. Funções do banco: `clube_aniversario_no_ano`, `clube_aniversario_inicio`,
  `clube_fim_do_dia_na_loja`, `clube_presente_aniversario` (uma conta) e `clube_presentes_dar` e
  `clube_ponto_movimento_confere` trocadas.
- **H44 (a mudança maior): proteção contra cadastro repetido no Clube.** Decidido:
  1. **CPF igual** ao de uma conta do Clube bloqueia sozinho (já era único entre os ativos; quem saiu não tem mais o CPF
     guardado).
  2. **Pelo menos 2 entre data de nascimento, endereço e telefone** iguais aos de uma mesma outra conta do Clube bloqueiam. O
     e-mail fica de fora (já é um por conta).
  3. **Bloqueia a entrada no Clube, não a conta.** Na loja: "Não conseguimos confirmar sua entrada no Clube. Fale com o
     gerente da loja." Sem dizer o que bateu nem nada da outra pessoa: a mesma frase, o mesmo código (409) e o mesmo tempo
     mínimo (1 s) para qualquer motivo, com os limites de tentativas de sempre (H21).
  4. **Na gestão:** a lista "Entradas no Clube para conferir" (`/clube/entradas`, lista padrão + gaveta) mostra qual
     critério bateu e com qual conta (nome e e-mail mascarado; nunca o dado). O gerente **libera** ou **recusa**, com motivo
     opcional; fica a decisão com autor e horário (RC-17) e a auditoria; nada se apaga. Liberar: a pessoa entra no Clube com
     o cadastro que mandou e recebe as boas-vindas normalmente. Recusar: a conta continua sem o Clube e pode pedir de novo.
  5. **Quem já saiu do Clube:** nada é guardado depois da saída (o aceite diz que sair apaga); a comparação é só com os
     dados que existem hoje. A pergunta P1 do jurídico (`docs/juridico/clube-premios/`) foi reescrita: a regra dos 2 entre
     3 e o pedido de ok para guardar um resumo (hash) desses dados depois da saída, só para isso.
  6. **Aceite do Clube:** versão nova **2026-12-23** (ver H70).
  Construção: migração **0097**. Tabelas `clube_entrada_conferencia` (a conta e quando), `clube_entrada_conferencia_conta`
  (com quais contas e critérios), `clube_entrada_decisao` (liberada, recusada, vencida ou conta apagada; quem, quando,
  motivo), as três só de inserção e sem dado pessoal, e `clube_entrada_conferencia_dados` (o cadastro guardado só para a
  conferência, apagado na decisão, no prazo e na exclusão; ninguém lê, só as funções). Funções: `clube_entrada_conferir`
  (a loja; trava os critérios até o fim da transação, compara e, se bater, grava a entrada para conferir),
  `clube_entrada_liberar` e `clube_entrada_recusar` (a gestão), `clube_entradas_vencer` (o worker) e a exclusão
  `loja_conta_apagar_clube` (trocada). Permissão nova `clube.conferir_entradas` (decisão 0011).

#### Hipóteses novas desta rodada (para o "ok" do responsável; todas reversíveis)
- **H60. 29/02 em ano que não é bissexto:** o aniversário é **28/02** (a semana vai de 28/02 a 06/03). Fica no mês do
  nascimento. **Alternativa:** 01/03.
- **H61. Endereço que se compara:** o do cadastro do Clube, que já é estruturado: **CEP + número + complemento**. A rua, o
  bairro e a cidade não contam (vêm do CEP). Além de maiúscula, acento e espaço, a **pontuação** também é ignorada ("Apto.
  4-B" = "apto 4b"). Sem complemento é igual a sem complemento (a mesma casa). "Apto" e "Apartamento" contam como diferentes
  (não há dicionário de abreviações).
- **H62. Telefone que se compara:** o **da conta** (`cliente_dados`, obrigatório, já só com dígitos; o Clube não tem
  telefone próprio, e nenhum campo novo foi criado). Comparado pelo **DDD + os últimos 8 dígitos**, sem o 55 do país e o 0:
  o celular com e sem o 9 da frente é o mesmo telefone.
- **H63. Com quem se compara, e quando:** só com as contas que **estão no Clube agora** (não com outras entradas que
  esperam a conferência), e só na **entrada** (corrigir o endereço ou o telefone depois não confere de novo; **mudou em
  24/12/2026: confere de novo, ver a reconferência e a H74**). Até 20 contas
  que bateram ficam anotadas por entrada.
- **H64. CPF igual também vai para a lista:** o gerente vê que alguém tentou com o CPF de um membro (ajuda o caso da H8:
  quem usou o CPF de outra pessoa primeiro). **Liberar fica travado enquanto o CPF estiver em outra conta do Clube** (um CPF
  por conta); se a outra conta sair, dá para liberar. A frase antiga da H8 ("Este CPF já está no Clube em outra conta...")
  deixou de existir: vale a frase única.
- **H65. Uma entrada esperando por conta:** com uma entrada esperando, uma nova tentativa recebe a mesma resposta e **não
  confere nada** (quem tenta descobrir se um CPF ou telefone é cliente tem uma chance por conta até o gerente decidir),
  além dos limites de tentativas da H21.
- **H66. O mesmo tempo:** toda entrada bloqueada responde depois de pelo menos **1 segundo** (contado do começo do pedido),
  bem acima do que a conferência leva.
- **H67. Prazo da conferência:** o cadastro guardado espera **30 dias**; depois, a entrada vence (o worker, de hora em hora),
  o cadastro sai e a pessoa pode pedir de novo. Apagar a conta também tira o cadastro guardado.
- **H68. Quem confere:** `clube.conferir_entradas` para sócio investidor, sócio gerente, **gerente** e programador (a
  hipótese do responsável); o **administrador não**. A tela fica no menu "Cardápio", logo abaixo do Clube.
- **H69. Liberar:** o membro nasce na hora da liberação (as boas-vindas valem no primeiro pedido pago depois dela; o
  aniversário, se estiver na semana). Os aceites são os gravados no pedido de entrada (o do Clube, o das ofertas e, se
  marcou, o das alergias).
- **H70. Aceite do Clube, versão 2026-12-23:** a verificação nova usa o telefone da conta, faz uma pessoa da equipe conferir
  e guarda o cadastro antes de a pessoa virar membro; o texto de 2026-12-19 não dizia isso. Frase acrescentada: "Para
  conferir a conta única, o CPF, a data de nascimento, o endereço e o telefone da minha conta são comparados com os de quem
  já está no Clube; se houver coincidência, minha entrada fica para o gerente da loja conferir, e esses dados ficam
  guardados só até a conferência (no máximo 30 dias)." Quem já é membro **não** precisa aceitar de novo (pergunta P8 ao
  jurídico). O texto continua provisório (H12).
- **H71. Aniversário: entrar ou ser liberado dentro da semana dá o presente na hora** (além do worker de hora em hora), para
  quem entra no último dia da semana não ficar sem. **Mudou em 24/12/2026 ("Pessoa tem que pedir ao atendente, senão não
  ganha"):** dá o DIREITO de pedir a cortesia naquela semana, não o presente.
- **H72. R$ proibido:** o presente "desconto em R$" guardado do cadastro antigo fica guardado e desligado (não se apaga),
  só pode mudar para pontos; nenhum caminho cria ou liga um presente em R$.

### Evidência dos ajustes de 23/12/2026 (migração 0097)
- `packages/dominio/testes/clube-entradas.teste.ts` (27 testes; PostgreSQL real; a entrada pelo `erp_loja`, a conferência pelo
  `erp_app`, o prazo pelo `erp_worker`): o CPF sozinho; cada par (nascimento e endereço, nascimento e telefone, endereço e
  telefone) e os três; um critério só não bloqueia (nem um critério com cada uma de duas contas); quem saiu entra de novo; a
  normalização do endereço e do telefone (com e sem o 9); a mesma resposta e o mesmo tempo para o CPF, o par e a entrada já
  esperando; os limites; a lista sem dado pessoal; liberar (membro com o cadastro mandado, decisão, auditoria, eventos, só
  inserção, uma vez só) e recusar (pode pedir de novo; motivo conferido); o CPF ainda em outra conta (liberar travado até
  ela sair); cada cargo (sócios, gerente e programador sim; administrador e caixa não, com a recusa na auditoria); dois
  gerentes decidindo ao mesmo tempo; **duas entradas ao mesmo tempo com dados que colidem (uma terceira conexão segura a
  trava do nascimento até as duas esperarem): só uma passa direto, a outra cai na conferência**, três voltas; o prazo de 30
  dias; a conta apagada; os papéis.
- `packages/dominio/testes/clube-premios.teste.ts`: a H55 (o dia, 6 dias depois, 7 dias depois, amanhã, quem saiu, uma vez
  por ano, o forjado fora da semana, a troca e o vencimento no fim do 6º dia), entrar dentro da semana, o calendário (virada
  do ano 28/12 a 03/01, 29/02 em 2027, 2028, 2100 e 2000) e o fuso (a loja num fuso 12 h atrás ou 14 h à frente de UTC: o
  dia é o da loja e o fim da semana é a meia-noite do fuso da loja); a liberada ganha as boas-vindas e o aniversário; H45
  (nem a gestão nem o banco deixam um presente passar a R$; o guardado não liga); H57 (nenhuma regra fala em dinheiro).
- `apps/loja/testes/clube-api.teste.ts`: a mesma resposta HTTP (status, corpo, cabeçalhos) para os três motivos; a conta
  mostra só a espera. `apps/gestao/testes/matriz-api.teste.ts`: as 3 rotas novas, cargo por cargo.
- `packages/banco/testes/migracao-0097.teste.ts`: ida, volta letra por letra das 3 funções trocadas, recusa com entrada
  para conferir (ou só o evento dela) e ida de novo.
- Telas: `apps/gestao/testes-tela/clube-entradas.spec.ts` (o gerente libera e recusa pela gaveta; o administrador e o caixa
  recebem o bloqueio; celular) e `loja-clube.spec.ts` (a segunda conta com os mesmos dados vê só a mensagem e, liberada,
  vira membro).
- Testes antigos ajustados: os cadastros de teste do Clube passam a ter telefone e complemento únicos
  (`telefoneDeTeste`, `complementoDeTeste` em `testes/apoio.ts`), senão cairiam na conferência por acaso.

### Revisão do PR 396 (APROVADO COM AJUSTES, 23/12/2026), corrigida na mesma branch
1. **(MÉDIO) O prazo de 30 dias não depende mais das outras tarefas do worker:** `rodarCadaTarefa` (`clube-worker.ts`) roda
   vencer os pontos, dar os presentes e vencer as entradas, cada uma com o seu tratamento de erro e o seu registro. Teste: com
   as duas primeiras falhando, a entrada de 31 dias vence assim mesmo.
2. **(MÉDIO) A H44 vale pelo banco:** `clube_entrada_conferir` virou a única porta de entrada. Ela grava os aceites e, sem
   coincidência, o membro, o cadastro, as alergias, o evento e o presente de aniversário. A loja perdeu o INSERT em
   `clube_membro` e em `clube_membro_dados` (lista nova `soMudar`: lê e corrige o cadastro, não insere), e a gestão e o
   worker perderam o INSERT e o UPDATE em `clube_membro`. Teste: o `erp_loja` tentando inserir direto é recusado; a função
   sem o aceite também.
3. (Contornar os 2 de 3 trocando o endereço ou o telefone depois de entrar: **decidido em 24/12/2026**, a reconferência; ver
   "Decisões finais do responsável (24/12/2026)".)
4. **(BAIXO) Motivo:** até 120 letras (tela, servidor e banco), com a ajuda "Não escreva dados pessoais (CPF, telefone,
   endereço)".
5. **(BAIXO) Liberar com o Clube desligado é recusado** ("O Clube está desligado: ninguém entra agora. Ligue o Clube (sócios)
   antes de liberar, ou recuse a entrada."); recusar continua. Teste.
6. **(BAIXO) O CPF único na entrada:** o tratamento do erro do índice saiu do domínio. Ele não acontece: só a função da entrada
   e a liberação gravam o cadastro, as duas com a trava do CPF e a comparação antes. Se acontecer, é erro do sistema.
7. **(BAIXO) A loja não lê mais a tabela das entradas:** a função estreita `clube_conta_em_conferencia(conta)` (SECURITY
   DEFINER, sim ou não) no lugar do SELECT; o ensaio confere.
8. **(BAIXO) O histórico das coincidências é permanente:** entrou na pergunta P9 do jurídico.
9. **(Opcional) A corrida também pelo CPF:** voltas com o mesmo CPF, e o banco conferido (uma conta só com o CPF no Clube).

Rodada 2 (APROVADO COM AJUSTES, 4 itens baixos), corrigida na mesma branch:
1. `clube_entrada_conferir` recusa a entrada com o Clube desligado, mesmo chamada direto pela loja (teste).
2. A versão dos aceites é conferida pelo banco: `clube_versao_do_aceite(tipo)` tem as versões que valem (as mesmas do
   código; um teste compara). Um aceite de outra versão (como 1999-01-01), do Clube, das alergias ou das ofertas, é recusado
   e nada é gravado (teste). Mudar o texto de um aceite pede versão nova no código e uma migração que troque essa função.
3. O ensaio da homologação chama `clube_entrada_conferir` com a assinatura nova, e cada recusa da 0097 tem de ser por
   permissão (`sem_permissao`): outro erro, como "função não existe", faz o ensaio falhar.
4. A volta da 0097 devolve INSERT e UPDATE em `clube_membro` ao `erp_worker` (e ao `erp_app`, e o INSERT da loja); o teste da
   migração confere as permissões antes, depois da ida e depois da volta.

## Decisões finais do responsável (24/12/2026): DECIDIDO
Palavras do responsável (24/12/2026), registradas como decididas:
- **"Ganha pontos no delivery, troca só na loja."**
- **"Pontos só podem ser trocados para consumo na loja, assim como a cortesia de aniversário. Pessoa pode até marcar de
  retirar na loja ou levar ela mesma, mas nunca pelo delivery da empresa."**
- Sobre a H71: **"Pessoa tem que pedir ao atendente, senão não ganha."**
- **Aprovadas:** H60 a H70 e H72 (como estavam). **H71 mudou** (abaixo).
- **Reconferir quando o membro troca o endereço ou o telefone** (decisão sobre o item 3 da revisão do PR 396): aprovado.

O que mudou no sistema (migração **0098**, branch `feat/s12-clube-troca-na-loja`):
1. **A troca de pontos por prêmio nunca vai em pedido entregue pela empresa.** A loja online já tem o modo "Retirar na
   loja" (`loja_pedido.receber`): a troca só vale nele. No carrinho, "Trocar pontos por prêmio" só aparece na retirada; na
   entrega aparece o aviso "Prêmios do Clube só para consumir ou retirar na loja. Para trocar pontos, escolha Retirar na
   loja."; trocar o pedido para entrega tira os prêmios do carrinho, com "Os prêmios saíram do carrinho." antes do aviso. A
   revisão e o "Pagar" recusam no servidor (`premiosDoPedido` com a forma de receber) e o banco também
   (`loja_pedido_confere_resgate`, trocado: "Prêmio do Clube em pedido de entrega", com a dica `premio_so_na_loja`, que o
   "Pagar" traduz). **Ganhar pontos continua em todos os canais**, inclusive no delivery. "Levar" feito pela própria pessoa
   é o pedido de retirada (ela retira e leva). Mesa e balcão (consumo na loja): parte 5, pelo atendente.
2. **A cortesia de aniversário deixa de ser automática.** O worker não dá mais o presente de aniversário
   (`clube_presentes_dar` sem o aniversário; o "sentimos sua falta" continua), a entrada e a liberação no Clube também não
   (`clube_entrada_conferir` e `clube_entrada_liberar` sem a chamada). O que já foi dado fica (RC-17). Ela só entra quando
   **pedida**, na semana do aniversário (do dia até 6 dias depois, uma vez por ano), por `clube_cortesia_pedir(conta)`, que
   recusa fora da semana, a segunda vez no ano e o presente desligado; a conferência do extrato
   (`clube_ponto_movimento_confere`, trocada) só aceita o presente de aniversário com a marca da cortesia pedida nesta
   transação. Os pontos da cortesia vencem no fim do 6º dia depois do aniversário, como antes (H55), e a tela diz até quando
   ("válidos até o fim de DD/MM, só para consumir ou retirar na loja"). **"Nunca na entrega" vem da troca** (item 1): a
   cortesia vira pontos da conta, não fica ligada a um pedido, e esses pontos, como todos, só se trocam em pedido de
   retirada (o banco recusa a entrega). Pelo app, o botão fica só no carrinho de retirada (revisão do PR 398, item 1: a
   função recebia a forma de receber do navegador, que o banco não tinha como conferir; o parâmetro saiu).
3. **H71 passa a ser:** entrar no Clube, ou ser liberado pelo gerente, dentro da semana do aniversário dá o **direito de
   pedir** a cortesia naquela semana (a conta mostra "Feliz aniversário! Você pode pedir N pontos de cortesia até DD/MM, num
   pedido para retirar na loja."), não o presente automático.
4. **Presentes em pontos já dados** (boas-vindas, sentimos sua falta) seguem a mesma regra da troca: os pontos existem, mas
   só se trocam em consumo ou retirada na loja (a regra é da troca, então vale para todo ponto, de onde vier).
5. **Reconferência:** quando um membro troca o endereço do Clube (`mudarEnderecoDoClube`) ou o telefone da conta
   (`mudarDadosDoCliente`), o banco refaz a comparação de 2 entre 3 (nascimento, endereço e telefone) com os outros membros
   (gatilhos `clube_membro_dados_reconferir` e `cliente_dados_reconferir_clube`, função `clube_alteracao_reconferir`, as
   mesmas travas da entrada). Se bater, **a troca acontece**, a pessoa continua no Clube e com os pontos, não recebe nenhuma
   mensagem, e a alteração entra na lista do gerente (`clube_alteracao_conferencia`, `_conta` e `clube_alteracao_decisao`,
   só de inserção, sem dado pessoal). O gerente marca **"Está certo"** ou **"Tirar do Clube"** (`clube_alteracao_certo` e
   `clube_alteracao_tirar`, com autor, horário, motivo opcional de até 120 letras e auditoria). Tirar do Clube é o mesmo
   caminho do "Sair do Clube": o cadastro do Clube e as alergias saem, fica a marca de que foi membro (fim com o motivo novo
   `gerente`), a conta continua, os pontos ficam parados (H18) e, na parte 7, a pessoa aparece como "saiu". A mesma
   permissão `clube.conferir_entradas` e a mesma tela, que passou a se chamar **"Clube: para conferir"** (menu "Cardápio";
   rotas `GET /api/clube/alteracoes`, `POST /api/clube/alteracoes/certo` e `/tirar`).
6. **Textos ao cliente em versão nova:** regras dos prêmios **2026-12-24** (troca num pedido para retirar na loja; frase nova
   "Os prêmios do Clube são só para consumir ou retirar na loja (você mesmo retira ou leva): nunca vão na entrega. Vale
   também para os pontos dos presentes. Você continua ganhando pontos nos pedidos de entrega."; o presente de aniversário
   virou "Cortesia de aniversário ... só quando você pedir", com o botão); regras dos pontos **2026-12-24** (frase nova "Você
   ganha pontos nos pedidos de entrega e nos de retirada. Para usar os pontos, a troca por prêmios é só para consumir ou
   retirar na loja: nunca na entrega."); **aceite do Clube 2026-12-24** (a comparação também ao mudar o endereço ou o
   telefone, o gerente pode tirar do Clube, "a cortesia de aniversário"), também no banco (`clube_versao_do_aceite`). No
   extrato, "Presente de aniversário" passou a "Cortesia de aniversário". Gestão (aba Presentes): a cortesia é pedida.
   Jurídico: `docs/juridico/clube-premios/` (troca só na loja, cortesia pedida, a reconferência, P10: tirar do Clube sem
   avisar).

### Hipóteses novas (para o "ok" do responsável; todas reversíveis)
- **H73 (do coordenador, aplicada). Como se pede a cortesia agora:** na parte 5, o atendente lança na mesa ou no balcão. Até
  lá, no pedido online de **retirada**, a pessoa pede pelo botão "Quero minha cortesia de aniversário", que só aparece na
  semana dela e com o modo retirada (também na conta, um aviso). Os pontos entram no saldo na hora, vencem no fim da semana e
  se trocam por prêmio no mesmo pedido de retirada ou em outro até lá. **Recomendação:** sim.
- **H74. Reconferir só quando o dado trocado entra na coincidência:** a alteração entra na lista quando o critério trocado
  (endereço ou telefone) está entre os que bateram com a outra conta. Dois membros que já batiam por nascimento e endereço
  (liberados pelo gerente, "moram juntos") não voltam à lista quando um troca o telefone para um número novo; voltam se o
  telefone também passar a bater. Trocar só a grafia (o mesmo CEP, número e complemento depois de normalizar) ou só a rua
  não confere de novo. Compara só com quem está no Clube agora (como a H63); até 20 contas por alteração. **Recomendação:**
  sim.
- **H75. Aceite 2026-12-24 e os membros atuais:** quem já é membro não precisa aceitar de novo (como a H70); a pergunta P10
  vai ao jurídico. **Recomendação:** sim, até a resposta. **Respondida em 24/12/2026: "Ainda é teste. Não precisa preocupar
  com isso."** Não há membros reais (nada no ar), então ninguém aceita de novo; a pergunta saiu do jurídico.
- **H76. O que fecha uma alteração esperando:** a própria pessoa sair do Clube ("Saiu do Clube antes") ou apagar a conta
  ("Conta apagada"), sem autor; "Tirar do Clube" fecha também as outras alterações esperando da mesma conta, com o mesmo
  autor. Tirar de quem já saiu é recusado ("Marque Está certo para fechar"). Sem prazo de vencimento (não há dado guardado à
  parte, diferente da entrada). **Recomendação:** sim.
- **H77. A mesma permissão:** `clube.conferir_entradas` (sócios, gerente e programador) também decide as alterações; não
  foi criada permissão nova. **Recomendação:** sim.
- **H78. Pedido de "levar":** a loja online não tem um modo "para levar" separado; "levar ela mesma" é a retirada. A mesa e o
  balcão (parte 5) terão o consumo na loja. **Recomendação:** sim.
- **Respostas do responsável (24/12/2026): H73, H74, H76, H77 e H78 APROVADAS; H75 respondida acima ("ainda é teste").** O
  responsável autorizou seguir as recomendações nesta noite.
- **H79 (nova, da revisão do PR 398). Apagar a conta e criar outra com o mesmo CPF** dá de novo a cortesia de aniversário e
  as boas-vindas no mesmo ano: é efeito da exclusão a pedido (LGPD), que apaga o CPF; nada da conta antiga sobra para
  comparar (a mesma brecha da H44, que fica com o jurídico na P1). **Alternativa:** guardar, depois da exclusão, só um
  resumo (hash) do CPF com o ano da última cortesia e se já ganhou as boas-vindas, sem conta nem nome (pede texto novo no
  aceite e o ok do jurídico). **Recomendação:** aceitar assim agora e revisar antes de ir ao ar.
  **Aceita pelo responsável em 24/12/2026, com o aval do jurídico ("ok e já aceito pelo jurídico"):** fica assim (a exclusão
  a pedido apaga o CPF; nada é guardado para comparar depois).

### Revisão do PR 398 (APROVADO COM RESSALVAS, só BAIXO, 24/12/2026), corrigida na mesma branch
1. **A cortesia e a entrega:** a função recebia a forma de receber vinda do navegador e a cortesia não fica ligada a pedido,
   então "o banco recusa a entrega" era só nominal. O parâmetro saiu (`clube_cortesia_pedir(conta)`, ação `clube-cortesia`
   com corpo vazio); a garantia "nunca na entrega" é a da troca (item 1 acima), e o teste prova que os pontos da cortesia não
   trocam num pedido de entrega (revisão e "Pagar"). O botão continua só no carrinho de retirada. Os pontos vencem no fim do
   6º dia depois do aniversário: a tela diz "válidos até o fim de DD/MM".
2. **O telefone trocado enquanto a entrada esperava:** a entrada para conferir guarda o telefone da conta do momento do
   pedido (normalizado, junto do cadastro guardado, que sai na decisão); na liberação, se ele mudou, a comparação é refeita
   (`clube_alteracao_reconferir(conta, 'telefone')`) e a alteração vai para "Clube: para conferir". Sem troca de telefone,
   nada (o gerente já conferiu aquela coincidência). O endereço do Clube não muda durante a espera (a pessoa não é membro).
   Entradas de antes da 0098 não têm o telefone guardado: nada a comparar.
3. **A volta da 0098 e o EXECUTE do presente de aniversário:** a ida anota no comentário da função quem executava antes; a
   volta devolve exatamente a esses papéis (e recusa se a anotação faltar). O teste da migração cobre dois estados de antes.
4. Respostas do responsável e a H79 (acima); a P10 antiga (o aceite e os membros atuais) saiu do jurídico.

### Evidência das decisões finais (24/12/2026, migração 0098)
- `packages/dominio/testes/clube-premios.teste.ts`: troca na entrega recusada na revisão e no "Pagar" (nada gravado nem
  tirado), aceita na retirada, a entrega dando pontos; o banco recusando o pedido de entrega com a troca certa; o worker não
  dá mais o aniversário; a cortesia: fora da semana, recusada; dentro, aceita (vence no fim do 6º dia); segunda vez no ano,
  recusada; corpo com a forma de receber, recusado; os pontos da cortesia não trocam na entrega (revisão e "Pagar"); três
  pedidos ao mesmo tempo, uma entra; desligada, indisponível; o
  forjado sem a marca da cortesia pedida e a função do presente chamada direto, recusados; a entrada e a liberação dentro da
  semana dão o direito, não o presente; o fuso da loja; os textos presos às versões novas.
- `packages/dominio/testes/clube-alteracoes.teste.ts` (14 testes; com o telefone trocado durante a espera da entrada, liberada
  depois, e o caso sem troca): endereço e telefone (com e sem o 9) que colidem entram
  na lista, a troca vale e os pontos não mudam; um critério só não entra; grafia e rua não reconferem; quem não é membro
  não entra; H74; a lista sem dado pessoal; "Está certo" e "Tirar do Clube" com autor, motivo, auditoria, uma vez, só
  inserção; tirar = sair (fim "gerente", evento, conta e pontos ficam); sair sozinho e apagar a conta fecham; cada cargo;
  duas trocas ao mesmo tempo (a segunda vê a primeira); dois gerentes ao mesmo tempo; os papéis.
- `packages/banco/testes/migracao-0098.teste.ts`: ida, volta letra por letra das 6 funções trocadas, recusa da volta com
  alteração, membro tirado ou cortesia pedida, a coluna nova do telefone, o EXECUTE do presente de aniversário devolvido
  exatamente (dois estados de antes), e ida de novo.
- `apps/loja/testes/clube-api.teste.ts` (a ação `clube-cortesia`: Origin, corpo vazio e estrito, 409 fora da semana e na segunda vez,
  401 sem conta), `apps/gestao/testes/matriz-api.teste.ts` (as 3 rotas novas, cargo por cargo), `loja-papel.teste.ts` (as
  funções da loja), ensaio da homologação (as listas de funções dos papéis e as recusas novas).
- Telas (`channel: "chromium"`): `loja-clube.spec.ts` (entrega sem a troca e com o aviso, retirada com a troca, voltar para
  a entrega tira o prêmio; a cortesia pelo botão só na retirada) e `clube-entradas.spec.ts` ("Clube: para conferir", Está
  certo e Tirar do Clube, administrador e caixa com 403).

### Revisão do PR 385 (APROVADO COM AJUSTES, 23/12/2026), corrigida na mesma branch
1. **Lotes (MÉDIO):** `clube_pontos_lotes` espalhava o total usado pelos lotes a cada leitura, então um lote criado DEPOIS
   que vence antes "pagava" trocas antigas (180 pontos de 12 meses, troca de 100, presente de 50 por 1 dia: o presente
   aparecia com 0 e nada vencia). Agora a conta refaz o extrato em ordem cronológica: cada troca gasta só os lotes que
   existiam na hora dela (os que vencem primeiro, H51), cada parte fica anotada, a troca desfeita volta para o lote que a
   segura (H50 se ele já venceu), e o estorno passa as partes que o lote segurava para os outros lotes ou para a dívida
   (H17 "A"). Escolhido em vez de gravar o lote de cada uso porque não muda o extrato e cobre também o estorno e a dívida.
   Testes: presente curto depois de uma troca, validade encurtada pelos sócios depois de uma troca, troca desfeita voltando
   aos lotes de onde saiu.
2. **Troca desfeita em "falhou" e "incerto" (MÉDIO):** testes do cartão recusado, do Pix que não foi gerado e do cartão
   incerto (cobrado depois e devolvido), cada um com os pontos voltando uma vez só.
3. **Convênio com prêmio (MÉDIO):** testes da empresa pagando uma parte, da empresa pagando tudo (confirmado no "Pagar") e do
   Pix vencido (a fatura e os pontos voltam), e o forjado com o item de prêmio dentro do desconto do convênio.
4. **Prêmio no convênio recusado já no "Pagar" (BAIXO):** `loja_fatura_online_confere` (0078, trocada; a volta a devolve
   letra por letra) recusa com mensagem própria, que o "Pagar" traduz ("Seus pontos ou o prêmio mudaram agora").
5. **Dinheiro dos pontos só para `clube.gerenciar` (BAIXO, decisão do coordenador):** o valor de referência, quem gravou, o
   valor em aberto e os preços só vão para dono, gerente_geral e programador; gerente e administrador (só `clube.ver`)
   recebem só o número de pontos em aberto, e a tela não mostra o campo. Teste por cargo.
6. **Worker (BAIXO):** sem INSERT e UPDATE em `clube_premio` e `clube_presente` (só lê); teste e ensaio da homologação.
7. **H59 (BAIXO, decisão do coordenador):** acima.
8. **Sem float no valor de referência (BAIXO):** a conversão entre centésimos de centavo (inteiros) e o decimal do banco é
   feita pelo próprio banco.
9. **Presentes do worker (BAIXO):** uma volta por vez (`pg_try_advisory_xact_lock`; quem não pega pula a volta), contra a
   espera mútua entre dois workers. Teste com a trava segura por outra conexão e com duas voltas ao mesmo tempo.

### Rodada 2 da revisão do PR 385 (APROVADO COM AJUSTES, 23/12/2026), corrigida na mesma branch
A. **O estorno usava lote vencido e ainda não gravado (MÉDIO):** lote A de 100 com troca de 60, presente de 50 vencido há
   1 hora (o worker ainda não passou), lote F de 100, pedido A cancelado: as partes da troca iam primeiro para o presente
   vencido, ele ficava com 0 e nunca vencia (saldo 90 em vez de 40). Agora: (1) o cancelamento grava o vencimento devido da
   conta logo depois da trava, antes do estorno (como a troca já fazia); (2) segunda guarda, na própria conta dos lotes: a
   troca e o estorno só usam lote que não venceu na hora do uso (pelo "relógio do extrato", o maior horário visto até ali,
   para o vencido não voltar a valer se dois movimentos gravarem fora de ordem por microssegundos). Os outros caminhos que
   gravam depois da trava não escolhem lote (a troca desfeita devolve às mesmas partes; boas-vindas e presentes criam lote
   novo). Dois testes, cada um vermelho sem a sua parte: o caso provado, pelo cancelamento de verdade (o vencimento do
   presente, 50, gravado antes do estorno; sobram 50 no F), e a conta dos lotes com a troca e o estorno gravados direto, sem
   o vencimento antes. Os testes que envelhecem um lote passam a vencê-lo "agora", não "1 segundo atrás": com a guarda, um
   lote vencido antes da troca não paga a troca (o certo); as verificações dos testes não mudaram.
B. **O custo da conta dos lotes crescia mais que o extrato (MÉDIO):** a conta procurava, para cada parte de cada troca, o lote
   que vence primeiro entre todos, e a dívida era procurada entre todas as partes. Agora: os lotes vêm de uma consulta só,
   com a posição de cada um na ordem de uso; os que podem pagar ficam num heap por essa posição (o vazio, o estornado e o
   vencido saem quando chegam ao topo; um lote que recebe pontos de volta entra de novo); a dívida é uma fila com o total
   corrido (sem dívida, nada a percorrer); a troca desfeita só olha as partes nascidas depois dela; o lote do estorno e do
   vencimento é achado por busca binária; as listas são escritas por posição (sem copiar a lista inteira a cada parte).
   Menos contas repetidas: uma conta rápida, sem refazer os lotes ("algum lote não estornado já venceu?"), antes do
   vencimento da conta, da conferência da troca e do saldo para trocar (a conta nova não refaz o extrato nenhuma vez no
   "Pagar"); o cancelamento grava o vencimento uma vez por pedido, não uma por lote.
   **Medido (mesma montagem: presentes de 10 com validades espalhadas, uma troca a cada 4 lotes, uma desfeita a cada 20; a
   melhor de 3):**

   | Lotes | Ler os lotes, antes | Ler, depois | Gravar um vencimento, antes | Gravar, depois |
   |---|---|---|---|---|
   | 1100 | 89 ms | 8 a 12 ms | 98 ms | 18 a 22 ms |
   | 2000 | 293 ms | 14 a 18 ms | 259 ms | 31 a 34 ms |
   | 5000 | 1556 ms | 39 a 43 ms | 1764 ms | 82 a 92 ms |

   O resultado é o mesmo da conta anterior (com a guarda do item A): comparado à mão em 400 extratos sorteados com a conta
   antiga mais a guarda, nenhuma diferença; e o teste novo `clube-pontos-lotes.teste.ts` compara a conta do banco, lote por
   lote, com uma conta de referência escrita no teste do jeito mais simples, em 300 extratos sorteados com semente fixa
   (lotes, trocas, desfeitas, estornos e vencimentos misturados, horários que às vezes andam para trás; com dívida e com lote
   vencido antes do uso em mais de um quarto deles). Todos os testes de lotes e de estorno passam sem mudar. Teste de teto (`clube-pontos-desempenho.teste.ts`): 2000 lotes, ler abaixo de 150 ms e gravar um
   vencimento abaixo de 200 ms (cerca de 8 e 6 vezes o medido depois, abaixo do medido antes; mediana de 5, até 3 rodadas,
   fica a melhor, como na sangria cega). Com a conta antiga o teste fica vermelho (ler 247 ms, gravar 504 ms).
   **Mutações da rodada 2, todas vermelhas (14):** o cancelamento sem o vencimento antes; a conta sem a guarda do vencido; o
   relógio do extrato parado; as duas juntas; o heap subindo ao contrário; o heap descendo sem o filho menor; a dívida nunca
   coberta; a troca desfeita sem devolver o lote ao heap; o estorno sem passar as partes; a troca desfeita sem tirar a
   dívida; a busca do lote errada; a saída fora da ordem de uso; a conta rápida dizendo sempre "nada vencido"; o saldo para
   trocar sem o vencido. Na primeira rodada, quatro (heap descendo, troca desfeita e heap, troca desfeita e dívida, busca)
   passaram nos testes de sempre (extratos pequenos) e ganharam o teste da conta de referência.
   **Uma falha do CI na primeira subida da rodada 2 (3f6969d): `loja-pagamento.teste.ts` ("o limite por faixa...") recusou o
   limite 501 ("Limite de 1 a 500 pedidos"). A causa eram os dois testes novos: os pedidos fictícios das trocas (500 no de
   desempenho, quase 3000 no do sorteio) entravam na loja do delivery e ocupavam a faixa da cozinha, que o outro arquivo
   conta ao mesmo tempo. Reproduzido aqui com a mesma semente do CI e corrigido: cada arquivo cria uma loja só dele; os
   extratos sorteados ficam todos no futuro (o worker do vencimento, que outros testes rodam ao mesmo tempo, não acha nada
   neles); o presente vencido do teste do item A é gravado vencido no fim do teste; e as três conferências "o worker não
   venceu nada" (de toda a base) passam a olhar só a conta do próprio teste, com o mesmo sentido.

### Evidência da parte 4 (22/12/2026)
- `packages/dominio/testes/clube-premios.teste.ts` (21 testes; PostgreSQL real; o "Pagar" e a conta pelo `erp_loja`, a
  confirmação, o cancelamento e o worker pelo `erp_app` e pelo `erp_worker`; duas lojas na disputa): os textos presos à
  versão; as versões dos prêmios (autor, só de inserção, sem autor recusado, a gestão e o worker sem gravar); só
  `clube.gerenciar` (gerente e administrador recusados); o produto que pede escolha recusado; o valor de referência e a
  sugestão; a troca na revisão e no "Pagar" (fora do subtotal e do desconto, uma vez com a mesma chave, o link do pedido);
  **RC-01**: o prêmio baixa a ficha uma vez na liberação, aviso repetido não baixa nem gera ticket, a conta do pedido e os
  pontos ganhos só do que foi pago; o preço do dia (recusa sem gravar, a versão guardada, o passado não muda); o que impede
  (convidado, não membro, quem saiu, Clube desligado, saldo, saldo negativo, prêmio fora, mais de 3, quantidade); os pontos
  vencidos não trocam; a troca desfeita (vencido, valor diferente, uma vez) e a forjada recusada; H17 (devolvido não
  devolve); duas trocas ao mesmo tempo; o banco recusando o forjado (pontos, valor, quantidade, produto, versão velha, 4º
  item, pedido que não soma, troca sem saldo, desconto do Clube contando o prêmio, item depois do pedido) e nenhum papel
  gravando direto; a ordem dos lotes; a troca desfeita depois do vencimento (dois vencimentos, o worker acha); os presentes
  (desligados, boas-vindas, aniversário, sentimos sua falta, o forjado recusado); a conta apagada com troca em andamento.
- `packages/banco/testes/migracao-0095.teste.ts`: ida, volta letra por letra das 5 funções trocadas, recusa com referência,
  versão com autor, presente, pedido com troca e movimento de troca, e ida de novo.
- Ajustados: `clube-pontos.teste.ts` (o texto da H40 e da ordem, versão 2026-12-22b; o uso montado com pedido),
  `clube.teste.ts` (o painel com os pontos; presente só em pontos), `loja-acompanhar.teste.ts` (as chaves novas do link),
  `matriz-api.teste.ts` (a rota nova), `clube-so-ver.teste.ts`, telas (`clube.spec.ts`: a versão do prêmio, o presente em
  pontos, o valor de referência com a sugestão, 403 na rota nova; `loja-clube.spec.ts`: os prêmios na conta, o extrato com o
  presente, o "Trocar pontos" no carrinho; `ajuda-nos-campos.spec.ts`) e o ensaio da homologação (as permissões novas).
- Suíte inteira (`pnpm teste`): uma falha na primeira rodada, em `loja-pagamento.teste.ts` (os pedidos esperando o pagamento
  por cliente): a causa era este arquivo novo, que deixava a regra da loja com 5 pedidos esperando por cliente; corrigido (o
  fim do arquivo volta a 2) e conferido no banco depois da rodada.
- **36 mutações, todas vermelhas.** No banco: a troca sem o saldo; o item de prêmio com outros pontos, versão velha, 2
  unidades, outro produto e o 4º item; o pedido online sem somar a troca; o pedido devolvido devolvendo os pontos (H17); a
  troca desfeita de pedido feito; o pedido não feito sem devolver; o presente com outro número; as boas-vindas fora do
  primeiro pedido; o aniversário fora do mês; o "sentimos sua falta" antes do prazo; os lotes pela data do ganho; o presente
  que não vence; a ida para a cozinha sem a troca na soma; o desconto do Clube contando o prêmio; a versão sem o autor; o
  presente ligado com desconto. No domínio: a revisão sem o saldo; o saldo contando o vencido; o "Pagar" sem os pontos vistos;
  a conta do pedido sem a troca; a gestão ligando presente com desconto e aceitando produto com tamanho; o worker sem achar o
  lote que voltou; "pedir de novo" com o prêmio; a referência sem `clube.gerenciar`; o texto da H40 sem versão. Quatro
  mutações passaram na primeira rodada e ganharam teste (2 unidades, outro produto, o 4º item, o prazo do "sentimos sua
  falta"). Três guardas são de duas camadas (o gatilho ou o worker conferem antes, e a conferência do banco recusa de novo):
  tirar só uma camada não muda nada; tirar as duas fica vermelho (boas-vindas, aniversário, Clube desligado).

## Parte 5a em detalhe (construída na branch `feat/s12-clube-p5a-alergias`, migração 0102)
A parte 5 foi dividida em dois PRs (uma regra crítica por PR): **5a** (alergias no pedido e na cozinha, aviso no cardápio,
cópia dos dados) e **5b** (o Clube na mesa e no balcão, pelo atendente e pelo caixa).
- **Para quem é cada item (H32, H34):** na loja online, se a conta é membro com alergia registrada, cada linha do carrinho
  pergunta "Para mim" ou "Para outra pessoa", com o atalho "Tudo para mim"; o padrão é "Para mim". O "Pagar" grava a escolha
  de cada item em `pedido_item_para_quem` (titular ou outra; só de inserção; a hora é a do banco; o gatilho recusa a escolha
  de item já enviado à cozinha ou tirado). Nenhum dado da outra pessoa. Sem alergia, nada é gravado ("para outra" vindo do
  navegador é ignorado). O carrinho guardado na conta não guarda o "para quem" (H95).
- **O alerta na cozinha (H33, H90):** nenhum ticket novo e nenhuma baixa nova (RC-01). O ticket que já nasce na liberação
  mostra, nas telas da produção (tablets e painel da gestão), em cada item do titular, "ALERGIA: glúten, ovos" (só os nomes
  do catálogo, na ordem dele); "outra alergia" vira "ALERGIA: perguntar ao cliente" (com a lista: "...; outra: perguntar ao
  cliente"). Itens "para outra pessoa" não têm alerta. O alerta é lido na hora pela função estreita
  `producao_alertas_de_alergia` (SECURITY DEFINER; só a gestão executa; só tickets das últimas 12 horas de pedido não
  encerrado, de membro ativo com alergia); o ticket não guarda alergia nenhuma.
- **O aviso no cardápio (H11, H94):** o cardápio online traz os alergênicos de cada produto pela ficha técnica, como o site
  (só os códigos e se está conferido). A tela cruza com as alergias do membro logado e mostra "Atenção, você marcou alergia:
  contém glúten; pode conter traços de ovos." no produto e na linha do carrinho (só nas linhas "para mim"). Com a ficha em
  conferência, "Os alergênicos deste produto ainda estão em conferência. Na dúvida, pergunte à loja." Nada é bloqueado.
- **Baixar uma cópia dos dados (H24, H92, H93):** em "Sua conta", "Seus dados", o botão "Baixar uma cópia dos meus dados"
  (ação `POST /api/loja/conta/copia`, Origin obrigatório, corpo vazio estrito). O arquivo `meus-dados-emotion.json` tem a
  conta, os aceites, as participações no Clube, o cadastro do Clube com o **CPF completo** (só aqui, só para a própria conta
  logada), as alergias, as ofertas, o extrato inteiro dos pontos e os pedidos online (até 2000, com os itens e o "para
  quem"). Limites: 5 por minuto por IP e por aparelho, e 3 por hora e 10 por dia por conta; cada cópia fica registrada
  (evento `copia_baixada`, sem o dado).
- **Papéis:** `pedido_item_para_quem`: a loja insere e lê (para a cópia), não muda nem apaga; a gestão e o worker não têm
  acesso (a existência da escolha diria quem tem alergia, como na revisão do PR 365, rodada 2). A função do alerta: só a
  gestão (o worker e a loja não). A loja passou a ler `cliente_aceite` (para a cópia dos aceites da própria conta).

### Hipóteses da parte 5a (aprovadas pela autorização de 24/12, noite; todas reversíveis)
- **H90. O alerta é lido na hora, não copiado no ticket:** o ticket fica como sempre (imutável) e a tela pergunta ao banco.
  Tirar as alergias ou sair do Clube tira o alerta da tela na hora, inclusive de um pedido em preparo; encerrado o pedido
  (ou passadas 12 horas), o alerta some. Assim a alergia fica num lugar só e sai quando a pessoa pede (LGPD: dado mínimo).
  **Alternativa:** copiar o texto no ticket (fica para sempre no histórico do pedido, mesmo depois de a pessoa tirar as
  alergias). **Recomendação:** ler na hora. *Aprovada pela autorização de 24/12, noite.*
- **H91. Sem escolha gravada vale o titular:** item de prêmio do Clube, pedido feito por uma aba antiga do navegador ou
  antes desta parte: o alerta aparece (H32: na dúvida, a cozinha é avisada). **Recomendação:** sim. *Aprovada pela
  autorização de 24/12, noite.*
- **H92. A cópia sem código novo por e-mail:** a sessão do aparelho (o mesmo cookie da conta) basta, com os limites acima e
  o registro. Quando o envio real do e-mail existir, dá para pedir o código antes (pendência da 0053). **Recomendação:**
  sim. *Aprovada pela autorização de 24/12, noite.*
- **H93. O que vai na cópia:** o que a pessoa deu ou o que é dela (conta, aceites, Clube, alergias, pontos, pedidos). Fica
  de fora o que é registro interno de segurança (tentativas, sessões, IP, eventos internos, auditoria). Formato JSON,
  legível e completo. **Pergunta ao jurídico** (sem inventar regra): se a cópia precisa trazer também os eventos da conta.
  **Recomendação:** sim. *Aprovada pela autorização de 24/12, noite.*
- **H94. O aviso do cardápio pela ficha do produto** (a do tamanho não entra, como no site); "outra alergia" não tem aviso
  por produto (não há como saber), só o alerta na cozinha. Só aviso: nada é recusado. **Recomendação:** sim. *Aprovada
  pela autorização de 24/12, noite.*
- **H95. O "para quem" só no pedido:** a pergunta só aparece com alergia registrada; a escolha não fica no carrinho guardado
  na conta (os sócios veem os carrinhos na parte 7, e "para outra pessoa" diria que a conta tem alergia). **Recomendação:**
  sim. *Aprovada pela autorização de 24/12, noite.*

### Revisão do PR 404 (APROVADO COM RESSALVAS, 24/12/2026), corrigida na mesma branch
1. **(MÉDIO) Somar no carrinho:** "+ Prato" com uma linha "Para outra pessoa" somava nela e o prato novo ia sem o alerta. Agora
   só soma numa linha "para mim"; senão, linha nova ("para mim"). Reabrir o carrinho guardado no aparelho volta todas as linhas
   para "para mim" (a conta pode ter mudado; na dúvida, a cozinha é avisada). Teste de tela.
2. **(MÉDIO) A escolha "para quem" guardada para sempre** dizia que a conta tem alergia. Decisão do coordenador, como
   hipótese nova:
   - **H96. A escolha só serve até a cozinha terminar:** ela sai quando as alergias saem (tirar as alergias, sair do Clube,
     ser tirado pelo gerente, apagar a conta: todos esses caminhos apagam as alergias, e o gatilho apaga junto as escolhas dos
     pedidos da conta) e, pelo worker (de hora em hora, tarefa própria em `rodarCadaTarefa`), 30 dias depois de o pedido
     terminar (`pedido_item_para_quem_limpar(30)`). Cada limpeza fica em `pedido_item_para_quem_limpeza` só com o motivo e o
     número de linhas (nem o pedido, nem o item, nem a conta). A escolha nunca muda (UPDATE recusado); DELETE só por essas
     funções (nenhum papel tem DELETE; o gatilho confere a marca da função). **Recomendação:** 30 dias. *Aprovada pela
     autorização de 24/12, noite (decisão do coordenador).* Pergunta P11 ao jurídico.
3. **(MÉDIO) A cópia sem a entrada em conferência e os vínculos:** agora traz a entrada no Clube que espera a conferência
   (pela função estreita `clube_entrada_da_conta`, só a da própria conta; o CPF decifrado só aqui, só para o titular) e os
   vínculos (o de funcionário, desde e até quando; os pedidos de convênio, com o código, a situação e a empresa só depois da
   aprovação).
   - **H97. O que entra a mais na cópia:** a entrada em conferência e os vínculos (acima). **Recomendação:** sim. *Aprovada
     pela autorização de 24/12, noite.*
4. **(BAIXO) Produto com tamanho, adicional ou combo:** o aviso do cardápio diz "O aviso pode variar conforme o que você
   escolher (tamanho, adicionais ou combo)." (a ficha de cada escolha não entra na conta do cardápio).
5. **(BAIXO) A cozinha não cai pelo alerta:** se a leitura do alerta falhar, os cartões aparecem com "Alertas de alergia
   indisponíveis: pergunte ao cliente" e o erro fica no registro (sem dado pessoal). Teste.
6. **(BAIXO) Testes:** tela da produção (a chapa, o Elevador e o painel da gestão mostram "ALERGIA: glúten") e o limite de
   10 cópias por dia.
7. **(BAIXO, registrado) A loja lê as contas de todos:** o papel `erp_loja` lê `cliente_dados`, as alergias e os aceites de
   todas as contas; o filtro pela conta logada é do código (como desde a 0053). Risco aceito: uma loja invadida leria esses
   dados; a chave do Clube (CPF) continua só na loja e a gestão não lê as alergias.
- **Rodada 2 da revisão do PR 404 (APROVADO), três BAIXO levados para a parte 5b (migração 0106):** a função da entrada em
  conferência para a cópia passou a achar a conta pelo resumo do segredo da sessão, dentro do banco
  (`clube_entrada_da_sessao(resumo)`, no lugar de `clube_entrada_da_conta(conta)`, que aceitava qualquer conta); o teste da
  limpeza diz que a marca `erp.para_quem_limpeza` é um parâmetro que o dono da tabela poderia ligar, e que a proteção de
  verdade é nenhum papel ter DELETE; teste do "Tirar do Clube" pelo gerente apagando as escolhas "para quem".
8. **(BAIXO, registrado) O CPF completo na cópia só com a sessão do aparelho** até existir o envio real do e-mail (H92):
   quem pega o aparelho logado baixa a cópia. Quando o e-mail real existir, pedir o código antes (pendência).

### Evidência da parte 5a (24/12/2026)
- `packages/dominio/testes/clube-alergias.teste.ts` (PostgreSQL real; o "Pagar", a conta e a cópia pelo `erp_loja`, a
  confirmação e as telas da produção pelo `erp_app`, o worker): o texto do alerta; o aviso do cardápio (contém, traços, se
  pedir, em conferência, nada em comum); os códigos no cardápio sem nada interno; o titular com o alerta e o "para outra"
  sem; a escolha gravada com a hora do banco e o padrão titular; **RC-01** (dois tickets, um por tipo, uma baixa; o aviso
  repetido não gera ticket nem baixa); "outra alergia" e a lista com "outra"; sem alergia, sem Clube e convidado sem nada; o
  alerta lido na hora (mudar as alergias, tirar, sair do Clube, pedido cancelado, ticket de 13 horas); H34 (não muda, não
  apaga, não nasce depois da cozinha, a hora do banco); o carrinho guardado sem o "para quem"; os papéis; a cópia (CPF
  completo, alergias, pontos, pedidos com o "para quem", nada interno, o registro; quem não é membro; quem saiu; sem conta;
  campo a mais; o limite por conta; nunca o pedido de outra conta).
- `packages/banco/testes/migracao-0102.teste.ts`: ida (com as permissões e a função estreita), volta recusada com escolha
  gravada ou cópia baixada, volta e ida de novo.
- `apps/loja/testes/clube-api.teste.ts`: a ação `copia` (Origin, corpo estrito, 401 sem conta, anexo, sem cache, CPF
  completo, limite por IP). `loja-online.teste.ts`: o campo novo do cardápio. Ensaio da homologação: os papéis novos.

## Parte 5b em detalhe (construída na branch `feat/s12-clube-p5b-mesa`, migração 0106)
- **Identificar o membro na comanda (H98, H103, H104):** em "Sua conta", o membro toca "Mostrar meu código do Clube" e o app
  mostra 6 números que valem 5 minutos e servem uma vez (sorteados pelo banco; no banco, só o resumo; o prazo é do banco). Na comanda (Novo
  pedido) ou na conta do caixa, "Cliente do Clube E-MOTION? Digite o código do app": o atendente (ou o caixa) digita e a
  comanda fica com o membro (`pedido_clube`, um por comanda, só pela função `clube_comanda_identificar`, com a trava do
  pedido). Nada de CPF, telefone ou nome digitado. Código errado, vencido ou já usado: "Código do Clube inválido ou vencido"
  (a mesma frase; a auditoria registra o resultado, nunca o código). Comanda paga ou fechada e Clube desligado: recusado.
  "Tirar o Clube desta comanda" (engano) só com a comanda aberta e sem prêmio valendo.
- **O que a comanda mostra (H106):** o primeiro nome da conta e o alerta de alergia (só os nomes, como na 5a). Para quem
  atende, os prêmios com "Trocar" ou "Pontos não dão" (o saldo não aparece em número) e, na semana do aniversário, "Lançar
  a cortesia". O caixa vê o nome e o alerta e só identifica.
- **Alergias (H100):** os itens da comanda identificada levam o alerta no ticket (a mesma função da 5a, agora também pelo
  membro da comanda); "É para outra pessoa" num item ainda não enviado tira o alerta dele (uma vez, não volta); o envio por
  partes leva a escolha para a rodada seguinte. A escolha sai pela regra da H96 (tirar as alergias, sair do Clube, apagar a
  conta, ou 30 dias depois de o pedido terminar), agora também nas comandas em que o membro foi identificado.
- **Pontos (H43, H101):** quando o caixa marca a conta paga (a marca "quitada"), o banco grava o ganho do membro
  identificado: 1 x pontos por real sobre o total pago sem a taxa de serviço e sem a parte da empresa do convênio, com as
  regras que valem na hora; uma vez por marca (chave única). Conta reaberta (pagamento estornado): sai o que o ganho deu e
  ainda não venceu (compensatório); paga de novo, um ganho novo. Conta dividida: um ganho quando a última parte quita. Sem
  membro na comanda, nada.
- **Troca de pontos por prêmio (H78, H102, H105):** o atendente toca "Trocar" a pedido do cliente: o produto do prêmio entra
  na rodada aberta (1 unidade, sem escolha, a mesma conferência de venda de qualquer item) e os pontos saem na hora
  (`clube_comanda_trocar`; o banco confere o membro, o Clube ligado, o saldo, a versão do prêmio, o preço da loja, até 3
  prêmios e a conta sem outro desconto). Na conta, o prêmio aparece como desconto "Prêmio do Clube E-MOTION (pontos)" do
  valor do item no envio; os pontos da conta não contam o prêmio. Prêmio tirado antes da cozinha, ou comanda desistida:
  os pontos voltam, uma vez. Depois da cozinha, cancelado o prêmio, os pontos não voltam (H17) e a conta deixa de cobrar o
  item. O prêmio vai na rodada em que foi trocado (o envio por partes não o deixa para depois) e a quantidade não muda.
- **Cortesia de aniversário (H71, H73):** "Lançar a cortesia" chama a mesma regra da loja (`clube_cortesia_pedir`: na semana,
  uma vez por ano, ligada); quem lançou fica em `pedido_clube_cortesia`. Os pontos entram na conta e podem ser trocados na
  mesma comanda.
- **O desconto do Clube não entra na comanda (H99).** "Só o caixa marca Pago" continua: nenhuma ação do Clube recebe ou marca
  pagamento.
- **Permissões (decisão 0011):** `clube.identificar_na_comanda` (atendente, caixa, supervisor e acima) e
  `clube.atender_na_comanda` (os mesmos, menos o caixa), conferidas em cada rota (`/api/pedidos/clube...`) e na auditoria.
  Papéis: a gestão lê as tabelas da comanda (nunca os códigos) e grava só pelas funções; o worker não lê nada (só limpa os
  códigos vencidos pela função); a loja pede o código só pela função, amarrada à sessão.
- **Textos ao cliente:** regras dos pontos e dos prêmios em versão **2026-12-24b** (ganhar e trocar na mesa e no balcão com o
  código; a troca na loja não soma com outro desconto; os pontos voltam se o prêmio sair antes da cozinha; a cortesia pedida
  ao atendente). Os aceites não mudam (H108). Pergunta P12 ao jurídico (a mesa e o balcão).

### Hipóteses da parte 5b (aprovadas pela autorização de 24/12, noite; todas reversíveis)
- **H98. Como o membro se identifica:** o código de 6 números que muda (vale 5 minutos, uma vez), mostrado no app e
  digitado pelo atendente. O QR do mesmo código fica para quando o aparelho da empresa ler QR na comanda (não presumimos
  câmera nem leitor). **Recomendação:** sim. *Aprovada pela autorização de 24/12, noite.*
- **H99. Sem o desconto do Clube na comanda:** o desconto do Clube é o do aplicativo (RC-21 §2: "os itens que o próprio
  cliente marca pelo aplicativo"); na comanda do atendente, o membro ganha os pontos, troca e pede a cortesia, mas sem o
  desconto. **Alternativa:** o desconto em toda a comanda identificada (com o "vale o maior" do caixa). **Recomendação:** sem
  desconto. *Aprovada pela autorização de 24/12, noite.*
- **H100. "Para outra pessoa" na comanda:** o padrão é o titular (todos os itens levam o alerta); o atendente marca o item
  de outra pessoa antes de enviar; a marca não volta (para desfazer, tira e lança de novo). **Recomendação:** sim.
  *Aprovada pela autorização de 24/12, noite.*
- **H101. A base dos pontos na comanda:** o total pago sem a taxa de serviço (como a taxa de entrega na loja online) e sem a
  parte da empresa do convênio; as regras que valem quando a conta é paga. **Recomendação:** sim. *Aprovada pela
  autorização de 24/12, noite.*
- **H102. O prêmio não soma com outro desconto na comanda:** com prêmio valendo, o caixa não dá desconto (funcionário,
  convênio, cortesia, valor ou percentual) e, com desconto, a troca não entra; tirar um para usar o outro. **Alternativa:**
  somar, com o desconto sobre os outros itens (mexe na conta do caixa e na nota). **Recomendação:** não somar. *Aprovada
  pela autorização de 24/12, noite.*
- **H103. Sem celular, não identifica:** a pessoa pode abrir a conta em qualquer aparelho (de quem está com ela) e mostrar o
  código; a equipe nunca procura membro por nome, telefone ou CPF (a lista de membros não aparece na tela).
  **Recomendação:** sim. *Aprovada pela autorização de 24/12, noite.*
- **H104. Limites:** o membro pede até 10 códigos por hora; quem digita erra até 10 vezes em 10 minutos, e a unidade 60
  vezes por hora; passou, espera. **Recomendação:** sim. *Aprovada pela autorização de 24/12, noite.*
- **H105. Quando os pontos da troca voltam:** prêmio tirado antes da cozinha ou comanda desistida, sim; depois da cozinha
  (cancelado), não (como a H17). **Recomendação:** sim. *Aprovada pela autorização de 24/12, noite.*
- **H106. O que a equipe vê:** o primeiro nome, o alerta, os prêmios que os pontos alcançam (sem o saldo em número) e a
  cortesia na semana; nunca CPF, telefone, e-mail ou endereço. **Recomendação:** sim. *Aprovada pela autorização de 24/12,
  noite.*
- **H107. Um membro por comanda:** a mesa com dois membros abre duas comandas (ou divide no caixa; os pontos vão ao membro
  da comanda). O mesmo membro pode estar em mais de uma comanda (cada uma com um código novo). **Recomendação:** sim.
  *Aprovada pela autorização de 24/12, noite.*
- **H108. Aceites sem versão nova:** a comanda não guarda dado pessoal novo (o código é de uso único e só o resumo fica); o
  aceite das alergias já diz "avisar a equipe na hora de preparar o meu pedido". Mudaram só as regras dos pontos e dos
  prêmios (2026-12-24b), que vão ao jurídico com o dossiê. **Recomendação:** sim. *Aprovada pela autorização de 24/12,
  noite.*
- **H109. Funcionário que é membro e o teto de comandas por dia (revisão do PR 408, M4):** sem regra, quem da equipe é
  membro poderia digitar o próprio código nas comandas de clientes que não são do Clube e ganhar os pontos deles. Por isso:
  (1) quem digita o código não identifica uma conta ligada a ele como funcionário (`cliente_funcionario`, mesmo que o
  vínculo já tenha terminado): "Esta conta do Clube é sua: peça a outra pessoa da equipe"; (2) cada conta entra em no
  máximo **5 comandas por dia** (no fuso da unidade, uma conta de cada vez, contadas pelo banco); a 6ª é recusada e os
  sócios recebem um alerta (sócio investidor, sócio gerente e programador: quem vê a aba dos sócios), um por comanda
  recusada, com o número da conta e do pedido, sem o nome; (3) a ficha do membro, na aba "Clube: membros", mostra quantas
  comandas cada pessoa da equipe identificou com aquela conta (total, de hoje e a última). **Alternativa:** sem teto, só a
  ficha; ou o teto menor (3). **Recomendação:** as três, com o teto de 5. *Aprovada pela autorização de 24/12, noite
  (decisão do coordenador, revisão do PR 408).* **Aprovada pelo responsável em 24/12/2026 com o teto 2** ("H109 ok, somente
  duas comandas ganha pontos e mesmo assim deve-se haver um registro para os sócios saberem qual horário foi, se usou
  desconto de funcionário, valor pago, e quantidade de pontos recebido. Crie uma aba para ou insira em algum local do
  sistema dos sócios."): o teto passa a ser de **2 comandas por dia que ganham pontos**, e a 3ª em diante não é mais
  recusada (H150). Ver "Ajuste 5c" abaixo.

### Revisão do PR 408 (REPROVADO por MÉDIOs pequenos, 24/12/2026), corrigida na mesma branch
- **M1 (dinheiro):** na conta dividida, o desconto do prêmio era repartido entre todos (Ana com prato 45,50 e o café do
  prêmio 7,00, Bia com prato 45,50, divisão por item: Ana pagava 48,75 e Bia 42,25). Agora a linha do prêmio vale zero na
  partilha e o desconto dela não é repartido: o prêmio só abate de quem ficou com ele (cada uma paga 45,50 mais o serviço).
  Testes com divisão por item, por valor e em partes iguais, com a taxa de serviço, e os pontos sobre 91,00.
- **M2:** o limite de códigos errados (H104) lia e somava depois: 40 em paralelo passavam do teto de 10. Agora cada
  tentativa reserva antes de conferir (a soma atômica de `limite_tentativa`); o código certo e as recusas que não são erro
  devolvem a reserva. Testes de rajada com quatro conexões (a pessoa: 40 tentativas, 10 conferidas) e da unidade (várias
  pessoas).
- **M3:** merge da `main` (com a 0104); a migração passou a **0106** (vem depois da 0104 da `main` e da 0105 do PR 409,
  que entra antes deste pela ordem de junção) e a volta foi
  conferida.
- **M4:** a H109 acima.
- **BAIXO 5:** a loja lê o resumo das sessões de todas as contas, então as funções da loja recebem o **segredo** da sessão
  e calculam o resumo dentro do banco: `clube_entrada_da_sessao(segredo)` e `clube_codigo_comanda_novo(segredo)`. A loja
  não grava mais direto em `clube_codigo_comanda`.
- **BAIXO 6:** a gestão não lê mais `clube_codigo_comanda` (as funções da comanda leem por ela).
- **BAIXO 7:** o código é sorteado no banco (50 sorteios de 32 bits do sorteio forte do PostgreSQL, um de cada vez) e
  sorteado de novo se bater com um código ainda valendo e não usado (`clube_codigo_comanda_livre`); se nenhum servir, recusa.
- **BAIXO 8:** os códigos não usados saem 1 dia depois de vencer (tarefa nova do worker, `clube_codigos_comanda_limpar`) e
  na exclusão da conta (gatilho no fim da conta); os usados ficam (a comanda identificada aponta para eles; só o resumo de um
  código que não vale mais). Ninguém apaga direto (nenhum papel tem DELETE; o gatilho confere a marca das funções).
- **BAIXO 9:** comanda com membro que saiu do Clube ou apagou a conta mostra "Membro saiu do Clube" e deixa tirar (antes
  ficava presa: nem mostrava o membro nem deixava identificar outro).
- **BAIXO 10:** testes de disputa da mesma conta entre a loja e a comanda: a troca (a loja pagando com prêmio e o atendente
  trocando ao mesmo tempo, saldo para uma) e a cortesia de aniversário (pedida pelos dois lados): entra uma vez, três voltas.
- **BAIXO 11:** `clube_comanda_trocar` e `clube_comanda_para_outra` travam o pedido antes (a ordem de sempre: o pedido,
  depois a conta).
- **BAIXO 12:** teste de tela do caixa vendo o bloco do Clube na conta (o nome e o alerta, sem troca nem cortesia) e os
  pontos entrando depois de receber.
- **BAIXO 13:** a frase das regras dos pontos sobre a loja estava quebrada e sem quantos pontos por real; corrigida dentro
  da versão 2026-12-24b (ainda não está na `main` nem foi aceita por ninguém real): "Na loja, mostre ao atendente o seu
  código do Clube antes de pagar: você ganha {pontos} a cada R$ 1,00 pago em produtos...".

### Evidência da parte 5b (24/12/2026)
- `packages/dominio/testes/clube-comanda.teste.ts` (29 testes; os 8 da revisão do PR 408 no fim; PostgreSQL real; a loja pelo `erp_loja`, a comanda, o caixa e
  a produção pelo `erp_app`, o worker; duas conexões nas disputas): o código (só membro, resumo, prazo do banco, limite);
  identificar (certo com espaço, uso único, errado, vencido, já identificada, formato, campo a mais, paga, auditoria sem o
  código, Clube desligado); quem pode (cozinheira não, caixa só identifica, supervisor); o limite de erros; dois ao mesmo
  tempo (dois códigos na mesma comanda; o mesmo código em duas), três voltas; tirar; o alerta na comanda e no ticket, o
  "para outra pessoa" (repetido, depois da cozinha, de outra comanda) e o envio por partes; RC-01 (um ticket, uma baixa);
  os pontos (sem a taxa de serviço; estorno na reabertura; ganho novo; conta dividida; sem membro); a base sem o serviço
  contra a regra do caixa em 486 casos; o ganho forjado (número, conta, repetido) e nenhum papel gravando direto; a troca
  (pontos na hora, uma baixa, o desconto na conta, os pontos da conta sem o prêmio; pontos vistos, saldo, sem membro, a
  mesma chave, 4º prêmio; duas ao mesmo tempo, três voltas; tirar e desistir devolvem, cancelar depois da cozinha não;
  quantidade; H102 nos dois sentidos e no banco; envio por partes; tirar o Clube com prêmio); a cortesia (na semana, uma
  vez, a loja recusa depois, fora da semana, sem membro, quem lançou, a troca com os pontos dela, nenhum pagamento criado).
- `packages/banco/testes/migracao-0106.teste.ts`: ida (colunas, permissões, caminho de busca), volta recusada com código,
  comanda ou movimento, volta letra por letra das 4 funções e da regra do extrato, e ida de novo.
- `apps/loja/testes/clube-api.teste.ts` (a ação `clube-codigo`), `apps/gestao/testes/matriz-api.teste.ts` (as 6 rotas, cargo
  por cargo), `packages/dominio/testes/matriz.teste.ts`, os textos presos às versões novas (`clube-pontos`, `clube-premios`),
  o ensaio da homologação (funções e recusas novas). Tela: `apps/gestao/testes-tela/clube-comanda.spec.ts`.

## Ajuste 5c em detalhe (24/12/2026; branch `feat/s12-clube-p5c-limite-registro`, migração 0111)
Decisão do responsável (24/12/2026, resposta à H109): "H109 ok, somente duas comandas ganha pontos e mesmo assim deve-se
haver um registro para os sócios saberem qual horário foi, se usou desconto de funcionário, valor pago, e quantidade de
pontos recebido. Crie uma aba para ou insira em algum local do sistema dos sócios." Sobre a 3ª comanda, o responsável
confirmou em 24/12 ("ok, pode seguir assim"): o membro continua identificado, a comanda não ganha pontos e os sócios são
avisados (H150).

- **Banco (migração 0111, reversível; a volta é recusada com comanda identificada sem pontos):** `pedido_clube` ganha a marca
  `ganha_pontos` (sem valor padrão: só a função de identificar grava; as identificações de antes ficaram com pontos, a regra
  delas). `clube_comanda_identificar` (a mesma trava do pedido e depois da conta, o mesmo fuso da unidade e a hora do banco)
  conta as identificações **com pontos e não tiradas** da conta no dia; com 2, a nova entra com `ganha_pontos = false` e
  responde `identificado_sem_pontos:<conta>` (antes: `teto_do_dia`, recusada na 6ª). `clube_pontos_da_comanda` não dá pontos
  para a comanda sem a marca; a conferência do extrato usa a mesma função, então o ganho forjado nela é recusado. Índices
  `pedido_clube_conta_em` (a contagem) e `pedido_clube_em` (a lista por dia). Nenhuma função nova, nenhum papel novo: as
  permissões ficam as da 0106 (o `CREATE OR REPLACE` guarda), `papeis-regras.ts` e o ensaio não mudam.
- **Na comanda:** o bloco do Clube mostra, na 3ª em diante, "Esta comanda não ganha pontos: o membro já tem 2 comandas com
  pontos hoje (o limite do dia). O alerta de alergia, a troca de pontos e a cortesia continuam valendo." A identificação
  vai para a auditoria como permitida, com o resultado `identificado_sem_pontos` (nunca o código). Os sócios recebem um
  alerta por comanda sem pontos (`clube_comanda_sem_pontos`), só com o número da conta e do pedido.
- **O registro dos sócios (H153):** na aba "Clube: membros" (`clube.ver_membros`: sócio investidor, sócio gerente e
  programador), a visão nova **"Comandas do Clube"** (`POST /api/clube/membros/comandas`): as comandas de um dia (padrão: hoje,
  no relógio da unidade de quem consulta; revisão do PR 416) em que um membro foi identificado, com o filtro "Quem digitou". Cada linha: a hora do banco, o membro
  (abre a ficha), a mesa ou o balcão e o número do pedido, quem digitou (e, se tirado, quem tirou e quando), o desconto que
  valeu na conta (o de funcionário com o nome do funcionário, em destaque; também convênio, percentual, valor, cortesia, e
  os prêmios do Clube trocados), o valor pago (o total da conta paga, com a taxa de serviço; "na conta de" quando pago na
  conta de um funcionário) e os pontos ("34 pontos", "A definir até o pagamento", "Sem pontos: passou do limite do dia (2
  comandas)", "Sem pontos: o Clube foi tirado da comanda", "Sem pontos: comanda cancelada"). Na **ficha** de cada membro, a
  aba nova "Comandas" (o resumo por pessoa da equipe, que já existia, e "Cada comanda" com o mesmo registro). Nada de CPF,
  alergias, e-mail ou telefone nesse registro. Cada abertura da visão vai para a auditoria ANTES de ler
  (`alvo_tipo = clube_comandas`, `{ operacao: "abrir_comandas", dia, porUsuarioId? }`), como a lista e a ficha.
- **Textos ao cliente:** regras dos pontos em versão **2026-12-25** ("Na loja, até 2 comandas por dia ganham pontos; nas
  outras do mesmo dia, o código continua valendo para o aviso de
  alergia (se você marcou alergias), a troca de pontos por prêmios e a cortesia de aniversário, mas a comanda não dá
  pontos."). Sem reaceite (sistema de teste, H75). Jurídico: `docs/juridico/clube-socios/` (resumo, a tabela de dados e a P7)
  e a P12 de `docs/juridico/clube-premios/` atualizada.

### Hipóteses do ajuste 5c (todas reversíveis)
- **H150. A 3ª comanda do dia em diante: identificada sem pontos.** O membro continua na comanda (o alerta de alergia, a
  troca de pontos por prêmio e a cortesia de aniversário), a comanda não ganha pontos e os sócios são avisados; nada é
  recusado pelo número do dia. *Confirmada pelo responsável em 24/12/2026 ("ok, pode seguir assim").* **Atenção:** na
  comanda não existe desconto do Clube (H99, aprovada em 24/12: o desconto do Clube é o do aplicativo); a 3ª comanda tem
  tudo o que as outras têm, menos os pontos. Se o responsável quis o desconto do Clube na comanda, é uma mudança da H99, a
  perguntar.
- **H151. O engano não gasta a vez:** a identificação tirada da comanda ("Tirar o Clube desta comanda", só com a comanda
  aberta e sem prêmio) não conta para as 2; a comanda com pontos que depois é cancelada conta (não dá para tirar o Clube de
  comanda fechada). **Alternativa:** contar toda identificação. **Recomendação:** sim (é o cliente quem perde com o engano).
- **H152. O dia é o da identificação e a marca não muda:** conta o dia (no fuso da unidade, pela hora do banco) em que o
  código foi digitado, não o do pagamento (a comanda identificada às 23h50 e paga às 0h10 conta no dia anterior). A marca é
  decidida na identificação e não muda depois (pedido_clube só de inserção): se uma das 2 com pontos for tirada depois, a
  que já entrou sem pontos continua sem. **Recomendação:** sim (o atendente sabe na hora e diz ao cliente).
- **H153. O registro dos sócios:** lido do que já existe (nada novo gravado): o "desconto que valeu" é o último que o caixa
  lançou (a regra "vale o maior" do caixa); o "valor pago" é o total da conta paga (com a taxa de serviço; o pagamento
  parcial fica como "ainda não paga"); os pontos são o ganho menos o estorno da conta reaberta. A visão mostra um dia por vez
  (até 1000 comandas, com o aviso se cortar) e a ficha as 200 mais recentes. O nome do funcionário do desconto aparece aos
  sócios (é o que eles pediram ver; pergunta P7 ao jurídico). **Recomendação:** sim.
- **H154. Um aviso por comanda sem pontos** (não um por dia por conta), para os mesmos cargos da aba dos sócios, só com o
  número da conta e do pedido. **Alternativa:** um por dia por conta. **Recomendação:** um por comanda (o 2º já é sinal de
  uso estranho).
- **H155. Textos e aceites:** só as regras dos pontos mudam (2026-12-25); o aceite do Clube não muda (o registro não guarda
  dado novo e o aceite já fala em "minhas compras, meus pontos"); a P7 pergunta ao jurídico se isso cobre a comanda na loja.
  Sem reaceite (teste). **Recomendação:** sim.
- **H156. Onde fica:** dentro da aba que já existe ("Clube: membros"), como a 4ª visão ("Comandas do Clube") e na ficha, sem
  item de menu novo nem permissão nova. **Alternativa:** uma tela própria. **Recomendação:** dentro da aba (o responsável
  pediu "uma aba ou algum local do sistema dos sócios").

### Pedido com o atendente: só o alerta de alergia e a cortesia (decisão do responsável, 25/12/2026)
O responsável explicou (25/12/2026): "balcão ou mesa é o mesmo para quem tem celular ou não. Pois a ideia do desconto ou ponto
é se o pedido for feito pelo celular usando o app da Emotion." Às perguntas do coordenador: nas mesas há QR Codes; o cliente
escaneia, fica ligado àquela mesa e ao app, escolhe e toca "confirmar com o atendente"; o atendente confere e só ele envia
para a cozinha. E, quando o membro pede com o ATENDENTE (sem o app) e só mostra o código do Clube: "Serve só para alerta de
alergia e cortesia." O plano foi aprovado ("Plano da mesa ok"). **Isto substitui a parte da H99/H100 e da parte 5b sobre
pontos e troca na comanda do atendente** (a H99, sem desconto do Clube na comanda do atendente, continua; agora também sem
pontos e sem troca).

O que mudou (migração 0111, a mesma deste ajuste, ampliada):
- **Banco:** `pedido_clube.origem` ('atendente' pelo código, 'app' pelo pedido no app na mesa; as de antes ficam 'atendente'),
  `codigo_id` só na do atendente (`pedido_clube_codigo_do_atendente`). `clube_comanda_identificar` (o atendente) grava
  `origem = 'atendente'` e `ganha_pontos = false`, sem teto nem aviso. `clube_pontos_da_comanda` só dá pontos à comanda pelo app
  com a marca (a conferência do extrato usa a mesma função: o ganho forjado na comanda do atendente é recusado).
  `clube_comanda_trocar` recusa a comanda que não é pelo app (dica `troca_so_pelo_app`), e um gatilho novo na linha da troca
  (`clube_resgate_item_comanda_pelo_app`) recusa de novo, por qualquer caminho. O teto do dia ficou numa função
  reutilizável, **`clube_comanda_ganha_pontos_hoje(conta, pedido)`**: pega a trava da conta (a mesma da identificação, até o fim
  da transação) e diz se uma comanda nova da conta ainda ganha pontos (as com pontos e não tiradas do dia, no fuso da unidade
  do pedido, pela hora do banco, menos que 2). Nenhum papel a executa direto (`papeis-regras.ts` tira da gestão e do worker).
- **Para o pedido pelo app na mesa (próxima parte, outro agente):** na mesma transação em que grava o pedido do membro na
  mesa, a função dele (SECURITY DEFINER) chama `clube_comanda_ganha_pontos_hoje(conta, pedido)` e grava
  `pedido_clube (pedido_id, conta_id, codigo_id = NULL, por, origem = 'app', ganha_pontos = <o resultado>)`; com `false`, chama
  o aviso dos sócios do domínio (tipo `clube_comanda_sem_pontos`, já no catálogo da central com o botão "Ver comandas"; na
  parte 5e o aviso ficou no envio da rodada, em `pedidos.ts`). A partir daí, os pontos na conta paga, a troca (`clube_comanda_trocar`), o "Tirar" e o registro
  dos sócios já funcionam (testados com esse caminho simulado no banco de teste).
- **Na comanda (gestão):** o bloco do Clube mostra ao atendente (e ao caixa): "Pedido com o atendente: o código do Clube vale
  para o alerta de alergia e a cortesia de aniversário. Pontos, troca de pontos por prêmios e desconto do Clube são só nos
  pedidos pelo app da Emotion (inclusive pelo QR Code da mesa)." Sem a lista "Trocar pontos por prêmio"; a cortesia e o "para
  outra pessoa" continuam.
- **No app ("Sua conta"):** o texto do código passa a ser "Com o atendente (na mesa ou no balcão), mostre este código para ele
  ver o seu aviso de alergia e lançar a cortesia de aniversário. Pontos, troca de prêmios e o desconto do Clube são só nos
  pedidos pelo app da Emotion, inclusive pelo QR Code da mesa."
- **Registro dos sócios:** a comanda do atendente aparece com "Sem pontos: pedido pelo atendente" (as de antes que já
  ganharam pontos continuam com os pontos delas).
- **Textos ao cliente:** regras dos pontos 2026-12-25 (ainda fora da `main`; ajustada nela) e regras dos prêmios em versão
  nova **2026-12-25** (a troca na loja pelo app, no pedido pelo QR Code da mesa; com o atendente o código não troca pontos).
  Jurídico: `clube-premios` (P12) e `clube-socios` (resumo), coerentes. Sem reaceite (teste).

### Hipóteses do pedido com o atendente (todas reversíveis)
- **H160. O pedido com o atendente não ganha pontos nem troca:** vale para mesa e balcão, para quem tem celular ou não; o código
  serve para o alerta de alergia (na comanda e no ticket, com o "para outra pessoa") e para a cortesia de aniversário (os
  pontos da cortesia entram na conta e são usados pelo app). *Decisão do responsável, 25/12/2026.*
- **H161. O teto de 2 vale só no pedido pelo app na mesa** (H109 com teto 2), pela função `clube_comanda_ganha_pontos_hoje`; a
  identificação do atendente nunca conta para a vez. **Recomendação:** sim.
- **H162. O histórico não se reescreve:** as comandas identificadas antes ficam com a origem 'atendente' e a marca de pontos da
  regra delas; os ganhos e as trocas já gravados ficam (o estorno da conta reaberta e a devolução do prêmio tirado antes da
  cozinha continuam). Mas, daqui para frente, nenhuma comanda do atendente ganha pontos nem troca, nem as abertas de antes.
  **Recomendação:** sim (eram só testes da homologação).
- **H163. O caixa também vê o aviso** do pedido com o atendente (ele identifica na conta). **Recomendação:** sim.
- **H164. O registro dos sócios mostra a origem:** a comanda do atendente aparece com "Sem pontos: pedido pelo atendente", com
  a hora, quem digitou, o desconto e o valor pago, como as outras. **Recomendação:** sim.
- **H165. Pedido pelo app sem o código do atendente:** a comanda pelo app não tem código (`codigo_id` nulo) e a do atendente
  sempre tem (o banco confere). **Recomendação:** sim.
- **H166. O desconto do Clube na mesa** é do pedido pelo app (a parte do QR Code); nada muda na comanda do atendente (H99).
  **Recomendação:** sim.
- **H167. Os textos falam do QR Code da mesa antes de ele existir:** as regras já dizem "inclusive pelo QR Code da mesa"; até a
  próxima parte, na prática, os pontos e a troca na loja ficam só para o pedido de retirada pelo app. Os textos continuam
  provisórios (jurídico). **Recomendação:** manter, como o responsável pediu.

### Evidência do ajuste 5c (25/12/2026; atualizada depois da mudança de escopo, "pedido com o atendente")
O que vale no fim (PR 416, migração 0111 na `main`): o pedido com o atendente (o código digitado na comanda) serve só para o
alerta de alergia e a cortesia (origem `atendente`, sempre sem pontos, sem troca, sem desconto); os pontos, a troca e o teto
de 2 comandas por dia são só do pedido pelo app (origem `app`, a função `clube_comanda_ganha_pontos_hoje`); o registro dos
sócios lê o que existe. Desde a parte 5e (migração 0112), a marca `ganha_pontos` é decidida pelo próprio banco num gatilho
de inserção de `pedido_clube` (o atendente sempre sem pontos; o app pelo teto), qualquer que seja o valor enviado, e o teto
conta junto o celular da mesa (QR).
- `packages/dominio/testes/clube-comanda-registro.teste.ts` (PostgreSQL real; a comanda, o caixa e a aba pelo `erp_app`, o
  código pela loja): só 2 comandas por dia ganham pontos PELO APP (a 3ª em diante identificada sem pontos, o alerta continua;
  pagas, só as 2 primeiras dão pontos; o ganho forjado recusado); rajada de 6 comandas pelo app em 4 conexões, três voltas
  (exatamente 2 com pontos, nenhuma recusada, sem 40P01); com o atendente nada ganha pontos nem gasta a vez do app, e nenhum
  papel chama o teto de fora; tirar o Clube devolve a vez; a virada do dia no fuso da unidade; o registro dos sócios com todos
  os campos, a ordem, a hora do banco, a ficha, nada de CPF ou alergia; os filtros; o "hoje" da unidade de quem consulta (revisão
  do PR 416); só os 3 cargos, com a auditoria.
- `packages/dominio/testes/clube-comanda.teste.ts`: o pedido com o atendente (sem pontos e sem troca, nas duas camadas do banco;
  a comanda de antes, paga agora, sem pontos, H162); pelo app (pontos, troca, o teto só ali); o M4 (quem da equipe é ligado à
  conta não a identifica; com o atendente, nem aviso de teto).
- `packages/banco/testes/migracao-0111.teste.ts`: as de depois voltam antes; ida (a origem e a marca sem valor padrão, o código
  só do atendente, os índices, as funções trocadas, as permissões, o caminho de busca); volta recusada com comanda sem pontos ou
  pelo app; volta letra por letra; ida de novo (desde a 0112, comparando com as de depois voltadas: a 0112 troca os pontos da
  comanda).
- `apps/gestao/testes/matriz-api.teste.ts` (a rota nova, cargo por cargo), `clube-pontos.teste.ts` e `clube-premios.teste.ts`
  (os textos presos às versões; desde a 5e, 2026-12-25b). Tela: `clube-membros.spec.ts` e `clube-comanda.spec.ts`.
- Parte 5e: `packages/dominio/testes/clube-mesa.teste.ts` "a marca de pontos é do banco, não de quem grava" (o atendente com
  "true" fica sem pontos; pelo app, "false" nas 2 primeiras vira "true" e "true" na 3ª vira "false"; o celular da mesa idem; um
  segundo membro de pé na mesma comanda em `pedido_clube` é recusado).

## Parte 5e em detalhe (25/12/2026; branch `feat/s12-clube-p5e-qr-mesa`, migração 0112): o Clube no QR da mesa
Decisão do responsável (25/12/2026, aprovada com "Plano da mesa ok"): o desconto e os pontos do Clube valem para os pedidos
feitos pelo app da E-MOTION, **inclusive pelo QR Code da mesa**. "Nas mesas terão QR Codes que o cliente ao chegar vai
escanear e com isso já estará conectado àquela mesa e ao app da E-MOTION. A partir disso o atendente tem ciência de tudo que
o cliente pede, pois ele pode acessar aquela mesa. O pedido só vai para a cozinha de fato quando o atendente confirmar com o
cliente o pedido e somente o atendente clica em enviar para a cozinha. O cliente, depois que selecionar o que quer, clica em
confirmar com o atendente e nisso o app do atendente vibra e notifica desse chamado, mas sem atrapalhar a tela, pois ele pode
estar fazendo pedido de outra pessoa no momento." Pedido feito só com o atendente (o código do Clube na comanda): só o alerta
de alergia e a cortesia (ajuste 5c na `main`, H160 a H167: sem pontos, sem troca, sem desconto).

- **Ligar o celular à conta (H170 a H172):** o celular que entra pelo QR da mesa com a conta da loja logada nele (o mesmo
  cookie da loja online) fica ligado ao Clube na hora, se a conta é de membro ativo e o Clube está ligado. Sem conta, entra
  como sempre e vê o convite "Entrar na minha conta" (a página da conta mostra "Voltar para a mesa"); entrou depois: "Usar
  meu Clube nesta mesa". Só pela função `clube_mesa_ligar` (loja, SECURITY DEFINER), que recebe o segredo do celular e o da
  sessão da conta e acha os dois pelo resumo dentro do banco; a loja não lê a tabela. Uma conta por celular; um celular por
  conta na comanda; vários membros na mesma comanda, cada um no seu celular (H185). Trava: o pedido, depois a conta (a mesma
  ordem da 0106 e da 0111). A função grava também a sessão da conta (o login no celular, `mesa_sessao_clube_acesso`): saiu da
  conta no celular, o que ele marca depois não é mais do membro (H190). Quem da equipe está de turno na unidade não liga
  ("Funcionário em serviço não usa o Clube na mesa"); fora do serviço liga, e os sócios são avisados (H187).
- **O desconto (H173, H175, H177):** os itens que o celular do membro marcou recebem o desconto do Clube **do aplicativo** (as
  categorias e os horários da versão vigente, o teto, arredondado para baixo), decidido e gravado pelo banco no envio do
  atendente (o gatilho `pedido_rodada_clube_da_mesa` grava em `pedido_item_clube` o dono e os pontos-base de cada item, com a
  versão; ninguém grava direto). O valor sai de uma função só, `clube_mesa_descontos` (a conta do caixa, o celular e os pontos
  leem dela): por membro, piso(soma(valor x pb) / 10000), com o menor teto das versões usadas na comanda, repartido pelos itens.
  Nunca nos itens de outro celular nem nos do atendente; nunca no prêmio (é dos pontos). Soma com o prêmio (como na loja
  online). Não soma com o desconto do caixa (funcionário, convênio, cortesia, valor ou porcentagem): vale o maior (H173).
  Na conta dividida, o desconto fica no item (RC-20 §5b: o valor de cada item já vem com o desconto) e o prêmio só abate de
  quem ficou com ele (M1 do PR 408).
- **Os pontos (H174, H176):** quando o caixa marca a conta paga, um ganho **por conta**: cada membro de celular fica com a
  parte do total pago (sem a taxa de serviço e sem a parte da empresa do convênio) na proporção dos itens dele (já com o
  desconto; o prêmio vale zero); os itens que não são de celular do Clube (do atendente ou de celulares sem Clube) não dão
  pontos a ninguém (H176, revisão do PR 419); o do atendente (o código), nada (0111). Sem celular do Clube na comanda, o membro
  identificado pelo app em `pedido_clube` (o caminho da 0111) fica com a comanda (H188). Uma vez por marca de conta paga e
  conta (as chaves únicas viraram (marca, conta)); reaberta, sai cada ganho (compensatório); paga de novo, ganhos novos. O teto
  de 2 comandas por dia com pontos (H109) conta junto a comanda pelo app em `pedido_clube` e o celular da mesa (a função
  `clube_comanda_ganha_pontos_hoje` da 0111, que a 0112 estende, com a mesma trava da conta); o código do atendente não gasta
  a vez. **A marca é do banco** (revisão do PR 419): um gatilho de inserção em `pedido_clube` decide `ganha_pontos` (o
  atendente sempre sem pontos; o app pelo teto), qualquer que seja o valor enviado, e recusa um segundo membro de pé na mesma
  comanda (`clube_comanda_ativa` pega a última linha); a do celular é decidida pelo gatilho do envio, no **primeiro envio com
  item do membro** (`mesa_sessao_clube_pontos`, H189): ligar sem pedir nada, ou a comanda desistida, não gasta a vez. Da 3ª
  em diante a comanda do celular fica **sem pontos** (o desconto, a troca e o alerta continuam) e os sócios recebem o alerta
  `clube_comanda_sem_pontos` (com `origem: "mesa"`), na hora do envio.
- **A troca pelo app na mesa (H178):** o membro troca pontos por prêmio no próprio celular (consumo na loja): o produto entra na
  rodada aberta dele e os pontos saem na hora (`clube_mesa_trocar`, loja, com o segredo do celular e o da sessão da conta, H191;
  a conferência de sempre, com o dono do item pelo app,
  `clube_dono_app_do_item`, no lugar do membro da comanda; a segunda camada da 0111, "troca só pelo app", aceita o celular). Só a conta ligada e logada no celular troca; até 3 prêmios por membro na comanda; com desconto do
  caixa, não (H102); tirar antes da cozinha devolve os pontos (uma vez).
- **As alergias (H179):** os itens do celular do membro levam o alerta na comanda (o atendente e o caixa veem o primeiro nome e
  as alergias de cada celular, `clube_mesa_membros`) e no ticket (o dono de cada item). "É para outra pessoa" pelo cliente
  (até pedir para confirmar; só pela função `clube_mesa_para_outra`, que confere que o item é do celular que pede, H191) e
  pelo atendente (até a cozinha); não volta.
- **"Confirmar com o atendente" (H180):** o botão do cliente (antes "Encerrei") e as mensagens. O aparelho do atendente vibra
  curto (150 ms) e mostra a faixa pequena **"Para confirmar"** no topo (um botão por mesa, que abre a comanda dela), sem
  janela e sem tirar o foco da tela; o mapa de mesas mostra o número em cada mesa. O aviso da central de alertas fica
  informativo (sem bipe nem notificação do sistema, para não vibrar duas vezes).
- **O registro dos sócios (H186):** as comandas pelo QR (as que ganham pontos) entram na visão "Comandas do Clube" e na aba
  "Comandas" da ficha, uma linha por celular ligado: a hora do banco, a mesa e o pedido, o membro e o nome do celular
  ("Pelo app no celular (QR Code da mesa): Ana"), o desconto do Clube nos itens dele e o que o caixa lançou (o de funcionário em
  destaque), o valor pago da comanda, a troca de prêmios dele e os pontos dele ("34 pontos", "A definir até o pagamento",
  "Sem pontos: passou do limite do dia (2 comandas)", "Sem pontos: o Clube foi tirado da comanda" quando o atendente tirou o
  celular sem nada ter ido para a cozinha). O filtro "Quem digitou" mostra só as do código (no celular ninguém da equipe digitou).
  A conta ligada a alguém da equipe aparece com "(conta de funcionário)" (H187); o código e o celular da mesma conta na mesma
  comanda: os pontos e a troca só na linha do celular (H193).
- **O que não muda:** só o atendente envia para a cozinha; só o caixa marca Pago (nada do Clube da mesa recebe ou marca
  pagamento); RC-01: a baixa e o ticket nascem só no envio, uma vez (o gatilho do envio só grava a marca do Clube).
- **Permissões:** nenhuma ação nova da matriz: a rota nova da gestão (`GET /api/pedidos/clube/mesa`) usa
  `clube.atender_na_comanda` ou `clube.identificar_na_comanda` (as da 5b). Papéis: a gestão lê as 2 tabelas (números de conta
  e de item) e nunca grava; a loja só pelas 5 funções (`clube_mesa_ligar`, `clube_mesa_trocar`, `clube_mesa_para_outra`,
  `clube_mesa_da_sessao`, `clube_mesa_descontos`), sem ler as tabelas; o "para quem" de um item de celular da mesa não entra
  direto pela loja (gatilho `pedido_item_para_quem_da_mesa`); o worker não lê nada.
- **Textos ao cliente:** os da página da mesa (o convite, "Usar meu Clube nesta mesa", o desconto previsto, a troca, "É para
  outra pessoa", "Confirmar com o atendente") e as regras dos pontos e dos prêmios dizendo que valem também pelo QR da mesa
  (texto ao jurídico, P14 em `docs/juridico/clube-premios/`). Os aceites não mudam (H184).

### Hipóteses da parte 5e (todas reversíveis)
- **H186. O registro dos sócios com o QR:** uma linha por celular ligado (não por comanda), com o desconto do Clube, a troca e os
  pontos daquele membro; o "valor pago" é o total da comanda paga (como nas do código), não a parte do membro. **Alternativa:**
  a parte do membro na divisão (o pagador da divisão não é a conta do Clube). **Recomendação:** assim. *Aprovada pela
  autorização de 24/12.*
- **H185. A comanda compartilhada com vários membros, por item** (revisão do PR 419): cada celular ligado é um membro, com os
  benefícios só nos itens dele (`mesa_sessao_clube` e `pedido_item_clube`); `pedido_clube` continua com no máximo um membro de
  pé por comanda (o código do atendente, ou um pedido pelo app sem celular), e o banco recusa o segundo; os dois podem estar
  junto dos celulares (o do atendente só alerta e cortesia; o do app, com celular do Clube na comanda, nada: H176 e H188).
  **Alternativa:** um membro por comanda (a mesa com duas pessoas do Clube abre duas comandas). **Recomendação:** por item (o
  responsável pediu a mesa compartilhada, cada um com o seu). *Aprovada pela autorização de 24/12.*
- **H170. Ligar sozinho ao entrar na mesa com a conta logada.** O celular com a conta da loja logada fica ligado ao Clube ao
  entrar na comanda; sem conta, entra como sempre (o Clube nunca é obrigatório); quem entra na conta depois toca "Usar meu
  Clube nesta mesa". **Alternativa:** sempre pedir o toque. **Recomendação:** ligar sozinho. *Confirmada pelo responsável em
  25/12/2026 ("ao chegar vai escanear e com isso já estará conectado àquela mesa e ao app da E-MOTION").*
- **H171. O que é "do membro":** os itens que o celular dele marcou e que vão para a cozinha com o celular ligado (também os
  marcados antes de ligar, se ainda não foram para a cozinha); nunca os do atendente nem os de outro celular. **Recomendação:**
  sim. *Confirmada pelo responsável em 25/12/2026 ("o desconto ou ponto é se o pedido for feito pelo celular usando o app da
  E-MOTION").*
- **H172. Uma conta por celular e um celular por conta na comanda.** Outra conta no mesmo celular, ou a mesma conta num segundo
  celular da mesma comanda: recusado com a frase. O mesmo membro pode estar em comandas diferentes. **Recomendação:** sim.
  *Aprovada pela autorização de 24/12.*
- **H173. O desconto do caixa e o do Clube da mesa não somam: vale o maior.** O caixa só lança um desconto (funcionário,
  convênio, cortesia, valor ou porcentagem) MAIOR que o do Clube nos itens dos membros naquele momento; lançado, ele substitui
  o do Clube na conta inteira (e os pontos seguem o total pago); "Tirar o desconto" devolve o do Clube. Exceção: o convênio
  pago pela empresa (H192). **Alternativa:**
  comparar a cada mudança da comanda (o banco não sabe calcular o desconto do caixa). **Recomendação:** assim. *Aprovada pela
  autorização de 24/12.*
- **H174. O teto de 2 comandas por dia conta o pedido pelo app e o celular juntos** (a mesma conta, o mesmo dia no fuso da
  unidade; o código do atendente nunca conta, porque nunca ganha pontos): o celular conta quando manda o primeiro item para a
  cozinha (H189; o engano e a comanda desistida não gastam a vez, como a H151); da 3ª em diante a comanda do celular fica sem pontos (o desconto, a troca e o alerta continuam) e os sócios são
  avisados. **Recomendação:** sim. *Segue a H109 e a H150, confirmadas pelo responsável em 25/12/2026 (o teto é dos pontos;
  o desconto do app continua).*
- **H175. O desconto é o da hora do envio:** a versão vigente e o horário do desconto quando o atendente envia (o cliente vê a
  prévia; o que vale é o do envio, como o preço aplicado); o teto da versão vale por membro na comanda inteira (todas as
  rodadas), o menor se as rodadas tiverem versões diferentes; arredondado para baixo por membro. **Recomendação:** sim.
  *Aprovada pela autorização de 24/12.*
- **H176. Os pontos de cada um na conta compartilhada:** cada membro de celular fica com a parte do total pago (sem o serviço e
  sem a parte da empresa) na proporção dos itens dele; os itens que não são de celular do Clube (do atendente ou de celulares
  sem Clube) não dão pontos a ninguém (revisão do PR 419, B4: antes, o membro da comanda pelo app ficava com o resto; ver
  H188); o do atendente, nada (0111). **Alternativa:** pontos pelo que cada um pagou na
  divisão (o pagador da divisão não é a conta do Clube). **Recomendação:** pelos itens. *Aprovada pela autorização de 24/12.*
- **H177. A conta dividida:** o desconto do Clube fica no item (quem paga o item, ou a parte dele, paga com o desconto); o
  prêmio só abate de quem ficou com ele (M1 do PR 408); na divisão "por valor", as partes somam o valor do item sem o desconto
  (o que o caixa vê) e repartem o item com ele. **Recomendação:** sim. *Aprovada pela autorização de 24/12.*
- **H178. A troca pela mesa:** só a conta ligada E logada no celular troca (outra pessoa no celular não usa os pontos dela);
  até 3 prêmios por membro na comanda (antes: 3 por comanda; numa mesa com vários membros, cada um tem os seus); o prêmio soma
  com o desconto do Clube nos outros itens (como na loja online), não com o desconto do caixa (H102). **Recomendação:** sim.
  *Aprovada pela autorização de 24/12. Confirmada pelo responsável em 25/12/2026 ("Recomendações ok"): o prêmio trocado por
  pontos continua valendo junto com o desconto do Clube no mesmo pedido.*
- **H179. "É para outra pessoa" na mesa:** o padrão é o titular (o alerta vai); o cliente marca até pedir para confirmar e o
  atendente até a cozinha; não volta (para desfazer, tira e marca de novo). **Recomendação:** sim. *Aprovada pela autorização
  de 24/12 (como as H32 a H34 e a H100).*
- **H180. O aviso ao atendente:** vibração curta (150 ms), sem som e sem a notificação do sistema; a faixa pequena "Para
  confirmar" no topo de qualquer tela de quem lança pedido (um botão por mesa: "Mesa 5: Ana"), sem janela e sem tirar o foco;
  o número de quem pediu em cada mesa do mapa; a faixa some quando o atendente confere e envia (ou volta ao cardápio).
  **Alternativa:** o bipe e a janela do pedido pronto. **Recomendação:** assim. *Confirmada pelo responsável em 25/12/2026
  ("vibra e notifica desse chamado, mas sem atrapalhar a tela").*
- **H181. Quem sai do Clube:** antes do envio, os itens do celular dele vão sem dono (sem desconto e sem pontos); depois do
  envio, o desconto que já valeu fica e os pontos não entram (membro inativo no Pago). **Recomendação:** sim. *Aprovada pela
  autorização de 24/12.*
- **H182. O código na comanda e o celular na mesma comanda:** podem estar juntos; o código (o atendente) só dá o alerta (nos
  itens sem celular ligado) e a cortesia; o celular, o desconto, os pontos e a troca nos itens dele. **Recomendação:** sim.
  *Confirmada pelo responsável em 25/12/2026 (pedido só com o atendente: só alerta e cortesia).*
- **H183. O nome do membro na mesa:** o celular ligado continua com o rótulo que a pessoa digitou ("Joana", "Cliente 2") na
  divisão e na cozinha (mudar no meio mexeria na divisão); o atendente vê ao lado "Clube E-MOTION: Joana" (o primeiro nome do
  cadastro). **Recomendação:** sim. *Aprovada pela autorização de 24/12.*
- **H184. Aceites sem versão nova:** a mesa não guarda dado pessoal novo (o celular ligado é o número da conta); o aceite do
  Clube já fala dos pedidos pelo app e o das alergias, de avisar a equipe ao preparar. As regras dos pontos e dos prêmios dizem
  que valem também pelo QR da mesa (texto ao jurídico, P14). Sem reaceite (sistema de teste, H75). **Recomendação:** sim.
  *Aprovada pela autorização de 24/12.*

### Hipóteses da revisão do PR 419 (2ª rodada; todas reversíveis)
- **H187. Funcionário membro pelo QR da mesa** (M2): a conta do Clube ligada a alguém da equipe (o vínculo de funcionário da
  conta, mesmo encerrado) com a sessão da equipe valendo, de turno e com um cargo da unidade da comanda agora: não liga
  ("Funcionário em serviço não usa o Clube na mesa"). Fora do serviço: liga, a linha em "Comandas do Clube" mostra "(conta de
  funcionário)", o atendente vê "Conta do Clube de alguém da equipe (fora do serviço)" e os sócios recebem o alerta
  `clube_mesa_funcionario` (um por comanda e conta, só com os números). **Alternativa:** recusar sempre a conta de
  funcionário. **Recomendação:** assim (decisão do coordenador na revisão).
- **H188. O pedido pelo app sem celular** (B4): numa comanda com celular do Clube, só os itens dos celulares do Clube dão
  pontos (H176). Sem nenhum celular do Clube na comanda, o membro identificado pelo app em `pedido_clube` (origem `app`, o
  caminho que a 0111 preparou para o pedido pelo app na mesa) fica com a comanda inteira, como na 0111. **Alternativa:** nunca
  dar pontos por `pedido_clube` (hoje só o QR da mesa grava origem `app`). **Recomendação:** assim (não muda a 0111).
- **H189. A vez do dia no primeiro envio** (B3): se a comanda do celular ganha pontos (o teto de 2, H109) é decidido pelo banco
  no primeiro envio com item do membro, sob a trava da conta (o pedido já travado pelo envio); não muda depois (H152). Ligar
  sem pedir nada, ou a comanda desistida sem nada na cozinha, não gasta a vez. Até o primeiro envio, o celular e a linha dos
  sócios ficam "a definir". O alerta aos sócios sai no envio. **Recomendação:** assim (decisão do coordenador na revisão).
- **H190. Saiu da conta no celular** (B7): o celular guarda cada sessão da conta em que usou o Clube; o item marcado enquanto
  uma delas valia (ou antes de o celular usar o Clube pela primeira vez, H171) é do membro; marcado depois de sair (ou de a
  sessão vencer), não. O que já foi marcado fica. Entrou de novo: o celular mostra "Usar meu Clube nesta mesa" e, tocado, vale
  de novo. **Recomendação:** assim.
- **H191. Troca e "para outra pessoa" amarradas no banco** (B5): `clube_mesa_trocar` e `clube_mesa_para_outra` recebem o
  segredo do celular e o da sessão da conta, conferem que a sessão é uma das gravadas para aquele celular e está valendo e que
  o item é do membro do celular. A loja não grava direto o "para quem" de um item de celular da mesa (gatilho). **Recomendação:**
  assim.
- **H192. O convênio pago pela empresa na mesa** (M1; H27 aprovada pelo responsável): substitui o desconto do Clube pelo app
  mesmo menor (Clube R$ 9,10 e convênio R$ 8,00: vale o convênio, e a fatura da empresa); o convênio pago pela pessoa entra no
  "vale o maior" (H173). **Recomendação:** assim (segue a H27).
- **H193. O código e o celular da mesma conta na mesma comanda** (B8): no registro dos sócios, os pontos e a troca aparecem
  só na linha do celular (de quem eles são); a linha do código fica "pelo atendente", sem pontos. **Recomendação:** assim.
- **B6 (o prêmio soma com o desconto do Clube, H178):** mantido como está (coerente com a RC-13); o coordenador leva ao
  responsável. *Confirmado pelo responsável em 25/12/2026 ("Recomendações ok").*

### Hipóteses da revisão do PR 419 (3ª rodada, os 3 BAIXO; todas reversíveis)
- **H194. O funcionário que volta ao serviço** (BAIXO 1): no envio, o item do celular não fica com o membro (sem desconto e
  sem pontos) quando quem envia é o funcionário ligado àquela conta, ou quando essa pessoa está em serviço naquela hora (a
  mesma regra da H187: sessão da equipe valendo, de turno, cargo da unidade). Ex.: saiu do turno, ligou o Clube, voltou ao
  serviço antes do envio. A prévia do celular também zera enquanto ela está em serviço. **Recomendação:** assim.
- **H195. O "para quem" direto pela loja** (BAIXO 2): a loja só grava direto a escolha dos itens de um pedido da loja online
  (com `loja_pedido`; o "Pagar" grava a escolha depois do `loja_pedido`, na mesma transação); o resto só pelas funções (a do
  celular e a do atendente). **Recomendação:** assim.
- **H196. Aumentar a quantidade depois de sair da conta** (BAIXO 3): aumentar a quantidade de um item do membro sem uma sessão
  da conta valendo no celular (saiu da conta, ou ela venceu), por qualquer pessoa, grava a quantidade de antes como o máximo
  do membro naquele item (`pedido_item_clube_limite`, a menor vale; diminuir e aumentar de novo não devolve). No envio,
  `pedido_item_clube.quantidade` guarda as unidades do membro; o desconto e os pontos ficam só nelas; o resto do item fica sem
  dono. A prévia do celular segue a mesma conta (`clube_mesa_previa`). **Alternativa:** o aumento criar um item novo (o toque
  repetido criaria itens a mais, sem a conferência do "de"). **Recomendação:** assim.
- **H197. O limite segue o item deixado "para depois"** (BAIXO depois do PR 419; migração 0114, branch
  `fix/clube-mesa-para-depois`): no envio por partes (decisão 0034), o item que fica para depois é copiado para a rodada
  seguinte com a quantidade inteira, a mesma hora e `veio_de` apontando o de antes; o limite gravado no de antes vale também
  para a cópia (e para a cópia da cópia): a conta das unidades do membro (`clube_mesa_quantidade_do_dono`) olha o item e toda a
  sua origem, e vale a menor quantidade gravada. **Alternativa:** copiar a linha do limite junto com o item.
  **Recomendação:** seguir a origem (uma regra só, sem gravar nada na cópia). Evidência: `clube-mesa.teste.ts` (o prato com 1
  de 3 unidades da Ana deixado para depois duas vezes: 1 unidade dela e R$ 4,55 de desconto) e `migracao-0114.teste.ts` (ida,
  volta letra por letra, mesmas permissões); sabotagens: só o próprio item (vermelho) e só um passo da origem (vermelho).

### Evidência da parte 5e (25/12/2026)
- `packages/dominio/testes/clube-mesa.teste.ts` (18 testes; PostgreSQL real; a mesa e a conta pelo `erp_loja`, a comanda, o caixa
  e a produção pelo `erp_app`, duas conexões de cada nas disputas): ligar (ao entrar com a conta, sem conta, não membro, depois,
  repetir, outra conta, a mesma conta em dois celulares, sem celular, sem conta, Clube desligado, mesa paga); o desconto só no
  prato da Ana (nada no café dela, fora da categoria; nada na Bia nem no atendente), com a versão, a prévia no celular, a conta,
  a divisão em partes iguais e por valor; o teto em duas rodadas; fora do horário (do membro, sem desconto); o desconto do caixa
  (menor e igual recusados, maior substitui, tirar devolve); saiu do Clube antes do envio; os pontos (só o membro, pelos itens
  dele, sem o serviço; um pagamento; estorno; ganho novo); dois membros de celular e um do código (40, 27 e nada para o do atendente) e o
  ganho forjado recusado; o teto de 2 em rajada (4 mesas, 4 conexões, três voltas: exatamente 2 com pontos, nenhuma recusada,
  2 alertas aos sócios; a sem pontos tem desconto e não dá pontos); o código e 3 celulares da mesma conta em disputa (o código
  nunca com pontos, exatamente 2 celulares com pontos, sem 40P01); a marca de pontos decidida pelo banco, não por quem grava
  (`pedido_clube` e o celular; o segundo membro de pé recusado); o membro da comanda pelo app e o do celular juntos (40 e nada,
  H176); a revisão do PR 419: o convênio da empresa no lugar do Clube (R$ 8,00 contra R$ 9,10) e o da pessoa recusado, o
  funcionário de turno recusado e fora do serviço ligado (o alerta e a linha), o "para quem" direto da loja recusado e a troca
  com a sessão de outra conta recusada, sair da conta no celular (o item de depois sem dono; entrou e tocou, vale de novo), o
  código e o celular da mesma conta (os pontos só na linha do celular), ligar e desistir sem gastar a vez; a 3ª rodada: o
  funcionário que sai do turno, liga e volta (o envio do colega e o dele mesmo sem dono; fora do serviço, com dono), o "para
  quem" direto da loja num pedido do balcão recusado, o aumento depois de sair da conta (1 de 3 unidades da Ana: R$ 4,55 de
  desconto e 40 pontos, a prévia igual);
  o registro dos sócios com o QR (a linha de cada celular: a mesa, o celular, o desconto do Clube de R$ 4,55, a troca de 40
  pontos, R$ 40,95 pagos e 40 pontos; o desconto de 15% do caixa no lugar do Clube, R$ 77,35 e 77 pontos; "a definir"; o limite
  do dia; o celular tirado; a ficha com as mesmas linhas; o filtro de quem digitou sem os celulares; nada de CPF ou alergia); a troca (a chave, tirar devolve, 1 unidade, RC-01 uma baixa e o reenvio sem baixa nem ticket, o prêmio e o desconto
  na conta, os pontos sem o prêmio; só a conta ligada e logada, a Bia não, o preço do dia, 3 por membro, sem saldo, com
  desconto do caixa não; duas trocas da mesma conta em duas mesas com saldo para uma, três voltas); as alergias (titular,
  "para outra pessoa" repetido, item de outro celular, o atendente e o caixa veem, a cozinheira não, o atendente marca, depois
  de pedir para confirmar o celular não muda, depois da cozinha ninguém muda; o ticket com o alerta só no prato do titular); os
  papéis (ninguém grava direto; o gatilho do envio é a única porta; nada muda nem se apaga).
- `packages/banco/testes/migracao-0112.teste.ts`: as de depois voltam antes; ida (as tabelas, o gatilho só na passagem para
  "enviada", os gatilhos da marca de pontos e da hora, a marca do primeiro envio, só de inserção (5 tabelas), o limite do membro no aumento, as 23 funções novas e as 9 trocadas com o caminho de busca fixo, as chaves por conta, as
  permissões de cada papel, nada para PUBLIC); volta recusada com celular ligado; volta (as 9 funções letra por letra, as chaves
  de antes, nada fica); ida de novo. as de depois (a 0113 inclusive) voltam antes; `migracao-0111.teste.ts` passou a voltar as de depois antes de comparar (a 0112 troca os
  pontos da comanda e o teto do dia).
- `packages/dominio/testes/mesa-qr.teste.ts` (o texto novo, o aviso informativo, quem pediu para confirmar no mapa),
  `loja-papel.teste.ts` (as 5 funções da loja), `central-de-alertas.teste.ts` (o alerta novo), `apps/gestao/testes/matriz-api.teste.ts` (a rota nova, cargo por cargo), o
  ensaio da homologação (as listas de funções e as recusas novas). Tela: `mesa-qr.spec.ts` (o botão novo; o atendente em
  outra tela, digitando: a faixa, uma vibração, nenhuma janela, o foco na busca; o número no mapa; o atalho para a mesa) e
  `mesa-qr-clube.spec.ts` (o membro pelo QR: ligado ao entrar, a linha em "Comandas do Clube" para os sócios, a prévia, "É para outra pessoa", a troca, confirmar; o atendente
  vê o membro e o alerta e confere; o desconto em cada item no celular; uma baixa; sem conta, o convite e a volta para a mesa).

## O presente de desconto também no QR Code da mesa (25/12/2026; migração 0115, branch `feat/s12-clube-presente-na-mesa`)
Decisão do responsável (25/12/2026, "Recomendações ok"): o presente "desconto em produto" (parte 6a, H120 a H128 e H140)
passa a valer também no pedido pelo QR Code da mesa, e não só no pedido de retirada pelo app; o prêmio trocado por pontos
continua valendo junto com o desconto do Clube no mesmo pedido (H178 confirmada).

- **Banco (0115, reversível; a volta é recusada com presente escolhido ou usado pela mesa):** `mesa_sessao_clube_presente` (a
  escolha do celular, só de inserção, a última vale; só pela função `clube_mesa_presente` da loja, amarrada ao segredo do
  celular e ao da sessão da conta); `clube_presente_uso` (o MESMO uso da 6a, com o índice único por presente e conta) aceita o
  celular da mesa (`mesa_link_id`) no lugar do pedido online; o gatilho novo do envio `pedido_rodada_clube_presente` grava o
  uso; `clube_mesa_descontos_por_conta` (a regra única do desconto da mesa) passa a dar a cada membro o maior entre o desconto
  do Clube nos itens dele (`clube_mesa_descontos_so_do_clube`, o corpo da 0112) e o presente usado (`clube_mesa_presentes_da_comanda`);
  `clube_mesa_presente_da_sessao` (loja) diz ao celular o presente escolhido ou usado e se vale agora.
- **Celular:** "Usar um presente do Clube" no painel do Clube (os presentes que a conta pode usar agora), "Não usar o
  presente", o escolhido com a prévia, o usado com o desconto (ou "neste momento vale outro desconto, maior").
- **Conta do caixa e pontos:** o desconto do presente entra pela mesma regra do Clube da mesa (a linha do item, o "vale o
  maior" do caixa, a divisão por item, os pontos pelo total pago).

### Hipóteses do presente na mesa (todas reversíveis)
- **H198. Quem e como:** só o membro ligado pelo celular da mesa, com a sessão da conta valendo nele (H190, H191), toca "Usar
  um presente do Clube"; um presente por pessoa na comanda (como "um por pedido" na loja); nunca pelo código do atendente (o
  código não tem a escolha). Como na loja, só entra se a pessoa escolher (H128). **Recomendação:** assim.
- **H199. Escolher não gasta; o uso é no envio:** o banco grava o uso quando o atendente manda os itens do membro para a
  cozinha, no mesmo registro da 6a (um uso de pé por presente e por conta): na disputa com o "Pagar" da loja ou com outra mesa
  da mesma conta, um passa; o envio nunca falha por isso (o presente fica de fora e a comanda segue). Depois de usado, nem a
  loja nem outra mesa usam. **Alternativa:** reservar o presente na escolha (gastaria sem a cozinha). **Recomendação:** assim.
- **H200. A unidade e o valor:** a unidade de maior preço entre os itens do membro naquela rodada em que o presente vale (as
  unidades do membro, H196; sem os prêmios); o percentual do preço dela, arredondado para baixo; nunca acima do preço. O de
  100% só entra com outro item pago na comanda (como na loja, B6 do PR 411). Gravado com o preço e o percentual (o presente é a
  própria versão, H124). **Recomendação:** assim.
- **H201. Vale o maior, por pessoa:** no envio, o presente só entra se for maior que o desconto do Clube daquela pessoa na
  comanda até ali (empate: o do Clube; o que não entrou fica guardado). Entrou, cada pessoa tem o maior dos dois, nunca os
  dois: se depois o desconto do Clube dela passar o do presente (mais itens), vale o do Clube e o presente, já usado, não volta
  (o texto das regras dos prêmios diz isso em linguagem simples, e a P15 pergunta ao jurídico se basta).
  **Alternativa:** decidir só no Pago (o presente ficaria reservado sem saber se vai ser usado). **Recomendação:** assim.
- **H202. Desistência e cancelamento:** a comanda desistida antes da cozinha não gasta nada (o presente continua disponível);
  depois da cozinha, cancelar o item ou a comanda, ou devolver, não devolve o presente (como a H127). O uso pela mesa não se
  desfaz (o banco recusa). **Recomendação:** assim.
- **H203. O desconto do caixa e o convênio:** lançado antes do envio, o presente não entra (fica guardado). Lançado depois, o
  do caixa só entra se for maior que o desconto do Clube da mesa (com o presente) e o substitui; o convênio pago pela empresa
  substitui mesmo menor (H192); o presente já usado não volta; tirar o desconto do caixa devolve o do presente. **Recomendação:**
  assim.
- **H204. O limite do dia (H109):** o presente não depende de a comanda ganhar pontos (o limite de 2 por dia é dos pontos,
  H150): vale também na 3ª comanda do dia. **Recomendação:** assim.
- **H205. Na conta do caixa:** o desconto do presente aparece na mesma linha do Clube da mesa ("Clube E-MOTION (pedido pelo
  app na mesa)"), no item dele; o registro dos sócios mostra o desconto do Clube daquela pessoa já com o presente.
  **Alternativa:** uma linha "Presente do Clube" separada. **Recomendação:** assim (uma regra só, a de "vale o maior").
- **H206. Os textos:** as regras dos prêmios (versão 2026-12-25c) e o texto da conta dizem que o presente vale também pelo QR
  Code da mesa; o aviso do carrinho de entrega diz "num pedido para retirar na loja ou pelo QR Code da mesa"; pergunta P15 ao
  jurídico (`docs/juridico/clube-premios/`). Os aceites não mudam (nada de dado pessoal novo: a escolha é o número do
  presente). **Recomendação:** assim.

- **H207. As travas das contas no envio, de uma vez** (revisão do PR 427, 1): o envio trava, antes de tudo e pela ordem do
  número da conta, todas as contas com celular ligado ao Clube que têm item na rodada (gatilho `pedido_rodada_clube_a_travas`,
  antes do da 0112 e do do presente). Sem isso, duas comandas com as mesmas duas contas trocadas (o primeiro envio de uma e o
  presente da outra) se travavam em ordem cruzada (40P01). **Recomendação:** assim (trava a mais é inofensiva; a ordem é uma).
- **H208. "Confirmar com o atendente" também no banco** (revisão do PR 427, 3): depois do toque, a escolha do presente espera
  o atendente enviar ou devolver, como marcar e mudar itens (RC-20); o servidor já conferia; a função do banco confere de novo.
  **Recomendação:** assim.

### Evidência do presente na mesa (25/12/2026)
- `packages/dominio/testes/clube-mesa-presente.teste.ts` (16 testes; PostgreSQL real; a mesa, a conta e o "Pagar" da loja pelo
  `erp_loja`, a comanda e o caixa pelo `erp_app`): escolher não gasta; o uso no envio (a unidade, o preço, o percentual, o
  celular); o presente no lugar do Clube (1365 contra 455); o reenvio sem uso novo; um por pessoa; depois de usado, nem a
  loja (revisão e "Pagar") nem outra mesa; os pontos com o presente (38); vale o maior (menor e empate ficam guardados); "Não
  usar"; o desconto do caixa (o igual recusado, o maior substitui, o presente não volta, tirar devolve; lançado antes, o
  presente fica guardado); a comanda desistida; o 100% com e sem outro item pago; a categoria; sem Clube, outra conta e depois
  de sair da conta (nada gravado); a disputa loja x mesa e mesa x mesa (um uso, o envio nunca falha, nenhum 40P01, três
  voltas); os papéis. Da revisão do PR 427: as duas contas trocadas em duas comandas ao mesmo tempo, com uma pausa entre os
  gatilhos (nenhum 40P01, duas voltas); o convênio da empresa depois do presente (H203, H192); o presente encerrado e o vencido
  entre a escolha e o envio; o produto desativado (o envio do item recusado, nada do presente); o "para depois" (o presente na
  cópia); a divisão por valor (as partes somam o total); a reabertura (os pontos saem, o presente fica); o item do presente
  cancelado depois da cozinha (o desconto sai, a conta não fica negativa, o uso fica); dois membros com presente na mesma
  comanda; o funcionário que volta ao serviço (o presente não entra); a escolha depois de "Confirmar com o atendente".
  `packages/banco/testes/migracao-0115.teste.ts` (ida, volta recusada, volta letra por letra, ida).

## Parte 7 em detalhe (construída em 24/12/2026, noite; branch `feat/s12-clube-p7-socios`, migração 0100)
Pedido do responsável (22/12/2026, H25 mudada): "Sócios poderão ver quem são as pessoas e um relatório com toda a
movimentação delas: compras, uso de pontos, itens que estavam no carrinho e não viraram compra. Com uma aba só para isso."
Autorização de 24/12/2026, noite ("Faça o que for melhor e o que recomenda"): **H29, H30 e H31 aprovadas como recomendado**;
a H35 continua com o jurídico (a saída do Clube continua apagando o cadastro do Clube; quem saiu aparece como "saiu" só com o
que continua existindo).

O que foi construído:
- **Banco (migração 0100, reversível; a volta é recusada com carrinho guardado):**
  - `clube_carrinho`: o carrinho do membro na loja online, um por chave do carrinho (a mesma do "Pagar") e por conta, só com
    o produto e a quantidade, quando começou e a última mudança. Dado pessoal ligado à conta: ninguém grava direto.
  - `clube_carrinho_guardar(conta, chave, itens)` (SECURITY DEFINER, só da loja): guarda ou atualiza, só de membro ATIVO e
    conta não apagada; o carrinho que já virou pedido (a chave está num `loja_pedido`) não muda mais; produto que não existe
    fica de fora; teto de 200 carrinhos por conta; formato conferido (recusa com `check_violation`).
  - `clube_carrinhos_vencer()` (SECURITY DEFINER, só do worker): apaga de vez os carrinhos sem mudança há mais de 6 meses
    (o prazo é fixo no banco: quem chama não escolhe).
  - Gatilho `clube_carrinhos_da_conta_apagada` em `cliente_conta_fim`: apagar a conta apaga os carrinhos na mesma transação,
    por qualquer caminho (H29).
  - `clube_versao_do_aceite('clube')` = **2026-12-24b** (H31).
  - Papéis: a gestão só LÊ `clube_carrinho`; a loja só executa a função (não lê a tabela); o worker não lê nada, só executa o
    prazo. Ensaio da homologação e `papeis-regras.ts` com as mesmas listas.
- **Domínio:** `clube-membros.ts` (`listaDeMembrosDoClube`, `fichaDoMembro`, `vencerCarrinhosDoClube`) e
  `clube-membros-comum.ts` (tipos e textos da tela). `guardarNaContaDoCliente` recebe a `chave` do carrinho e chama a função
  do banco (a loja manda a chave junto com o carrinho a cada revisão que deu certo). O worker ganhou a quarta tarefa do Clube
  ("apagar os carrinhos do Clube com mais de 6 meses"), com o seu próprio tratamento de erro (`rodarCadaTarefa`).
- **Permissão nova `clube.ver_membros`** (decisão 0011): só sócio investidor, sócio gerente e programador; exclusiva (não vai
  ao administrador pelo TUDO); conferida em cada rota (`GET /api/clube/membros`, `POST /api/clube/membros/ficha`).
- **Gestão:** "Clube: membros" (`/clube/membros`, menu Cardápio, logo abaixo de "Clube: para conferir"), lista padrão +
  gaveta. Visões No Clube, Saíram e Todos; colunas nome, e-mail, telefone, situação, desde quando, compras, carrinhos sem
  compra e pontos; a ficha com as abas Dados (e os períodos no Clube), Compras, Pontos e Carrinhos sem compra. Só consulta:
  nenhum botão de contato, campanha ou mudança. A frase "Somente consulta. O CPF e as alergias nunca aparecem aqui. Cada
  abertura da lista e de cada ficha fica registrada na auditoria, com o seu nome e a hora." fica no topo e na ficha.
- **Auditoria:** cada abertura da lista (`alvo_tipo = clube_membros`) e de cada ficha (`clube_membro`, `alvo_id` = número da
  conta) com quem e quando, `detalhes` só `{ operacao }` (nenhum dado da pessoa). A ficha é registrada ANTES de ler (inclusive
  a de uma conta que não existe). As recusas ficam como sempre (`exigir`).
- **Aceite do Clube 2026-12-24b** (texto em `clube-membro-comum.ts`, frase acrescentada): "Os sócios da E-MOTION e a pessoa
  responsável pelo sistema podem consultar, só para entender o uso do aplicativo e melhorar a loja, meu nome, e-mail,
  telefone e endereço de entrega, minhas compras, meus pontos e os carrinhos que eu montar no aplicativo e não virarem
  compra; esses carrinhos ficam guardados por 6 meses. Essa consulta não é usada para me mandar mensagens. Se eu sair do Clube, continuo nela como alguém que saiu, com os dados da minha conta (nome, e-mail, telefone e
  endereço de entrega) e as compras, os pontos e os carrinhos que já existiam; se eu apagar a
  conta, saio dela na hora e os carrinhos são apagados." Jurídico: `docs/juridico/clube-socios/` (a versão 2026-12-24
  inteira, o texto novo, a tabela de dados e as perguntas P1 a P6). Sem reaceite dos membros atuais (H75, sistema de teste).

### Hipóteses da parte 7 (aplicadas como recomendado, pela autorização de 24/12/2026; todas reversíveis)
- **H80. De quem se guarda o carrinho:** só de quem é **membro ativo** do Clube na hora (o aceite do Clube cobre isso); quem
  saiu não ganha carrinho novo, e os que já existiam ficam até o prazo (aparecem com "saiu"). Conta sem Clube: nada.
  **Recomendação:** sim.
- **H81. Endereço e CPF na ficha:** o endereço que aparece é o **último endereço de entrega da conta** (o que a conta já
  guarda para o "pedir de novo"); o endereço do cadastro do Clube não, porque a gestão não tem acesso nenhum ao cadastro do
  Clube nem às alergias (revisão do PR 365). Pelo mesmo motivo o **CPF não aparece nem mascarado** (a gestão não tem a chave
  do Clube): mais estrito que "CPF sempre mascarado". **Recomendação:** sim.
- **H82. A lista também vai para a auditoria:** além de cada ficha, cada abertura da lista (que mostra nome, e-mail e
  telefone de todos) fica registrada. **Recomendação:** sim.
- **H83. Que compras aparecem:** os pedidos da loja online com o pagamento confirmado (mesmo que depois devolvidos, com a
  situação "Devolvido") ou, sem cobrança online, na fatura do convênio, **feitos enquanto a pessoa estava no Clube** (num dos
  períodos). As de antes de entrar e as de depois de sair não aparecem (o aceite cobre só o tempo no Clube; pergunta P6 ao
  jurídico). **Recomendação:** sim.
- **H84. O que é um "carrinho sem compra":** cada chave do carrinho da loja (ela muda a cada "Pagar") é um carrinho; ele
  muda no lugar enquanto a pessoa mexe; ao ir para o "Pagar" ele congela. Fica nos "sem compra" se nenhum pedido com essa
  chave teve o pagamento confirmado; o que chegou ao "Pagar" sem pagamento aparece com a marca "chegou ao Pagar, sem
  pagamento confirmado". Os **6 meses contam da última mudança** do carrinho. **Recomendação:** sim.
- **H85. Só o produto e a quantidade:** nem a observação (texto livre, pode ter dado de outra pessoa), nem o tamanho e os
  adicionais. O nome do produto vem do cadastro na hora de ler. **Recomendação:** sim.
- **H86. Teto de 200 carrinhos por conta** (nos 6 meses): muito acima do uso (a chave muda só a cada "Pagar"); segura uma
  loja comprometida mandando chaves novas sem parar. Passou do teto, o carrinho novo não entra (o mesmo continua mudando).
  **Recomendação:** sim.
- **H87. Só a loja online:** as compras da mesa e do totem entram quando a parte 5 ligar a conta a esses canais; o extrato
  de pontos já mostra todos os canais. **Recomendação:** sim.
- **H88. Quem foi tirado pelo gerente** (a reconferência de 24/12/2026) aparece como "Saiu (tirada pelo gerente)"; quem saiu
  sozinho, como "Saiu". Quem apagou a conta não aparece (H29). **Recomendação:** sim.
- **H89. Onde fica:** "Clube: membros" no menu Cardápio, logo abaixo de "Clube: para conferir" (e no aplicativo Gestão),
  ícone de pessoas. **Recomendação:** sim.

### Evidência da parte 7 (24/12/2026, migração 0100)
- `packages/dominio/testes/clube-membros.teste.ts` (11 testes; PostgreSQL real; a conta e o "Pagar" pela loja `erp_loja`, a aba
  pela gestão `erp_app`, o prazo pelo worker `erp_worker`): cada cargo (sócio investidor, sócio gerente e programador veem;
  gerente, administrador, caixa e sem sessão recusados, com a recusa na auditoria); a auditoria de cada abertura da lista e
  da ficha (quem, de quem, `{ operacao }`, sem nome, e-mail nem telefone; a da conta que não existe também); a lista e a
  ficha sem CPF (nem pedaço), alergia, nascimento, CEP ou rua do Clube; o endereço de entrega da conta; quem saiu ("saiu",
  com o carrinho de antes, sem carrinho novo; voltou ao Clube, dois períodos e carrinho de novo); apagar a conta (carrinhos
  apagados na hora, fora da lista, ficha "não encontrado"); só membro ativo guarda; a mesma chave muda no lugar; sem a
  observação; a chave inválida recusada; o carrinho pago vira compra (com os itens, o desconto do Clube e os pontos
  ganhos), o que chegou ao "Pagar" sem pagar fica marcado, o carrinho congela no "Pagar"; as compras de antes de entrar e
  de depois de sair não aparecem; 6 meses e 1 dia apagado pela tarefa do worker, 6 meses menos 1 dia fica; o teto de 200; o
  formato no banco (produto que não existe, quantidade quebrada e produto em texto ficam de fora); os papéis (a loja não lê
  nem apaga; a gestão só lê e não executa as funções; o worker não lê; ninguém da gestão lê o cadastro do Clube).
- `packages/banco/testes/migracao-0100.teste.ts`: ida (tabela, 4 funções com o caminho de busca fixo e sem PUBLIC, o gatilho,
  o aceite 2026-12-24b, as permissões de cada papel), volta recusada com carrinho guardado, volta (o aceite letra por letra
  como na 0098) e ida de novo. `migracao-0098.teste.ts` ajustado: a ida aplica também a 0100 (o aceite fica 2026-12-24b).
- `packages/dominio/testes/matriz.teste.ts` (a ação nova só nos sócios e no programador), `apps/gestao/testes/matriz-api.teste.ts`
  (as 2 rotas, cargo por cargo: 403 e a recusa na auditoria), `loja-papel.teste.ts` (a função nova da loja),
  `clube-membro.teste.ts` (o aceite 2026-12-24b preso ao resumo do texto), `clube-entradas.teste.ts` (as quatro tarefas do
  worker), ensaio da homologação (as listas de funções dos papéis e as recusas novas).
- Telas (Playwright, Chromium inteiro, porta própria): `clube-membros.spec.ts` (o sócio gerente vê No Clube e Saíram, abre a
  ficha com as 4 abas, o carrinho "2x produto", nada do CPF, do nascimento ou do endereço do Clube, nenhum botão de ação, a
  abertura na auditoria com o login; celular com cartões; gerente e administrador sem o item, com o bloqueio e 403 na API),
  `loja-clube.spec.ts` (o carrinho do membro chega ao servidor com a chave), `menu-agrupado.spec.ts` e `cascas.spec.ts` (a
  tela nova entra sozinha pelo catálogo).
- **Sabotagens (cada uma deixou ao menos um teste vermelho, e voltou):** o gerente ganhando `clube.ver_membros`; a ficha sem
  auditoria; a lista sem auditoria; guardar carrinho de quem não é membro ativo; apagar a conta sem apagar os carrinhos; o
  prazo de 7 meses no lugar de 6; o carrinho sem congelar no "Pagar"; guardar o item inteiro (com a observação); sem o teto
  por conta; as compras de fora do período no Clube; o carrinho que chegou ao "Pagar" sem pagar contando como compra; a
  gestão podendo gravar direto os carrinhos; a ficha devolvendo um campo do CPF (mesmo mascarado); o domínio sem guardar o
  carrinho; o texto do aceite mudado sem versão nova; o worker sem a tarefa dos carrinhos.

### Revisão do PR 401 (APROVADO COM RESSALVAS, 24/12/2026), corrigida na mesma branch
1. **(MÉDIO) Carrinho fantasma:** depois de um "Pagar", a loja continua com os mesmos itens numa chave nova; se o membro
   voltasse ao cardápio antes de a página do pedido limpar o carrinho, ficava um "carrinho sem compra" igual ao comprado.
   Corrigido nas duas pontas: a loja guarda junto do carrinho os itens do último "Pagar" que deu certo (`pagoCom`, também
   depois de voltar ao cardápio ou recarregar) e não manda o "guardar" enquanto os itens não mudarem; e o banco
   (`clube_carrinho_guardar`) não cria carrinho novo com a mesma soma por produto do último pedido da conta feito nas
   últimas 2 horas (qualquer situação; sem os prêmios). Testes: `clube-membros.teste.ts` (Pagar, chave nova com os mesmos
   itens antes e depois da confirmação, a mesma soma em outra ordem: nenhum carrinho sem compra; outra lista: guardada; o
   pedido com mais de 2 horas: guardada) e `loja-clube.spec.ts` (de volta ao cardápio, nenhum "guardar"; mudou a lista,
   guarda). Sabotagens: sem a conferência do banco, sem a janela de 2 horas, e a loja sem a conferência dos itens: vermelho.
   - **H110. A janela do fantasma é de 2 horas** e vale para o último pedido da conta em qualquer situação (o não pago já
     aparece como "chegou ao Pagar"). Quem monta de novo a mesma lista depois disso tem um carrinho novo guardado.
     **Recomendação:** sim.
2. **(BAIXO) "A devolver" não é compra:** `estorno_pendente` também vem do pagamento que chegou depois do prazo, com o pedido
   nunca feito. Agora compra é o pedido cujo pagamento passou por "pago" (o Pago gravado com o pagamento online) ou, sem
   cobrança online, ficou na fatura, e que não foi cancelado antes de ir para a cozinha. Teste: Pix vencido e pago depois (a
   devolver): nenhuma compra, o carrinho "chegou ao Pagar". Sabotagem (a regra antiga): vermelho.
3. **(BAIXO) O aceite 2026-12-24b** dizia que quem saiu fica "só com as compras, os pontos e os carrinhos", mas a ficha mostra
   também os dados da conta. O texto da própria versão 2026-12-24b (ainda fora da `main`) passou a dizer "com os dados da
   minha conta (nome, e-mail, telefone e endereço de entrega) e as compras, os pontos e os carrinhos que já existiam"; o
   resumo do texto no teste e o dossiê `docs/juridico/clube-socios/` (PDF gerado de novo) acompanham. O banco não muda (só a
   versão).
4. **(BAIXO) Conflito com o PR 399:** o PR 399 entra primeiro; esta branch recebe a `main` depois (a versão do 399 no
   `loja-avisos.teste.ts` e as listas por papel do ensaio com as duas partes).
5. **(BAIXO) Antes do lançamento** (anotado): a P4 (reaceite dos membros que entraram com versões antigas do aceite) e a H35
   (quem saiu continuar na consulta) têm de estar respondidas pelo jurídico antes de a aba ir ao ar com clientes de verdade.
6. **(BAIXO) A mesma trava do "Pagar":** `clube_carrinho_guardar` pega a trava `loja_pedido:<chave>` (a do "Pagar") antes de
   conferir se a chave já virou pedido, e só depois a da conta. O "Pagar" não pega a trava da conta: sem espera cruzada.

- **2ª rodada (APROVADO; um BAIXO, corrigido no PR `fix/loja-guardar-endereco-apos-pagar`):** com os itens do último
  "Pagar" (`pagoCom`) a loja não mandava o "guardar" nenhum, então o endereço corrigido depois de um Pix vencido ou de um
  cartão recusado (os mesmos itens) não ficava na conta. Agora o "guardar" vai SEM a chave do carrinho: a conta lembra o
  endereço e o "pedir de novo", e nada vai para a aba dos sócios. Teste de tela em `loja-clube.spec.ts` (o número corrigido
  chega à conta; nenhum "guardar" com a chave; nenhum carrinho novo). Sabotagens (sem "guardar" enquanto `pagoCom`; sempre
  com a chave): vermelho.

## Parte 6a em detalhe (construída em 24/12/2026, noite; branch `feat/s12-clube-p6-campanhas`, migração 0107)
Pedido do responsável (23/12/2026, H45): "nunca prêmio em dinheiro, sempre em pontos ou desconto em produtos"; o presente
"desconto em produto" (e em %) fica para a parte 6; "Desconto em R$ é proibido para sempre". Decisões de 24/12/2026: troca e
cortesia só para consumir ou retirar na loja, nunca na entrega. Autorização de 24/12/2026, noite ("Faça o que for melhor e o
que recomenda"): as hipóteses H120 a H128 abaixo foram aplicadas como recomendado (**aprovadas pela autorização de 24/12,
noite**; todas reversíveis). A parte 6 foi dividida em dois PRs (uma regra crítica por PR): **6a, o presente (regra de
dinheiro)**; 6b, as campanhas por notificação (mensagem a clientes).

O que foi construído:
- **Banco (migração 0107, reversível; a volta é recusada com presente criado):**
  - `clube_presente_desconto`: nome, em que vale (um produto, ou qualquer produto de uma categoria), o **percentual** em
    pontos-base (0,01% a 100%), até quando vale, quem criou. **Não existe coluna de valor em reais** (H120). Nunca muda nem se
    apaga (gatilho); encerrar antes da data é uma linha só de inserção em `clube_presente_desconto_fim` (quem, quando, motivo).
  - `loja_pedido.desconto_tipo` aceita `presente`, com `clube_presente_id` (obrigatório só nele). O gatilho
    `loja_pedido_confere_presente` recusa: conta que não é membro ativo, Clube desligado, **pedido de entrega** (dica
    `presente_so_na_loja`), presente encerrado ou vencido, já usado pela conta, e qualquer desconto diferente do da função
    `clube_presente_no_pedido` (a unidade de maior preço entre os itens vivos que valem, sem os itens de prêmio; percentual
    arredondado para baixo; nunca acima do preço, nunca zero ou negativo).
  - `clube_presente_uso`: o uso, gravado pelo banco na mesma transação do pedido (`loja_pedido_usa_presente`), com a unidade,
    o preço, o percentual e o desconto. Índice único `clube_presente_um_uso` (um uso de pé por presente e por conta: dois
    "Pagar" ao mesmo tempo, um passa). A única mudança possível é o "desfeito", uma vez (gatilho): a cobrança que sai de
    "criando" ou "aguardando" para vencida, falhou, incerta ou a devolver, sem nada enviado para a cozinha, devolve o presente
    (`loja_pagamento_desfaz_presente`, a mesma regra da troca desfeita dos pontos).
  - A ida para a cozinha (gatilho adiado novo `loja_rodada_presente_confere`): o pedido com desconto de presente só vai com o
    uso de pé e do mesmo valor.
  - Papéis: a gestão cria e encerra (o código confere `clube.gerenciar`) e lê os usos, sem mudar nada; a loja lê o presente
    (sem quem criou), o fim (só qual presente) e os usos; ninguém grava nem desfaz o uso direto; o worker não lê nada.
    `papeis-regras.ts` e o ensaio da homologação com as mesmas listas.
- **Domínio:** `clube-presentes.ts` e `clube-presentes-comum.ts` (`descontoDoPresente`, a mesma regra do banco;
  `presenteNoPedido`; `presentesDaConta`; `criarPresenteDeDesconto` e `encerrarPresenteDeDesconto`, com a trava exclusiva
  `clube_regras` e a auditoria). `descontoDaConta` ganhou o **quarto candidato** (funcionário, convênio, Clube, presente). A
  revisão recebe `presente: { presenteId }` (formato estrito, um só); o "Pagar" refaz tudo dentro da transação e grava
  `desconto_tipo = 'presente'` e o presente; as recusas do banco viram "O presente do Clube mudou agora..." ou "Presentes do
  Clube só para consumir ou retirar na loja...". Na conta do caixa: "Presente do Clube E-MOTION (loja online)".
- **Regras dos prêmios em versão nova 2026-12-24c** (e 2026-12-24d, revisão do PR 411, B6) (`TEXTO_DOS_PRESENTES_DE_DESCONTO`, sempre na lista), com o dossiê do
  jurídico (`docs/juridico/clube-premios/`: o texto e uma pergunta nova). O aceite do Clube não muda (o presente não guarda
  dado pessoal novo).
- **Gestão:** a aba "Presentes" do Clube ganhou "Presentes de desconto em produto": criar (nome, produto ou categoria,
  percentual, vale até; prévia "O membro vai ver: 20% em 1 unidade de X-Burger"), a lista com a situação (Valendo, Encerrado,
  Vencido) e quantos membros usaram (só o número), e "Encerrar" com confirmação e motivo opcional. Só para quem tem
  `clube.gerenciar`; os outros só leem. Rotas `POST /api/clube/presentes-desconto` e `/encerrar` (na matriz).
- **Loja:** em "Sua conta", "Seus presentes" (o texto e até quando); no carrinho de **retirada**, "Usar um presente do Clube"
  (um por pedido, "Usar" e "Não usar"); na entrega, o aviso "Presentes do Clube só para consumir ou retirar na loja...". O
  resumo mostra "Presente do Clube: <nome> (<texto>)" quando ele é o maior; senão, o aviso de que ficou guardado.

### Hipóteses da parte 6a (aprovadas pela autorização de 24/12, noite; todas reversíveis)
- **H120. Só percentual, nunca reais:** o presente é sempre uma porcentagem (0,01% a 100%) do preço de UMA unidade; 100% = a
  unidade sem custo ("produto grátis"). Não há campo de valor em reais na tela, no servidor nem no banco. **Recomendação:** sim.
- **H121. Que unidade:** num produto, uma unidade dele; numa categoria, a unidade de **maior preço** do pedido entre os
  produtos dela (no empate, a linha que vem antes). O preço é o do item no pedido (com tamanho e adicionais). Os itens de
  prêmio (pontos) ficam de fora. **Recomendação:** sim (a pessoa ganha onde espera; o sócio controla pelo percentual).
- **H122. Validade:** de hoje até no máximo **90 dias** à frente, até o fim do dia escolhido no relógio da loja; os sócios
  podem encerrar antes. **Recomendação:** sim.
- **H123. Para quem e quantas vezes:** todos os membros ativos com o Clube ligado, **uma vez por presente e por conta**. Quem
  sai do Clube não usa; quem volta, usa se ainda não usou. A segmentação (aniversariantes etc.) fica para as campanhas.
  **Recomendação:** sim.
- **H124. O presente nunca muda:** ele é a própria "versão" gravada no pedido (e o uso guarda o percentual e o preço). Para
  mudar, encerrar e criar outro. **Recomendação:** sim.
- **H125. Não soma ("vale o maior"):** o presente é o quarto candidato do "vale o maior" (funcionário, convênio, Clube,
  presente; no empate, os de antes). O presente que não ganhou não é usado e fica guardado (aviso na revisão). Como o Clube,
  não entra quando vence o convênio pago pela empresa (H27). O prêmio trocado por pontos continua podendo vir junto (ele não
  é desconto, H48). **Recomendação:** sim.
- **H126. Só retirada pelo app:** como a troca e a cortesia (24/12/2026), nunca na entrega; na revisão, no "Pagar" e no
  banco. Mesa e balcão (consumo na loja) ficam para quando a parte 5 ligar a conta a esses canais. **Recomendação:** sim.
- **H127. Cancelamento:** pedido que não chegou a ser feito (pagamento vencido, que falhou, incerto ou a devolver antes da
  cozinha, como a loja fechada, o insumo que faltou ou o valor que não bateu) devolve o presente; pedido feito e depois cancelado ou devolvido **não** devolve (como os pontos usados, H17).
  **Recomendação:** sim; o texto das regras diz isso.
- **H128. Escolha da pessoa:** o presente só entra se a pessoa tocar em "Usar" no carrinho (não é aplicado sozinho, para não
  gastar sem ela querer). **Recomendação:** sim.
- **H140 (nova, da revisão do PR 411, B5). Reuso por outra conta com o mesmo CPF:** quem apaga a conta (ou sai do Clube, cria
  outra conta com outro e-mail e entra com o mesmo CPF) volta a poder usar os presentes que ainda valem, porque o "uma vez" é
  por conta e nada do CPF fica depois da exclusão ou da saída. É o mesmo risco já aceito na H44 e na H79 (boas-vindas e
  cortesia). **Alternativa:** um resumo do CPF guardado depois da saída (pergunta P1 de `docs/juridico/clube-premios/`).
  **Recomendação:** aceitar assim (aprovada pela autorização de 24/12, noite); revisar junto da P1 antes de ir ao ar.

### Revisão do PR 411 (APROVADO COM RESSALVAS, 24/12/2026), corrigida na mesma branch
1. **(M1) "Vale o maior" contra o funcionário e o convênio:** testes do presente menor, igual (empate: vale o funcionário) e
   maior que o desconto de funcionário (com o "Pagar" gravando o funcionário e nenhum uso do presente); do convênio pago pela
   empresa que vence (com e sem o funcionário: o presente não entra, mesmo maior, com o aviso; H27) e do convênio pago pela
   pessoa (o presente disputa e vence). Sabotagem: o presente entrando com o convênio da empresa, vermelho.
2. **(M2) H127 em todos os estados do gatilho:** o cartão recusado (falhou), o cartão cobrado sem confirmação (incerto), o Pix
   vencido encerrado com o papel do worker (`erp_worker`), e o "a devolver" (o cliente pagou e a loja não fez: loja fechada e
   valor diferente): em todos, o presente volta uma vez e nada vai para a cozinha. Sabotagens: sem o incerto e sem o "a
   devolver" no gatilho, vermelhos.
3. **(B1)** O motivo de encerrar: vazio ou de 2 a 120 letras ("Motivo: pelo menos 2 letras (ou deixe vazio)."); qualquer recusa
   do banco por regra (23514) vira "dados inválidos", nunca erro do sistema.
4. **(B2)** O presente de produto desativado (ou de produto de categoria desativada), ou de categoria desativada, não aparece
   na conta nem entra no pedido ("não está mais disponível"); reativado, volta (dentro do prazo).
5. **(B3)** A loja lê dos usos só o presente, a conta e se foi desfeito (colunas; nem o pedido, nem o item, nem o valor).
6. **(B4)** Os textos ao cliente dizem só "num pedido para retirar na loja" (o consumo na mesa entra com a parte 5).
7. **(B5)** H140 acima.
8. **(B6)** O presente de 100% avisa que precisa de outro item pago no pedido: no texto do presente ("1 X sem custo, junto de
   pelo menos 1 item pago"), na ajuda do campo da gestão e nas regras dos prêmios (versão nova **2026-12-24d**).
9. **(B7, só anotar)** O gatilho `loja_rodada_presente_confere` é adiado (roda no fim da transação), fora do SAVEPOINT de
   `tratarPagamentoOnlineNaTrx`. Se um dia ele recusar, a confirmação inteira do provedor falha e é repetida, em vez de virar
   "a devolver". Hoje não é alcançável (o "Pagar" já conferiu o presente e o uso é único); é o mesmo padrão de
   `loja_rodada_so_com_pagamento` (migração 0077). Se mudar, levar a conferência para dentro do SAVEPOINT.

### Evidência da parte 6a (24/12/2026, migração 0107)
- `packages/dominio/testes/clube-presentes.teste.ts` (19 testes, 6 da revisão do PR 411; PostgreSQL real; a conta e o "Pagar" pela loja `erp_loja`,
  a gestão pelo `erp_app`, duas conexões da loja na disputa): os textos (sem reais); o cálculo (maior preço, empate, para
  baixo, 100%, zero não entra); só sócios e programador criam e encerram (gerente, administrador e caixa com a recusa na
  auditoria); o formato estrito sem campo em reais, o percentual, o prazo, a data inválida, o produto desativado; o banco sem
  coluna de valor; imutável; encerrar uma vez; o presente vencendo o Clube (gravado, uso, some da conta, uma vez, a cozinha,
  a conta do caixa, o passado não muda); o Clube vencendo (fica guardado; empate; sem item); a entrega recusada na revisão e
  no "Pagar"; o que impede (convidado, sem Clube, saiu, Clube desligado, encerrado, vencido, formato); categoria e 100%; o
  pedido não feito devolve, o pago e cancelado não; dois "Pagar" ao mesmo tempo, 3 voltas (um passa, nenhum 40P01);
  encerrado entre a revisão e o "Pagar"; o banco recusando o forjado (desconto 499, 501, 2500, 2600, 1, 0, -1; o tipo sem o
  presente; entrega; não membro; vencido; já usado) e os papéis; a cozinha recusando o pedido com o uso desfeito.
- `packages/banco/testes/migracao-0107.teste.ts`: ida (tabelas, colunas sem valor em reais, funções com o caminho fixo e sem
  PUBLIC, gatilhos, permissões), volta recusada com presente, volta (a regra do tipo de desconto letra por letra) e ida.
- Ajustados: `clube-premios.teste.ts` (versão 2026-12-24c e o resumo dos textos), `matriz-api.teste.ts` (as 2 rotas novas),
  ensaio da homologação (as recusas novas).

## Parte 6b em detalhe (construída em 24/12/2026, noite; branch `feat/s12-clube-p6b-campanhas`, migração 0108)
Pedido: as campanhas "só por notificação do aplicativo, só para quem aceitou" (RC-21) e o aviso antes de vencer (H39).
**Mandar mensagem a clientes pede a confirmação específica do responsável** (CLAUDE.md), mesmo depois de "Publique tudo":
por isso, nesta construção, **nenhuma campanha sai sozinha**. Há uma chave geral "Campanhas do Clube" que nasce
**desligada**, só os sócios (e o programador) ligam, e mesmo ligada cada campanha só sai pelo toque de um sócio em "Enviar
agora", depois da prévia. Nos testes, só um servidor de push falso local; nenhum dado real. Autorização de 24/12/2026, noite:
H129 a H139 aplicadas como recomendado (**aprovadas pela autorização de 24/12, noite**; todas reversíveis).

O que foi construído:
- **Banco (migração 0108, reversível; a volta é recusada com campanha enviada, aparelho inscrito ou chave mudada):**
  - `clube_chave` (só de inserção: qual chave, ligada ou não, quem, quando, motivo): sem linha, desligada
    (`clube_chave_ligada`). A do aviso antes de vencer é **recusada pelo banco** (`clube_chave_confere`) até a resposta do
    jurídico (pergunta 15): depois, uma migração nova tira a trava.
  - `clube_ofertas_inscricao` e `_fim`: o aparelho em que o membro tocou "Receber ofertas neste celular" (o endereço do
    servidor de push do navegador e as chaves públicas, como na 0071), na sessão da conta; o gatilho confere a sessão da
    própria conta, o membro ativo com as ofertas aceitas e o teto de 5 aparelhos (trava da conta). Desligar as ofertas (na
    conta ou pelo descadastro), sair do Clube ou apagar a conta encerram NA HORA (gatilhos em `clube_membro_dados`); sair da
    conta, o worker encerra pela sessão. Terminada, o worker apaga o endereço e as chaves (a única mudança permitida).
  - `clube_campanha_disparo` (só de inserção: quem, quando, quantas pessoas, quantos aparelhos, quantas ficaram de fora pelo
    limite) e o gatilho que só deixa a campanha virar "enviada" com o disparo gravado; a enviada nunca muda.
  - `clube_aviso_envio`: um aviso por aparelho (da campanha ou do vencimento), único por campanha e aparelho e por lote e
    aparelho, com o código do descadastro (64 letras sorteadas; só o worker lê). Só anda para a frente.
  - Funções: `clube_campanha_publico_agora` e `clube_campanha_previa` (só números), `clube_campanha_enviar` (a trava das
    campanhas, a campanha agendada, a chave ligada, o Clube ligado, a casa aberta agora, o limite da semana pelas campanhas
    ENVIADAS; grava os avisos, o disparo e a campanha enviada numa transação), `clube_campanha_passa_do_limite` (H132),
    `clube_avisos_de_vencimento` (só com a chave, um aviso por lote que vence nos próximos 7 dias),
    `clube_ofertas_descadastrar` (da loja, pelo código) e `clube_recebe_ofertas`.
  - O aceite das ofertas em versão nova **2026-12-24** também no banco (`clube_versao_do_aceite`).
  - Papéis: a gestão envia e vê a prévia só pelas funções, lê os disparos e conta os avisos, nunca lê o endereço, as chaves
    nem o código; a loja insere a inscrição e o fim, lê só o resumo do endereço e descadastra pela função; o worker lê e manda,
    sem enviar campanha nem criar aviso direto. `papeis-regras.ts`, `loja-papel.teste.ts` e o ensaio da homologação.
- **Permissão nova `clube.enviar_campanhas`** (decisão 0011): sócio investidor, sócio gerente e programador; exclusiva.
  Rotas `POST /api/clube/campanhas/chave`, `/previa` e `/enviar` (na matriz). Montar e agendar continua com `clube.gerenciar`.
- **Domínio:** `clube-campanhas.ts` e `-comum.ts` (`mudarChaveDoClube`, `previaDaCampanha`, `enviarCampanha` com a confirmação
  pelo número que o sócio viu, `disparosDasCampanhas`, `ligarOfertasNoAparelho`, `pararOfertasNoAparelho`,
  `ofertasLigadasNoAparelho`, `descadastrarOfertas`) e `clube-avisos-envio.ts` (só do worker: limpar, cancelar o que não vale
  mais, criar os avisos de vencimento e mandar; 2xx enviado, 404/410 encerra o aparelho, o resto tenta até 3 vezes). O painel
  do Clube ganhou as chaves, os disparos e `podeEnviarCampanhas`.
- **Worker:** a volta das ofertas do Clube junto da dos avisos do pedido (a cada 5 s), com registro só de números.
- **Loja:** em "Sua conta", com as ofertas ligadas, "Ofertas neste celular" ("Receber ofertas neste celular" e "Parar neste
  celular"; a permissão só no toque; iPhone sem o aplicativo, só a explicação); ações da conta `clube-ofertas-ligar`, `-parar`
  e `-conferir` (Origin, limites por IP e aparelho); a rota pública `POST /api/loja/ofertas/parar` (`{ codigo }`, sem login,
  Origin, 30 por minuto por IP, sempre a mesma resposta). O service worker mostra a oferta com o botão "Não quero mais
  ofertas" (que chama a rota e mostra "Pronto: você não recebe mais ofertas do Clube...") e o toque no aviso abre o cardápio.
- **Gestão (aba Campanhas):** o cartão "Chave geral: Campanhas do Clube" (Ligada ou Desligada, quem mudou e quando; ligar e
  desligar com confirmação e motivo, só para quem pode enviar) e o "Aviso antes de vencer os pontos" com "Aguarda o
  jurídico"; na gaveta da campanha agendada, "Enviar agora" (ver quantos recebem, marcar "Confirmo o envio desta mensagem a N
  clientes", enviar); na lista, a campanha enviada com quem enviou, quando e quantos entregues.
- **Jurídico:** `docs/juridico/clube-campanhas/` (o aceite das ofertas 2026-12-24, o funcionamento, os dados, P1 a P5).

### Hipóteses da parte 6b (aprovadas pela autorização de 24/12, noite; todas reversíveis)
- **H129. Chave geral desligada:** "Campanhas do Clube" nasce desligada; só `clube.enviar_campanhas` liga, com registro de
  quem e quando; desligar cancela o que ainda não saiu. **Recomendação:** sim.
- **H130. Envio só pelo toque:** agendar marca só a data prevista; o envio é o "Enviar agora" de um sócio, a qualquer hora
  com a casa aberta, depois da prévia, confirmando o número. Não há envio automático na hora agendada (se quiserem depois, é
  um PR próprio, com a confirmação do responsável). **Recomendação:** sim.
- **H131. Público sem dado sensível:** todos os membros com o aceite e um aparelho; os aniversariantes do mês (pelo
  nascimento do cadastro do Clube); quem não fez pedido online nos últimos 30 dias. Nunca alergias. **Recomendação:** sim.
- **H132. Limite por pessoa:** no máximo 1 campanha a cada 24 horas e, em 7 dias corridos, o limite por semana dos sócios
  (contando a campanha que o aparelho recebeu ou vai receber). Quem passou fica de fora daquela campanha (a prévia diz
  quantos). **Recomendação:** sim.
- **H133. Por aparelho:** as ofertas chegam só onde a pessoa tocar "Receber ofertas neste celular" (até 5 aparelhos), na
  sessão da conta: sair da conta, desligar as ofertas, sair do Clube ou apagar a conta param. **Recomendação:** sim.
- **H134. Descadastro em um toque:** o botão "Não quero mais ofertas" na notificação desliga as ofertas da CONTA (todos os
  aparelhos), sem login, pelo código daquele aviso (sem prazo: 2ª rodada da revisão do PR 412); a resposta é sempre a mesma. **Recomendação:** sim.
- **H135. Conteúdo:** o título e o texto da campanha, nada da pessoa; vale 24 horas no servidor de push, urgência baixa; o
  toque abre o cardápio. **Recomendação:** sim.
- **H136. Aviso antes de vencer:** 7 dias antes, um por lote, só para quem aceitou as ofertas e tem aparelho; construído e
  **travado no banco** até a resposta do jurídico (pergunta 15 da seção do Clube; P4 da seção das campanhas). Liberar é uma
  migração nova, com o texto em versão nova. **Recomendação:** assim até a resposta.
- **H137. Aceite das ofertas 2026-12-24:** diz os aparelhos, o público, que as alergias não entram, o limite e o descadastro.
  Os membros que aceitaram a versão 2026-12-19 não aceitam de novo agora (sistema de teste, H75); no lançamento, a P5.
  **Recomendação:** sim.
- **H138. Permissão própria:** `clube.enviar_campanhas` (os mesmos três cargos de `clube.gerenciar`), para que uma mudança
  futura em quem gerencia o Clube não dê, sem querer, o poder de mandar mensagem a clientes. **Recomendação:** sim.
- **H139. "Novidades" fica para depois:** a lista das ofertas recebidas dentro do aplicativo (proposta da minuta do aceite)
  não entra agora; a notificação é o único canal. **Recomendação:** depois, se os sócios quiserem.

Da revisão do PR 412 (H141 a H147, **aprovadas pela autorização de 24/12, noite**; todas reversíveis):
- **H141. A campanha vale 24 horas e só sai com a casa aberta:** o worker só pega o aviso de campanha com a casa aberta
  agora (`unidade_aberta_em`); o que não saiu em 24 horas (casa fechada, worker parado) é cancelado, nunca enviado dias
  depois (a mesma validade do servidor de push). **Recomendação:** sim.
- **H142. "Enviar agora" só com o envio pronto:** o worker grava uma batida (`processo_batimento`, "ofertas-do-clube") a cada
  volta em que tem as chaves do Web Push; sem batida nos últimos 2 minutos, a gestão recusa o envio, sem gravar nada
  ("avise o programador"). **Recomendação:** sim.
- **H143. Sem trava por conta no envio:** a trava geral `clube:campanhas` já põe os envios em fila; a trava por conta
  esgotaria a tabela de travas com muitos membros. Um aparelho ligado no meio do envio entra ou não, e o número final é
  conferido contra o confirmado. **Recomendação:** sim.
- **H144. Segmentação só com o aceite novo:** aniversariantes do mês e "sem pedir há 30 dias" só alcançam quem aceitou a versão
  2026-12-24 (ou mais nova) do aceite das ofertas, que fala disso; "todos" alcança também quem aceitou a 2026-12-19. No banco
  (`clube_campanha_publico_agora`). **Recomendação:** sim (amarrado no banco; para o lançamento, o jurídico responde a
  pergunta 5 da seção das campanhas).
- **H145. O banco confere o cargo:** ligar ou desligar uma chave e enviar exigem, também no banco
  (`clube_pode_enviar_campanhas`), um usuário ativo com o cargo de sócio investidor, sócio gerente ou programador (a mesma
  lista de `clube.enviar_campanhas`; um teste compara). **Recomendação:** sim.
- **H146. Um aparelho, uma conta:** ligar as ofertas num aparelho em que outra conta já tinha ligado encerra a inscrição da
  outra (motivo `outra_conta`): as ofertas de uma pessoa não chegam ao celular em que outra entrou. **Recomendação:** sim.
- **H147. Descadastro no iPhone:** no aparelho que não mostra botões na notificação (Safari do iPhone), tocar na oferta abre a
  página `/ofertas/parar` com o botão "Não quero mais ofertas" (o código vai no fragmento do endereço, que não chega ao
  servidor nem ao registro de acesso). Se o descadastro falhar (sem internet, código vencido), aparece "Não deu para
  desligar por aqui. Desligue as ofertas na sua conta", nunca em silêncio. O texto do aceite 2026-12-24 diz isso (a mesma
  versão: ela não chegou à main). **Recomendação:** sim.
- **H148 (2ª rodada da revisão do PR 412). A campanha é do dia:** o aviso de campanha que ainda não saiu quando o dia da loja
  vira (meia-noite no fuso da unidade da campanha) é cancelado, mesmo com menos de 24 horas: uma campanha "Hoje..." não
  chega na manhã seguinte (`clube_campanha_do_dia`, na limpeza e na pega do worker). **Recomendação:** sim.

### Revisão do PR 412 (APROVADO COM RESSALVAS, 24/12/2026), corrigida na mesma branch
1. **(M1)** H141 e H142 acima; teste com a casa fechada (espera, sai quando abre), o aviso de 25 horas (cancelado, também só
   pelo envio sem a limpeza) e o "Enviar agora" sem a batida (recusado, a campanha continua agendada); na tela também.
2. **(M2)** H147 acima: o service worker (o toque sem botões abre a página; o pedido que falha avisa), a página
   (`apps/loja/app/ofertas/parar`), o texto do aceite e o jurídico; testes do service worker e de tela.
3. **(M3)** testes dos erros do envio pelo worker: 404 e 410 (o aparelho termina, "sem_inscricao"), 503 (nova tentativa com
   espera; na 3ª, "desistiu"; o aparelho continua), endereço fora da lista (não manda; o aparelho termina), tempo esgotado
   (o envio leva o `AbortSignal`; resposta 0, nova tentativa) e a conexão derrubada.
4. **(B1)** o `topic` do Web Push é fixo por aviso (resumo do id): o mesmo aviso enviado duas vezes troca o primeiro no
   servidor de push; o aviso que já passou das tentativas (um worker caiu no meio) desiste sem mandar.
5. **(B2)** H143 acima (a trava por conta saiu).
6. **(B3)** H144 acima.
7. **(B4)** H146 acima (`clube_ofertas_inscricao_confere`).
8. **(B5)** o worker não pega aviso com o Clube desligado e cancela o que não saiu.
9. **(B6)** H145 acima (o gatilho da chave e `clube_campanha_enviar`).
10. **(B7)** a prévia devolve o resumo (SHA-256) do título, do texto e do público; o envio manda o número confirmado e o resumo,
    e o banco recusa se o conteúdo mudou (`conteudo_mudou`) ou se o número final de pessoas não é o confirmado
    (`publico_mudou`), sem gravar nada.
11. **(B8, só anotar)** O limite global da rota pública `POST /api/loja/ofertas/parar` (`pararOfertas` em
    `apps/loja/src/servidor/loja-online.ts`, `todos: 3000` por minuto) pode ser esgotado por muitos IPs ao mesmo tempo e
    bloquear os descadastros por alguns minutos. É o mesmo padrão das outras rotas públicas; a conta continua desligando as
    ofertas pela página da conta.
12. **(B9)** o jurídico corrigido: `clube_aviso_envio` fica sempre (nada é apagado, RC-17), mesmo depois de a conta ser
    apagada, só com a campanha, o número da conta, a situação, as horas e o código do descadastro (sem prazo); nunca o
    texto da pessoa nem o endereço do aparelho.

### 2ª rodada da revisão do PR 412 (APROVADO COM RESSALVAS, 24/12/2026), corrigida na mesma branch
1. **(Baixo)** O código do descadastro não vence mais (antes, 60 dias): o toque num aviso antigo dizia "Pronto" sem desligar
   nada. O código tem 256 bits sorteados e só desliga ofertas. Teste: aviso de 90 dias desliga de verdade.
2. **H148** acima, com teste (o aviso de ontem, a 1 minuto da meia-noite, é cancelado; o de hoje sai).
3. **(B8)** anotado no item 11 acima.
4. **(B7 do PR 411)** anotado na seção da revisão do PR 411 (item 9).

### Evidência da parte 6b (24/12/2026, migração 0108)
- `packages/dominio/testes/clube-campanhas.teste.ts` (19 testes, 10 das revisões do PR 412; PostgreSQL real; a conta e o aparelho pela loja `erp_loja`, a
  gestão pelo `erp_app`, o envio pelo `erp_worker`, um servidor de push falso que confere o VAPID e decifra): a chave nasce
  desligada e, desligada, o envio é recusado (também chamando a função direto) e nada é gravado; gerente, administrador e
  caixa recusados com a recusa na auditoria; dono, programador e sócio gerente ligam; repetir não grava; a chave só de
  inserção; o aviso antes de vencer recusado pela gestão e pelo banco; só o membro com ofertas e aparelho recebe (sem ofertas,
  conta comum e sem aparelho ficam de fora); a agendada não sai sozinha; a confirmação por outro número recusa; o conteúdo
  só com o título, o texto, a etiqueta e o código (nada do nome); uma vez; a enviada não muda; a gestão não grava disparo
  nem aviso nem vira "enviada" sem o disparo, e não lê o endereço nem o código; a auditoria só com números; o público
  (aniversariantes do mês, sem pedir há 30 dias) e o limite por pessoa; dois sócios ao mesmo tempo, 3 voltas (um passa,
  nenhum aviso em dobro, nenhum 40P01); desligar a chave no meio cancela; o limite da semana; a casa fechada; o descadastro
  (código errado responde igual, a conta e os aparelhos param, o evento uma vez, a próxima campanha não vai, a loja não lê o
  código); desligar as ofertas, sair do Clube e sair da conta param; parar só este; 5 aparelhos no máximo; a limpeza; o aviso
  antes de vencer forçado só no teste (um por lote, o texto, sem repetir).
- `packages/banco/testes/migracao-0108.teste.ts` (ida, papéis, a trava do vencimento, volta recusada, volta com o aceite letra
  por letra, ida); `migracao-0100.teste.ts` e `migracao-0102.teste.ts` ajustados (as migrações depois delas).
- `apps/loja/testes/ofertas-api.teste.ts` (Origin, conta, membro, o formato, a chave pública, o descadastro com a mesma
  resposta e o limite), `apps/loja/testes/service-worker.teste.ts` (a oferta, o botão, o toque, o código fora do formato, e só
  um pedido no trecho das ofertas), `matriz.teste.ts`, `matriz-api.teste.ts` (as 3 rotas), `loja-papel.teste.ts`,
  `clube-membro.teste.ts` (o aceite das ofertas preso ao resumo), ensaio da homologação.

## Revisão do PR 365 (rodada 1, APROVADO COM AJUSTES), corrigido na mesma branch
1. Endereço contado em letras no servidor e em bytes no banco: um endereço válido com letras de 3 bytes dava erro 500 e o
   PostgreSQL gravava a linha inteira (endereço, nascimento) no registro dele. Agora o servidor confere em bytes (teto de
   1000, mensagem "Endereço longo demais...") ao entrar e ao corrigir, e o banco aceita até 2000 (acima do máximo possível).
2. **Trava de publicação: não publicar a migração 0090 / parte 1 do Clube sem a parte 2 (só sócios e programador mudam o
   Clube).** Até lá cinco cargos têm `clube.gerenciar`. Anotado no cérebro e na skill `publicar`.
3. A chave de mentira do Clube só vale nos testes automáticos e no desenvolvimento (`ambientePermiteChaveDeMentiraDoClube`);
   na homologação, no treino e na produção, sem a chave (ou com chave que não tem 32 bytes), o Clube fica indisponível.
4. H27 (acima): o convênio pago pela empresa vence o Clube.
5. A gestão (`erp_app`) não lê nem grava `clube_membro_dados` nem `clube_membro_alergia` (só o número da conta, para a
   exclusão apagar); o número de membros vem da marca do membro sem fim.
6. A volta da 0090 também é recusada quando há versão das regras salva depois da migração.
7. Categoria desativada sai do desconto mesmo guardada na versão, no cálculo e no gatilho; o gatilho agora soma os itens do
   próprio pedido que participam (categoria ativa e da versão), em vez do subtotal inteiro. O risco da seção
   "Consequências" fica só no horário.

### Rodada 2 do revisor (APROVADO COM AJUSTES), corrigida na mesma branch
1. A gestão (`erp_app`) ficou sem NENHUM acesso a `clube_membro_dados` e `clube_membro_alergia` (o `SELECT (conta_id)`
   cruzado com `cliente_dados` dava a lista de nome, e-mail e telefone de quem tem alergia; o DELETE apagava sem registrar a
   saída). A exclusão a pedido apaga pela função estreita `loja_conta_apagar_clube`, que só age com a conta já apagada (como
   `loja_conta_apagar_vinculos`) e grava o fim "conta_apagada".
2. H27 com os três descontos (acima), com o aviso ao membro.
3. Teste do "Pagar" de verdade com a categoria desativada no meio: o banco recusa, a pessoa lê "O total mudou", nada é
   gravado nem cobrado.
4. **O horário do desconto no gatilho do banco fica para a parte 2** (o gatilho ainda não confere o dia e a janela do
   desconto; o domínio confere).
5. Sem a chave do Clube fora dos testes e do desenvolvimento, o servidor grava um registro de erro (sem o valor).
6. O teste do papel do aplicativo não dá mais o papel ao usuário dos testes (ele é superusuário e entra no papel direto).

## Alternativas descartadas
- **CPF com a chave geral do cofre:** a loja pública não recebe a chave geral (0059). Uma chave só do Clube limita o
  estrago se a loja for invadida.
- **Guardar o CPF só como resumo, sem cifrar:** não daria para mostrar mascarado nem usar no "CPF na nota".
- **Regra do Clube numa linha só (como era):** o pedido não teria como dizer qual regra usou.
- **Desconto do Clube em `pedido_desconto`:** a loja só grava ali o convênio (0062, item 3); o do Clube vai no próprio
  `loja_pedido`, como o de funcionário.
- **Pontos na parte 1:** juntaria duas regras críticas (desconto e pontos) no mesmo PR (CLAUDE.md).
- **Texto livre para a alergia:** dado de saúde a mais, sem uso para o cardápio.
- **ViaCEP:** não abriu daqui; a BrasilAPI respondeu.

## Consequências
- Novo segredo `ERP_CHAVE_CLUBE` no cofre, na loja (homologação: gerado no servidor como os outros).
- `ERP_CEP_PROVEDOR` na loja; sem ele, a busca do CEP fica indisponível e a pessoa digita.
- O "Pagar" pega mais uma trava (compartilhada) e, com o desconto do Clube, o gatilho a mais.
- O gatilho confere o percentual sobre os itens do pedido que participam (categoria ativa e da versão), o teto e, desde a
  parte 2, o horário do desconto.

## Pendências
- Envio real do e-mail do código (0053).
- Revisão jurídica dos textos (H12, e as regras dos pontos: dossiê `docs/juridico/clube-pontos/`). Perguntas ao contador
  H14 e H19 respondidas em 25/12/2026 (H19).
- Ferramenta do encarregado de dados na gestão (CPF tomado por outra pessoa, exclusão por outro canal).
- Partes 5 e 6.
- Jurídico da parte 7 (`docs/juridico/clube-socios/`, P1 a P6): a consulta dos sócios, quem saiu (H35), os carrinhos por 6
  meses, o reaceite no lançamento. **P4 e H35 respondidas ANTES do lançamento** (revisão do PR 401, item 5).
- Jurídico da parte 4 (`docs/juridico/clube-premios/`, P1 a P9): o resumo dos dados depois da saída (P1, H44), o aceite
  2026-12-23 e os membros atuais (P8) e o que o gerente vê e o cliente lê (P9).

## Critério de aceite e evidência (parte 1)
- `packages/dominio/testes/clube-membro.teste.ts` (PostgreSQL real, papel `erp_loja`): entrar (CPF inválido, menor de
  18, sem aceite, Clube desligado, CPF em outra conta, campo a mais), um membro ativo por conta, alergias só com aceite,
  tirar e sair apagando, exclusão da conta sem nenhum CPF, nascimento, CEP ou rua no banco inteiro, textos presos às
  versões; desconto na revisão e no "Pagar" com a versão gravada, vale o maior (funcionário vence), categorias, horário e
  teto, Clube desligado, quem saiu sem desconto; o banco recusando o desconto forjado (não membro, versão velha, acima do
  percentual, acima do teto, Clube desligado); a corrida da troca de regra com o "Pagar" nos dois sentidos; os papéis.
- `packages/dominio/testes/cep.teste.ts`: a BrasilAPI com respostas falsas (200, 404, 500, lixo, demora) e o simulador.
- `packages/banco/testes/migracao-0090.teste.ts`: ida, volta e ida num banco próprio.
- `apps/loja/testes/clube-api.teste.ts`: Origin, limites, CEP só logado, nenhum dado interno na resposta.
- Tela `apps/gestao/testes-tela/loja-clube.spec.ts` (celular claro e computador escuro) e `clube.spec.ts` (versão).
- Mutações: cada regra desfeita deixa ao menos um teste vermelho (lista no relatório da sessão).

## Evidência da parte 1 (19/12/2026)
- Testes novos, contra PostgreSQL real: `clube-membro.teste.ts` (28), `cep.teste.ts` (7), `migracao-0090.teste.ts` (1),
  `apps/loja/testes/clube-api.teste.ts` (5); telas `loja-clube.spec.ts` (celular claro, computador escuro e Clube
  desligado) e `clube.spec.ts` (a faixa da versão sobe a cada salvar). Ajustados: `loja-papel`, `clube`, `cliente-conta`.
- BrasilAPI conferida de verdade com o buscador desta parte: `36010010` devolveu Avenida Barão do Rio Branco, Centro,
  Juiz de Fora/MG; `36010999` devolveu "não existe".
- 28 mutações, cada uma deixou ao menos um teste vermelho: no banco, o gatilho do pedido sem o teto do percentual, sem
  conferir o membro, aceitando versão velha e aceitando o Clube desligado; o nascimento sem os 18 anos; as alergias sem o
  aceite; sem o CPF único; dois membros ativos por conta; CPF e nascimento mudando; no domínio, `descontoDaConta` sem o
  Clube, o "Pagar" sem a versão, o "Pagar" sem a trava das regras, a gestão salvando sem versão nova e sem a trava, o
  desconto sobre a entrega, o Clube vencendo o empate, a exclusão sem apagar o Clube, sair sem apagar as alergias, entrar
  com o Clube desligado, sem os tetos de tentativas, o CPF inteiro na resposta, o CEP sem conta, o cadastro sem formato
  estrito, o texto do aceite mudado sem a versão, a loja podendo apagar a marca do membro, o CEP simulado na produção, a
  BrasilAPI aceitando outro CEP; e na tela, "Entrar no Clube" liberado sem o aceite das alergias.

## A cortesia de aniversário só com pelo menos 1 pedido pago (decisão do responsável, 25/12/2026; migração 0137)

**Problema (Portão 3, revisão A, M4).** Com um CPF inventado (válido no cálculo, que nunca bate com ninguém) e um e-mail,
qualquer pessoa entrava no Clube na semana do "aniversário" e pegava os pontos da cortesia na hora (H71), conta após conta.

**Decisão do responsável.** O presente de aniversário só vale para quem tem **pelo menos 1 pedido pago**.

**Como ficou.**
- **Hipótese H2 revista (revisão do PR 493, M4; reversível):** "pedido pago" = um pedido da conta encerrado como **fechado**
  (pago e entregue) **com pelo menos um pagamento recebido** (sempre maior que zero) **que não foi devolvido** (nem o estorno
  do caixa, nem a devolução do pagamento online). O pedido de R$ 0 (desconto de 100% ou troca de pontos) não tem pagamento e
  não conta. Contam o pedido online da conta e a comanda em que ela estava identificada (e não foi tirada). Pago mas ainda
  não entregue não conta; cancelado também não. A parte paga pela empresa do convênio (fatura) conta como pagamento.
- O banco confere onde o presente é gravado (`clube_presente_aniversario`): vale para o app, para a comanda e para qualquer
  caminho futuro. As funções que dizem se a cortesia está à disposição (`clube_cortesia_disponivel`, e por ela a da comanda)
  respondem "não", e o botão não aparece. Pedir sem o pedido pago responde "A cortesia de aniversário vale a partir do
  primeiro pedido pago." (na loja e na comanda).
- As outras regras continuam: na semana, uma vez por ano, o Clube e a cortesia ligados.

**Testes.** `loja-acompanhar.teste.ts`: sem pedido não aparece nem entra (pela loja e direto no banco); pago e ainda aberto,
também não; com o pedido fechado, aparece e entra uma vez; o pedido de outra conta não serve. `clube-comanda.teste.ts`
(revisão do PR 493, M2 e M4): não contam o cancelado, a comanda de onde a conta foi tirada, o de R$ 0 e o devolvido; a
comanda e a loja respondem "a partir do primeiro pedido pago"; o fechado e pago conta. Os testes antigos do
aniversário ganharam um pedido pago de teste (`pedidoPagoDeTeste`, em `apoio.ts`).

## As boas-vindas no Pago do caixa do pagar na entrega (decidido pelo responsável em 29/12/2026; migração 0201)
- **Decisão do responsável (29/12/2026):** o pedido para pagar na entrega pago no caixa (o caixa recebe do motoboy; decisão
  0073, seção 2j) também dá o presente de boas-vindas, como o pedido pago online, com a mesma regra (H54 e H59): uma vez por
  conta, no primeiro pedido desde a entrada no Clube, sem contar os cancelados; o cancelamento depois tira o presente por
  estorno e ele volta a valer no próximo pedido pago.
- **H209 (hipótese do coordenador, 29/12/2026). Sem retroativo:** quem já teve o primeiro pedido pago sem o presente (um pagar
  na entrega pago antes da 0201, ou qualquer pedido pago com o presente desligado, H54) não ganha as boas-vindas depois. A
  chave do pagar na entrega nasce desligada em produção; na homologação são só pedidos de teste.
- **H210 (hipótese do coordenador, 29/12/2026). "Primeiro pedido" é o primeiro enviado à cozinha** desde a entrada no Clube
  (sem os cancelados e o do totem em serviço), como já era no online. "Anterior" é pela hora do primeiro envio de cada pedido
  (na mesma hora, pelo número). No pagar na entrega, o pedido vai à cozinha no "Pagar" e o Pago vem depois: com um pagar na
  entrega em aberto, o pedido online pago feito depois não ganha, e o pagar na entrega ganha no Pago.
- **Caso de canto: decidido pelo responsável em 29/12/2026, "Ganha no próximo"** (substitui a anotação do coordenador "sem
  presente"): uma conta que ainda não tem presente de boas-vindas de pé ganha no próximo pedido pago se nenhum pedido anterior
  dela estiver em aberto (enviado à cozinha, sem pagar e sem cancelar), mesmo que outros pedidos tenham ido à cozinha antes.
  Exemplo: (1) um pagar na entrega fica em aberto; (2) um online pago não ganha (há um anterior em aberto); (3) o primeiro é
  cancelado; (4) o próximo pedido pago ganha. Continua: nunca mais de um presente de pé por conta; o cancelado não conta.
- **Como a H209 fica garantida (a escolha mais simples que é segura):** o pedido pago que não ganhou e não deve segurar os
  próximos ganha uma **marca de adiado** (`clube_boas_vindas_adiada`, só de inserção, com o motivo), gravada pelos gatilhos das
  boas-vindas com o presente ligado e o membro ativo. A vez de um pedido (`clube_boas_vindas_vez`) é: "não" se algum anterior
  foi pago sem a marca; "adiada" se há anterior em aberto; "ganha" se nenhum anterior está em aberto e todo anterior pago foi
  adiado. Como a marca só nasce com a 0201 e só com o presente ligado, todo pedido pago antes (ou com o presente desligado)
  continua sem a marca e segura o presente: ninguém ganha por pedido antigo. Uma data de corte não bastaria para o presente
  desligado e ligado de novo depois. A marca forjada é recusada pelo banco (só entra com o motivo de verdade), a gestão e o
  worker só leem, e a volta da 0201 é recusada com marca gravada (histórico, RC-17).
- **Os motivos da marca:**
  - `anterior_em_aberto`: havia um pedido anterior em aberto (o caso de canto, "Ganha no próximo").
  - `presente_de_pe` (**decisão do coordenador em 29/12/2026, pela recomendação, com a autorização do responsável**; revisão 2
    do PR 737, L2): o pedido foi pago enquanto o presente de outro pedido estava de pé. Se esse presente sair (o pedido dele
    cancelado, H59), o próximo pedido pago ganha: o pedido pago no meio tempo não segura. Exemplo: o pedido 1 ganha; o 2 é pago
    (adiado); o 1 é cancelado e o presente sai; o 3 é pago e ganha. Continua um presente de pé por conta, no máximo (a trava da
    conta e a conferência do extrato).
  - `convenio` (**decisão do coordenador em 29/12/2026**; revisão 2 do PR 737, L3): o pedido pago inteiro pela empresa do
    convênio (o "resto zero", 0175) não dá o presente (H54) e não segura: o próximo pedido pago ganha. A marca é gravada no
    evento "quitada" desse pedido (`pedido_conta_evento_boas_vindas_convenio`); nada muda no convênio nem na fatura.
    **Migração 0206 (revisão 3 do PR 737, L1):** a marca de convênio só nasce com a mesma regra do online: o Clube ligado e o
    presente em pontos com o valor. Com o Clube desligado, o pedido do convênio fica sem a marca e segura o presente como
    qualquer pedido pago (sem retroativo).
- **A janela entre a decisão e a marca** (revisão 2 do PR 737, L1): se o pedido anterior em aberto for cancelado (ou pago)
  noutra transação entre o cálculo da vez e a gravação da marca, a marca é recusada; a decisão (`clube_boas_vindas_decidir`)
  é feita de novo na mesma transação (até três vezes): ganha, se a vez virou "ganha", ou fica marcada. Assim o pedido nunca
  fica sem o presente e sem a marca por causa dessa janela.
- **Como:** o gatilho `pedido_conta_evento_boas_vindas_na_entrega` (no "quitada" do pedido para pagar na entrega, com o Pago
  do caixa de pé, `loja_na_entrega_pago_do_caixa`); autor: o caixa que marcou Pago (RC-17); um presente que não confere nunca
  derruba o Pago (como no online). As boas-vindas do online usam a mesma vez (e gravam a mesma marca). A conferência do extrato
  aceita as boas-vindas pelo Pago do caixa só com esse autor (o mesmo do ganho; revisão do PR 737, L1) e só na vez "ganha".
- **O texto para o cliente** (regras dos prêmios, versão 2026-12-29): "Presente de boas-vindas: {pontos} no seu primeiro pedido
  pelo app depois de entrar no Clube, quando ele for pago (online ou na entrega), válidos por {dias}..." (antes: "no seu
  primeiro pedido pago pelo app", que não valia para o pagar na entrega). O dossiê jurídico recebeu o texto novo
  (`docs/juridico/clube-premios/modelo.html`, a linha dos presentes; revisão 2 do PR 737, L4).
- **Testes** (`entregas-na-entrega.teste.ts`, PostgreSQL real): o primeiro pedido é o pagar na entrega (uma vez; toque
  repetido, outro caixa e um "quitada" a mais não dão outra; o online seguinte não ganha); o pagar na entrega em aberto e
  depois o online pago; o cancelado antes do Pago e o próximo pago ganha; o cancelamento depois tira o presente e ele volta no
  próximo pedido pago; dois caixas ao mesmo tempo; sem retroativo e a forjada recusada; o autor conferido pelo banco; o caso
  de canto ("ganha no próximo"); a marca só com o presente ligado, a marca forjada recusada (os três motivos); a corrida entre
  o Pago do caixa e a confirmação de um online da mesma conta (um presente só); a janela entre a decisão e a marca, com uma
  pausa forçada no banco (o anterior cancelado no meio: o pedido ganha); o pago com o presente de pé noutro (o próximo ganha
  depois do cancelamento; nunca dois de pé); o pedido pago inteiro pelo convênio (não segura). `migracao-0201.teste.ts`: ida,
  volta recusada com marca, volta letra por letra e ida. Sabotagens: a vez sem a marca (o caso de canto fica vermelho), toda
  anterior paga como adiada (sem retroativo e presente desligado vermelhos), a conferência sem o Pago do caixa e sem o autor,
  a decisão sem a nova tentativa (a janela), o pago com o presente de pé sem a marca e o convênio sem a marca (vermelhos).

## Os presentes do worker, uma conta por transação (revisão do PR 752, L2; migração 0210; decisão do coordenador, 30/12/2026)
- Antes, `clube_presentes_dar` dava o "sentimos sua falta" a até 500 contas numa transação só, e cada conta ficava travada
  até o fim da volta: um cancelamento de pedido de uma dessas contas (que trava primeiro o estoque, a ordem única de todos os
  caminhos: a cobrança, o pedido, o estoque, a fatura do convênio e, por último, a conta do Clube) esperava a volta inteira com
  o ingrediente preso.
- Agora o banco lista quem pode receber (`clube_presentes_candidatas`, sem travar nada; a mesma escolha e a mesma ordem) e o
  worker dá o presente UMA conta por vez (`clube_presente_sentimos_falta_dar`, cada uma na sua transação, travando só a
  conta e conferindo tudo de novo depois da trava). Um erro numa conta não para as outras (fica no registro, só com números).
  Com uma trava só por transação, a trava "uma volta por vez" (revisão do PR 385, item 9) deixou de ser necessária; a chave do
  presente impede o mesmo presente duas vezes. As duas funções são só do worker. A função antiga fica (a volta da migração).
- Medido (`clube-presentes-travas.teste.ts`, 8 contas, uma pausa forçada de 0,2 s em cada presente): o cancelamento esperava
  1,68 s com a rotina antiga e 0,25 s com a nova.
- Revisão do PR 762 (na própria 0210): a lista vem em partes e continua a partir da última conta tentada, até acabar (uma
  conta com erro permanente não fica na frente das outras para sempre); o registro do worker leva só a quantidade e os códigos
  dos erros (SQLSTATE); com falha e nenhum presente dado, a tarefa termina como falha; a conferência e o valor do presente são
  lidos depois da trava da conta.

