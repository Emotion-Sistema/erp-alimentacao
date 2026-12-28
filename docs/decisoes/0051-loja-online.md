# 0051: loja online, delivery próprio sem pagamento (E26)

- Data: 09/12/2026
- Status: proposta (parte 1 construída na branch `feat/e26-loja-parte1`; hipóteses H1 a H14 aguardam o "ok")
- Assunto da sessão: E26, loja online (RC-08, RC-21, RC-07 §11, RC-09, RC-10 §7, RC-13 §3a)

## Contexto
Fatos:
- Em 09/12/2026 o responsável escolheu fazer a E26 agora e **aceitou a mudança no roteiro**: a E26 passa na frente das
  partes do site que faltam (E25.4 a E25.7). Registrado em `docs/03-roteiro-de-fases.md`.
- A E26 é **sem pagamento online** (E27). Regra inegociável: pedido pago online só vai para a cozinha depois da
  confirmação autenticada do provedor; o retorno da tela do cliente nunca libera pedido. Logo, nesta etapa **nenhum
  pedido online entra no fluxo do RC-01** (não cria pedido, ticket, reserva nem baixa).
- Critério da etapa no roteiro: **"Preço e taxa calculados no servidor"**. O RC-08 pede ainda: só aparece como
  disponível o que o estoque permite (RC-09, com a margem de segurança dos itens críticos), estimativa pela fila real
  (RC-10 §7), área e taxa, horário, pausa manual, prazo ajustável e limite de pedidos por faixa, dados pessoais mínimos.
- Já existiam: o canal `delivery` com preço próprio (produto, tamanho, adicional, opção de combo; decisão 0021), o
  horário de venda e a pausa por canal (decisão 0016), a disponibilidade por canal com a margem online (decisão 0033),
  a estimativa pela fila (decisão 0037), a página da mesa pelo QR (RC-20, decisão 0034) no app `loja`, a vitrine do site
  (decisão 0040) e o limite de requisições público (`limite_publico`).
- Não há serviço de CEP, mapa ou frete contratado, e nada disso pode ser inventado.

## Decisão
1. **Ordem do roteiro.** E26 antes de E25.4 a E25.7 (responsável, 09/12/2026).
2. **E26 em partes, uma branch e um PR cada:**
   - **Parte 1 (esta):** a loja e o carrinho com o cálculo no servidor, e a tela Loja online na gestão.
   - **Parte 2:** o cliente e os descontos: identificação leve (nome e telefone) e conta opcional (RC-21: login sem
     senha, último endereço, "pedir de novo"), com dados mínimos, consentimento e exclusão a pedido; desconto de
     funcionário de 15% sobre produtos e frete, sem acumular (vale o maior, RC-13 §3a); convênio no delivery pelo
     encaixe já pronto da 0047 (`foraDaRegra(..., "delivery")`); aplicativo instalável e cardápio em cache sem conexão.
   - **Parte 3:** "Combina com" no carrinho (P2 / O20 da agenda de sugestões), que precisa de cadastro na gestão.
3. **A loja do cliente é o app `loja`** (o mesmo da mesa), na página `/cardapio` (com o atalho `/pedir`). A página nasce
   pronta (igual para todos) e busca os dados no servidor pelo navegador. O carrinho fica **só no aparelho** do cliente.
4. **Três rotas públicas, sem login** (`apps/loja/src/servidor/loja-online.ts`):
   - `GET /api/loja/cardapio`: a loja agora (aberta ou não e por quê, formas de receber, mínimo, frete grátis, faixa
     cheia, aviso do pagamento), os produtos com o **preço e a situação do delivery** e os bairros atendidos com a taxa;
   - `POST /api/loja/revisar`: recebe só as escolhas (produto, tamanho, adicionais, combo, quantidade, observação, forma de
     receber, bairro e endereço) e devolve **toda a conta feita no servidor**: preço de cada item, subtotal, taxa, frete
     grátis, total, quanto falta para o mínimo, a previsão e o que impede fechar o pedido. Não grava nada;
   - `POST /api/loja/pedir` ("Pagar"): **sempre recusa** (409, "Pagamento online em breve") e não grava nada; exige o
     cabeçalho Origin (sem ele, 403), já preparando a E27. O botão "Pagar" da tela fica desligado com o mesmo aviso.
   Formato estrito: **preço, total, taxa ou desconto vindos do navegador são recusados** (400), nunca usados.
   **A trava que vale é a `pedirOnline`** (domínio): não existe caminho que grave pedido online. O CHECK do banco em
   `loja_online_config` (pagamento online e pagar na entrega só "desligado") é uma trava a mais, para ninguém ligar por
   engano pela configuração.
   Produto que não está no cardápio online (desativado, de categoria desativada ou que não existe) volta na revisão sem
   nome e com uma frase única: "Este produto não está mais no cardápio." Varrer ids não mostra o cadastro (revisão).
