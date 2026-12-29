# Visual Balcão: a identidade de toda tela da gestão

> **Alterado pela decisão 0042 (07/12/2026, layout novo da gestão).** A identidade Balcão (cores da
> marca, letras, cantos, linhas finas, gaveta à direita, um botão forte por tela) **fica**. A organização
> **muda**: menu agrupado para quem usa a gestão inteira, tela Hoje como entrada, barra de baixo fixa no
> celular, cores de situação com palavra e **4 modelos de tela**. As telas aprovadas estão em
> `cerebro/frentes/layout-gestao/` (README com os ajustes de cada uma). O protótipo A
> (`cerebro/frentes/visual-limpo/prototipos.html`) continua valendo para o acabamento das peças.

Pedido do responsável (25/11/2026): "o que você me apresentou vira a identidade da marca para todas
as abas que forem criadas", "quero exatamente igual ao protótipo". Decisões 0028 e 0042.

## Onde está
- `apps/gestao/app/balcao.css`: o acabamento de tudo (botões, campos, cartões, listas, selos, abas,
  tabelas, avisos, janela em gaveta, barra de ferramentas). Vale sozinho para toda tela dentro da casca.
- `apps/gestao/app/Casca.tsx`: escolhe o menu pelo cargo ativo.
  - **Menu agrupado** (`MenuDaGestao.tsx`, `menu-da-gestao.css`; catálogo em
    `packages/dominio/src/menu-da-gestao.ts`): sócio investidor, sócio gerente, administrador, gerente e
    supervisor.
  - **Menu simples dos aplicativos de função** (`Menu.tsx` = trilho, `BarraDeBaixo.tsx`; catálogo em
    `packages/dominio/src/aplicativos.ts`): caixa, atendente, cozinha, motoboy, financeiro, contador.
- `TopoDaTela.tsx` (topo: nome da tela, grupo · pessoa, cargo, relógio, tema, sino e conta).
- `apps/gestao/app/base-das-telas.css`: o estilo **base** que várias telas usam (`hor-tela`, seção, abas, formulário, vazio), carregado
  no layout raiz para toda tela. O que é de uma tela só fica no CSS da pasta dela, que a página importa (o teste
  `estilos-das-telas.teste.ts` falha se faltar).
- `apps/gestao/app/pecas/`: as peças comuns que não são da lista: `JanelaModal` (a gaveta), `AvisoComDesfazer` e `Abas`.
- `apps/gestao/app/sem-casca.css`: o acabamento Balcão das telas fora da casca (Entrar, Segundo fator, tablet da estação), pela
  classe `sem-casca` (decisão 0042, parte 12b).
- `packages/interface/src/tema.css`: cores e tokens, inclusive as situações (`--situacao-*`) e o item
  aberto do menu (`--menu-ativo-*`). Componente de selo de situação: `SeloDeSituacao` (`@erp/interface`).

## O menu (decisão 0042)
1. **Grupos:** Hoje, Vendas e caixa, Cozinha e estoque, Cardápio, Pessoas, Relatórios, Configurações.
   Cada item só aparece se o cargo tem a ação da matriz (a mesma que a página confere no servidor).
   **Aba nova da Gestão: só em `menu-da-gestao.ts`** (o aplicativo Gestão é montado dele). Só a tela que um aplicativo de
   função também usa entra em `aplicativos.ts`. Nenhuma tela monta menu próprio.
2. **No topo do menu, Favoritos** (a pessoa marca a estrela no item) e, depois dos grupos, **Visitados por
   último** (os 3 últimos). **Arrumar o menu** esconde ou mostra itens só no menu da pessoa (a tela continua
   no endereço). Tudo guardado por pessoa no banco.
3. **Celular (até 640 px):** barra de baixo fixa com **Hoje, Alertas, Buscar, ★ e Mais**. ★ = primeiro
   favorito (sem favorito, Estoque; para o supervisor, Novo pedido). **Mais** abre o menu agrupado em tela cheia.
   **Alertas** abre a central de alertas (`/avisos`) e **Buscar** abre a busca geral (parte 3).
4. **Busca geral (Ctrl+K) e sino:** em toda tela, o topo tem "Buscar" (Ctrl+K; no celular, a lupa dos
   aplicativos de função) e o sino, que leva à central de alertas. Nenhuma tela monta busca ou sino próprios.
