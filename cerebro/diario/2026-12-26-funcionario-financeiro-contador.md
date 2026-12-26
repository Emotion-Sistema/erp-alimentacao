# 2026-12-26: financeiro e contador no desconto, na conta e no cadastro de funcionário

- Assunto da sessão: resposta do responsável (25/12/2026) à revisão do PR 473, M1, sobre o financeiro e o contador.
- Branch / PR: `fix/funcionario-financeiro-contador` (PR aberto, não juntado: permissão e dinheiro vão ao `revisor`).

## O que foi pedido
Palavras do responsável: "Contador não pode ser funcionário pois é uma empresa terceirizada contratada. Ok quanto a 6
números do celular além da senha. Contador não tem desconto de nada."

## O que foi feito
- **Financeiro:** desconto e conta de funcionário no caixa com a senha e os 6 números do celular. A conta antes recusava
  todo cargo com segundo fator; agora confere o código do financeiro (`conferirCodigoDoAutenticador`, o mesmo do desconto).
- **Contador:** o caixa recusa o desconto e a conta logo no começo, mesmo com outro cargo junto (dado antigo) e mesmo com o
  código certo, com a frase "X é o contador externo (empresa terceirizada, não é funcionário): não tem desconto nem conta
  de funcionário." e a recusa na auditoria. No cadastro, o `darCargo` recusa juntar o cargo de contador com outro cargo
  (para os dois lados), com a recusa na auditoria. O cadastro só com o cargo de contador continua (é o acesso dele).
- **Sócios, administrador e programador:** como antes (desconto com o código; conta, não; mesmo se tiverem também o de
  financeiro).
- Tela do caixa: campo "Código do celular (só financeiro)" na conta de funcionário; no desconto, a lista de quem digita o
  código sem o contador. As frases saem das listas de `permissoes.ts`; a mensagem antiga "Sócios e administrador: digite
  também..." usa agora `QUEM_TEM_SEGUNDO_FATOR`.
- Decisão 0041, item 9, atualizada. Testes novos em `packages/dominio/testes/funcionario-financeiro-contador.teste.ts`.

## O que foi decidido (e por quê)
- "Não pode ser cadastrado como funcionário" virou: o cargo de contador não fica junto com outro cargo. O contador precisa
  do usuário para ver as notas, então o cadastro só com o cargo de contador fica.
- Testes antigos que davam o cargo de contador a quem já tinha outro cargo passaram a gravar esse dado antigo direto no
  banco (`cargoDeDadoAntigo`, em `testes/apoio.ts`), para continuar provando a regra estrita do desconto (migração 0084).
  As duas corridas "dar o cargo de contador no meio do Pagar / do caixa" ficaram só com o "desligar": dar o cargo de
  contador a um funcionário não acontece mais.

## O que ficou pendente
- Matrícula: todo usuário ganha uma do banco (inclusive o contador) e ela serve para entrar. Tirar a do contador exigiria
  migração; ficou como pergunta, se o responsável quiser.
- O banco não impede o contador com outro cargo (a regra está no servidor). Uma trava no banco seria uma migração.

## O que deu errado ou surpreendeu
- O administrador não cadastra sócio gerente: o teste novo cadastra pelo sócio investidor.

## 👉 Ficou para o responsável
- Nada novo (a matrícula do contador só se ele quiser mudar).

## Skills usadas / skill que valeria criar
- `checklist-pr`; `matriz-de-permissoes` consultada: sem rota nova, sem ação nova, `QUEM_ATRIBUI` igual (a regra nova é sobre juntar cargos).
