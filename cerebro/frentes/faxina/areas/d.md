# Faxina, letra d: totem e TV de senhas (levantamento de 25/12/2026, sobre a main e1098b4)

Resumo: a área é nova e bem organizada; há pouca gordura de verdade. O valor maior está nos **defeitos** da ligação das telas
à fonte REAL (DF1 a DF8 e DF10), que hoje não aparecem porque a homologação usa a fonte fictícia; o DF9 já vale hoje. Eles devem ser corrigidos antes ou
dentro do PR que liga as telas (T3a). Eles mudam comportamento, então não são "faxina": precisam de PR próprio.
Nenhum arquivo de `apps/totem/app` nem de `apps/totem/servidor` está em PR aberto; `apps/totem/fonte/tipos.ts` e
`packages/dominio/src/totem-pedido*.ts` estão no **481**.

## Itens de faxina

### D1. Peças de rede copiadas entre loja e totem (resposta, erro, origem, corpo pequeno)
- Onde: `apps/loja/src/servidor/http.ts:9-25,80-111`; `apps/totem/servidor/http.ts:8-24,43-74`. Parecida, não igual: `apps/gestao/src/servidor/http.ts`.
- Hoje: a leitura do corpo com teto (32 linhas) e a tabela de códigos de erro são cópias. Ficaria: um arquivo comum aos dois; loja e totem ficam só com o que é deles (motivo público, cookie, frase do erro).
- Prova: `diff` do trecho da leitura do corpo: só o comentário muda. O comentário do totem diz "as mesmas da loja". Diferenças reais a preservar: o totem SEMPRE exige a origem e a loja só quando pedido; as frases de erro interno; `motivo` só na loja; o IP (ver DF9).
- Melhora: menos erro (correção de segurança feita num só lugar) e menos código. | Risco: médio, porque é a porta pública. | Regra crítica: SIM, área pública.
- Tamanho: P (somem cerca de 55 linhas). | Conflito: loja e totem livres; o arquivo da gestão está no **467** (não mexer nele). | Muda comportamento: não, mantendo as diferenças acima.
- Recomendação: **fazer**, só loja e totem.

### D2. "Avisar no celular": a mesma conversa com o navegador em três telas
- Onde: `apps/loja/app/entrar/OfertasNoCelular.tsx:18-31,68-88`; `apps/loja/app/pedido/[segredo]/AvisarNoCelular.tsx:33-52,118-139`; `apps/gestao/app/entregas/AvisosNoCelular.tsx:17-30`.
- Hoje: três cópias de `deBase64url`, `mesmaChave` e `servicoPronto`; nas duas da loja, também "pedir permissão e refazer a inscrição quando a chave mudou". Ficaria: um arquivo pequeno na loja (`avisos-do-navegador.ts`) com essas funções; a da gestão pode vir depois.
- Prova: li as três; as funções são iguais (só quebra de linha diferente). As telas em volta são diferentes e devem continuar separadas.
- Melhora: menos erro, menos código. | Risco: baixo a médio (teste de tela não cobre todos os celulares). | Regra crítica: área pública (loja).
- Tamanho: P (somem cerca de 45 linhas). | Conflito: livre. | Muda comportamento: não.
- Recomendação: **fazer**.