5. **Item aberto** em fundo marrom suave (`--menu-ativo-fundo`), nunca laranja. **Um só laranja forte por
   tela: o botão principal.**

## Os 4 modelos de tela (decisão 0042)
Toda tela da gestão é um destes. O inventário (qual tela, qual parte, qual modelo) está na decisão 0042.
1. **Lista padrão:** topo com o título, a frase e os botões (secundário, depois o principal); abas de visões
   salvas com contagem; barra com busca, filtros em chips e "Colunas"; tabela limpa com ordenação; seleção em
   massa com "N selecionados: ações… Desfazer"; a linha abre a gaveta; estados de carregando, vazio e erro; no
   celular, cartões, abas que rolam e o "+" flutuante, com espaço no fim da lista. Use os componentes de
   `apps/gestao/app/lista-padrao/` (abaixo). Exemplo: Produtos.
2. **Gaveta:** cadastro e detalhe abrem à direita (`<dialog className="janela">`; no celular sobe de
   baixo), nunca numa página nova. "Salvar" é o botão forte da gaveta; com ela fechada, o botão forte volta a
   ser o da tela. O que é sério (ficha, fechamento, permissões) tem **revisar antes de salvar**, mostrando só
   o que mudou. Exemplo: ficha técnica.
3. **Configurações num lugar só:** uma tela com seções, busca dentro das configurações, blocos de título e
   explicação mais o campo, e a barra "Alterações não salvas". Exemplo: Configurações › Caixa
   (`/configuracoes?secao=caixa`, `apps/gestao/app/configuracoes/SecaoCaixa.tsx`; peças abaixo).
4. **Painel:** números do período com comparação (ontem, mesmo dia da semana passada), gráficos simples
   (barras e linhas; nada de pizza, velocímetro ou 3D), filtro rápido de período e tocar no número para o
   detalhe. Exemplos: Hoje, Relatório de vendas. Barras em CSS ou SVG, sem biblioteca, nas cores
   `--grafico-atual` (o período) e `--grafico-anterior` (a comparação), sempre com legenda, valor ao passar o
   mouse e uma tabela para leitor de tela (exemplo: `apps/gestao/app/painel-hoje/GraficoDeVendas.tsx`). Peças
   abaixo ("Painel: as peças", parte 10); exemplo completo: `apps/gestao/app/relatorios/vendas/`.

