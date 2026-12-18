# 0011: matriz de permissões, cargo ativo, bloqueios, segundo fator e estação da cozinha

- Data: 14/11/2026
- Status: aceita (E03). Hipóteses respondidas pelo responsável em 14/11/2026 (seção própria).
- Assunto da sessão: E03, cargos, login e auditoria
- Complementa: RC-12, decisões 0008 e 0010
- Atualizada pela decisão 0041 (06/12/2026): `dono` = Sócio investidor, `gerente_geral` = Sócio
  gerente (as mesmas ações do sócio investidor, com segundo fator) e cargo novo `gerente` (o que o
  gerente geral tinha antes). As tabelas abaixo já estão no estado novo.
- Atualizada pela decisão 0064 (16/12/2026): o financeiro vê os Custos do estoque de todas as áreas, só para ler
  (`custos.ver_estoque`), e a tela da cafeteria é operada pela cozinha, pelo atendente, pelo supervisor (resposta do
  responsável em 16/12/2026) e pelos gerentes (`producao.cafeteria`).
- Atualizada em 18/12/2026 pela resposta do responsável à hipótese H11 da decisão 0069 (sangria às cegas):
  **"Somente sócio pode dar cargo de sócio."** No mesmo dia o responsável detalhou: **"O sócio investidor e eu,
  programador, podemos dar o cargo de sócio que quisermos. Os outros sócios não podem dar cargo de sócio, só cargos que
  não são de sócio."** Ficou assim: cargo de sócio só o sócio investidor dá; o sócio gerente e o administrador deixaram de
  dar o de sócio gerente e, com isso, de mexer em quem é sócio gerente: zerar o segundo fator, definir o código da
  cozinha, ver ou mudar o CPF (seção 2). Com que cargo o programador entra é pergunta aberta (seção 2). A nota de que a
  H11 foi respondida fica aqui, e não na 0069, porque a 0069 ainda está só no PR 352 (aberto).

## Decisão

### 1. Matriz (fonte: `packages/dominio/src/permissoes.ts`)
A permissão vem **só do cargo ativo**. O que não está listado é recusado e registrado.

