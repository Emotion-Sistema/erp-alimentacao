# Faxina, área C: loja online, pagamento, Pix, cartão, conta do cliente, Clube, entregas e site
Base: origin/main e1098b4. Medidas: `c/medir.mts` e `c/repetidas.mts` (saída em `c/medir.log`), PostgreSQL real, banco erp_faxina_c_teste, só dados fictícios.
"Livre" = nenhum arquivo do item está nos PRs abertos listados em arquivos-prs.txt. Tamanhos são estimativas.
Visão geral: a área é bem cuidada. Quase toda repetição de "conferir de novo" no pagamento é trava proposital e não deve sair.

## Itens

### C1. "Minhas entregas" do motoboy relê todo o histórico a cada 5 segundos
- Onde: packages/dominio/src/entregas.ts:484-493 (`minhasEntregas`); a tela pergunta a cada 5 s (apps/gestao/app/entregas/MinhasEntregas.tsx:49).
- Hoje: monta todas as entregas que o motoboy já fez (com 5 buscas em cada) e só depois joga fora as antigas. Ficaria: escolher antes só as das últimas 12 h e as em andamento (a lista de pedidos abertos `entrega_pedido_aberto` já existe) e só então montar.
- Prova: medido. 0 entregas antigas 0,9 ms; 3.000 = 6,7 ms; 12.000 = 44 ms (mediana de 5). A escolha antecipada, em EXPLAIN com as 12.000: 0,1 ms.
- Melhora: velocidade (hoje piora para sempre com o uso). | Risco: baixo/médio (só leitura; provar que devolve a mesma lista: em andamento antiga, cancelada, tirada).
- Regra crítica: dados pessoais (endereço e telefone do cliente saem nesta tela) | Tamanho: P (~20 linhas) | Conflito: livre | Muda comportamento: não.
- Recomendação: FAZER.

### C2. A fila de entregas do caixa faz uma consulta a mais por pedido (N+1)
- Onde: entregas.ts:227-229 (`ondeEstaASacola` chama `entregasDoPedido` em laço); retiradas.ts:502 (a consulta, de um pedido só). Também usada ao montar a saída.
- Hoje: uma ida ao banco por pedido na fila. Ficaria: a mesma consulta recebendo a lista de pedidos.
- Prova: medido. 5 pedidos = 15 consultas (22 ms); 20 pedidos = 30 consultas (37 ms).
- Melhora: velocidade | Risco: baixo (só leitura) | Regra crítica: não | Tamanho: P (~30 linhas) | Conflito: livre | Muda comportamento: não.
- Recomendação: FAZER. Os outros 4 usos de `entregasDoPedido` continuam como estão.

### C3. O cardápio da loja é recalculado várias vezes ao mesmo tempo quando a memória vence
- Onde: apps/loja/src/servidor/loja-online.ts:179 (cardápio). O mesmo arquivo já resolve isso para as fotos (216-229) e a fila da cozinha (327-341), e apps/loja/src/servidor/mesa.ts:54-78 resolve para a mesa. `cacheMs` está escrito duas vezes (loja-online.ts:115 e mesa.ts:54).
- Hoje: a cada 5 s a memória vence; todos que chegam nesse instante calculam o cardápio de novo, cada um por si. Ficaria: uma peça só ("guardar por X segundos, e quem chega junto espera o mesmo cálculo"), usada nos 4 lugares.
- Prova: lido; o cálculo custa 44 consultas e 38 ms (medido com cardápio pequeno). O estouro com muita gente junta não foi medido.
- Melhora: velocidade no pico, menos código | Risco: baixo (cuidar para não guardar erro) | Regra crítica: área pública | Tamanho: P/M (~80 mexidas, ~30 somem)
- Conflito: PR 470 | Muda comportamento: só interno; a resposta é a mesma, com idade até 5 s, como hoje. | Recomendação: FAZER depois do 470.

