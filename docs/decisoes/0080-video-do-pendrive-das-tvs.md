# 0080: o vídeo do pendrive das TVs de produtos (E34, escopo novo)

- Data: 29/12/2026
- Status: aceita (escopo e formato decididos pelo responsável em 29/12/2026). As hipóteses H1 a H6 abaixo aguardam o "ok"
  dele.
- Assunto da sessão: E34 (TVs e mídia), PR 1 do escopo novo. Plano: `cerebro/frentes/plano-e34-tvs-midia.md` (seção "Escopo
  novo").

## Contexto
**Fato (responsável, 29/12/2026):** no salão há 3 TVs. A maior, das senhas, é Smart TV e usa a página `/painel` que já existe
(decisão 0077). As outras 2 mostram só os produtos e tocam **pelo pendrive, no USB da própria TV**, como a casa já faz ("não dá
para só colocar um pendrive e deixar algo rodando, pois já fizeram isso antes nessas TVs"). Em seguida ele corrigiu: essas TVs
rodam **um vídeo**, não uma apresentação de fotos.

**Fato:** o plano anterior da E34 (player web numa página do ERP, aparelho no HDMI, biblioteca de mídia, playlists, agenda)
deixou de ser o pedido. O trabalho começado dele (migração 0184 da biblioteca e as ações `midia.editar` e `midia.publicar`)
ficou guardado na branch `feat/e34-midia-biblioteca`, sem PR e sem teste.

**Fato:** a decisão 0003 não deixa o servidor converter vídeo (o RC-02 também proíbe) e quer o PostgreSQL como única
dependência de dados. As fotos dos produtos já estão no banco, refeitas em WebP (decisão 0022).

**Fato:** que vídeo cada TV toca pelo USB depende do modelo da TV. Nada aqui afirma que uma TV específica toca o arquivo.

## Decisão
1. **Uma tela na gestão, sem migração:** Configurações, Totens e TVs, "TVs de produtos (pendrive)". A pessoa escolhe os
   produtos e a ordem, a posição da TV (deitada 1920 x 1080 ou em pé 1080 x 1920), os segundos de cada produto (padrão 6,
   de 3 a 30), a passagem (esmaecer de meio segundo, ou corte) e se o nome e o preço aparecem sobre a foto (ligado de início).
   No máximo 60 produtos por vídeo.
2. **O vídeo é feito no navegador da gestão, nunca no servidor:** cada quadro é desenhado num canvas (a foto inteira sobre a
   própria foto desfocada e escurecida; o nome e o preço embaixo, quando ligados) e codificado em **H.264** pelo codificador
   do próprio navegador (WebCodecs: High, Main ou Baseline nível 4.0, o primeiro que ele aceitar), **30 quadros por segundo
   constantes**, um quadro inteiro a cada 2 segundos, **sem som e sem trilha de áudio**, em **faixa limitada BT.709** (16 a
   235, o padrão do vídeo para TV; o quadro do canvas vai ao codificador já convertido em I420 de faixa limitada, porque o
   canvas direto sairia em faixa completa, que algumas TVs mostram com o preto acinzentado; revisão do PR 708, L5). O arquivo MP4 é montado por
   `montarMp4` (`packages/dominio/src/pendrive-comum.ts`), com o índice no começo do arquivo. Navegador sem o codificador:
   a tela diz "Use o Google Chrome atualizado, no computador" (o WebCodecs só existe em página segura: a gestão é HTTPS).
3. **Sem biblioteca nova para montar o MP4.** O `mp4-muxer` (MIT) está marcado como abandonado no npm (o próprio autor manda
   usar o Mediabunny); o Mediabunny é mantido, mas tem licença MPL-2.0 e é grande para o que precisamos. Uma trilha só de
   vídeo H.264, sem som, pede poucas caixas do MP4: foram escritas no projeto e testadas, e o vídeo de verdade passa pelo
   ffprobe no teste de tela.
4. **O servidor só entrega a lista e as fotos:** `GET /api/tvs/pendrive` (os produtos à venda agora na loja, com foto, na ordem
   do cardápio, com o preço da loja e a hora da leitura; e quantos à venda ficaram sem foto) e
   `GET /api/tvs/pendrive/foto/[id]` (só a foto ativa de produto ativo, pelo número da foto, que nunca muda).
5. **Só produto à venda e nunca preço errado:** a lista sai de `cardapioDaUnidade` no canal da loja (o mesmo cálculo do Novo
   pedido: produto e categoria ativos, estoque, "acabou" e horário; RC-09); o preço é o do cadastro no canal da loja, nunca
   digitado, e é **o menor que a loja cobra** (`precoParaOPendrive`): o tamanho mais barato que não esgotou, a opção à venda
   de menor acréscimo em cada parte do combo e as **escolhas obrigatórias** mais baratas que não esgotaram (grupo de
   adicionais com mínimo 1 ou mais, respeitando quantas vezes cada item entra; a MESMA conta da prévia "Quanto fica" do
   cadastro, `obrigatoriasMaisBaratas`). "A partir de" quando há escolha obrigatória ou quando o tamanho ou a opção do combo
   muda o preço. Sem escolha que dê para vender agora (tamanhos esgotados, parte do combo sem opção, obrigatória sem item),
   o produto fica de fora (revisão do PR 708, B1 e L2). A tela avisa que o nome e o preço ficam gravados no vídeo e, ao
   tocar "Fazer o vídeo", **lê a lista de novo**: se algum escolhido mudou de preço, de nome, de foto ou saiu da venda, mostra
   o que mudou e a lista nova e pede para conferir e tocar de novo (revisão do PR 708, L1).
6. **Quem pode: `tvs.gerenciar`**, a ação que já existe para as TVs de senhas (os sócios, o administrador e o programador;
   H1 da 0077). Não nasce ação nova: é cuidar das TVs, e são os mesmos cargos que o plano antigo previa para
   `midia.publicar` (H5). A frase da tabela de cargos e a tabela da decisão 0011 foram atualizadas.
7. **Passo a passo na tela, depois do download:** o vídeo vai para a pasta Downloads; o pendrive no formato que o manual da
   TV aceita (em geral FAT32 ou exFAT); apagar o
   vídeo antigo e copiar o novo fora de pastas; ligar no USB da TV; abrir o vídeo e ligar a repetição; **na primeira vez,
   conferir na TV** (abre, as fotos aparecem inteiras, as cores estão boas, volta ao começo sozinho) e, se a TV não abrir, avisar o programador com
   a marca e o modelo da TV.

### Hipóteses (para o "ok" do responsável)
- **H1** "À venda" é **à venda agora**, na hora em que o vídeo é feito: produto fora do horário (por exemplo o almoço, à noite)
  ou que acabou não aparece na lista. Para pôr o almoço, faz o vídeo no horário do almoço.
- **H2** Produto sem foto não entra no vídeo (a tela diz quantos ficaram de fora, para cadastrar a foto).
- **H3** O preço de produto com escolha obrigatória, ou com tamanhos (ou opções do combo) de preço diferente, aparece como
  **"a partir de"** o menor preço da loja.
- **H4** Cada produto fica **6 segundos** de início, com **esmaecer de meio segundo**; no fim, a última foto esmaece para a
  primeira, para a repetição da TV emendar sem salto.
- **H5** Nada é gravado no servidor quando o vídeo é feito (não há "versão publicada"): o vídeo é o arquivo baixado. Quem
  abriu a lista fica só no registro de acesso de sempre.
- **H6** No máximo **60 produtos** e **30 segundos** por produto (até 30 minutos de vídeo).

### Adendo (29/12/2026): os leves da 2ª revisão do PR 708 (N1 e N2)
- **N1:** o codificador que não conseguiu (EncodingError ou OperationError) nem sempre é falta de memória: a tela diz "Este
  computador não conseguiu fazer este vídeo. Tente com menos produtos ou menos segundos." A frase de memória fica só para a
  falta de memória de verdade (RangeError ou QuotaExceededError). A regra está em `mensagemDoErroDoVideo`
  (`pendrive-comum.ts`), testada.
- **N2:** o produto à venda que não tem, agora, uma escolha que a loja aceite (todos os tamanhos esgotados, parte do combo sem
  opção à venda, escolha obrigatória sem itens que bastem) fica de fora do vídeo **e é contado** (`semEscolha` na lista), e a
  tela diz quantos e por quê, como já fazia com os sem foto (`textoDosQueFicaramDeFora`, com o singular e o plural certos).

## Alternativas descartadas
- **Fazer o vídeo no servidor com o ffmpeg:** muda a imagem do servidor e põe trabalho pesado ao lado do caixa; a 0003 e o RC-02
  não deixam converter vídeo no servidor. Só se o navegador fosse inviável (não foi).
- **Pacote de fotos numeradas (001.jpg, 002.jpg...) para a apresentação de fotos da TV:** o responsável corrigiu: as TVs rodam
  um vídeo.
- **Gravar o vídeo no banco ou registrar uma "versão":** o arquivo pode ter dezenas de MB e não tem uso depois do pendrive.
- **Ação nova `midia.publicar`:** os mesmos cargos de `tvs.gerenciar`; uma ação a mais na matriz sem mudar quem pode.
- **Player web (o plano anterior da E34):** fica para depois, se um dia quiserem (branch `feat/e34-midia-biblioteca`).

## Consequências
- As TVs de produtos não falam com o sistema: o vídeo é atualizado à mão, pelo pendrive. Preço novo ou produto que saiu só
  aparece depois de fazer e trocar o vídeo.
- Funciona no Chrome de computador (WebCodecs com H.264). Celular e navegadores sem o codificador recebem o aviso.
- Que a TV toca o MP4 (H.264, 30 quadros por segundo, sem som) é conferido na própria TV, na primeira vez.

## Critério de aceite e evidência
- `packages/dominio/testes/pendrive.teste.ts` (PostgreSQL real): só à venda e com foto, na ordem do cardápio; o preço da loja
  e não o do delivery; "a partir de"; escolha obrigatória paga (a mais barata, a mais barata esgotada, mínimo de 2 e 3,
  todas esgotadas); combo e tamanho esgotado; preço mudado aparece na hora; "acabou", inativo e sem foto de fora; a foto só a ativa de
  produto ativo; número torto recusado; cada cargo da matriz e a recusa na auditoria. Sabotagens que ficaram vermelhas: canal do
  delivery; deixar o "acabou" entrar; tirar a escolha obrigatória; tirar o filtro de esgotado da obrigatória; tirar o combo;
  tirar o filtro do tamanho esgotado.
- `packages/dominio/testes/pendrive-mp4.teste.ts`: as caixas do MP4 lidas de volta (ordem, posição dos quadros, tamanhos,
  quadros inteiros, duração, tamanho em pixels, só vídeo, sem som), a recusa de quadro fora de ordem (com sabotagem), o
  quadro em faixa limitada e as frases do que mudou na lista.
- `apps/gestao/testes-tela/pendrive.spec.ts`: o sócio faz o vídeo de 3 produtos fictícios no Chromium; o ffprobe confere H.264,
  1920 x 1080, 30 quadros por segundo, 540 quadros, 18 s, faixa limitada (tv, BT.709) e nenhuma trilha de som, e o ffmpeg decodifica o arquivo inteiro sem
  erro; o navegador sem codificador mostra o aviso; o gerente (não sócio) não vê a tela e a API recusa; os 3 tamanhos sem
  estourar.
- No equipamento real (responsável): copiar o vídeo para o pendrive, tocar em repetição nas duas TVs de produtos e conferir.
