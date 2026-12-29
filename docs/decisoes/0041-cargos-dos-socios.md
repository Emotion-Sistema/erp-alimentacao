# 0041: cargos dos sócios (investidor e gerente) e o cargo novo "Gerente"

- Data: 06/12/2026
- Status: aceita (pedido do responsável em 06/12/2026, "ok cargos")
- Assunto da sessão: cargos e acessos (RC-12)
- Muda: RC-12 e decisões 0008 (gerente geral sem financeiro) e 0011 (matriz, quem dá cada cargo, segundo fator)

## Contexto
A empresa tem dois sócios: um investidor e um que gerencia a loja no dia a dia. Até aqui o
sistema tinha o cargo "Dono" (tudo) e o "Gerente geral" (tudo, menos financeiro e configuração).
O sócio que gerencia precisa ver e fazer tudo, como o outro sócio. A loja também pode ter um
gerente contratado, que não é sócio e não deve ver o financeiro.

## Decisão
1. **Nomes na tela.** O cargo de código `dono` passa a se chamar **Sócio investidor**; o de código
   `gerente_geral`, **Sócio gerente**. Os códigos internos não mudam (dados, auditoria, avisos e
   testes antigos continuam valendo).
2. **Sócio gerente = sócio investidor.** `gerente_geral` tem exatamente as mesmas ações do `dono`,
   inclusive o financeiro (`financeiro.ver`, `financeiro.gerenciar`, `faturamento.ver`, `contabil.ver`)
   e `configuracao.gerenciar`. Dá os mesmos cargos que o administrador: todos, menos o de sócio
   investidor. Por isso pode também desligar o administrador e zerar o segundo fator dele (como um
   administrador faz com outro); ninguém mexe em si mesmo.
   *Alterado em 18/12/2026 (H11 da decisão 0069 e a resposta seguinte do responsável; tabela na decisão 0011,
   seção 2):* "O sócio investidor e eu, programador, podemos dar o cargo de sócio que quisermos. Os outros sócios não
   podem dar cargo de sócio, só cargos que não são de sócio." Os dois cargos de sócio (sócio investidor e sócio gerente)
   só o sócio investidor e o programador dão, tiram, readmitem ou desligam. O sócio gerente e o administrador dão os
   cargos que não são de sócio; nenhum dos dois mexe em quem é sócio gerente (nem zera o segundo fator, nem define o
   código da cozinha, nem vê ou muda o CPF dele). O sócio gerente continua zerando o segundo fator e desligando o administrador. O programador
   entra com um cargo próprio, **Programador** (`programador`, 18/12/2026, decisão 0011): não é sócio, mas "pode fazer tudo
   no sistema", inclusive dar os cargos de sócio e ver o dinheiro da empresa (menos as ações de quem faz o trabalho, como
   marcar Pago, que nem os sócios têm pelo cargo).
3. **Segundo fator obrigatório** também para o sócio gerente (como sócio investidor e administrador).
4. **Cargo novo `gerente` ("Gerente")**, para o gerente que não é sócio: exatamente as ações que o
   gerente geral tinha antes desta decisão (tudo menos financeiro e configuração; tem
   `caixa.fechamentos_ver` e `caixa.conferir`, que não são financeiras). Dá supervisor, atendente,
   caixa, cozinheira, auxiliar de cozinha e motoboy. Sem segundo fator obrigatório. Migração 0054.
5. **Onde a gerência recebe avisos ou libera algo**, o `gerente` entra junto do `gerente_geral`:
   liberação de venda sem saldo e autorizações do caixa (`CARGOS_QUE_LIBERAM`), alertas do caixa,
   avisos de estoque, validade, compras, produção, estimativa, código bloqueado e pedido de
   orçamento pelo site. Aviso urgente não visto sobe: cozinha e salão → sócio gerente e gerente;
   gerente → sócio gerente; sócio gerente → sócio investidor. O alerta de mudança da tolerância do
   caixa vai aos dois sócios e ao administrador.
6. **A senha nunca substitui o segundo fator.** Para quem tem cargo com segundo fator (sócios e
   administrador), login e senha digitados no **aparelho de outra pessoa** não autorizam nada: a
   tentativa é recusada e registrada (venda sem saldo, autorização do caixa, desconto e conta de
   funcionário). Valem dois caminhos:
   - **Na própria sessão:** quando ele mesmo é o usuário logado e a sessão já tem o segundo fator
     confirmado (a sessão guarda isso), a própria senha libera. É o caso da venda sem saldo que ele
     mesmo lança. A liberação grava o cargo vigente do sócio que dá o direito de liberar (`gerente_geral`),
     mesmo que ele esteja usando outro cargo naquele momento.
   - **Pelo celular:** as autorizações do caixa (sangria, suprimento, estorno, desconto, estorno de
     quitação da conta do funcionário) ele aprova em Atendimento → Autorizações: operação exata,
     10 minutos, uso único, gasta na transação da operação. No caixa, a própria sessão não serve,
     porque o operador nunca autoriza a si mesmo (separação de funções); e no desconto e na conta de
     funcionário quem se identifica é quem compra, que nunca aplica na própria compra.
