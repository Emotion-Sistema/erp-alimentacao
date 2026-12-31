# 31/12/2026: o "Apagar minha conta" só diz "apagada" com a conta apagada no banco

- Assunto da sessão: defeito antigo da LGPD, achado pelo revisor (na main, 12 corridas naturais entre "Sair" e "Apagar": 2
  disseram que apagaram e não apagaram; 9 deram erro cru do banco; 1 certa).
- Branch / PR: `fix/lgpd-apagar-conta-confere`.

## O que foi feito (só em `apagarContaDoCliente`, `packages/dominio/src/cliente-conta.ts`)
- Sem o e-mail de volta (a sessão terminou no meio, ou outra aba já apagou), a função não responde mais "apagada" direto.
- A sessão terminada no meio de qualquer passo vira "Entre na sua conta de novo para apagar (o código chega no e-mail).".
  Nunca o erro cru do banco.
- "Apagada" só depois de conferir no banco, já fora da transação: o fim gravado e nenhum dado pessoal. A loja não lê essas
  tabelas (Portão 3, M1). Quem confere é a função do banco `loja_conta_apagar_vinculos` (migração 0079): ela recusa (23514)
  se a conta não tem o fim ou ainda tem dados, e com a conta já apagada não muda nada. Sem migração nova.

## Testes (`packages/dominio/testes/lgpd-apagar-conta-confere.teste.ts`, PostgreSQL real e o papel real da loja)
- **Corrida forçada logo antes de `loja_conta_apagar_dados`:** pede para entrar de novo e os dados ficam. Entrando de novo,
  apaga.
- **Corrida forçada no meio (depois de apagar os dados):** tudo volta, sem erro cru.
- **Outra aba já apagou:** a segunda resposta também é "apagada", conferida no banco.
- **12 corridas naturais "Sair" x "Apagar":** nenhuma diz "apagada" sem ter apagado, e nenhuma mostra erro cru.
  - Medido em 3 rodadas (36 corridas): 34 pediram para entrar de novo, com os dados intactos; 2 apagaram de verdade.
- **Sabotagens**, desfeitas por cópia:
  - sem a conferência no banco: a corrida forçada e as naturais ficaram vermelhas ("apagada" com os dados lá);
  - sem a tradução do erro: a corrida do meio e as naturais ficaram vermelhas (o erro cru).

## Os outros caminhos da LGPD (só olhados, não mexidos: o S8g mexe no mesmo arquivo)
- **A cópia dos dados** (`cliente-copia.ts`): confere a conta (`if (!c)`) e traduz a sessão terminada. Não tem o padrão.
- **A correção** (`mudarDadosDoCliente`): o "sem sessão" do banco já pede para entrar de novo. Duas sobras:
  - a transação não traduz o erro do banco: o `evento` com a sessão terminada no meio daria o erro cru, e a mudança volta;
  - depois de gravar, `verContaDoCliente(...)!` pode devolver nulo, se a sessão terminou logo depois. A resposta seria vazia,
    mas a mudança ficou.
  - Nenhuma das duas diz que fez o que não fez; ficam para um PR depois do S8g.

## Parte 2: a correção, o carrinho e os leves do PR 803 (`fix/lgpd-mudar-dados-corrida`, migração 0240)
- **Correção dos dados** (`mudarDadosDoCliente`): traduz a sessão terminada (nunca o erro cru) e monta a resposta, a conta
  como ficou, DENTRO da transação. Se a sessão terminar no meio, nada fica gravado e a pessoa entra de novo; nunca "mudou" com
  a resposta vazia.
- **Carrinho** (`guardarNaContaDoCliente`): o S8g já traduzia a sessão terminada. Faltava conferir o carrinho guardado: o
  `loja_conta_guardar_carrinho` nulo (sem sessão) agora pede para entrar de novo, em vez de "ok".
- **L1:** o "Apagar" confere no banco só quando a função volta sem o e-mail. Se a transação terminou bem, responde "apagada"
  direto: as funções do Clube, dos vínculos e dos pedidos só agem com o fim gravado e sem dados.
- **L2:** o comentário de `contaApagadaNoBanco` está certo agora.
- **L3:** atraso variável (0 a 15 ms) no "Sair" das corridas naturais.
- **Migração 0240:** `loja_conta_esta_apagada(conta)`, só de leitura, no lugar de `loja_conta_apagar_vinculos` como
  conferência. Ela olha o fim, `cliente_dados`, o cadastro do Clube, as alergias e a participação sem o fim.
  - É SECURITY DEFINER com o caminho de busca fixo; nada para PUBLIC; a loja executa.
  - Entra numa lista nova, `FUNCOES_DA_LOJA_COM_CONDICAO`, com `to_regprocedure`, para o teste da 0203 (que aplica as
    permissões de hoje num banco que vai só até a 0203) não quebrar. Também está no ensaio da homologação e no
    `loja-papel.teste.ts`.
- **Testes:**
  - `migracao-0240.teste.ts`, com os dados gravados antes da ida: 7 casos de conta, nada muda, a volta exata e a ida de novo;
  - em `lgpd-apagar-conta-confere.teste.ts`: 3 corridas forçadas na correção (antes de mudar, antes do evento, antes de ler a
    resposta), 1 no carrinho e 12 corridas naturais "Sair" x "Mudar".
- **Sabotagens**, desfeitas por cópia, todas vermelhas:
  1. a função sem as alergias;
  2. a conferência sempre "sim";
  3. a correção como antes;
  4. o carrinho sem conferir.
- **Rodadas:** a pasta `packages/banco/testes`, mais `lgpd`, `loja*`, `clube*` e `papel*` do domínio, mais `apps/loja/testes`:
  1287 passaram. Depois do merge com o 805 e o 807, os testes da 0235, da 0238, do worker e dos papéis: 76 passaram.
