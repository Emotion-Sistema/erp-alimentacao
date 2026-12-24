# 0050: ambiente de treino e roteiro por cargo (E24)

- Data: 09/12/2026
- Status: proposta (pronta para revisão; as hipóteses H1 a H15 esperam o "ok" do responsável)
- Assunto da sessão: E24, Treinamento ("ok" do responsável em 09/12/2026)

## Contexto
Fatos confirmados:
- O roteiro (`docs/03-roteiro-de-fases.md`, bloco E) pede para a E24: "Ambiente de treino com dados fictícios, roteiro
  por cargo". Pronto quando: "Cada cargo fez seu roteiro". Logo depois vem o Portão 2 (piloto por turno e corte).
- Regras que valem aqui: dados reais de clientes e funcionários não entram em nada (CLAUDE.md); nada vai para o ar sem
  "Publique tudo"; tudo registrado com autor e hora e nada se apaga (RC-17); Pix e nota fiscal de verdade nunca em teste
  (decisões 0043 e 0048: simuladores travados por `ERP_AMBIENTE`).
- Cargos que existem de verdade (`packages/dominio/src/permissoes.ts`, RC-12, decisão 0041): sócio investidor (`dono`),
  administrador, sócio gerente (`gerente_geral`), gerente, financeiro, supervisor, atendente, caixa, cozinheira, auxiliar
  de cozinha, motoboy e contador. "Estoque" não é cargo: o estoque da cozinha é da cozinheira, o do salão é do supervisor
  e as compras são da gerência (RC-12, "Estoque por área").
- O treino nunca pode afetar a operação: nenhum pedido de treino baixa estoque real, aparece na cozinha real, emite nota
  ou cobra Pix de verdade.

## Decisão

### 1. Um ambiente separado, com banco próprio (não um "modo treino" no mesmo banco)
O treino é **outra instância do sistema** (gestão, loja e worker próprios) ligada a **outro banco** (`erp_treino`), com
dados fictícios. Por que separado e não um "modo treino" dentro do banco de verdade:
- **Isolamento pela construção, não por cuidado.** Num modo treino, cada uma das ~100 consultas de estoque, cozinha,
  caixa, financeiro, relatórios e avisos teria de filtrar "é treino?"; uma esquecida misturaria treino com a operação
  (baixa de estoque, ticket na cozinha, valor no faturamento). Com outro banco, o pedido de treino simplesmente não existe
  para a loja de verdade: outro estoque, outra cozinha (outros tablets), outro caixa, outro financeiro.
- **Zerar é apagar e recriar**, sem tocar em nada da operação. No mesmo banco, "zerar" exigiria apagar registros, o que o
  sistema proíbe (RC-17).
- **Nenhuma regra muda.** O treino roda exatamente o mesmo código das telas e das regras: o que a pessoa aprende é o que
  vai usar. O custo é uma instância a mais no servidor (um banco pequeno e três processos).

### 2. A trava (igual à dos simuladores)
- O treino só liga com `ERP_AMBIENTE=treino` e **nunca** com `ERP_AMBIENTE=producao` (`packages/dominio/src/treino.ts`).
- Ao **ligar** (gestão e loja pelo `instrumentation.ts`, worker no começo), o servidor confere o banco: o nome precisa
  terminar em `treino` e o banco precisa ter a **marca de treino** (tabela `treino_ambiente`, migração 0067). Se não, o
  processo escreve o motivo e **para antes de atender alguém**. Um treino apontado por engano para o banco real não sobe.
- Ao **zerar** (`pnpm treino`, `erp treino zerar`): o mesmo, e um banco sem a marca só é recriado se não tiver ninguém
  (um banco com gente e sem a marca pode ser o real).
- A marca não entra no banco real nem por quem tem permissão de gravar: um gatilho da migração 0067 recusa gravar em
  `treino_ambiente` e `treino_registro` fora de um banco com nome de treino.
- No servidor, o treino é um projeto Docker próprio (`erp-treino`): banco em contêiner próprio, rede interna própria e
  senhas próprias (`/opt/erp/segredos/treino.env`, geradas no servidor). O treino não tem as senhas da homologação.
- **Redes:** a gestão e a loja do treino ficam na rede interna do treino e numa rede **só do Caddy com o treino**
  (`erp_borda-treino`, criada pelo compose da homologação; o Caddy entra nela e na dele). Elas **não** entram na rede da
  homologação, onde está o banco dela: o banco da homologação nem é alcançável a partir do treino. O worker e o banco do
  treino ficam só na rede interna.