7. **Continuam valendo:** ações exclusivas (só o caixa marca Pago etc.; desde 19/12/2026 o Programador também, decisão 0011), separação de funções
   (ninguém confere o próprio fechamento; quem pede não aprova), tudo registrado com autor e hora.
8. **Fica para depois** (novo layout da gestão, personalizar o menu): "cada sócio pode esconder do
   menu o que não usa". Nada foi feito agora.
9. **Segundo fator obrigatório também para o financeiro e o contador** (25/12/2026). Pergunta da revisão de segurança do
   Portão 3 (parte B, achado M4): a gestão está na internet, e o financeiro (que vê o dinheiro da empresa) e o contador
   (que vê as notas) entravam só com a senha; uma senha vazada abria essas contas. Resposta do responsável: **"Sim"**.
   Funciona igual aos cargos que já exigiam: na primeira entrada depois da mudança, a pessoa configura o aplicativo
   autenticador (sem isso o sistema não deixa fazer nada); daí em diante, cada entrada pede o código. Vale mesmo agindo com
   outro cargo, e no aparelho de outra pessoa a senha deles sozinha não autoriza nada (item 6). Lista em
   `CARGOS_COM_SEGUNDO_FATOR` (`packages/dominio/src/permissoes.ts`). Sem migração.
   **Desconto, conta e cadastro de funcionário** (resposta do responsável de 25/12/2026 à revisão do PR 473, M1:
   "Contador não pode ser funcionário pois é uma empresa terceirizada contratada. Ok quanto a 6 números do celular além
   da senha. Contador não tem desconto de nada."). Tudo conferido no servidor:
   - **Financeiro** (é funcionário): desconto de funcionário E conta de funcionário (comprar e pagar depois) no caixa,
     com a senha e os 6 números do celular. Sem o código ou com o código errado, recusa e nada é gravado; o mesmo código
     não vale duas vezes. Lista em `CARGOS_DA_CONTA_COM_CODIGO`.
   - **Contador** (empresa terceirizada): sem desconto e sem conta de funcionário, mesmo com outro cargo junto (dado
     antigo) e mesmo com a senha e o código certos; a recusa vem antes de conferir o código e fica na auditoria
     (`motivo: contador_externo`). No cadastro, o cargo de contador não fica junto com outro cargo: o contador não ganha
     outro cargo, e quem já tem outro cargo não ganha o de contador (recusa na auditoria). O contador se cadastra só com
     o cargo de contador, que é o acesso dele ao sistema. A chave do desconto dele já não ligava (migração 0084).
     Desde 29/12/2026 o banco também recusa (migração 0176, gatilho `usuario_perfil_contador_sozinho`): nem um cargo
     gravado por fora do servidor junta o de contador com outro, em qualquer unidade; o dado antigo continua como está.
   - **Sócios, administrador e programador:** como antes (desconto com a senha e o código; conta de funcionário, não,
     mesmo se tiverem também o cargo de financeiro).
   - As frases da tela e do servidor saem das listas (`QUEM_TEM_SEGUNDO_FATOR`, `QUEM_DIGITA_O_CODIGO_NO_DESCONTO`,
     `QUEM_DIGITA_O_CODIGO_NA_CONTA`, `QUEM_NAO_USA_A_CONTA`), nunca escritas à mão.
   - Conferidos e sem mudança: a matrícula (é o número da pessoa no sistema, dado pelo banco a todo usuário, inclusive
     ao contador, e serve para entrar; tirar do contador exigiria migração: fica como pergunta, se o responsável quiser);
     o convênio (é de pessoas de empresas clientes, sem ligação com o cadastro de funcionários); não existe "ficha de
     funcionário" além do cadastro. Sem migração. Testes: `packages/dominio/testes/funcionario-financeiro-contador.teste.ts`.
   - Ajustes da revisão do PR 504: a frase de "falta o código" cita só quem digita o código ali (na conta, o
     financeiro; no desconto, os cargos com segundo fator menos o contador); a recusa da conta é testada para sócio
     investidor, sócio gerente, administrador e programador; o comando das pessoas de teste também não junta o cargo de
     contador com outro cargo (pula a pessoa, com o motivo); a regra está num lugar só (`juntaCargoComContador`).
   - **Pendência (revisão do PR 504, B2):** o código do celular é conferido ANTES da transação do pagamento, então um
     pagamento recusado depois (valor maior do que falta, conta já paga) gasta o código e a pessoa espera o próximo (30 s).
     Não foi mudado porque não há jeito sem risco agora: dentro da transação, um código errado desfaria junto a contagem
     de erros (o bloqueio depois de 5 erros deixaria de valer); por outra conexão dentro da transação, foge da regra do
     projeto ("nada por `db` dentro da transação"); e uma conferência prévia repetiria as regras do pagamento, que o Pix
     também usa. O desconto de funcionário já era assim. O efeito é só esperar o próximo código.

## Adendo (08/12/2026, decisão 0044): a conta do funcionário é do financeiro
Decidido pelo responsável: "A conta do funcionário é dado do financeiro. O gerente (não sócio) não vê nada de
financeiro de funcionários" e "quem define o limite do aviso são os sócios".
- `funcionarios.consumo` (consumo, saldo e extrato da conta dos funcionários) entrou em `ACOES_FINANCEIRAS`: o
  `gerente` deixou de ter; sócios, administrador e financeiro continuam. O gerente vê só a própria conta (Minha conta).
  O desconto de funcionário no caixa (o próprio funcionário se identifica) não depende dessa ação.
- Ação nova `funcionarios.aviso_conta` (definir o valor do aviso da conta), exclusiva dos dois sócios (`dono` e
  `gerente_geral`): nem o administrador. Fica entre as ações exclusivas porque o administrador dava o cargo de sócio
  gerente e a regra "quem dá um cargo tem todo o poder dele" não vale para ações exclusivas (desde 18/12/2026 ele não dá
  mais; continua exclusiva para não ir ao administrador pelo conjunto de todas as ações). Desde 18/12/2026 o programador
  também a tem ("Programador pode fazer tudo no sistema"; decisão 0011).
- O aviso da conta acima do valor vai aos sócios, ao administrador e ao financeiro (o `gerente` saiu).

## Alternativas descartadas
- Criar códigos novos (`socio_investidor`, `socio_gerente`): mudaria dados, auditoria e avisos já
  gravados sem ganho real; o nome na tela resolve.
- Deixar quem tem segundo fator liberar só com a senha no aparelho de outra pessoa: a senha sozinha
  passaria a valer mais que o login dele, que exige o segundo fator.

## Consequências
- O sócio gerente passa a ver o financeiro e a configuração; quem tiver hoje o cargo
  `gerente_geral` ganha esse acesso e precisa configurar o segundo fator na próxima entrada.
- Se a loja tiver um gerente contratado, ele recebe o cargo `gerente`.
- A venda sem saldo lançada por outra pessoa não tem aprovação pelo celular: ali liberam o
  supervisor e o gerente (ou o sócio gerente, lançando ele mesmo na própria sessão).
- **Aviso de implantação:** depois de publicar, cada pessoa com o cargo de sócio gerente troca a senha
  e configura o segundo fator logo na primeira entrada (ela passa a ver o financeiro e a configuração,
  e sem o segundo fator o sistema não deixa fazer nada).
- Os testes de tela que entravam como `gerente.geral` para fazer o trabalho do gerente da loja
  passaram a entrar como `gerente` (as mesmas permissões que eles testavam).
- **Aviso de implantação do item 9:** depois de publicar, quem tem o cargo de financeiro ou de contador configura o
  segundo fator na próxima entrada (precisa do celular com o aplicativo autenticador na mão). Quem perder o celular pede
  a um sócio, ao administrador ou ao programador para zerar o segundo fator (em Funcionários, "Reiniciar segundo fator").
  As mensagens da tela que citam quem usa o código do celular saem da lista `CARGOS_COM_SEGUNDO_FATOR`.
- **Conta e desconto de funcionário (revisão do PR 473, M1), resposta do responsável de 25/12/2026:** "Contador não pode
  ser funcionário pois é uma empresa terceirizada contratada. Ok quanto a 6 números do celular além da senha. Contador não
  tem desconto de nada." Ou seja: o financeiro (funcionário) usa o desconto e a conta de funcionário com a senha e os 6
  números do celular; o contador não tem desconto, conta nem cadastro de funcionário. Construído no PR da branch
  `fix/funcionario-financeiro-contador` (detalhes no item 9).

## Critério de aceite e evidência
- `packages/dominio/testes/matriz.teste.ts`: tabela ESPERADO com sócio gerente = sócio investidor,
  gerente = antigo gerente geral, quem dá cada cargo e segundo fator.
- Testes contra PostgreSQL real: sócio gerente fica com segundo fator pendente até confirmar; o
  gerente não; no aparelho de outra pessoa, o sócio gerente não libera venda sem saldo nem autoriza
  no caixa só com a senha (recusa registrada); na própria sessão, libera a própria venda sem saldo;
  aprova pelo celular sangria e estorno de quitação (uso único); o gerente libera; avisos chegam aos dois.
- `apps/gestao/testes/matriz-api.teste.ts`: cada cargo (inclusive `gerente`) x cada rota.
- Testes de tela `cargos.spec.ts` e `cascas.spec.ts`: nome do cargo na tela, aplicativos e recusas.
- Migração 0054 aplicada, revertida e aplicada de novo; a reversão recusa se o cargo já foi usado.
