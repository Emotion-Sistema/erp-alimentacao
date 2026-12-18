# 0024: base do Clube E-MOTION na gestão

- Data: 19/11/2026
- Status: aceita
- Assunto da sessão: passo 4 do plano de 19/11/2026 (base do Clube na gestão)

## Contexto
O responsável pediu o aplicativo do cliente com um Clube de benefícios (ideia nº 12, RC-21). A conta
do cliente chega com o delivery próprio (E26) e o Clube funcionando logo depois; o plano de 19/11
antecipou a **base na gestão** para a equipe já deixar as regras prontas. Ainda faltam as respostas
do responsável sobre o percentual, os pontos e os prêmios: por isso **tudo é editável** e nada fica
fixo no código.

## Decisão
1. **Só regras, nenhum dado de cliente** (migração 0018). Tabelas: `clube_regras` (uma linha),
   `clube_categoria`, `clube_horario_desconto`, `clube_premio`, `clube_presente`, `clube_campanha`.
   O Clube nasce **desligado**.
2. **Desconto do aplicativo:** percentual em pontos-base (1000 = 10,00%, máximo 50%), em todas as
   categorias ou só nas marcadas, teto por pedido em centavos (vazio = sem teto) e horário por dia
   da semana (todo o horário de venda, sem desconto, ou uma janela; início vale, fim não). Regra
   única `descontoDoClube` (em `clube-comum`): arredonda **para baixo**, nunca passa do teto. O pedido
   (E26 e depois) relê as regras do banco (`regrasDoClube`) e chama a mesma função no servidor;
   lá também se aplica "não acumula, vale o maior" (cupom, promoção, desconto de funcionário).
3. **Pontos:** pontos por real pago (0 a 100), só reais inteiros contam (`pontosDoPagamento`);
   Clube desligado não dá pontos. O saldo e o movimento compensatório no cancelamento entram com a
   conta do cliente.
4. **Prêmios:** catálogo com nome, pontos, descrição e produto opcional (ativo). Nada se apaga:
   prêmio que sai fica inativo; o nome só se repete entre inativos.
5. **Presentes automáticos:** boas-vindas, aniversário e "sentimos sua falta" (7 a 365 dias sem
   pedir), cada um ligado ou desligado, com um benefício: desconto em % (até 100%), desconto em R$,
   produto grátis (produto ativo) ou pontos; validade de 1 a 90 dias e mensagem curta.
6. **Campanhas** (só notificação do aplicativo, RC-21): a equipe agenda título, texto (até 180),
   público e dia e hora **na hora local da loja**. O servidor confere, sob trava: pelo menos 5 minutos
   à frente e no máximo 90 dias; **casa aberta** naquele instante (`unidade_aberta_em`, mesma tabela
   dos horários; data especial vence o dia da semana; abre ≤ hora < fecha); e **limite por semana**
   (segunda a domingo, padrão 2, editável de 1 a 7), contando agendadas e enviadas. Agendada pode
   mudar ou ser cancelada com motivo; nada se apaga. **Nada é enviado nesta etapa**: o envio (só para
   quem aceitou ofertas) entra com o aplicativo do cliente. O Clube é da empresa: o limite vale para
   todas as unidades juntas (o cliente é um só), cada campanha contada na semana do fuso da sua
   unidade; a unidade escolhida só decide o horário da casa. Hora que não existe no relógio da loja
   (troca de horário) é recusada.
7. **Permissões** (decisão 0011): `clube.ver` e `clube.gerenciar` para dono, administrador e
   gerente geral ("definidos pelo gerente", RC-21). Auditoria com antes e depois em tudo.
8. **Concorrência:** regras com `FOR UPDATE`; agendar campanha pega a trava das campanhas e lê o
   limite com `FOR SHARE` (espera quem está mudando o limite); produto e categoria escolhidos são
   lidos com `FOR SHARE`. Dois testes determinísticos com duas conexões, verificados por mutação.

## Hipóteses (reversíveis; a confirmar com o responsável)
- Valores iniciais: desconto 10%, todas as categorias, sem teto, 1 ponto por real, 2 campanhas por
  semana, presentes desligados (10%, 15% e 10% depois de 30 dias). Todos editáveis na tela.
- Quem configura: dono, administrador e gerente geral (supervisor não), para a empresa toda; com
  mais de uma unidade, rever se o gerente geral fica restrito à própria (hoje há uma só).
- Categoria desativada no cadastro sai do Clube sozinha; a tela avisa se o Clube ficar ligado sem
  nenhuma categoria ativa.
- Arredondamento do desconto para baixo, sobre a soma dos itens que participam.
- Semana da campanha de segunda a domingo; campanha conta pelo horário da loja escolhida.
- Níveis (Bronze, Prata, Ouro) e "indique um amigo" ficam para depois, com dados reais (RC-21).

## Alternativas descartadas
- Percentual como número decimal: risco de arredondamento; pontos-base são inteiros exatos.
- Guardar campanha já com a lista de clientes: ainda não há clientes; o público é calculado no envio.
- Valores fixos no código até o responsável responder: obrigaria um PR a cada ajuste.

## Critério de aceite e evidência
`packages/dominio/testes/clube.teste.ts` (PostgreSQL real): desconto e pontos (arredondamento, teto,
categorias, horário, entrada inválida); permissões por cargo com a recusa na auditoria; regras
(campo ausente fica, teto nulo, categorias desativadas e de volta, horários); prêmios; presentes;
campanhas (casa fechada, data especial, prazo, data inexistente, limite por semana, editar,
cancelar); duas provas de concorrência. Matriz da API com as 6 rotas novas. Testes de tela do Clube.

## Adendo (17/12/2026): só os sócios mudam o Clube, e cada troca vale daqui para frente
Decisão do responsável (16 e 17/12/2026, na conversa dos totens, decisão 0066): percentual do desconto do aplicativo,
pontos por real, prêmios e campanhas são preenchidos e mudados **só pelos sócios** (`dono` e `gerente_geral`), quando
quiserem. Toda troca vale **a partir do momento da troca** (ou de um momento agendado); o passado não muda.

Fatos (código em `main`, 4524738): as regras ficam numa linha única (`clube_regras`, id = 1) que o salvar sobrescreve
(`clube.ts:297-309`); a auditoria guarda antes e depois (`clube.ts:376`), mas não há vigência. A ação
`clube.gerenciar` está em `TUDO` (`permissoes.ts`): hoje também o administrador e o gerente não sócio mudam. Nenhum
pedido usa o Clube ainda (`descontoDoClube` sem chamada; não há saldo de pontos).

A construir na etapa do Clube (nada feito ainda): (1) `clube.gerenciar` só para `dono` e `gerente_geral` (lista de
exclusivas, como `funcionarios.aviso_conta`); `clube.ver` segue como está; (2) regras, prêmios e campanhas em
**versões só de inserção** com "vale a partir de" (o mesmo jeito de `convenio_versao` e do preço congelado no item);
(3) o pedido grava a versão usada no desconto e nos pontos; pontos num registro só de inserção por conta, com
compensatório na devolução; (4) resgate pelo preço em pontos do dia do resgate; os pontos já ganhos não mudam (confirmado pelo responsável em
18/12/2026).