5. **Proteção da superfície pública:** limite de requisições em toda rota nova (por IP atrás do nosso proxy, com o IPv6
   contado pela faixa /64, por carrinho e um teto geral por rota que funciona como fusível; ver H10), memória curta da
   revisão pelo conteúdo do carrinho, origem conferida no POST, corpo de até 16 KB, resposta sem cache e fora da busca,
   erro sem detalhe técnico, nada interno na resposta (custo, estoque em número, ficha, tempo de preparo, nome de
   funcionário). Os ids de produto, tamanho, adicional, combo e bairro são as referências do pedido (como na mesa).
   Repetição: revisar é só leitura (repetir não muda nada); cada carrinho tem uma chave sorteada no aparelho, que a E27
   usará como chave única do pedido e da cobrança.
6. **Banco, migração 0068** (só adiciona, reversível): `loja_online_config` (as regras, uma linha por mudança com quem e
   quando; vale a última; `pagamento_online` e `pagar_na_entrega` com CHECK que só aceita "desligado"),
   `loja_online_bairro` e `loja_online_bairro_versao` (área de entrega: nome, taxa, tempo de entrega, ativo; uma versão
   por mudança) e o índice `pedido_delivery_aberto_em` (contagem da faixa). Tudo só por inserção (gatilhos recusam mudar,
   apagar e truncar), na auditoria com antes e depois (RC-17).
   O índice em `pedido` é criado sem CONCURRENTLY: cada migração roda dentro de uma transação (`migrar.ts`, BEGIN e
   COMMIT) e o PostgreSQL não aceita CONCURRENTLY dentro de transação. Impacto: durante a criação, gravações em `pedido`
   esperam; a tabela é pequena hoje (centenas de linhas na homologação), então a espera é de milissegundos. Em produção
   com muitos pedidos, um índice parecido deve ser criado fora da transação, num passo à parte.
7. **Permissão nova `delivery.configurar`** (hipótese H6): ver e mudar as regras e os bairros. A pausa e os horários do
   delivery continuam nas rotas de sempre (`horarios.gerenciar`). Tabela da decisão 0011 atualizada.
8. **Gestão:** seção nova **Loja online** nas Configurações num lugar só (decisão 0042, parte 8; visual Balcão), sem
   endereço antigo: situação agora e pedidos na faixa, pausar e retomar a loja online, formas de receber, pedido mínimo,
   frete grátis, limite por faixa, prazo a mais (estes entram na barra "Alterações não salvas"), bairros atendidos (gaveta,
   grava na hora) e o pagamento como "Em breve". Os horários do delivery ficam em "Loja e horários" (link).
9. **Contas no domínio** (`packages/dominio/src/loja-online.ts` e `loja-online-comum.ts`): o cardápio da unidade passou a
   aceitar o canal (`cardapioDaUnidade(db, unidade, "delivery")`) e a estimativa ganhou `unidadesDasPartes`, a mesma conta
   da fila usada pela comanda.

## Hipóteses para o "ok" do responsável
- **H1. Área de entrega por lista de bairros.** O cliente escolhe o bairro numa lista; bairro fora da lista não pede
  entrega (pode retirar). Cada bairro tem uma **taxa fixa** e um **tempo de entrega**. Sem CEP automático, distância ou
  mapa (nenhum serviço de fora). O CEP é opcional e só tem o formato conferido.