### D3. Janela "Escolher" (tamanho, combo, adicionais) duplicada entre o cardápio online e a mesa
- Onde: `apps/loja/app/cardapio/Loja.tsx`, função `Escolher` (linha 1224 em diante); `apps/loja/app/mesa/[codigo]/Mesa.tsx`, função `Escolher` (linha 497 à 592).
- Hoje: cerca de 110 linhas repetidas. Trocando o prefixo das classes, sobram umas 35 diferenças por lado, pequenas. Ficaria: a parte que guarda as escolhas (tamanho, combo, adicionais) numa função comum, e cada tela com o próprio desenho.
- Diferenças que existem hoje: a da loja põe o foco no título e fecha com Esc (a da mesa não); "acabou" x "esgotado"; observação até 140 x 200 letras; botão travado enquanto ocupado só na mesa.
- Melhora: menos erro (regra nova de adicional entra uma vez). | Risco: médio (tela pública de pedido). | Regra crítica: área pública; o preço da tela é estimativa, o servidor confere.
- Tamanho: M (somem cerca de 30 linhas juntando só a lógica; 80 juntando também a tela). | Conflito: livre. | Muda comportamento: não, se as diferenças forem mantidas; unificar textos, foco e Esc mudaria.
- Recomendação: **talvez** (só a lógica). O totem NÃO entra: a tela dele é outra e usa outro formato.

### D4. "Recomeçar" e "Cancelar pedido" do totem são a mesma ação escrita duas vezes
- Onde: `apps/totem/app/Totem.tsx:504-509` e `:524-529`; tipos em `apps/totem/app/contexto.tsx`.
- Hoje: duas funções com as mesmas 4 linhas. Ficaria: uma só, usada pelos dois botões.
- Prova: comparação linha a linha: idênticas. | Melhora: menos erro (a correção do DF3 entra num lugar só). | Risco: baixo. | Regra crítica: encosta em cancelar o Pix (só a tela).
- Tamanho: P (some cerca de 6 linhas). | Conflito: livre. | Muda comportamento: não.
- Recomendação: **fazer**, junto com D5.

### D5. Miudezas do totem (um PR só)
- `apps/totem/app/Totem.tsx:119-125` e `app/painel/Painel.tsx:60-66`: o mesmo ajuste de escala; vira uma função com largura e altura.
- `app/telas/Pronto.tsx:18` repete `horaCurta`, que já existe em `app/senha-pronta.ts:26` e o arquivo já importa de lá.
- `app/telas/Pagar.tsx:42-44,52-54`: a seta desenhada à mão duas vezes; o ícone `seta` existe em `app/icones.tsx` com o mesmo traço (conferir a foto antes e depois).
- `app/telas/Mesa.tsx` (TelaConfirmarMesa) escreve "a bancada / a mesa N" à mão; `nomeDoLugar` já faz.
- `servidor/rotas.ts`: a frase "O totem do cookie (recusa e registra...)" está solta em cima de `unidadeDoServidor`, repetida no lugar certo mais abaixo; e o comentário de LIMITES diz "a cada 3 s (20 por minuto)", mas a tela pergunta a cada 2 s (30 por minuto; o limite de 60 atende).
- `app/totem.css:42` (`--escura-ok`) e `packages/interface/src/tema.css:164` (`--totem-escura-ok`): cor que ninguém usa.
- Melhora: menos código, comentário certo. | Risco: baixo. | Regra crítica: não. | Tamanho: P (cerca de 25 linhas). | Conflito: livre. | Muda comportamento: não. | Recomendação: **fazer**.

### D6. Peças visuais sem uso no pacote comum
- Onde: `packages/interface/src/ItemDeLista.tsx:10-40` (só a função `ItemDeLista`; `SecaoDoItem` e `GrupoDeChips` são usadas); estilo `.erp-item*` em `packages/interface/src/tema.css:994-1043`, `apps/gestao/app/balcao.css:294-302,311-312` e `apps/gestao/app/cadastros/ingredientes.css:10,32`; `packages/interface/src/EmConstrucao.tsx` com `Provisoria` em `apps/loja/app/casca.tsx:24-40` e o estilo `tema.css:704-710`; `.erp-pagina` (`tema.css:511-515`) e `.erp-numeros` (`:316`); `quantidadeComUnidade` só precisa ser interna.
- Prova: procurei cada nome em todos os aplicativos: `ItemDeLista` não é importado; `EmConstrucao` só é usado por `Provisoria`, que ninguém usa. O "em construção" da gestão é outro (`cx-em-construcao`).
- Melhora: menos código. | Risco: baixo. | Regra crítica: não. | Tamanho: P (somem cerca de 130 linhas). | Conflito: livre. | Muda comportamento: não.
- Atenção: em `ingredientes.css` só sai a metade `.erp-item`; o `> article` da mesma linha fica.
- Recomendação: **fazer**.