### C4. A conferência dos itens do carrinho está copiada na loja e no totem
- Onde: loja-online.ts:362-409 e 473-477; totem-pedido.ts:193-238 e 247-251; `problemaDaSituacao` (loja-online.ts:295, totem-pedido.ts:170) e `horaLocal` (loja-online.ts:203, totem-pedido.ts:108) iguais.
- Hoje: a regra "o que impede vender este item" (acabou, tamanho, adicional, parte do combo) existe duas vezes. Ficaria: uma função com o canal como parâmetro; loja e totem só acrescentam o que é deles.
- Prova: diff dos dois trechos: as 24 linhas centrais só diferem no nome da variável.
- Melhora: menos erro (regra nova num lugar só), menos código (~55 linhas somem) | Risco: médio (preço e disponibilidade)
- Regra crítica: dinheiro e estoque, área pública | Tamanho: M | Conflito: PRs 470 e 481 | Muda comportamento: não (as mensagens próprias ficam).
- Recomendação: FAZER depois dos dois PRs, sozinho num PR.

### C5. "Pagar" calcula o preço de cada item três vezes
- Onde: loja-pagamento.ts:480, totem-pedido.ts:346 e clube-premios.ts:218, logo depois de `inserirItem`, que já calculou o mesmo preço (pedidos.ts:248) e o joga fora. A primeira vez é na revisão (loja-online.ts:366).
- Hoje: revisão + inserir + conferir. Ficaria: `inserirItem` devolve o preço que calculou, e o "Pagar" compara esse com o da revisão. A comparação e a conferência do banco continuam.
- Prova: medido. "Pagar" com 1, 5 e 10 itens = 93, 217 e 372 consultas (50, 101 e 251 ms); cada cálculo de preço = 4 consultas (produto lido 62 vezes com 10 itens). Sairiam 4 por item, cerca de 11% com 10 itens.
- Melhora: velocidade (modesta) | Risco: médio (coração do pagamento) | Regra crítica: dinheiro, pagamento | Tamanho: P (~25 linhas)
- Conflito: 470, 473 e 481 | Muda comportamento: a janela para notar uma troca de preço no meio fica um pouco menor; o banco confere o preço no fim do mesmo jeito.
- Recomendação: TALVEZ. Ganho pequeno; só com testes de corrida de preço.

### C6. Três cópias do código que liga avisos no celular (navegador)
- Onde: apps/loja/app/entrar/OfertasNoCelular.tsx:17-29 e 71-92; apps/loja/app/pedido/[segredo]/AvisarNoCelular.tsx:31-49 e 121-139; apps/gestao/app/entregas/AvisosNoCelular.tsx:16-29 e o "ligar".
- Hoje: decodificar a chave, esperar o serviço, comparar a chave e refazer a inscrição, três vezes iguais. Ficaria: um arquivo de apoio; cada tela mantém seus textos e rotas.
- Prova: jscpd (18+17+16+15 linhas) e leitura lado a lado.
- Melhora: menos erro, menos código (~70 linhas somem) | Risco: baixo | Regra crítica: não | Tamanho: M | Conflito: livre | Muda comportamento: não.
- Recomendação: FAZER (começar pelas duas da loja; a da gestão, se a peça for para packages/interface).

### C7. Três cópias do envio do aviso (servidor)
- Onde: loja-avisos-envio.ts:70-75, 104-114 e 184-186; clube-avisos-envio.ts:32-36 e 140-149; equipe-avisos-envio.ts:39-43, 80 e 134.
- Hoje: cifrar, assinar e mandar (sem redirecionar, 10 s) escrito três vezes. Ficaria: um `mandarWebPush` só. As regras de repetir e desistir ficam separadas de propósito (são diferentes).
- Melhora: menos erro (segurança do envio num lugar) | Risco: baixo/médio (o worker compila estes arquivos à parte) | Regra crítica: segredo (chave do aviso) e endereço do aparelho | Tamanho: P (~35 linhas somem) | Conflito: livre | Muda comportamento: não.
- Recomendação: FAZER. Combinar com a área H.

### C8. A função `validar` está escrita 40 vezes no domínio (8 nesta área)
- Onde nesta área: pix.ts:108, entregas.ts:64, entregas-dia.ts:26, entregas-na-entrega.ts:47, entregas-prestacao.ts:72, clube.ts:175, clube-campanhas.ts:41, clube-presentes.ts:217. A versão compartilhada já existe em loja-online-esquemas.ts:12.
- Prova: comparação automática das 40: 35 fazem o mesmo. ATENÇÃO: 5 (cadastros, embalagens, estoque-reposicao, estoque, potes) não tiram mensagem repetida; trocar essas mudaria um texto.
- Ficaria: mover para um arquivo neutro (`validar.ts`) e importar. | Melhora: menos código (~200 linhas no total, ~40 aqui) | Risco: baixo | Regra crítica: não (é só a leitura do formato) | Tamanho: M no todo | Conflito: nesta área livre; fora dela há arquivos em PR (caixa-conta e pedidos no 473) | Muda comportamento: não nas 35.
- Recomendação: FAZER, um item só para todas as áreas (outras áreas devem ter achado também).