- **H2. Pedido online (entrega e retirada) usa o preço e o horário do canal delivery.** A taxa só existe na entrega.
- **H3. Pedido mínimo e frete grátis sobre o valor dos produtos** (sem a taxa); frete grátis "a partir de" (igual ou
  acima). Os dois são opcionais; de fábrica, desligados.
- **H4. Limite por faixa:** conta os pedidos do delivery abertos desde o começo da faixa de agora (15, 30 ou 60 minutos,
  no relógio cheio: 12:00, 12:30...), sem os cancelados. Faixa cheia: a loja pede para tentar a partir da faixa seguinte.
  Nesta etapa só o atendente abre pedido do delivery; na E27 o pedido online pago entra na mesma conta. Pedido agendado
  (O2) fica para depois.
- **H5. Previsão do cliente** = fila real da cozinha (E16, como pedido para levar: soma a embalagem) + o "prazo a mais"
  da gestão + o tempo de entrega do bairro.
- **H6. Quem configura a loja online:** sócios, administrador e gerente (`delivery.configurar`, como o preço no site). A
  pausa e os horários: os mesmos cargos (`horarios.gerenciar`).
- **H7. Pagar na entrega: desligado** e travado no banco até o responsável decidir (o RC-08 deixa a escolha à casa; a O23
  sugere liberar só para quem já pediu antes).
- **H8. Carrinho e endereço só no aparelho do cliente** (memória do navegador) até a conta do cliente (parte 2), com o
  botão "Apagar o carrinho e o endereço deste aparelho". O servidor não guarda nada do carrinho.
- **H9. A revisão pública NÃO confere a quantidade exata contra o estoque** (corrigida depois da revisão de 09/12/2026).
  Ela só diz se o produto está à venda agora (pelo menos uma porção, como o cardápio mostra) e respeita o teto de 20 por
  linha e 30 linhas. A primeira versão recusava "Não temos essa quantidade agora" sem dizer o número, mas repetindo
  linhas e cortando a quantidade pela metade o revisor descobriu 137 porções exatas em 9 chamadas: a mensagem sem número
  não escondia o número. A conferência exata fica para a transação do pedido (E27), com a mensagem genérica "Não
  conseguimos separar tudo; ajuste o carrinho", sem número. Hipótese reversível, para o "ok" do responsável.
- **H10. Limites de requisições por minuto:** cardápio 120 por IP; revisar 60 por IP e 40 por carrinho; pagar 10 por IP e
  10 por carrinho (IPv6 pela faixa /64). O **teto geral** de cada rota (cardápio 60.000, revisar 30.000, pagar 6.000) é um
  fusível para o banco não cair num ataque grande, dezenas de vezes acima do pico esperado da casa: no uso normal ninguém
  chega perto. Junto, a memória curta (5 s) do cardápio e da revisão pelo conteúdo do carrinho evita refazer a mesma
  conta. **Risco registrado:** um ataque espalhado por muitos IPs e faixas /64 que passe do fusível deixa a rota em 429
  para todos até o minuto virar; nesse volume o servidor já estaria sobrecarregado. Se acontecer, a resposta é bloquear
  na borda (proxy) e não baixar o fusível. Carrinho com até 30 linhas e até 20 de cada.
- **H11. O preço aparece sempre na loja online** (é a página de pedir; quem pede precisa ver o preço, como a sacola na
  decisão 0040 item 4). O preço no site continua ligado ou não pelos gerentes (E25.2).
- **H12. A loja online é a da unidade do site** (a casa tem uma loja só). Atenção: a gestão grava as regras e os bairros
  na unidade do cargo de quem está mexendo, e a loja pública lê a unidade do site (a primeira). Hoje é a mesma; com uma
  segunda loja, as duas precisam passar a escolher a unidade explicitamente.
- **H13. Fotos aparecem na loja** (revista em 23/12/2026; antes: "sem fotos dos produtos na parte 1", até o cardápio do
  site e o da loja serem a mesma página, RC-07 §11.1). **Motivo:** o responsável viu no Android que o cardápio da loja não
  tinha fotos e pediu "pode colocar as fotos" (ideia 27 do cliente): cardápio sem foto vende menos e o cliente não vê o
  que está pedindo. Ver a seção "Fotos no cardápio (23/12/2026)" abaixo.