### D7. Dependência sem uso
- Onde: `packages/interface/package.json:18` (`@types/react-dom`). Prova: nenhum arquivo do pacote usa react-dom; knip concorda. Falta rodar `pnpm tipos` sem ela.
- Risco: baixo. | Regra crítica: não. | Tamanho: P (1 linha e o arquivo de travas). | Conflito: livre. | Muda comportamento: não. | Recomendação: **fazer**, junto com D6.

### D8. A fonte real do totem depende do arquivo de exemplo
- Onde: `apps/totem/fonte/servidor.ts:11` importa `turnoDoRelogio` de `apps/totem/fonte/ficticia.ts:76`; os 4 títulos do turno estão em `fonte/servidor.ts:82-87` e em `fonte/dados-ficticios.ts`.
- Hoje: a fonte de verdade puxa código do exemplo. Ficaria: `fonte/turno.ts` com o turno e os títulos, usado pelas duas. Assim a fictícia poderá sair um dia sem quebrar a real.
- Melhora: menos erro, prepara a troca já planejada. | Risco: baixo. | Regra crítica: não. | Tamanho: P. | Conflito: livre. | Muda comportamento: não.
- Recomendação: **fazer** (antes do T3a).

### D9. O formato do servidor está copiado à mão na fonte do totem
- Onde: `apps/totem/fonte/servidor.ts:35-67` x `packages/dominio/src/totem-pedido-comum.ts:17-69`; `fonte/tipos.ts` (EstadoDoAparelho) e `fonte/batimento.ts` (30 s) x `packages/dominio/src/totens-comum.ts`.
- Hoje: se o servidor mudar um campo, a tela não acusa. Ficaria: importar só os TIPOS do domínio (nada vai para o navegador).
- É proposital: `apps/totem/testes/telas.teste.ts` proíbe tela e fonte de importar o domínio. Teria de aceitar só `import type`.
- Melhora: menos erro. | Risco: baixo. | Regra crítica: não diretamente (o formato do pagamento passa aqui). | Tamanho: P (somem cerca de 30 linhas). | Conflito: **481** (tipos.ts e totem-pedido-comum.ts). | Muda comportamento: não, mas afrouxa uma regra de teste.
- Recomendação: **talvez**, depois do 481 e com o "ok" para mudar a trava.

### D10. O arquivo principal do totem faz coisas demais
- Onde: `apps/totem/app/Totem.tsx` (618 linhas): navegação, carrinho, mesa, Pix, conta do app, inatividade e rede; 4 valores guardados em dobro (estado e referência); `app/contexto.tsx` repete a lista inteira (mudar uma ação obriga a mexer em 3 lugares).
- Ficaria: a conta do app (cerca de 150 linhas) e o Pix em arquivos próprios, sem mudar as telas.
- Melhora: menos erro. | Risco: médio (relógios de 2 s, 5 s, 15 s e 90 s conversam entre si). | Regra crítica: encosta em pagamento e dados pessoais (só tela). | Tamanho: M (não some código, separa). | Conflito: livre hoje; o T3a vai mexer nele. | Muda comportamento: não.
- Recomendação: **talvez**: fazer logo antes do T3a, com DF1 a DF4 já corrigidos e testados.