- **A porta:** os endereços do treino ficam atrás de um `basic_auth` do Caddy. O `erp treino ligar` sorteia a senha
  (usuário `equipe`) no servidor e grava em `treino.env`, fora do Git; o `erp treino situacao` mostra para quem está no
  servidor repassar à equipe. Sem a porta, ninguém de fora vê nem a tela de entrada do treino.
- O `papeis.ts` (dono do esquema, permissões e migrações) usa o banco da `URL_ADMIN` e recusa os bancos de sistema do
  PostgreSQL (`postgres` e `template*`), conferindo também o banco em que a conexão caiu.

### 3. Pix e nota fiscal só no simulador
Com `ERP_AMBIENTE=treino`, o simulador de Pix e o emissor fiscal simulado ligam **sem declarar nada** e **qualquer outro
provedor é recusado** (`treino_so_simulador`), mesmo que a configuração peça um banco ou emissor de verdade
(`pix-provedor.ts`, `pix-simulador.ts`, `fiscal-emissor.ts`, `fiscal-simulador.ts`). A trava da produção continua igual
(`infra/conferir-sem-simulador.sh`; os arquivos do treino ficam em `infra/homologacao/`, fora da produção).

### 4. A faixa "AMBIENTE DE TREINO" em todas as telas
Quando `ERP_AMBIENTE=treino`, aparecem três sinais: a faixa listrada amarela e
preta no alto ("AMBIENTE DE TREINO. Nada aqui é de verdade..."), uma moldura amarela em volta da tela inteira (fica à
vista rolando a página; nas janelas abertas, a borda vai junto) e o título da aba começando com "TREINO". As cores são só
da faixa (`--cor-treino`, no tema), não são cor de situação nem da marca. Fora do treino nada disso aparece (o
`cascas.spec.ts` e o `treino-fora.spec.ts` conferem).
- **Gestão:** o layout raiz decide no servidor (as páginas da gestão já eram todas dinâmicas, pela sessão).
- **Loja:** a faixa decide **no navegador**, perguntando a `/api/ambiente` (só diz `{ treino: true|false }`, sem consultar o
  banco). Assim as páginas estáticas da loja (`/`, `/cardapio`, `/entrar`, `/meu-pedido`) continuam estáticas fora do
  treino: a mesma imagem serve a homologação e o treino, e decidir no servidor deixaria todas dinâmicas (pior para cache
  e velocidade na homologação e, depois, na produção). Custo: no treino a faixa da loja aparece um instante depois da
  página.

### 5. Dados fictícios do treino (`packages/dominio/src/semente-treino.ts`)
A semente de sempre (cardápio inventado, fornecedores e ingredientes de exemplo) mais: uma pessoa por cargo com o login
da semente e o nome "<Cargo> Treino", e mais `caixa2`, `caixa3`, `atendente2`, `atendente3` e `cozinheira2`; ficha
técnica em cada produto; estoque em uso e guardado (entrada pelas regras de verdade), com o queijo abaixo do mínimo; os
caixas "Caixa 1" e "Caixa 2" e um fechamento com falta de R$ 20,00 para conferir; 10 pedidos em andamento lançados e
enviados pelas regras de verdade (baixa pela ficha uma vez, tickets da cozinha): alguns na fila da cozinha, alguns prontos
para buscar e seis mesas entregues com a conta para o caixa receber.