## Lista padrão: os componentes (decisão 0042, parte 4)
Tudo em `apps/gestao/app/lista-padrao/` (`import { ... } from "../../lista-padrao"`), estilo em `lista-padrao.css`
(já carregado no layout raiz). Exemplo completo: `apps/gestao/app/cadastros/produtos/ListaDeProdutos.tsx`. Nenhum
componente tem regra: a tela diz o que é cada visão, filtro, coluna e ação; o servidor confere de novo.
Outros exemplos (parte 6): lista sem ação em massa, com a gaveta de antes (`estoque/PainelDoEstoque.tsx`); lista paginada
pelo servidor, sem contagem nas visões (`estoque/compras/ListaDeEntradas.tsx`); e seleção que abre uma gaveta só de leitura,
com números do topo em cartões (`estoque/compras/Reposicao.tsx`, os pedidos por fornecedor).
Parte 7: lista com duas visões e um bloco embaixo, gaveta só de leitura com o rodapé de uma ação séria (conferir com
justificativa) e selos de dinheiro com a palavra (`fechamentos-do-caixa/FechamentosDoCaixa.tsx` e `cofre/Cofre.tsx`; os selos
em `fechamentos-do-caixa/comum.tsx`).
Parte 9: lista de pessoas com **iniciais** no lugar da foto, cargos em pílula e "último acesso", e uma gaveta com ações que gravam
na hora (sem "Salvar" único; a ação séria, Desligar, é clara com a letra vermelha e pede confirmação antes do botão forte)
(`funcionarios/Funcionarios.tsx`). A tela só esconde o que o servidor recusaria (ex.: só os cargos que o cargo ativo dá) e diz
por quê numa frase. **Tabela só de leitura gerada da matriz** (`funcionarios/TabelaDosCargos.tsx`): "Pode / Não pode" com o
ícone e a palavra, grupos em linhas de título, primeira coluna parada ao rolar para o lado e, no celular, uma aba por coluna.
Os valores vêm do servidor (nunca escritos na tela).
Parte 11a (os cadastros): cinco listas no mesmo molde, com `NomeQueAbre` e `CartaoQueAbre` (`cadastros/Ingredientes.tsx`,
`adicionais/ListaDeGrupos.tsx`, `categorias/ListaDeCategorias.tsx`, `embalagens/CatalogoDeEmbalagens.tsx` e
`fornecedores/Fornecedores.tsx`; o estilo comum dos cadastros em `cadastros/cadastros-lista.css`). Interruptor na lista só onde a
rota já muda só o "ativo" (categorias, adicionais e embalagens); quem só vê pode abrir a gaveta para ler ("Ver X", sem campos nem
Salvar), quando ela tem algo que a lista não mostra (o horário da categoria). Gaveta com abas cujo conteúdo grava na hora (ex.:
Embalagens e Alergênicos do ingrediente, Horário da categoria): o "Salvar" do rodapé só aparece na aba do formulário.
A tela de importar é o modelo gaveta (passos à esquerda, resumo fixo com o botão forte à direita): `cadastros/importar/`.
Parte 11b (nenhuma peça nova): lista só de leitura sem gaveta, com um chip que vai na rota (`alteracoes/Alteracoes.tsx`); lista
paginada pelo servidor com visões sem contagem, os filtros que vão na rota numa gaveta aberta por um botão **na barra** (no celular o
topo esconde os botões) e uma gaveta só de leitura com o registro inteiro (`auditoria/Auditoria.tsx`); gaveta de detalhe só de
leitura mais a gaveta do formulário de criar (`comunicados/Comunicados.tsx`); gaveta de detalhe com uma ação forte no rodapé
(`empresas/Empresas.tsx`); listas dentro de uma aba de uma tela de regras (`clube/AbaPontos.tsx` e `clube/AbaCampanhas.tsx`). Uma
página fora de `cadastros/` que usa a gaveta importa `cadastros/ingredientes.css` (o estilo da janela) e `cadastros-lista.css`.
Parte 12b (atendente e cozinha): Meus pedidos na lista padrão com o nome do pedido como link para outra página (não gaveta) e
cartões com "Abrir" embaixo (`atendimento/pedidos/MeusPedidos.tsx`); a lista padrão dentro de um bloco do painel
(`producao/OQueEstaAVenda.tsx`); janelas de um fluxo rápido como gaveta da lista padrão, com o botão forte no rodapé ligado ao
formulário (`form`) e o que falta escolher ao lado dele (`atendimento/novo-pedido/RodapeDaJanela.tsx`). **Telas sem casca**
(Entrar, Segundo fator e o tablet da estação): a classe `sem-casca` no elemento de fora traz o mesmo acabamento de `balcao.css`
(`sem-casca.css`); o tablet tem o próprio estilo em `estacao/estacao.css` (letra maior, faixas de cor por dentro, sem borda grossa).
Minha conta é o modelo Configurações sem o menu de seções: o `Bloco` de `configuracoes/contexto.tsx` dentro de um `cfg-cartao`
(`minha-conta/page.tsx`).
Parte 12a (aplicativos de função do caixa e do motoboy): o **menu simples** continua (trilho e barra de baixo), mas a tela segue a
identidade nova com as mesmas peças. Tela de operação rápida: os botões do topo **à vista também no celular** (a `lp-topo__acoes`
some no celular; use uma barra própria, ex.: `.cx-acoes`), passos numerados com o **resumo fixo e o forte** à direita (Início do
turno), lista padrão com a primeira linha urgente como o único forte (Receber) e a gaveta com o **forte de cada passo no rodapé**
(um portal para o rodapé, com `form=` no botão: `caixa/receber/FormularioDeReceber.tsx`). Estilo em `caixa/caixa.css` (prefixo `cx-`).
Telas faltantes (nenhuma peça nova): lista padrão **montada no servidor**, quando a leitura não tem rota (a página do servidor
chama o domínio; a lista só troca o endereço com `router.push` dentro de `useTransition`, que dá o "carregando"; a falha que não
é recusa do domínio vira "Tentar de novo" com `router.refresh()`): `historico/ListaDoHistorico.tsx`. A gaveta de detalhe também
pode ficar no endereço (`?pedido=`): o endereço antigo do detalhe redireciona para a lista com a gaveta aberta, e o topo e o menu
ficam certos sem mexer na casca. O que não precisa de dado novo (fechar a gaveta, a página de 50 de uma lista que já está toda na
tela) muda o endereço com `window.history.pushState`/`replaceState`, sem nova leitura (o Next acompanha em `useSearchParams`). Filtros de digitar numa gaveta aberta por chips na barra (`historico/FiltrosDoHistorico.tsx`).
**Cartões com ação:** `CartaoQueAbre` sem `aoAbrir`, o selo no `lado` e os botões no `depois`, com o forte só no primeiro
(`autorizacoes/Autorizacoes.tsx`). Data desenhada no servidor e no navegador: montada peça por peça (`quando` em
`historico/comum.ts`), para os dois textos serem iguais.