- **H14. Bairros de exemplo na semente** ("Centro (exemplo)", "Jardim Exemplo", "Vila Exemplo" e um desativado) só para a
  homologação funcionar até a casa cadastrar os bairros de verdade.

## Pendências para a E27 (anotadas na revisão da parte 1)
- Conferir na transação do pedido a quantidade exata, inclusive a dos **adicionais** e a de **ingredientes divididos
  entre produtos** (dois pratos que usam a mesma carne), com a mensagem sem número da H9.
- ~~Dar à loja pública um **papel do banco restrito** (só o que a loja online e a mesa usam), em vez de `erp_app`.~~ Feito
  na decisão 0059: o papel `erp_loja`.
- **A memória de 5 s da revisão pode devolver uma resposta de até 5 s antes de uma pausa** (ou de uma mudança de horário,
  de estoque ou das regras): o cliente pode ver "Tudo certo" por alguns segundos depois de a loja pausar. Isso é só a
  revisão. O `pedir` da E27 confere a pausa, o horário e o estoque **dentro da transação do pedido, sem usar a memória**
  (revisão da parte 1, segunda rodada).

## Fotos no cardápio (23/12/2026; ideia 27, H13 revista)
1. **Qual foto aparece:** a mesma que o site pode mostrar: a foto **ativa** (decisão 0022) de um produto que o site mostra
   (`site_produto_publico`, migração 0052: produto ativo de categoria ativa). A migração **0096** cria a visão `loja_foto`
   (`site_produto_publico` com `produto_foto` ativa), **ligada pelo id do produto**. Foto tirada, trocada (a antiga),
   recusada no envio, de produto ou de categoria desativados: não aparece.
   **Nunca pelo endereço do site (slug):** a primeira versão ligava a `vitrine_foto` pelo slug, que não é único ("Xås" e
   "Xas 2" viram os dois "xas-2"); um produto mostrava a foto do outro, com cache imutável (revisão do PR 394, achado
   médio). O teste de colisão (`fotos-api.teste.ts` e `migracao-0096.teste.ts`) falha com a ligação pelo slug. A leitura do
   arquivo exige exatamente uma linha (nunca a primeira de várias). O site tinha a mesma colisão em `vitrine_foto`;
   corrigida na migração **0172** (28/12/2026): o endereço de cada produto e categoria continua o mesmo de antes, e só
   quando dois dariam o mesmo o cadastro mais antigo fica com ele e o mais novo ganha `--2` (o `site_slug` nunca gera
   `--`, então não bate com outro; o id nunca aparece). A leitura da foto no site também exige exatamente uma linha.
   Testes: `migracao-0172.teste.ts` e `apps/site/testes/endereco-unico.teste.ts`.
   **Conferir antes de publicar quais endereços mudam** (só leitura; nenhuma linha = nenhum endereço muda; depois da 0172,
   os que mudaram são os que têm `--`):
   ```sql
   SELECT 'produto' AS o_que, slug, count(*) FROM site_produto_publico GROUP BY slug HAVING count(*) > 1
   UNION ALL
   SELECT 'categoria', slug, count(*) FROM site_categoria_publica GROUP BY slug HAVING count(*) > 1;
   ```
   Rode com o **administrador do banco** (no contêiner do banco, `psql -U postgres -d erp`, como o `atualizar.sh` faz):
   as duas visões são internas e não são dadas ao `erp_app` nem ao `erp_site`, que recebem "permission denied".
   **Categoria na lista:** o conteúdo do painel do site guarda a categoria pelo endereço (ex.: a ligação de uma página com
   uma categoria). Se uma categoria que colide virar `--2`, o conteúdo salvo com o endereço antigo passa a apontar para a
   categoria mais antiga, que ficou com ele; confira e salve de novo no painel a escolha certa. Só importa se a consulta
   trouxer uma linha de categoria; produto não é afetado (o painel guarda produto pelo id).
   Hipótese: o "escondido só no site" do painel (CMS, decisão 0052) vale só para o site, como o nome diz; o produto
   escondido no site continua na loja, com a foto dele.