### C9. Pagamento, Pix e devolução dependem um do outro em círculo
- Onde: pix.ts:26 e 30 importa loja-pagamento e loja-estorno; loja-pagamento.ts:63 e loja-estorno.ts:44 importam pix só por `comLimite` e `ESPERA_DO_PROVEDOR_MS`; o mesmo em totem-pedido.ts:39 e fiscal.ts.
- Ficaria: mover essas duas peças para pix-provedor.ts (que não depende de ninguém). Aproveitar e pôr num lugar só a lista de cargos dos alertas (`PARA`: pix.ts:36, loja-pagamento.ts:85, loja-estorno.ts:51, caixa-vigia.ts:30; igual a `PARA_A_GERENCIA` de caixa-cego.ts:32).
- Prova: grep dos imports. Hoje funciona; o risco é um erro de ordem de carregamento numa mudança futura.
- Melhora: menos erro | Risco: baixo | Regra crítica: encosta em pagamento, mas só muda peças de lugar | Tamanho: P (~20 linhas) | Conflito: 470 e 481 | Muda comportamento: não.
- Recomendação: FAZER depois dos PRs.

### C10. O site tem uma segunda memória de fotos feita à mão
- Onde: apps/site/app/_partes/conteudo-do-site.ts:27 e 118-146 (`lerFotoDoSite`). A peça pronta é packages/dominio/src/memoria-de-fotos.ts, já usada pelo próprio site (vitrine.ts) e pela loja.
- Ficaria: `new MemoriaDeFotos(24 * 1024 * 1024)`, mantendo o teto de 24 MB. | Prova: comparei linha a linha; a conta é a mesma.
- Melhora: menos código (~18 linhas somem) | Risco: baixo | Regra crítica: área pública (só foto) | Tamanho: P | Conflito: livre | Muda comportamento: não.
- Recomendação: FAZER.

### C11. Código que ninguém usa
- Onde: apps/loja/app/casca.tsx:24-41 (`Provisoria`, e com ela `EmConstrucao` em packages/interface/src/EmConstrucao.tsx); clube-comanda.ts:49 `DESCONTO_NA_COMANDA`, :52 `PREMIO_FICA_NA_RODADA`, :228 `avisarSociosDaComandaSemPontos` (só ela mesma; ver nota), :376 `itensDePremioDaComanda`; clube-campanhas-comum.ts:11 `NOME_DA_CHAVE` e :26; entregas-na-entrega-comum.ts:22 `NA_ENTREGA_PADRAO`; entregas-prestacao-comum.ts:30 `DIAS_PARA_PRESTAR`; entregas.ts:609 `PassoDoMotoboy`; loja-acompanhar-comum.ts:166 `SituacaoParaPedirDeNovo`; loja-online-comum.ts:177 `PedidoOnlineParaRevisar`; loja-pagamento-comum.ts:128 `CARTAO_RECUSADO`; pix-comum.ts:18 `VALIDADE_PIX_PADRAO_MINUTOS`.
- Prova: contagem da palavra em apps, packages, scripts, infra e .github (inclusive SQL e testes): zero uso fora da própria linha. O knip não vê os do domínio porque o index.ts reexporta tudo.
- Nota: `avisarSociosDaComandaSemPontos` é morta mesmo: o aviso que vale foi escrito de novo em pedidos.ts:717-725 (conferido).
- Só usados por testes e NÃO tirar: conta do app no totem (totem-conta.ts) e cartão presencial, que esperam PR.
- Melhora: menos código (~90 linhas) | Risco: baixo | Regra crítica: não | Tamanho: P | Conflito: livre | Muda comportamento: não.
- Recomendação: FAZER.