| Peça | Para quê | Principais props |
|---|---|---|
| `TopoDaLista` | h1 (o topo da casca o esconde quando repete), a frase curta e os botões | `titulo`, `intro`, `acoes` (secundário primeiro, principal por último) |
| `AbasDeVisoes` | visões salvas em abas com o número; setas, Home e End; rolam no celular | `rotulo`, `visoes: {id, nome, contagem?}[]`, `atual`, `aoEscolher`, `controla` (id da lista) |
| `BarraDaLista` | a linha da busca e dos chips; `direita` para o "Colunas" | `children`, `direita` |
| `BuscaDaLista` | a busca (lupa, nome e "ex.:" dentro) | `valor`, `aoMudar`, `rotulo`, `exemplo`, `id?` e `atalho?` (para a tecla que leva o foco até ela) |
| `ChipDeFiltro` | "Categoria ▾"; escolhido vira "Categoria: Bebidas" | `rotulo`, `opcoes: {valor, texto}[]`, `valor` ("" = todos), `aoMudar`, `todosTexto` |
| `BotaoColunas` | liga e desliga colunas (as fixas ficam) | `colunas: {id, titulo, visivel, fixa?}[]`, `aoMudar(id, visivel)` |
| `TabelaPadrao<T>` | tabela limpa, ordenação (`aria-sort`), seleção, a linha abre a gaveta | `rotulo`, `id`, `colunas: ColunaDaLista<T>[]`, `linhas`, `chave`, `ordem`, `aoOrdenar`, `selecao?`, `aoAbrir?`, `linhaAberta?`, `propsDaLinha?` |
| `ColunaDaLista<T>` | uma coluna | `id`, `titulo`, `celula(l)`, `ordenar?(l)` (com ela, ordena), `alinhar?`, `largura?`, `fixa?`, `escondidaPorPadrao?`, `tituloOculto?` |
| `ordenarLinhas`, `proximaOrdem` | ordena pela coluna (sem acento; nulo no fim); clique: sobe, desce, volta ao padrão | `(linhas, colunas, ordem)` |
| `CartoesDaLista<T>` | a lista no celular, em cartões | `rotulo`, `linhas`, `chave`, `cartao(l)`, `propsDaLinha?` |
| `BarraDeSelecao` | "N selecionados: ações… Desfazer" | `quantidade`, `acoes`, `aoLimpar`, `desfazer?: {aoDesfazer, ocupado?}`, `mensagem?` (anunciada) |
| `MenuDeEscolha` | ação que pede uma escolha (ex.: Mudar categoria) | `rotulo`, `opcoes`, `aoEscolher(valor)` |
| `Interruptor` | liga e desliga (papel "switch"); sem `aoMudar`, só mostra | `ligado`, `rotulo`, `aoMudar?`, `ocupado?` |
| `CaixaDeSelecao` | caixa de marcar sem `<input>` | `marcada`, `misto?`, `rotulo`, `aoMudar` |
| `Paginacao` | "1–50 de 128 produtos", página anterior e próxima | `pagina`, `total`, `porPagina`, `nome: [singular, plural]`, `aoMudar` |
| `EstadoDaLista` | carregando, erro com "Tentar de novo" e vazio com o próximo passo; senão a lista | `carregando`, `erro`, `vazio`, `textoCarregando`, `aoTentarDeNovo?`, `acao?`, `id?` (o id da lista, para o `aria-controls` das visões ter alvo também com a lista vazia) |
| `BotaoFlutuante` | o "+" do celular (a lista de cartões já deixa espaço no fim) | `rotulo`, `aoClicar` |
| `AbasDaGaveta`, `PainelDaAba` | abas dentro da gaveta (painéis ficam montados) | `abas`, `atual`, `aoEscolher`, `prefixo` / `id`, `atual`, `prefixo` |
| `usarPreferenciaDaLista` | visão, colunas e ordem por pessoa, neste aparelho (try/catch) | `(chave com o id da pessoa, padrao, validar)` |
| `usarCelular` | até 640 px: cartões e folha de baixo | — |
| `NomeQueAbre` | a primeira coluna: o nome que abre a gaveta (botão, para o teclado), com uma linha de apoio | `nome`, `rotulo` (ex.: "Editar X"), `aoAbrir?` (sem ele, só o texto), `detalhe?`, `inicio?` (miniatura ou ícone) |
| `CartaoQueAbre` | o cartão do celular que abre a gaveta | `titulo`, `rotulo`, `aoAbrir?`, `lado?` (interruptor ou selo, fora do botão), `depois?` (ações embaixo), `children` (as linhas) |
| `achaNaBusca`, `semAcento` | busca sem acento e sem maiúscula ("acucar" acha "Açúcar") | `(termo, ...textos)` / `(texto)` |
| `atalhoLivre` | atalho de tecla da lista só fora de campo, sem modificador e sem janela, menu ou popover aberto | `(evento do teclado)` |
| `validadorDePreferencias`, `PreferenciasDaLista` | o `validar` do `usarPreferenciaDaLista` (visão, colunas escondidas e ordem) | `(visoes, padrao)` |
| `colunasDaLista` | as colunas à vista e o que o `BotaoColunas` precisa | `(todas, prefs, setPrefs)` → `colunas`, `botaoColunas`: `<BotaoColunas {...botaoColunas} />` |
| `usarPagina` | 50 linhas por página e a volta à página 1 quando a chave do filtro muda | `(linhas, chaveDoFiltro, { inteira?, naPagina? })` → `daPagina`, `paginacao`: `<Paginacao {...paginacao} nome={[…]} />` |
| `usarMudancaDeFiltro` | outra ação quando o filtro muda (ex.: limpar a seleção) | `(chaveDoFiltro, aoMudar)` |