2. **O cardápio** (`GET /api/loja/cardapio`) leva em cada produto `foto: { versao, largura, altura }` ou `null`. A versão são
   os 16 primeiros caracteres do sha256 (a mesma do site). Nunca o id da foto, quem enviou, quando nem o sha256 inteiro.
3. **A rota** `GET /api/loja/foto/<id do produto>?v=<versão>` (`verFoto`), como a do site (revisão do PR 394, achado médio:
   antes, cada foto fazia duas gravações no limitador e uma consulta na fila principal de 10 conexões do `erp_loja`, a
   mesma do carrinho, do pedido e do pagamento). Na ordem:
   - **limite em memória**, antes de qualquer leitura do banco (a mesma conta `LimitePorMinuto` do site, agora em
     `packages/dominio/src/limite-por-minuto.ts`): 600 por minuto por IP e **teto geral de 6.000 por minuto** (100 por
     segundo, o que a fila de 1 conexão das fotos aguenta mesmo se nenhuma foto estivesse na memória; no uso normal quase
     todas saem da memória do servidor ou do aparelho). Passou: 429 sem cache. Hipótese: cinco cardápios cheios por minuto
     num IP, com folga para a rede de celular que junta muitos clientes num IP só. O limite é do processo (a loja roda em
     um), como o do site;
   - **id** só com dígitos: torto, 404 sem ler o banco;
   - **a versão que vale agora**, de uma lista de todas as fotos guardada pelo mesmo tempo do cardápio
     (`LOJA_CACHE_SEGUNDOS`, 5 s): sem foto, 404 sem cache; versão errada ou faltando, 308 para o endereço certo; quem já
     tem a foto, 304;
   - **o arquivo**, da memória (`MemoriaDeFotos`, a mesma conta do site, agora em `packages/dominio/src/memoria-de-fotos.ts`,
     até 32 MB, sai a usada há mais tempo) ou do banco, pela **fila própria de 1 conexão** do `erp_loja`
     (`bancoDasFotosDaLoja`), que nunca toma a vez do carrinho, do pedido e do pagamento.
   Com a versão certa, guardada para sempre no aparelho (`immutable`, ETag); `image/webp`, `nosniff` e CSP `sandbox`, como a
   foto da gestão. Foto tirada ou trocada some da loja em até 5 s (o tempo da lista guardada, como o cardápio).
4. **Papel `erp_loja`:** lê só a visão `loja_foto`. Da tabela `produto_foto`, só as colunas `id`, `produto_id` e `ativa` (o
   cardápio da unidade confere qual é a foto ativa); antes lia a tabela inteira (arquivo, quem enviou, fotos antigas).
   Executa a função `site_slug`: a `site_produto_publico` monta o endereço de cada produto com ela, mesmo que a loja não
   use o endereço, e o PostgreSQL confere as funções de uma visão em quem consulta (conferido: sem o EXECUTE, a leitura da
   `loja_foto` é recusada). Por isso a 0096 dá a ela o caminho de busca fixo (`pg_catalog, public, pg_temp`), como toda
   função que a loja alcança (revisão da 0083). A volta tira a visão e devolve a função como era.
5. **A tela:** foto de 96 x 96 à esquerda do nome, com o selo "Imagem ilustrativa" no canto, como no site; largura e
   altura fixas (a lista não pula), `loading="lazy"` e o nome do produto como texto alternativo. Produto sem foto: a linha
   fica exatamente como antes (nada no lugar). Se a foto não carregar (sem internet, foto tirada há pouco), some da linha
   em vez de mostrar imagem quebrada. **Sem variante pequena:** a foto servida é a de até 1200 px gravada pela 0022 (50 a
   200 KB); não existe hoje uma versão reduzida. Se pesar no celular, a melhoria é gravar uma miniatura junto (pendência).
6. Evidência: `apps/loja/testes/fotos-api.teste.ts` (no papel `erp_loja`, com um espião que conta as consultas de cada fila),
   `packages/dominio/testes/memoria-de-fotos.teste.ts`, `packages/banco/testes/migracao-0096.teste.ts`,
   `packages/dominio/testes/loja-online.teste.ts` e `loja-papel.teste.ts` (atualizados) e o teste de tela
   `apps/gestao/testes-tela/loja-fotos.spec.ts` (celular, antes e depois, com as fotos da tela).