### 6. Roteiro por cargo: uma fonte só, três usos
`packages/dominio/src/treino-roteiros.ts` tem os roteiros de 10 cargos (43 tarefas). Cada tarefa: passo a passo simples,
"como saber que deu certo" e erros comuns. Cada passo é ao mesmo tempo uma frase e uma ação ("Toque em **Abrir o
caixa**", "Em **Valor (R$)**, escreva **40,00**"). Dali saem:
1. os documentos para imprimir ou ver no celular, um por cargo (`docs/treinamento/<cargo>.md`, `pnpm treino:documentos`;
   um teste falha se o documento estiver diferente);
2. a tela **Meu treino** (`/treino`, só no treino), onde a pessoa marca cada tarefa feita;
3. a **conferência automática** (`apps/gestao/testes-treino/roteiros.spec.ts`, `pnpm teste:treino`): o teste faz cada
   passo na tela, do jeito que está escrito, na ordem de uma loja de verdade (o gerente cadastra o tablet, o atendente
   lança, a cozinha prepara, o atendente entrega, o caixa recebe...). Se um botão, campo ou tela mudar de nome e o roteiro
   não, o teste falha dizendo o passo e o texto do documento.

### 7. A tela Meu treino e "cada cargo fez seu roteiro"
- `/treino` (inventário da 0042, tela 60, modelo Configurações da pessoa, como Minha conta). Só existe no servidor de
  treino: fora dele a página e as rotas `/api/treino` respondem que não existem. Chega-se pela faixa ("Meu roteiro").
- Cada pessoa vê o roteiro do **cargo ativo** e marca "Fiz esta tarefa". Cada toque é uma linha nova em `treino_registro`
  (quem, cargo, tarefa, hora); desmarcar também é uma linha nova (nada se apaga, RC-17).
- Quem cuida dos funcionários (`usuarios.ver`) vê **Quem já fez o roteiro**: cada cargo com "Feito", "Começou" ou
  "Ninguém ainda" e o login, as tarefas e a hora em que completou. A E24 fica pronta quando todos os cargos estão "Feito".
- Zerar o treino guarda quem já fez (por login) e devolve depois de recriar, com a hora de antes.

### 8. Comandos
- Máquina local: `pnpm treino` (zera e sobe gestão :3300, loja :3301 e worker) e `pnpm treino:zerar`.
- Servidor de homologação (quando o responsável autorizar): `erp treino ligar | zerar | atualizar | desligar | situacao`
  (`infra/homologacao/treino/`), endereços `treino.<domínio>` e `loja-treino.<domínio>`. O `ligar` com o banco já
  existente aplica as migrações novas. O `zerar` guarda antes quem já fez o roteiro (subindo o banco, se o treino estava
  desligado) e, se não conseguir guardar, para sem apagar nada. Passo a passo em
  `docs/treinamento/servidor.md`. O Caddyfile passa a importar `/etc/caddy/extra/sites/*.caddy` (pasta vazia: nada
  muda); `papeis.ts` passa a usar o nome do banco em que está (era fixo `erp`; na homologação continua `erp`) e recusa
  `postgres` e `template*`; o compose da homologação ganha a rede `borda-treino` do Caddy.
- Máquina local: o treino abre em `http://127.0.0.1:3300`, e não em `localhost`, para o login do treino não se misturar
  com o do `pnpm dev` (o navegador guarda o login pelo nome da máquina, não pelo número da porta).

## Hipóteses (para o "ok" do responsável)
- **H1.** Ambiente separado com banco próprio, e não um modo treino no mesmo banco (motivos no item 1).
- **H2.** O treino roda no **servidor de homologação**, ao lado dela, em projeto próprio (`erp-treino`), nos endereços
  `treino.<domínio>` e `loja-treino.<domínio>`. Não roda no servidor de produção (E23).
- **H3.** Senha única do treino para todas as pessoas fictícias: `treino1234`; código da cozinha `2580`. É tudo de
  mentira, a senha vai impressa nos roteiros e fica atrás da porta do treino (H15).
- **H4.** Nenhum nome de funcionário de verdade no treino: as pessoas são "<Cargo> Treino" e o registro de quem fez guarda
  o **login do treino** usado. Quem acompanha anota no papel quem usou cada login (o roteiro impresso tem o espaço
  "Quem treinou (só o primeiro nome)" e "Quem acompanhou").
- **H5.** "Cada cargo fez seu roteiro" = pelo menos uma pessoa de cada cargo com todas as tarefas marcadas.
- **H6.** A loja do treino vende o dia todo e os turnos cobrem as 24 horas: dá para treinar a qualquer hora.
- **H7.** Roteiros para 10 cargos. **Motoboy** fica para a E29 (o aplicativo de entregas ainda não existe) e o **contador
  externo** não tem roteiro (é opcional e só lê o pacote contábil). As tarefas de **estoque** ficam nos roteiros de quem
  cuida de cada área: cozinheira (perda na cozinha), supervisor (perda de bebida no salão) e gerente (reposição).
  **Atualização (24/12/2026, E29 parte 4, decisão 0073):** o **motoboy** ganhou o roteiro dele (`docs/treinamento/motoboy.md`,
  5 tarefas: aceitar e sair, problema na entrega, não entregue, entregar com a liberação do caixa e Meu dia) e o caixa, duas
  tarefas (montar a saída e liberar a entrega sem o código). O treino nasce com dois pedidos de entrega da loja online, pagos
  pelo Pix de simulação, já em Para sair (Joana Treino e Pedro Treino), e o aviso no celular do motoboy usa o par de chaves
  do treino ("Treino deve simular tudo"). São 11 cargos com roteiro.
- **H8.** Os dois sócios fazem o mesmo roteiro (os dois veem tudo, decisão 0041); cada cargo marca o seu.
- **H9.** Quem vê "Quem já fez o roteiro": quem tem `usuarios.ver` (sócios, administrador, gerente e supervisor).
- **H10.** A emissão de nota fica **desligada** no treino, como na loja até o contador validar (E20): o emissor simulado
  está ligado, mas cada conta paga só pede nota se alguém ligar a emissão em Configurações, Nota fiscal. Nenhum roteiro
  depende dela por enquanto.
- **H11.** O treino começa sempre do zero quando zerado; o progresso de quem já fez é a única coisa guardada.
- **H12.** A tela Meu treino não entra no menu (é da pessoa, como Minha conta): a faixa do treino tem o link "Meu roteiro"
  em toda tela. Fora do treino a página não existe.
- **H13.** O treino segue a versão da homologação: depois de cada atualização dela, `erp treino atualizar` (ou `zerar`).
- **H14.** Os textos dos passos usam o nome que está na tela, mesmo quando ele é longo (ex.: "Quantidade: quantas de
  R$ 50"): assim a pessoa acha exatamente o que lê no papel.
- **H15.** Os endereços do treino no servidor ficam atrás de uma porta (usuário `equipe` e uma senha sorteada no
  servidor, fora do Git), que quem cuida do servidor repassa à equipe. A senha pública `treino1234` dos logins continua,
  porque só quem passou pela porta chega a ela.

## Alternativas descartadas
- **Modo treino no mesmo banco** (pedidos marcados como treino): risco de misturar com a operação em cada consulta e
  impossível de zerar sem apagar (RC-17).
- **Treino na própria homologação** (sem instância nova): a homologação é onde o responsável testa as entregas; o treino
  diário bagunçaria os testes dele e cada zerar apagaria o que ele está conferindo.
- **Roteiro só em documento** (sem a conferência na tela): o documento ficaria desatualizado na primeira mudança de tela.
- **Roteiro escrito à mão e teste separado**: dois textos para manter; a fonte única garante que o papel e o teste falam
  da mesma coisa.

## Consequências
- Um projeto Docker a mais no servidor de homologação quando o treino estiver ligado (banco pequeno; desliga com
  `erp treino desligar`).
- Toda mudança de tela que troque o nome de um botão, campo ou título usado num roteiro faz o `pnpm teste:treino` falhar:
  atualize o roteiro em `treino-roteiros.ts` e rode `pnpm treino:documentos`.
- Migração 0067 (só adiciona): `treino_ambiente` e `treino_registro` nascem também no banco real, vazias para sempre
  (o gatilho recusa gravar nelas fora de um banco de treino).

## Critério de aceite e evidência
- `pnpm teste:treino`: as 43 tarefas dos 10 roteiros feitas na tela do treino; cada pessoa marca em Meu treino e o
  gerente vê "10 de 10 cargos completos"; a faixa em todas as telas do catálogo, na entrada, no tablet da cozinha, numa
  janela aberta e na loja; Pix e nota só no simulador.
- `packages/dominio/testes/treino.teste.ts` (PostgreSQL real): a trava (produção, banco real, sem marca), o banco da
  operação sem nenhuma mudança depois de semear o treino, Pix e nota só no simulador, o registro com autor e hora, o
  acompanhamento com permissão e quem já fez sobrevivendo ao zerar.
- `bash infra/homologacao/treino/ensaio-treino.sh` (no CI, no "Ensaio da homologação (Docker)"): o `erp treino` de
  verdade em Docker, com a faixa, o worker, a porta pelo Caddy (401 sem a senha), a recusa de ligar num banco que não é
  de treino, o `ligar` com banco existente passando pelas migrações e quem já fez sobrevivendo ao zerar, também com o
  treino desligado e quando guardar falha (o zerar para sem apagar).
- Pronto da E24 (ação do responsável): o treino ligado no servidor e cada cargo com "Feito" em Quem já fez o roteiro.