Gaveta da lista: `JanelaModal` com `className="lp-gaveta"`, `tituloVisivel` (foto e nome no alto), `topo` (as
`AbasDaGaveta`) e `rodape` (Cancelar e o Salvar, que é o forte; o "Novo" da tela vira secundário com a gaveta aberta).
Os campos ficam dentro de `<AjudaRecolhida>` (`Campo.tsx`): a ajuda vira um "?" ao lado do rótulo (a explicação continua
existindo e ligada ao campo, decisão 0012). Regras da lista: nada de `<input>` fora dos campos com ajuda (caixas e
interruptores são botões com papel); a seleção em massa só age no que está à vista (mudar filtro limpa a seleção);
ação em massa usa a função do domínio de um item, numa transação, com auditoria por item, e o "Desfazer" é uma gravação
nova (nada se apaga).

## Configurações num lugar só: as peças (decisão 0042, parte 8)
Tela única `/configuracoes` (`apps/gestao/app/configuracoes/`), com as seções **Caixa**, **Loja e horários**, **Cozinha e
previsão** e **Cardápio e site**. O catálogo (que seção junta quais telas e a ação da matriz de cada uma) é
`@erp/dominio/configuracoes` (`SECOES_DE_CONFIGURACOES`, `secoesDoCargo`): **cada seção pede a mesma ação da tela que ela
substituiu**, a página só mostra as seções do cargo e cada gravação usa a rota de sempre. Os endereços antigos
(`/ajustes-do-caixa`, `/turnos`...) redirecionam para a seção e rolam até a tela (`enderecoDaTela`).