### D11. Formatar dinheiro: a mesma conta em vários lugares
- Onde: `apps/totem/app/comum.tsx:9` (`reais`), `packages/dominio/src/caixa-comum.ts:31` (`reais`), `packages/dominio/src/produtos-comum.ts:293` (`textoDosCentavos`): iguais. Variações: `loja-pagamento-comum.ts:110`, `convenios-comum.ts:222`, `clube-comum.ts:205` (esta sem o ponto do milhar: "R$ 1234,50").
- Ficaria: no domínio, um nome só (o outro vira apelido). O do totem fica como está enquanto valer a trava do D9.
- Melhora: menos erro. | Risco: baixo. | Regra crítica: dinheiro, só o texto. | Tamanho: P. | Conflito: livre nesses arquivos. | Muda comportamento: não para as iguais; a do Clube mudaria o texto acima de R$ 999,99.
- Recomendação: **talvez** (juntar com a área a).

### D12. Não vale mexer
- **Cabeçalhos de segurança repetidos em 4 `next.config.ts`** (cerca de 30 linhas cada): cada aplicativo explica o que é dele (site tem YouTube, gestão tem outras fontes) e cada um tem teste próprio. Juntar faria um erro atingir os 4 de uma vez. Não vale.
- **Cores do escuro em `tema.css` e `publico.css`** (40 linhas): proposital (um é por escolha, outro é pelo aparelho) e `cores.teste.ts` confere que são iguais. Não vale.
- **`totem.css` (2.435 linhas)**: conferi as 204 classes: todas usadas, sem regra repetida grande. Não vale.
- **Fonte fictícia, painel fictício, fotos de exemplo, `cartao`, `EstadoDoAparelho`, `batimento` vazio**: esperam etapas já planejadas (T3a, T4, T5, H29). Não é código morto.
- **`totens.ts`, `ajuste.ts` (cartões da TV)**: lidos; claros, sem sobra. Não vale.
- **Nomes exportados sem uso fora do arquivo** (lista do knip em `apps/totem`): sem ganho. Não vale.
- **Imagens da marca repetidas em loja e totem**: cada aplicativo do Next precisa da sua pasta pública. Não vale.

## Defeitos suspeitos
Reproduzidos no navegador com a fonte REAL ligada (`NEXT_PUBLIC_TOTEM_FONTE=servidor`) e respostas do servidor imitadas
(roteiro em `d/repro.mjs`). No ar de homologação a fonte é a fictícia, então ninguém vê hoje. Procurei no cérebro (frentes do
totem e diários de 20/12 em diante) e não achei registro destes.