## Parte 2 (decisão 0053)
A conta do cliente, os descontos de funcionário e de convênio no delivery e o aplicativo instalável estão na decisão
0053 (adendo desta). Lá também: a memória da revisão separa por conta, e o IPv4 escrito como IPv6 (`::ffff:203.0.113.9`)
conta como o IPv4 no limite de requisições.

## O que depende do responsável
- A lista de bairros atendidos, com a taxa e o tempo de entrega de cada um (pendência antiga do roteiro: E26 e E29).
- Pedido mínimo, frete grátis e limite por faixa (ou deixar desligados).
- Pagar na entrega: sim ou não (e para quem).
- Provedor de pagamento com conta de testes (E27).

## Alternativas descartadas
- **Criar já o pedido "aguardando pagamento".** Abriria um caminho de pedido online antes da confirmação do provedor;
  fica para a E27, junto com a reserva de estoque.
- **CEP automático, distância ou mapa.** Seria serviço de fora (às vezes pago), sem contrato; a lista de bairros resolve
  o começo e não impede trocar depois.
- **Carrinho guardado no servidor.** Guardaria dado pessoal (endereço) de quem nem pediu; no aparelho basta até existir a
  conta do cliente.
- **Tela própria para a Loja online.** A decisão 0042 juntou as configurações num lugar só; uma tela a mais seria um
  endereço novo para o mesmo tipo de ajuste.
- **Reaproveitar `horarios.gerenciar` sem ação nova.** Funcionaria hoje (os mesmos cargos), mas taxa e mínimo são
  dinheiro do pedido: uma ação própria deixa a decisão de quem pode visível e testada na matriz.

## Consequências
- O cliente já monta o pedido e vê o total certo, mas ainda não consegue pedir: o aviso "Pagamento online em breve"
  aparece na loja e no botão "Pagar". A loja online fica pronta para a E27 ligar o pagamento sem refazer as contas.
- A loja online usa o mesmo cadastro, os mesmos horários, a mesma disponibilidade e a mesma fila da casa: nada é
  digitado duas vezes.
- O site (E25) ainda mostra os botões iFood e WhatsApp; o "Fazer pedido" do site aponta para a loja online quando o
  pagamento existir (E27) ou antes, se o responsável quiser.

## Critério de aceite e evidência
Testes contra PostgreSQL real (`packages/dominio/testes/loja-online.teste.ts`, `apps/loja/testes/loja-online-api.teste.ts`):
preço e taxa recalculados no servidor; valor adulterado recusado; item esgotado e "acabou" não entram; 1 e 100 unidades
acima do estoque respondem igual (nada de número de porções); produto desativado, de categoria desativada ou inexistente
volta sem nome, e varrer os ids não mostra o cadastro; loja pausada, delivery fechado, forma de receber desligada; bairro fora da área ou desativado; pedido mínimo;
limite por faixa (cancelado não conta); previsão com o tempo do bairro e o prazo a mais; **nenhum pedido, rodada, item,
ticket, reserva, movimento de estoque ou evento na outbox nasce** ao revisar e ao "pagar" (cinco vezes seguidas); o
banco recusa ligar o pagamento; permissões da configuração (e a recusa na auditoria); histórico só de inserção; limite
de requisições por carrinho, por IP (IPv6 pela faixa /64) e no total; "pagar" sem Origin recusado; a mesma conta para o
mesmo carrinho com outra chave; erro sem detalhe técnico; nada interno na resposta pública.
Testes de tela (`apps/gestao/testes-tela/loja-online.spec.ts`): a loja no celular (390), tablet (1280) e computador
(1440), no claro e no escuro, do cardápio ao resumo com o "Pagar" desligado; carrinho guardado ao recarregar; pausa pela
gestão fecha a loja online; bairro novo e pedido mínimo valem na hora; a seção nos três tamanhos e nos dois temas;
supervisor sem a seção. Treino: a faixa aparece na loja online de treino.