| Peça | Para quê | Como usar |
|---|---|---|
| `Bloco` (`contexto.tsx`) | título e explicação à esquerda, campo à direita (no celular, um embaixo do outro); some quando a busca não acha | `id`, `titulo`, `explicacao`, `erro` (o erro do servidor, no próprio bloco), `largo` (listas e grades: o conteúdo embaixo, largura toda), `acao` (botão ao lado do título) |
| `usarPendencia` | põe o bloco na barra "Alterações não salvas" enquanto ele tiver mudança | `(id, título, mudou, salvar, descartar)`; `salvar` grava pela rota de sempre e devolve `true`, ou mostra o erro no bloco e devolve `false`. Devolve `true` dentro de Configurações (o bloco esconde o botão próprio) |
| `usarAvisoRapido` | o aviso que some sozinho, com "Desfazer", um só na tela | `(texto, { desfazer, focar })` |
| Barra "Alterações não salvas" | junta o que mudou em todas as seções; **Salvar** chama só as rotas dos blocos que mudaram, um por vez (o envio leva o que a rota pede: só o campo, quando ele é opcional na rota; senão, o bloco inteiro), e diz o que salvou ou o que falhou (e leva ao bloco com erro); **Descartar** volta tudo | vem da tela; no celular fica fixa embaixo no lugar da barra de baixo da casca |

Regras: o campo do bloco é o `Campo` de sempre (a explicação dele é a do bloco e fica ligada ao campo para o leitor de
tela; o "Ver exemplo" continua). O que é cadastro com janela própria (terminal, tipo de produção, data especial, pausa,
capacidade por turno, estação) **grava na hora**, como antes, com o aviso e o "Desfazer"; a barra é dos campos. Todas as
seções ficam montadas (as outras escondidas): trocar de seção ou buscar não perde o que não foi salvo, mas sair da seção
com mudança pergunta antes (**Salvar e ir**, **Descartar e ir**, **Continuar aqui**), e sair da tela também (link: a
mesma pergunta; fechar ou recarregar a aba: o aviso do navegador). Um só laranja: o Salvar da barra (os botões dos blocos
são secundários). Quem só lê vê o valor e quem pode mudar, com o nome real do cargo (`quemPode`, da matriz).

## Painel: as peças (decisão 0042, parte 10)
Tudo em `apps/gestao/app/painel/Painel.tsx` (estilo em `painel.css`, carregado pelo próprio componente). Exemplo completo:
Relatório de vendas (`apps/gestao/app/relatorios/vendas/TelaRelatorioDeVendas.tsx`, montado no servidor pela página); outros:
Custos do estoque (`estoque/custos/Relatorios.tsx`) e Consumo dos funcionários (`consumo-funcionarios/`). Nenhuma peça tem
regra nem faz conta de dinheiro: os números vêm prontos do servidor (a variação em décimos de ponto, `variacaoEmDecimos`).

| Peça | Para quê | Principais props |
|---|---|---|
| `PeriodosDoPainel` | filtro rápido de período em pílulas (no celular rolam para o lado, 48 px) | `opcoes: {id, texto, href? \| aoEscolher?, icone?}[]`, `atual`, `rotulo` |
| `NumerosDoPainel`, `NumeroDoPainel` | os números do período em cartões; com `aoAbrir`, o cartão inteiro é o botão do detalhe | `id`, `rotulo`, `icone`, `valor`, `variacao: {texto, bom: true \| false \| "neutro" \| null}`, `comparacao`, `apoio`, `aoAbrir` |
| `BlocoDoPainel` | um cartão com título e uma ação à direita (ex.: "Ver todos", "Baixar planilha") | `id`, `titulo`, `acao`, `testid` |
| `GraficoDeLinha` | a linha do período e a tracejada do anterior, em SVG; textos em HTML; valor ao passar o mouse; tabela para leitor de tela | `pontos: {rotulo, atual \| null, anterior?}[]`, `nomeAtual`, `nomeAnterior`, `comparar`, `formatar`, `formatarEixo`, `vazio`, `titulo` |
| `BarrasDoPainel` | barras deitadas (mais vendidos, perdas por motivo, valor por área); com `aoAbrir` na linha, ela vira o botão do detalhe | `rotulo`, `linhas: {chave, nome, valor, texto, apoio?, aoAbrir?}[]`, `cor: "atual" \| "neutra"` |
| `LinhaDoDetalhe`, `TopoDaGaveta` | linhas "nome ... valor" do detalhe e o alto da gaveta | `nome`, `valor`, `forte` / `olho`, `titulo` |

Regras do painel: o detalhe abre na gaveta (`JanelaModal` com `className="lp-gaveta pn-gaveta"`); o período personalizado
também (com a gaveta aberta, o botão forte da tela vira secundário). Variação: verde quando é bom, âmbar quando não é, azul
quando não é bom nem ruim, e sem selo quando não há base ("sem venda no período anterior"). No celular, uma coluna. Período
que pede outra permissão (ex.: Mês) nem aparece, e o servidor recusa pelo endereço.