- **DF1. Pix vencido ou trocado: "Gerar novo Pix" nunca funciona. GRAVE.** `apps/totem/fonte/servidor.ts:300-303` guarda uma chave por pedido, e o pedido da tela não muda; o servidor (`packages/dominio/src/totem-pedido.ts`, trecho "repetido" do `pagarNoTotem`) recusa a chave cuja cobrança já acabou. Cenário: o Pix vence e o cliente toca "Gerar novo Pix", ou toca "Trocar a forma de pagar" e volta ao Pix. Resultado visto: "Este pedido já foi feito. Recomece o pedido." nas duas; o cliente perde o carrinho. Tela reproduzida; a recusa do servidor foi lida no código e imitada, não rodada no banco.
- **DF2. A internet pisca durante o Pix e o cliente fica sem a senha. GRAVE.** `apps/totem/app/Totem.tsx`, efeito "H6: sem internet": cai para "fora do ar" e, ao voltar, zera tudo e vai ao descanso, sem perguntar pela cobrança nem cancelá-la. Visto: o servidor já dizia "pago, senha 047" e o totem ficou no descanso, sem nenhuma consulta. O pedido vai para a cozinha e ninguém sabe a senha; se ainda não pagou, o QR fotografado continua valendo. A reserva fica presa até o prazo.
- **DF3. "Pedido cancelado. Nada foi cobrado." para quem já pagou. GRAVE.** `Totem.tsx`, `soltarCobranca` (ignora qualquer resposta) e `cancelarPedido`/`recomecar`/`trocarFormaDePagar`. O servidor responde "já foi pago, o pedido vai para a cozinha" (H42) e a tela joga fora. Cenário: paga e toca Cancelar antes dos 2 s da consulta. Visto na tela. Consequência: pedido pago sem senha; em "Trocar a forma" pode pagar duas vezes.
- **DF4. Loja fechada ao ligar: o totem fica "fora do ar" até alguém reiniciar. GRAVE para a operação.** `Totem.tsx`, `carregar` só roda ao abrir e ao voltar ao descanso; `TelaSemRede` não tem botão nem tenta de novo; só o evento "a rede voltou" tira de lá. Visto: 40 s depois de a loja abrir, continuava fora do ar. O mesmo vale para uma falha passageira do servidor (revisão ou cardápio com erro). A tela ainda diz "Já avisamos a equipe", e nada avisa.
- **DF5. Descanso com o turno e o cardápio parados. MÉDIO.** Mesma causa do DF4: o totem parado da manhã até o almoço continua com o cardápio e o título da manhã até alguém usar. O servidor confere na revisão, então não vende errado; mostra errado. Só lido.
- **DF6. Frase de alergia sem sentido. MÉDIO, segurança alimentar.** `apps/totem/fonte/servidor.ts:183` junta com `apps/totem/app/comum.tsx:182` e sai: "Contém Conforme a escolha se pedir leite ou glúten." Visto. O certo seria dizer que pode conter leite ou glúten conforme a escolha. Na folha "Combina com" (`curto`), quando já há "Contém X", os alérgenos opcionais nem aparecem (`comum.tsx:168,189`; só lido).
- **DF7. Observação cortada sem avisar. MÉDIO, segurança alimentar.** `app/telas/Nome.tsx:8` deixa escrever 200 letras; `fonte/servidor.ts:165` corta em 140, já contando o "Sem: ...". Visto: digitou 200, enviou 140. Um "tenho alergia a..." no fim some para a cozinha.
- **DF8. Adicional "opcional, até 1" não dá para desmarcar. MÉDIO.** `app/telas/Produto.tsx`, função `escolher`: com máximo 1, o segundo toque marca de novo. Visto: bacon de R$ 5,00 continuou no preço depois de tocar outra vez; só sai voltando ao cardápio.
- **DF9. Limite de quem tenta entrar sem ser totem. MÉDIO, área pública.** (a) `apps/totem/servidor/rotas.ts`, `doTotem`: `exigirTotem` vem antes de `limitar`; cada pedido sem cookie grava uma linha na auditoria (`totem_acesso_recusado`, migração 0118, sem limite). O comentário de `totens.ts` diz que o limite da rota impede isso, mas não impede: um curioso pode encher a auditoria. As rotas já respondem na homologação. (b) `apps/totem/servidor/http.ts`, `ipDe`: não agrupa IPv6 em /64 como a loja (`apps/loja/src/servidor/http.ts`); com IPv6, uma pessoa troca de endereço, chega ao teto de 500 tentativas em 15 minutos e trava o pareamento de todos. Só lidos.
- **DF10. "Pagar" respondendo depois que o pedido foi zerado. BAIXO.** `Totem.tsx`, `pagarComPix`: se o cliente toca Recomeçar enquanto o Pix é gerado, a resposta chega depois e abre a tela do Pix com pedido vazio. Só lido.

## O que NÃO olhei
- Motor de pagamento do totem por dentro (área c): `totem-pedido.ts` foi lido só para confirmar DF1 e DF3. Lá, `revisar` repete cerca de 24 linhas de `loja-online.ts:387-410` (arquivos nos PRs 481 e 470).
- Testes do domínio (g); permissões e consultas do banco (f). `totem-conta.ts` só de passagem.
- Não rodei a suíte, nem banco real, nem aparelho de verdade; não medi velocidade (não vi lentidão nem consulta repetida nas telas).
- `apps/loja`: só cardápio, mesa, avisos, conta, conectar ao totem e as peças de rede.