| Ação | Sócios (investidor e gerente) / Adm. | Gerente (não sócio) | Financeiro | Supervisor | Atendente | Caixa | Cozinheira | Auxiliar | Motoboy | Contador |
|---|---|---|---|---|---|---|---|---|---|---|
| Ver funcionários | ✓ | ✓ | | ✓ | | | | | | |
| Gerenciar funcionários | ✓ | ✓ (cargos de operação) | | | | | | | | |
| Ver (mascarado; inteiro só no "Mostrar CPF", registrado) e informar o CPF do funcionário (decisão 0063; a mesma ação `usuarios.gerenciar`, só de quem ele alcança: dá todos os cargos da pessoa e todos são da sua unidade; "Mostrar CPF" por POST). A matrícula, todos que veem funcionários | ✓ | ✓ (cargos de operação) | | | | | | | | |
| Desbloquear código | ✓ | ✓ | | ✓ | | | | | | |
| Ligar minha conta da loja online: gerar o próprio código de uso único do desconto de funcionário (decisão 0061; `loja_online.ligar_minha_conta`; todos os cargos têm a ação, menos o contador externo, decisão 0062, H7 de 17/12/2026; só gera quem está com a chave "Desconto de funcionário" em "sim", decisão 0062) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | |
| Ligar ou desligar o desconto de funcionário de cada pessoa (chave do cadastro, vale no caixa e na loja online; decisão 0062; `funcionarios.desconto`; ninguém muda a própria) | ✓ | | | | | | | | | |
| Cadastrar estações / ver estações | ✓ / ✓ | ✓ / ✓ | | – / ✓ | | | | | | |
| Ver auditoria | ✓ | ✓ | | | | | | | | |
| Configuração do sistema | ✓ | | | | | | | | | |
| Enviar comunicados e ver quem leu (E05, decisão 0013) | ✓ | ✓ | | | | | | | | |
| Horários: turnos e margem de troca (E05, decisão 0013) | ✓ | ✓ | | | | | | | | |
| Ver cadastros: ingredientes, fornecedores (E07, decisão 0015) | ✓ | ✓ | ✓ | ✓ | | | ✓ | | | |
| Mudar cadastros (E07, decisão 0015) | ✓ | ✓ | | | | | | | | |
| Ver e mudar as regras do Clube E-MOTION: desconto, pontos, prêmios, presentes, campanhas (decisão 0024) | ✓ | ✓ | | | | | | | | |
| Lançar pedido (inclui ler o cardápio para lançar, `GET /api/cardapio`: nome, categoria, preço da loja, foto e tempo; nunca custo; 25/11/2026) | ✓ | ✓ | | ✓ | ✓ | | | | | |
| Ver os próprios pedidos / todos | ✓ | ✓ | | – / ✓ | ✓ / – | – / ✓ | | | | |
| Alterar pedido | ✓ | ✓ | | ✓ | ✓ (avisa os supervisores) | | | | | |
| Cancelar pedido | ✓ | ✓ | | ✓ | | | | | | |
| **Marcar Entregue** | | | | | ✓ | | | | ✓ | |
| Ver a produção | ✓ | ✓ | | ✓ | | | ✓ | ✓ | | |
| **Operar a produção** (fila, iniciar, pronto) | | | | | | | ✓ | ✓ | | |
| **Operar a tela da cafeteria** no tablet, com o código (decisão 0064; `producao.cafeteria`; dos sócios, só o sócio gerente; o supervisor entrou em 16/12/2026) | ✓ (só o sócio gerente) | ✓ | | ✓ | ✓ | | ✓ | ✓ | | |
| **Ação sensível na cozinha** (perda, ajuste, "acabou") | | | | | | | ✓ | | | |
| Estoque da cozinha / do salão | ✓ / ✓ | ✓ / ✓ | | – / ✓ | | | ✓ / – | | | |
| Lançar o fechamento do dia da sorveteria 60 Sabores, copiado do sistema da franquia (E21 parte 3, decisão 0046; `sorveteria.lancar`; o valor e o resultado só com o faturamento) | ✓ | ✓ | | ✓ | | | | | | |
| Compras do estoque (comida, bebida) | ✓ | ✓ | | | | | | | | |
| Compras de materiais (utensílios, eletrodomésticos) | ✓ | ✓ | ✓ | | | | | | | |
| Custos da área | ✓ | ✓ | ✓ | | | | | | | |
| Custos do estoque de todas as áreas, só para ler: perdas, contagens e valor, sem cuidar de nenhuma área (decisão 0064; `custos.ver_estoque`) | ✓ | ✓ | ✓ | | | | | | | |
| Desfazer movimento de estoque lançado errado (decisão 0027) | ✓ | ✓ | | | | | | | | |
| **Operar o caixa** / **marcar Pago** | | | | | | ✓ / ✓ | | | | |
| Autorizações do caixa e do atendimento | ✓ | ✓ | | ✓ | | | | | | |
| Ajustes do caixa: terminais, limite da gaveta, lista do início do turno (E17, decisão 0038) | ✓ | ✓ | | | | | | | | |
| Consumo e conta dos funcionários: relatório mensal e extratos (E17, decisão 0038) | ✓ | ✓ | ✓ | | | | | | | |
| Organizar motoboys | ✓ | ✓ | | | | ✓ | | | | |
| **Entregas próprias** | | | | | | | | | ✓ | |
| Fechamentos do caixa e movimento do dia: ver (E18, decisão 0039) | ✓ | ✓ | ✓ | | | | | | | |
| Conferir fechamento com diferença, com justificativa (E18, decisão 0039) | ✓ | ✓ | | | | | | | | |
| Ligar ou desligar o preço em cada página do site (E25.2, decisão 0040 item 4; `site.precos`) | ✓ | ✓ | | | | | | | | |
| Painel do site: mudar textos, fotos e páginas, rascunho, prévia, pedir a publicação (E25.4, decisão 0052; `site.editar`) | ✓ | ✓ | | | | | | | | |
| Painel do site: publicar, agendar, tirar do ar, devolver o pedido e tirar o selo de provisório (E25.4, decisão 0052; `site.publicar`) | ✓ | | | | | | | | | |
| "Hoje no almoço": escolher os pratos do almoço de cada dia da semana (E25.5, S2, decisão 0054; `almoco.escolher`; hipótese) | ✓ | ✓ | | | | | | | | |
| Equipe no site: registrar e retirar a autorização de imagem de cada funcionário e o texto do modelo (E25.6, decisão 0055; `equipe.site`; hipótese) | ✓ | | | | | | | | | |
| Loja online: área de entrega e taxa por bairro, pedido mínimo, frete grátis, limite por faixa e prazo a mais (E26, decisão 0051; `delivery.configurar`; hipótese) | ✓ | ✓ | | | | | | | | |
| Ver os pedidos de orçamento de empresas, com os contatos (E25.3, RC-07 §3.3; `empresas.ver`; hipótese) | ✓ | ✓ | | | | | | | | |
| Trocar a situação de um pedido de orçamento, com histórico (E25.3; `empresas.gerenciar`; hipótese) | ✓ | ✓ | | | | | | | | |
| Financeiro e faturamento | ✓ | | ✓ | | | | | | | |
| Convênios de almoço das empresas: cadastrar e mudar as regras e a lista de pessoas (E21 parte 4, decisão 0047; `convenios.gerenciar`; hipótese) | ✓ | | | | | | | | | |
| Faturas dos convênios: ver (`financeiro.ver`); fechar o mês e registrar o pagamento da empresa (`financeiro.gerenciar`) (decisão 0047) | ✓ | | ✓ | | | | | | | |
| Pacote contábil | ✓ | | ✓ | | | | | | | ✓ |
| Notas fiscais: ver a lista inteira, a situação, o motivo da rejeição, a venda e o histórico (E20 parte 1, decisão 0048; `fiscal.ver`; o caixa vê também a situação na conta do pedido) | ✓ | ✓ | ✓ | | | | | | | ✓ |
| Notas fiscais: reenviar a nota rejeitada e "Emitir de novo" (decisão 0048, H2 respondida pelo responsável em 18/12/2026; `fiscal.emitir`). Sem `fiscal.ver` (supervisor e caixa): só as notas de hoje da loja (fuso da unidade), sem valores (sem total, sem a venda, sem as conversas com o emissor e com os valores do motivo escondidos); "Emitir de novo" só da nota descartada pelo sistema (a cancelada ou descartada pela gerência pede `fiscal.cancelar`, hipótese 12 revista e aprovada pelo responsável em 18/12/2026) | ✓ | ✓ | | ✓ | | ✓ | | | | |
| Notas fiscais: pedir o cancelamento dentro do prazo e descartar a nota nunca autorizada; emitir de novo a nota que a gerência cancelou ou descartou; recebe os alertas do fiscal (decisão 0048, H2 e H3 de 18/12/2026, hipótese 12 aprovada em 18/12/2026; `fiscal.cancelar`) | ✓ | ✓ | | | | | | | | |
| Devoluções online: ver a lista (o dinheiro da loja online que volta ao cliente pelo provedor; E27 parte 2, decisão 0058; `pagamento_online.ver_devolucoes`; hipótese) | ✓ | ✓ | ✓ | | | | | | | |
| Devoluções online: "Tentar de novo" e cancelar o pedido online pago, devolvendo pelo provedor (decisão 0058; `pagamento_online.devolver`; hipótese). O caixa nunca devolve pagamento online | ✓ | ✓ | | | | | | | | |
| Configuração fiscal da loja e cadastro fiscal dos produtos: NCM, CFOP, CST e origem (decisão 0048; `fiscal.configurar`; hipótese) | ✓ | | | | | | | | | |