**O número abre a origem (Painéis, decisão 0081):** todo número dos Painéis (`apps/gestao/app/relatorios/paineis/`) é um
botão; a gaveta `GavetaDaOrigem` lê a lista que forma o número em `/api/paineis/origem`, com o mesmo filtro do painel, e
mostra a soma da lista inteira (igual ao número), o período comparado e as páginas. O servidor manda só o que o cargo vê.

## Revisar antes de salvar (decisão 0042, parte 5)
O que é sério (receita, dinheiro, estoque) passa por dois passos na própria página: **1 Edição** e **2 Revisão**. Exemplo:
`apps/gestao/app/cadastros/fichas/EdicaoDaFicha.tsx`. Edição com os blocos à esquerda, o resumo fixo à direita e um rodapé
fixo com Cancelar e "Revisar e salvar" (o laranja). A revisão mostra **só o que mudou**, com o valor de antes ("120 g, era 100
g"), "Alterar" em cada parte, o efeito (ex.: versão nova; pedidos antigos continuam com a antiga) e o botão de salvar; **nada
mudou = avisa e não grava**. O "o que mudou" vem de uma função do domínio (ex.: `diferencaDaFicha`), nunca da tela, e o número
do resumo vem do servidor (ex.: a prévia `POST /api/fichas/previa`, que não grava). No celular, a página vira cartões e o resumo
vira uma faixa fixa embaixo com o botão.

## Peças comuns acertadas na conferência final (decisão 0042, seção "Conferência final")
- **Janela (gaveta) é global:** o estilo de `<dialog className="janela">` está em `apps/gestao/app/janela.css`, carregado no
  layout raiz (antes só em `cadastros/ingredientes.css`, e a gaveta abria sem estilo nas telas que não importavam essa folha).
  O fundo atrás da gaveta da lista padrão (`.lp-gaveta`) é quase transparente (8%, sem desfoque); a janela de pergunta
  e as outras janelas seguem com o fundo de 45%.
- **`JanelaModal`** aceita `textoDoFechar` (padrão "Fechar"). Use "Voltar" quando o botão forte também começa com "Fechar"
  (ex.: a gaveta "Fechar o caixa").
- **`Campo`** aceita `prefixo` e `sufixo` ("R$", "%", "min"): a unidade aparece dentro da caixa do campo.
- **Topo de página fora do menu:** a página passa `titulo` (ex.: "Minha conta", "Importar planilha") e/ou `pai` (o
  endereço do item do menu que fica aceso, ex.: a ficha aberta acende "Fichas técnicas") para a `Casca`. Nunca "Início"
  numa tela que não é o Início.
- **Tela recusada:** a casca mostra o menu e a barra de baixo do próprio aplicativo da pessoa e o topo "Sem acesso";
  nunca o menu vazio de um aplicativo que ela não tem. Quem tem mais de um aplicativo (sem barra de baixo nessa tela)
  ganha o botão "Voltar ao início".
- **Item de aplicativo condicionado:** em `aplicativos.ts`, `exigeUmaDe: [ações]` mostra o item só para quem tem ao
  menos uma delas, além da `acao` do item (ex.: Custos exige uma área do estoque, como o servidor).
- **Nomes no menu:** o nome comprido quebra em duas linhas (nunca "Consumo dos funcio…" nem palavra partida), no menu
  agrupado e no trilho dos aplicativos de função; no "Arrumar o menu" e na barra de baixo do celular vai o `curto` do
  catálogo (abreviação do mesmo nome, ex.: "Ingred."). O título da tela (h1) é o nome do item no menu de quem vê
  (`nome-da-tela.ts` quando os dois catálogos dão nomes diferentes).
- **Botão grande da barra de baixo** (Novo pedido): fica em cima do vão, pela coluna dele (`--colunas`/`--vao`), com
  qualquer número de itens; nunca no meio da tela por conta.
- **Erro de leitura com saída:** toda leitura que falha mostra o aviso e "Tentar de novo" (na lista, `EstadoDaLista`; nas
  seções de Configurações, `ErroDaLeitura` de `configuracoes/contexto.tsx`). Contagem de aba só depois de ler.
- **Escolhas em pílula** (Aberta, Igual à loja, Ingredientes/Produtos…): pílula de 1 px, a escolhida em marrom suave
  (`--menu-ativo-*`), nunca laranja cheio nem borda de 2 px. Dias, canais, datas e pausas são **linhas** com a linha fina,
  não cartões.
- **Topo fixo e rolagem:** o topo publica a altura dele em `--altura-topo`; coluna grudada (`sticky`) e
  `scroll-margin-top` usam essa variável para não passar por baixo dele.
- **Alvos da lista padrão:** ordenar, nome que abre e o "?" da ajuda com 44 px no computador e 48 no celular (a área de
  toque cresce com margem negativa, sem mudar o desenho).

## Situações (decisão 0042)
Verde = ok, âmbar = atenção, vermelho = urgente, azul = informação, cinza = inativo. **Sempre com a palavra
junto**, nunca só a cor: use `<SeloDeSituacao situacao="urgente">Falta R$ 20</SeloDeSituacao>`. Os selos
antigos (`Selo` com `sucesso`, `alerta`, `perigo`, `info`) seguem as mesmas variáveis. Contraste AA nos
dois modos (`packages/interface/testes/situacoes.teste.ts`).

## Como é uma tela
1. **Menu e barra de baixo vêm da casca.** A tela nunca monta menu próprio.
2. **Topo**: nome da tela, grupo · pessoa e o cargo em pílula; relógio, tema, sino e conta. Vem da casca.
   O `h1` da página com o mesmo nome da tela fica só para o leitor de tela (não repete).
3. **Logo abaixo**: uma frase curta que explica a tela (`<p className="hor-tela__intro">`).
4. O resto segue o modelo da tela (acima).
5. **Um botão forte por tela** (o principal). Os outros são claros, sem borda grossa.

## Medidas
- Espaço entre os blocos de uma tela: **12 px** (`--espaco-3`) em todas, igual ao da lista padrão, aberta direto ou pelo menu (decisão do
  responsável, 26/12/2026; teste `espaco-das-telas.spec.ts`).
- Letra: 15 px no texto, 14 px em botão e campo, 12-13 px em apoio, 11-12 px em versalete.
  Título da tela 16 px no topo; título de página até 22 px. Aplicativos de tablet (cozinha) usam a letra maior.
- Cantos: 16 px em cartão, 10 px em botão, 9 px em campo, pílula em chip e selo.
- Linhas: 1 px em `--cor-linha`. Campo com borda de 1 px em `--cor-borda` (contraste 3:1).
- Sombra: só a `--sombra-cartao` (contorno fino + sombra curta). Nada de sombra forte.
- Alvos: **44 px no computador, 48 px no celular** (`--alvo-controle`).

## Claro, escuro e letra grande (decisões 0030 e 0042)
Cada pessoa escolhe (sol/lua no topo; "Letra grande" no menu da conta). A tela não faz nada: use só
as variáveis do tema e medidas em rem, e ela funciona nos dois temas e nas duas letras. No escuro, o botão
principal é o laranja da marca (`#e77019`) com letra café escura; no claro, a brasa (`#b8470e`).

## Proibido
- Borda de 2 px em botão, campo ou cartão; cartão dentro de cartão; faixa escura no topo.
- Letra grande no conteúdo (título de página acima de 22 px, texto acima de 15 px).
- Cor escrita fora de `tema.css` (o teste `sem-cor-fixa` falha). Laranja/âmbar da logo como letra.
- Cor de situação sem palavra. Mais de um laranja forte na tela.
- Pizza, velocímetro ou gráfico 3D.
- Menu, topo ou layout próprio numa tela.

## Como conferir antes do PR
1. `pnpm teste:tela cascas.spec.ts` tira foto de cada tela em celular, tablet e computador
   (`apps/gestao/test-results/telas`). `menu-agrupado.spec.ts` confere o menu por cargo.
2. Fotos de antes e depois das telas combinadas, no claro e no escuro:
   `FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-do-layout.spec.ts` (na main e na branch), depois
   `pnpm exec tsx scripts/comparar-telas.ts <antes> <depois> <saida.html>` e ponha a página no PR.
   Compare também com as imagens aprovadas da frente `layout-gestao`.
3. Skill `tela-da-gestao` tem a receita passo a passo.