### C12. Nome do carrinho guardado e chamada ao servidor repetidos na loja
- Onde: a chave "emotion-loja-carrinho-v1" em Loja.tsx:59, Acompanhar.tsx:24 e meu-pedido/guardados.ts:23; `chamar` em Loja.tsx:115-123 igual a entrar/chamar.ts (só acrescenta o motivo).
- Risco real: trocar a versão da chave num lugar e esquecer outro deixaria endereço e telefone de quem saiu no aparelho.
- Ficaria: uma chave exportada e um `chamar` com o motivo. A da mesa (Mesa.tsx:25) repete a chamada sem internet: fica à parte.
- Melhora: menos erro | Risco: baixo | Regra crítica: dados pessoais no aparelho | Tamanho: P (~20 linhas somem) | Conflito: livre | Muda comportamento: não.
- Recomendação: FAZER.

### C13. Cookie, endereço IPv6 e ações da conta: pequenas cópias no servidor da loja
- Onde: ler cookie em conta.ts:80, mesa.ts:80 (e totem http.ts:77, gestão http.ts:47); IPv6 em apps/loja/src/servidor/http.ts:66 e apps/site/app/_partes/limite.ts:32 (a cópia do site ficou para trás, ver D4); a lista `ACOES` de conta.ts:157 repete as chaves de `GRUPO` logo abaixo (ação nova mexe em 3 lugares).
- Ficaria: um lerCookie na loja; `enderecoDoLimite` numa peça comum sem banco; ações tiradas do próprio `GRUPO`.
- Melhora: menos erro | Risco: baixo | Regra crítica: área pública, limites | Tamanho: P (~35 linhas somem) | Conflito: livre na loja e no site; gestão http.ts está no PR 467, deixar de fora
- Muda comportamento: não, se o conserto do D4 for separado. | Recomendação: FAZER.

### C14. Dois jeitos de montar o "autor técnico"
- Onde: loja-pagamento.ts:200-218 repete, campo a campo, `atorTecnicoBase` (234-249), que o totem já usa.
- Melhora: menos erro (campo novo de sessão num lugar) | Risco: baixo | Regra crítica: permissões (o autor do sistema) | Tamanho: P (~12 linhas somem) | Conflito: 470 | Muda comportamento: não.
- Recomendação: FAZER junto com outro item do mesmo arquivo, depois do 470.

### C15. A tela do cardápio é um arquivo de 1.456 linhas
- Onde: apps/loja/app/cardapio/Loja.tsx (18 mudanças, o 2º mais mexido da área); uma função só de ~960 linhas (216-1176) com ~30 estados.
- Ficaria: mover para arquivos próprios as partes já separadas (Escolher, FotoDoProduto, PedirCortesia, TrocarPontos, UsarPresente, ~280 linhas) e o carrinho guardado (~120). Não mexer na lógica de estados.
- "Escolher" é parecida com a da mesa (Mesa.tsx:497), mas o visual, o limite do texto (140 e 200) e o foco são outros: não juntar.
- Melhora: facilidade de mexer | Risco: baixo (só mudar de lugar) | Regra crítica: área pública | Tamanho: M (~400 movidas, 0 somem) | Conflito: livre | Muda comportamento: não.
- Recomendação: TALVEZ.

### C16. Comentários que hoje dizem o contrário do que o sistema faz
- Onde: Loja.tsx:7 ('"Pagar" fica desligado: chega na E27'); loja-online.ts:10-12 e 178-180; loja-online-comum.ts:6 ("não há pagamento"); loja-pagamento.ts:1158 ("sem resposta: tenta na próxima volta", falso para o Pix vencido, ver D1).
- Melhora: menos erro de quem lê | Risco: nenhum | Regra crítica: não | Tamanho: P | Conflito: loja-online e loja-pagamento no 470; o resto livre | Recomendação: FAZER, de carona em outro PR.