**Em negrito: ações exclusivas de quem faz o trabalho.** Nem o dono as tem pelo próprio
cargo: quem quiser marcar Pago precisa ter o cargo de caixa **ativo**. Assim cada registro
diz quem de fato recebeu, produziu ou entregou (regra "só o caixa marca Pago").

### 2. Quem dá cada cargo (lista explícita, no lugar da comparação de ações da 0010)
Dar, aqui, vale para tudo: criar alguém já com o cargo, dar o cargo a quem já trabalha, tirar o cargo, readmitir com
ele e desligar quem o tem. Quem dá um cargo é também quem pode tirá-lo.

| Cargo | Quem pode dar, tirar, readmitir com ele ou desligar quem o tem |
|---|---|
| Sócio investidor (`dono`) | só o sócio investidor |
| Sócio gerente (`gerente_geral`) | só o sócio investidor (18/12/2026, H11 da 0069 e a resposta seguinte) |
| Administrador, gerente, financeiro, contador | sócio investidor, administrador e sócio gerente |
| Supervisor, atendente, caixa, cozinheira, auxiliar, motoboy | sócio investidor, administrador, sócio gerente e gerente |

**Cargo de sócio só o sócio investidor dá** (responsável, 18/12/2026: primeiro "Somente sócio pode dar cargo de
sócio", resposta à H11 da decisão 0069; depois, no mesmo dia, "O sócio investidor e eu, programador, podemos dar o cargo
de sócio que quisermos. Os outros sócios não podem dar cargo de sócio, só cargos que não são de sócio."). Até então o
administrador e o sócio gerente davam o cargo de sócio gerente e, com ele, podiam criar uma conta de sócio e ver por ela
tudo o que só os sócios veem. O sócio gerente continua dando todos os cargos que não são de sócio (os mesmos que o
administrador). A regra vale pelo cargo **ativo** (como toda permissão): o sócio investidor que está agindo com outro
cargo troca para o de sócio investidor antes. O cargo ativo é sempre um cargo vigente da pessoa, e ela só mexe em gente da
unidade desse cargo.

**Pergunta ao responsável (aberta): com que cargo o "programador" entra no sistema?** Pode ser o administrador ou uma
conta própria. Até a resposta, o administrador **não** dá cargo de sócio (o teste da matriz confere) e nenhuma conta nova
foi criada para isso.

Para mexer em alguém é preciso poder dar **todos** os cargos dele. Por isso o sócio gerente, o administrador e o gerente
também não tiram o outro cargo de quem é sócio, não o desligam e não o readmitem: para readmitir quem era sócio, com
qualquer cargo, a resposta é a genérica do CPF de quem não se alcança (decisão 0063), sem nome. Ninguém mexe nos próprios
cargos nem se desliga. O teste confere que quem dá um cargo já tem todo o poder dele, exceto as ações exclusivas.

**Tudo o que o sócio gerente e o administrador perderam sobre quem é sócio gerente** (18/12/2026). É a mesma regra de
"poder dar todos os cargos da pessoa", e vale também para o gerente (não sócio). Cada pedido é recusado (403), nada muda e
a recusa fica na auditoria:
- dar o cargo de sócio gerente, tirá-lo, readmitir com ele e desligar quem o tem; tirar o outro cargo de quem é sócio;
- **zerar o segundo fator** do sócio gerente (celular perdido; `reiniciarSegundoFator` em `packages/dominio/src/segundo-fator.ts`);
- **definir o código da cozinha** (4 números) do sócio gerente (`definirCodigo` em `packages/dominio/src/estacao.ts`);
- **ver o CPF** inteiro ("Mostrar CPF") e **informar ou corrigir o CPF** do sócio gerente (`conferirAlvoDoCpf` em
  `packages/dominio/src/usuarios.ts`). Isso inclui o próprio CPF do sócio gerente: quem informa ou corrige é o sócio
  investidor (a mensagem diz "Peça ao sócio investidor").

**Se o sócio gerente perder o celular, só o sócio investidor resolve:** ele zera o segundo fator do sócio gerente. Nem
outro sócio gerente nem o administrador conseguem (403). Ninguém zera o próprio.

**Continua igual (H7 da decisão 0064):** o supervisor desbloqueia o código de 4 números de qualquer pessoa da unidade,
inclusive o do sócio gerente; o gerente e o administrador também. O desbloqueio não compara cargos; ninguém desbloqueia
o próprio.

**Pergunta ao responsável (aberta; o código não mudou):** o administrador continua ligando e desligando a chave
"Desconto de funcionário" de um sócio (`funcionarios.desconto`, decisão 0062); o sócio gerente também, inclusive a do
sócio investidor. A regra da chave (`mudarChaveDoDesconto` em `packages/dominio/src/funcionario-desconto.ts`) confere a
ação, a unidade, que não é a própria chave, que a pessoa não foi desligada e o caso do contador; não compara cargos.
Pergunta: fica assim, ou a chave de um sócio passa a ser só do sócio investidor? Até a resposta, fica como está.

Testes destas operações: `apps/gestao/testes/so-socio-da-socio.teste.ts` (sócio gerente, administrador e gerente recebem
403 ao zerar o segundo fator, definir o código e ver ou mudar o CPF de um sócio gerente; o sócio investidor consegue; o
supervisor desbloqueia o código de um sócio gerente).

Regra no servidor (`QUEM_ATRIBUI` e `CARGOS_DE_SOCIO` em `packages/dominio/src/permissoes.ts`, usados por
`packages/dominio/src/usuarios.ts`); a tela só esconde o que o servidor recusaria. Não há regra equivalente no banco (não
precisou de migração). Testes: `packages/dominio/testes/matriz.teste.ts` ("quem atribui cada cargo" e "só o sócio
investidor dá, tira ou mexe em quem tem cargo de sócio"), `apps/gestao/testes/so-socio-da-socio.teste.ts` (pela API,
contra o PostgreSQL: 403 e recusa na auditoria) e `apps/gestao/testes-tela/funcionarios.spec.ts` (a tela do sócio gerente
e a do administrador).

### 3. Cargo ativo
Quem tem mais de um cargo escolhe com qual está agindo (troca registrada). Cada sessão tem
o seu. Cargo tirado enquanto a pessoa está dentro: o poder some na hora. Tirar cargo não
apaga: a linha ganha data e autor.

### 4. Bloqueios
- **Senha:** 5 erros seguidos bloqueiam por 15 minutos (nem a senha certa entra). A tentativa é
  reservada no banco antes de conferir a senha: com rajada simultânea, no máximo 5 conferências.
- **Código da cozinha:** 3 erros seguidos bloqueiam até o supervisor, gerente ou administrador
  desbloquear; registra e gera um aviso para supervisor e gerente (uma vez só, mesmo com
  tentativas simultâneas). A central de avisos e o aviso no aparelho são a E05.
- Código: 4 números, sem repetição (1111) nem sequência (1234). Só para quem é da cozinha.
  Guardado como hash (Argon2id), nunca vai para a auditoria.

### 5. Segundo fator (sócios e administrador)
Código de 6 números de um aplicativo autenticador (padrão TOTP, biblioteca `otpauth`).
Vale para quem **tem** cargo de sócio investidor, sócio gerente (decisão 0041) ou administrador,
mesmo agindo com outro cargo. Para eles, login e senha digitados no aparelho de outra pessoa não
autorizam nada (venda sem saldo, autorização do caixa, desconto e conta de funcionário).
Sem confirmar, o servidor recusa tudo. A semente fica cifrada (AES-256-GCM) com a chave
`ERP_CHAVE_SEGREDOS`, que em produção vem do cofre. Código já usado não vale de novo.
Os erros contam por pessoa (todas as sessões, reservados antes de conferir): 5 erros bloqueiam
por 15 minutos e encerram as sessões. Entrar de novo com a senha não dá mais chances.
Celular perdido: zera o segundo fator quem pode dar todos os cargos da pessoa, nunca a própria pessoa (seção 2). O do
administrador: **outro** administrador, o sócio gerente ou o sócio investidor. O do sócio gerente: **só o sócio
investidor** (nem outro sócio gerente nem o administrador, desde 18/12/2026). O do sócio investidor: só outro sócio
investidor.
Limite conhecido: no primeiro acesso, quem tem a senha configura o segundo fator. Por isso
a senha inicial deve ser entregue em mãos e trocada no primeiro acesso.

### 6. Estação da cozinha (RC-12, "quem está nesta tela")
O gestor cadastra o tablet uma vez, pelo próprio tablet (o aparelho guarda um cookie; o banco
guarda só o hash). A pessoa toca na foto e digita o código no início do turno; um toque na
foto troca quem está ativa; sozinha na tela, tudo sai em nome dela. Entrar em outra estação
tira da anterior. Saída automática no fim do turno da unidade (padrão 23:30, no máximo 16 h).
Ação sensível pede o código de novo. Desligar a pessoa ou a estação tira todo mundo na hora.
Quem sobra sozinha na tela vira a ativa. Cadastrar o tablet encerra, na mesma resposta, a
sessão do gestor que fez o cadastro. A própria pessoa troca o código, mas não se desbloqueia.
Cada gestor só mexe em gente da própria unidade (criar, dar cargo, desligar, desbloquear, listar).

## Respostas do responsável (14/11/2026)
1. **Atendente altera pedido** (não cancela). Toda alteração feita por atendente **avisa os
   supervisores** e aparece para o gerente numa **aba própria de alterações**, para ele entender
   se o pedido foi lançado errado ou se o cliente trocou (motivo obrigatório). Tela e aviso: E13 e E15.
2. **Financeiro compra**, mas fora do estoque de comida: material físico, utensílios,
   eletrodomésticos (ação `compras.materiais`). Compras do estoque continuam com o gerente geral.
   O gerente geral também compra materiais (confirmado em 14/11/2026).
   *Alterado pela decisão 0041:* as compras do estoque e de materiais ficam com o sócio gerente e o gerente (`gerente`).
3. Segundo fator só para dono e administrador: ok. *Alterado pela decisão 0041:* o sócio gerente também tem.
4. Supervisor vê funcionários e desbloqueia código, sem criar nem desligar: ok.
5. **Caixa vê todos os pedidos**: sim. Tela com **mapa visual das mesas**, mostrando quais estão
   livres e ocupadas; um toque na mesa abre as funções dela. Tela: E13 e E17 (RC-13).
6. Senha: 5 erros e 15 minutos: ok. **Cozinha fecha às 23h e a loja às 23h30** (14/11/2026). A saída
   automática do tablet fica às **00h30**, com opção de a cozinha estender 30 min (até 4 vezes) e
   aviso sonoro 15 min antes (migração 0003). Horários de venda
   por categoria e canal: RC-09, seção 2a.

## Limites conhecidos
- O aviso "bloqueado" só aparece para login que existe: com 5 tentativas dá para saber se um
  login existe. Aceito para o sistema interno (logins seguem o nome das pessoas). Medir a
  diferença de tempo de resposta continua pendente (0010).
- O gerente geral não dá cargo a si mesmo, mas pode criar um login de caixa com senha que ele
  conhece. A auditoria registra quem criou; a conferência é do dono.
- Recusas anônimas (sem sessão, tablet não cadastrado) são registradas; sem o limite de
  requisições (E06), um script poderia encher a auditoria.

## Fica para depois
- Ajustes pontuais de permissão por pessoa, com autor e motivo (RC-12): quando aparecer o
  primeiro caso real.
- "Aplicativo interno só abre em aparelho cadastrado" para os outros aplicativos (hoje só a
  estação da cozinha): com a casca dos aplicativos (E04) e a homologação (E06).
- Foto real das pessoas na estação (hoje: iniciais).
- Gerente geral vê toda a auditoria; quando houver ações do financeiro, filtrar o que ele vê.
  *Alterado pela decisão 0041:* o filtro vale para o Gerente (`gerente`); o Sócio gerente vê tudo.
- Pendências da 0010 para a E06 continuam (papéis do PostgreSQL, limite de requisições, HTTPS).

## Alternativas descartadas
- Somar as permissões de todos os cargos da pessoa: perde-se quem agiu em qual papel e o
  caixa-dono poderia marcar Pago sem estar no caixa.
- Comparar ações para decidir quem dá cargo (0010): impedia o gerente de criar caixa assim
  que o caixa ganhou "marcar Pago".
- Código da cozinha a cada toque: inviável com as mãos ocupadas (RC-12).

## Critério de aceite e evidência
Teste da matriz por cargo no domínio e pela API (cada cargo x cada rota: 403 e registro),
cobertura de rotas (rota nova sem teste quebra o CI), bloqueios com tentativas simultâneas,
segundo fator e estação contra PostgreSQL real.
