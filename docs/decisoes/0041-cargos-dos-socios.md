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
   investidor.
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
6. **Senha sozinha não vale para quem tem segundo fator.** Liberar venda sem saldo ou autorizar no
   caixa digitando login e senha no aparelho de outra pessoa é recusado (e registrado) para quem tem
   cargo com segundo fator. O sócio gerente aprova as autorizações do caixa pelo próprio celular, em
   Atendimento → Autorizações (sessão com segundo fator). É a mesma regra que já valia para o
   desconto e a conta de funcionário. **A confirmar com o responsável** (ver Consequências).
7. **Continuam valendo:** ações exclusivas (só o caixa marca Pago etc.), separação de funções
   (ninguém confere o próprio fechamento; quem pede não aprova), tudo registrado com autor e hora.
8. **Fica para depois** (novo layout da gestão, personalizar o menu): "cada sócio pode esconder do
   menu o que não usa". Nada foi feito agora.

## Alternativas descartadas
- Criar códigos novos (`socio_investidor`, `socio_gerente`): mudaria dados, auditoria e avisos já
  gravados sem ganho real; o nome na tela resolve.
- Deixar o sócio gerente liberar venda sem saldo só com a senha: a senha sozinha passaria a valer
  mais que o login dele, que exige o segundo fator.

## Consequências
- O sócio gerente passa a ver o financeiro e a configuração; quem tiver hoje o cargo
  `gerente_geral` ganha esse acesso e precisa configurar o segundo fator na próxima entrada.
- Se a loja tiver um gerente contratado, ele recebe o cargo `gerente`.
- **Ponto para o responsável decidir:** a venda sem saldo hoje só é liberada com login e senha no
  aparelho de quem lança (não há aprovação pelo celular para ela). Com o item 6, o sócio gerente não
  libera venda sem saldo; liberam o supervisor e o gerente. Se ele quiser liberar, o caminho seguro
  é uma aprovação pelo celular (como a do caixa), numa etapa futura.
- Os testes de tela que entravam como `gerente.geral` para fazer o trabalho do gerente da loja
  passaram a entrar como `gerente` (as mesmas permissões que eles testavam).

## Critério de aceite e evidência
- `packages/dominio/testes/matriz.teste.ts`: tabela ESPERADO com sócio gerente = sócio investidor,
  gerente = antigo gerente geral, quem dá cada cargo e segundo fator.
- Testes contra PostgreSQL real: sócio gerente fica com segundo fator pendente até confirmar; o
  gerente não; sócio gerente não libera venda sem saldo nem autoriza no caixa só com a senha
  (recusa registrada); o gerente libera; avisos chegam aos dois.
- `apps/gestao/testes/matriz-api.teste.ts`: cada cargo (inclusive `gerente`) x cada rota.
- Testes de tela `cargos.spec.ts` e `cascas.spec.ts`: nome do cargo na tela, aplicativos e recusas.
- Migração 0054 aplicada, revertida e aplicada de novo; a reversão recusa se o cargo já foi usado.