## Não vale (conferido, é proposital)
- Juntar as conferências do banco com as do código no "Pagar" (preço, desconto, troca, pagar na entrega): são a segunda trava.
- `noBanco` nas entregas (entregas.ts:81, entregas-prestacao.ts:88, entregas-na-entrega.ts:60): mensagens e casos diferentes.
- Cartão presencial sem uso (~410 linhas): porta planejada (decisão 0066, H86), esperando a adquirente.
- CSP nos next.config: cada app explica a sua; juntar deixaria mais fácil afrouxar todas de uma vez.
- `reservarTentativa` e `reservarParaDevolver` (limite-tentativa.ts): ~12 linhas parecidas; o arquivo está no PR 467 e guarda limite de segurança.
- Pix do caixa e Pix da loja num motor só: regras diferentes (alerta contra devolução automática). Risco alto, ganho pequeno.
- Dependências sem uso em apps/loja e apps/site: nenhuma confirmada.

## Defeitos suspeitos (consertar é mudança de comportamento: decisão à parte)

### D1. Pix pago pode sumir sem devolução nem alerta. Gravidade: ALTA (rara). REPRODUZIDO.
- Onde: loja-pagamento.ts:1207-1229 (só consulta "aguardando"; vencido e sem resposta do provedor vira "expirado", linha 1228).
- Cenário: o cliente paga no prazo, o aviso do banco se perde e o banco está fora do ar quando o worker confere o vencimento. O pedido é cancelado e ninguém pergunta de novo.
- Prova: com o provedor mudo, `expirados: 1`; com ele de volta e 5 voltas do worker: continua "expirado", 0 devoluções, 0 alertas, e o banco simulado diz "paga".
- O Pix do caixa já se protege disso (pix.ts:558-585 consulta as encerradas por mais 30 minutos; decisão 0043). O pagamento online não ganhou a mesma proteção. Se o aviso chegar atrasado, a devolução funciona.
- Correção provável: a mesma volta extra para o Pix online "expirado" ou "falhou". Um teste atual (loja-pagamento.teste.ts:737) espera encerrar o mudo: isso pode continuar, falta só reconsultar.

### D2. O mesmo buraco ao cancelar no totem. Gravidade: MÉDIA/ALTA. Só li (mesma causa do D1).
- Onde: totem-pedido.ts:448-458. Cancelou com o provedor sem responder, ou a pessoa paga o QR logo depois de cancelar (ele vale 15 minutos): se o aviso também se perder, ninguém consulta de novo. A H42 da 0066 promete que o valor volta sozinho.

### D3. Abrir um pedido antigo apaga o carrinho novo. Gravidade: BAIXA/MÉDIA. Só li.
- Onde: apps/loja/app/pedido/[segredo]/Acompanhar.tsx:104-115. Pedi o almoço, montei outro carrinho, abri "Meu pedido" para ver a etapa: a página vê "confirmado" na primeira leitura e apaga o carrinho novo. A decisão 0068 corrigiu só as releituras da mesma página.
- Correção provável: apagar só se o carrinho guardado for o que virou aquele pedido (o campo `pagoCom` já existe).

### D4. Endereço IPv6 contado de forma diferente em cada app. Gravidade: BAIXA. Só li (a conta do site eu executei).
- Totem (apps/totem/servidor/http.ts:34): não agrupa IPv6, então trocar de endereço dentro da mesma rede escapa do limite por IP do pareamento; o teto geral continua valendo.
- Site (limite.ts:32): IPv4 escrito como IPv6 ("::ffff:203.0.113.9") cai todo no mesmo grupo; um visitante gastaria o limite dos outros. Só acontece se o proxy mandar nesse formato (não verifiquei).

### D5. Erro numa conferência pedida para a volta inteira. Gravidade: BAIXA. Só li.
- Onde: loja-pagamento.ts:1317-1324, sem o `umDeCadaVez` que a conferência normal usa. As outras esperam a volta seguinte (1 s), então se corrige sozinho.

## O que NÃO olhei
- Lido só em parte: clube.ts (resto), clube-campanhas, clube-entradas, clube-presentes, totem-conta, cliente-copia, entregas-dia, fim de entregas.ts e de entregas-prestacao.ts, Clube.tsx, Conta.tsx, service-worker.ts e as telas do site (Inicio, ParaEmpresas, FormularioDeOrcamento, kit-pdf).
- Não medi: a lista de membros do Clube (até 5.000 linhas, com várias buscas por membro), o cardápio com muita gente junta, nem nada com o volume real da loja.
- Não testei em tela; os defeitos D2 a D5 não foram reproduzidos. Filas do worker (H), telas do totem (D), funções SQL (F) e a qualidade dos testes (G) ficaram fora.
