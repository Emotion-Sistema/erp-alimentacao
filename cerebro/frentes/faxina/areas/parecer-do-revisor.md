# Parecer do revisor sobre o levantamento da faxina (26/12/2026, main e1098b4)
Só leitura do repositório. Provas próprias em r/: provas.mts e provas.log (banco erp_faxina_r_teste, papéis reais de loja, worker e totem),
provas2.mts (massa de 6 mil pedidos e 27 mil cancelamentos, desfeita no fim), falha.mts e fome.mts (cópias das da letra h), leitura.sql (banco f, só leitura).
Caminhos: dom/ = packages/dominio/src/.

## Resultado geral: APROVADO COM CORREÇÕES. Nenhum item foi derrubado por inteiro; 3 mudam de lugar na lista.
1. **A1, A2 e F3 já estão feitos no PR 485** (aberto depois da foto de arquivos-prs.txt; mexe em caixa-conta.ts e retiradas.ts). Tirar da lista.
2. **E1 não é faxina**: muda o visual, e o resultado depende de escolher qual espaçamento vale.
3. **F1 cai de "fazer" para "talvez"**.
O PR 486 (loja: mesa.ts, conta.ts, mesa-qr.ts, pedidos.ts, cardapio-comum.ts, index.ts, loja-online-esquemas.ts) também é novo: refazer a coluna "Conflito".

## 1. Propostas em regra crítica
- **A1: CONFIRMADO, já em andamento.** N+1 em caixa-conta.ts:532-541. O PR 485 faz a leitura em lote com uma regra só (montarConta).
- **A3: CONFIRMADO.** caixa-conta.ts:141 e fiscal.ts:405. Provei igualdade: 27.451 cancelamentos, 20.831 linhas, 0 diferenças. Sem cancelamento a subconsulta devolve nulo nos dois jeitos.
  Ressalva: no 485 a subconsulta foi para ORIGEM_DAS_LINHAS, usada também pelo lote: esperar o 485 e medir também o painel. Foto: item sem, com 1 e com 2 cancelamentos, e cancelado por inteiro.
- **A4: CONFIRMADO COM RESSALVA.** Consultas iguais (caixa-conta.ts:135-144 x fiscal.ts:399-409). A conta não vai para o celular da mesa (mesa-qr.ts:317 usa só `pagadores`),
  mas vai inteira para a tela do caixa: o campo novo mudaria a resposta. Hoje a nota lê os itens numa 2ª consulta; com uma só, um cancelamento no meio deixa de poder desencontrar (melhora).
  Foto: a nota inteira (campo a campo) com prêmio, Clube, cortesia, convênio, taxa e o mesmo produto em duas linhas.
- **A8: CONFIRMADO COM RESSALVA.** 300 mil valores e extremos: `reais` = `textoDosCentavos` = `reaisSimples` = `reaisDe` para valor >= 0. NEGATIVO difere: "-R$ 0,01" x "R$ -1,-1" x "R$ -0,01". Os usos lidos só recebem positivo. O do Clube fica fora.
- **A9: CONFIRMADO.** cardapio-comum.ts:113 (Math.round) = caixa-comum.ts:244 em 6 milhões de combinações de 0 a 100% e mais 3 milhões ao acaso. As recusas de cardapio-comum.ts (inteiro, 0 a 100) ficam.
- **A11: CONFIRMADO.** Mesma lista e ordem nos 9 pontos; tolerancia_centavos é NOT NULL DEFAULT 200 (migração 0048:7). Sem import em círculo novo (caixa-cego só depende de permissoes e sessao). Foto: unidade sem linha em caixa_config.
- **B1(a): CONFIRMADO COM RESSALVA.** pedidos.ts:660-666 e 696-697. Gatilhos são por linha e continuam valendo. Cuidados: lista vazia não pode virar comando; ordem dos ids com ORDER BY do ordinal;
  o evento da outbox de cada ticket continua depois dos itens dele; nulos com tipo declarado; o erro do b-D1 tem de continuar desfazendo tudo. Foto: linhas e ids relativos, `exata`, motivo e sem_baixa, com combo, adicional e ficha pendente.
- **B3: CONFIRMADO COM RESSALVA.** pedidos-consulta.ts:133-146; estimativa.ts:294-318. Riscos: a mensagem é a do PRIMEIRO impedimento, na ordem [produto, partes]; item com preço recusado fica com valor nulo e fora da previsão, sem derrubar os outros;
  a previsão pula item cancelado, a comanda não; montarComanda também roda no papel da loja (mesa). verEstimativaDoPedido chama a previsão sem preço pronto. Foto: comanda inteira com item desativado, fora do horário, "acabou", combo com parte fora e tamanho removido.
- **B8: CONFIRMADO COM RESSALVA, e INCOMPLETO.** Faltou o 10º ponto: **etiquetas.ts:143-146** (a regra é "área da pessoa OU área do item"). Formas diferentes que não podem ser igualadas: por área; em qualquer área da pessoa (estoque.ts:1922);
  comparação em texto com o JSON do aviso (avisos.ts:235, central-de-alertas.ts:139; `itemId` ausente = nulo, o aviso aparece). Só o miolo "contagem sem fim" pode virar peça única. Recomendo TALVEZ.
- **C1: CONFIRMADO COM RESSALVA.** entregas.ts:484-493. A janela é pela hora da SAÍDA criada, não da entrega terminada: não trocar. "Em andamento" é entrega sem fim E pedido sem fim. Pela lista entrega_pedido_aberto vale (só entrega de delivery entra, e pedido_fim é imutável),
  mas ela só serve de filtro prévio; o filtro atual fica. Foto: saída velha com entrega aberta, saída velha com um pedido aberto e outro fechado (hoje só vem o aberto), saída nova cancelada, tirada, outra unidade, e o que sai de endereço e telefone.
- **C2: CONFIRMADO, mas agora depende do 485**, que já cria entregasDosPedidos(ids) em retiradas.ts. Sobra trocar uma linha (entregas.ts:229). Cuidado: pedido sem rodada enviada continua devolvendo mapa vazio.
- **C4: CONFIRMADO COM RESSALVA.** O miolo é igual (loja-online.ts:387-409, totem-pedido.ts:216-238). Ficam de fora: "não vende no totem" vem ANTES do preço; canal (delivery com margem x loja); ordem dos impedimentos (o Pagar do totem mostra o primeiro, totem-pedido.ts:329).
  Conflito 470 e 481. Foto: revisão completa nos dois canais com o mesmo carrinho e preços diferentes.
- **C7/H5: CONFIRMADO COM RESSALVA.** Envio idêntico nos três. Manter: erro ao MONTAR também vira status 0 (o try cobre a montagem); equipe sem `topic`; TTL e urgência próprios; só a loja grava resposta_em (a prova da chave usa); `enviar` trocável nos testes.
  O arquivo novo NÃO pode entrar no index.ts (levaria a biblioteca e a chave privada para loja e gestão) e precisa do exports do package.json e da referência ao web-push.d.ts.
- **H1: CONFIRMADO, sem ressalva de resultado.** loja-avisos.ts:357 e clube-avisos-envio.ts:49-55. O banco garante "limpa implica com fim" nas DUAS tabelas (0087:118-134 e 0108:146-150), então o filtro novo só tira linha que já saía. É o melhor item da lista.
- **H2+H3: CONFIRMADO COM RESSALVA.** Além das diferenças citadas: avisos tem DUAS tarefas com erros separados (index.ts:485-528) e a ordem loja, depois campanha; pontos usa rodarCadaTarefa, sem catch próprio; Pix sai sem provedor;
  a volta marca "em andamento" antes de qualquer espera; no H3 só reposição, validade e potes rodam ao subir e só reposição e potes têm `missed`. Não há teste do worker: criar o teste ANTES (sem duas voltas juntas, erro 1 vez por minuto, encerrar espera a volta). Dinheiro e fiscal em PR separado.
- **D1 (rede do totem/loja): CONFIRMADO COM RESSALVA.** O diff completo confirma: json, tabela de códigos e corpoJson iguais. Não juntar respostaDeErro (a loja deixa passar `motivo`), conferirOrigem (o totem sempre exige) nem ipDe.
  Unificar ipDe corrigiria o DF9b, mas é mudança de comportamento: PR à parte.
- **E1: CONFIRMADO COM RESSALVA FORTE.** A causa é real. Mas o ganho não é neutro: `hor-tela lp-tela` tem duas regras de mesmo peso, .lp-tela 12 px (lista-padrao.css:8, no layout raiz) e .hor-tela 16 px (horarios.css:12). Quem carrega por último ganha.
  O relatório supõe 16 px como o certo, mas a lista padrão pede 12. Tem de conferir com o protótipo A (decisão 0028) e o responsável decidir. Conserto mínimo, sem mudar espaçamento: levar só `.emb-toast*` ao layout raiz (corrige /comunicados, que usa AvisoComDesfazer sem o estilo).
- **F1: CONFIRMADO COM RESSALVA; recomendo TALVEZ.** Medi 32 ms na busca com 82 mil pedidos (o plano lê as duas tabelas inteiras). O ganho é de uns 30 ms por chamada, em troca de tabela e gatilhos novos no pedido (RC-01). pedido_fim é imutável, então a lista não desencontra.
  Exigiria REVOKE nos papéis (a concessão padrão dá INSERT e UPDATE a erp_app e erp_worker, papeis-regras.ts:8) e teste de que nenhum pedido aberto some, para todos os canais de criação. Só depois do F2 e com volume real.
- **F2: CONFIRMADO, com uma armadilha.** 6 autores: lista igual com o limite de 300 aplicado DEPOIS do filtro; com o limite dentro da lista de abertos, as 6 ficaram erradas. Foto obrigatória com mais de 300 abertos e um pedido em que a pessoa só lançou item (e removido).
- **F3: o mesmo que A1/A2.** F diz que o lote é risco alto e A diz médio; os dois se resolvem no 485 (regra única). Não abrir item.
- **F5: CONFIRMADO.** Os 14 pontos existem. Trocar por um pedaço de SQL constante deixa a consulta idêntica. NÃO trocar por hoje_na_loja(): ela usa now() e devolve data, e vários pontos usam `agora` dado pelo teste ou a hora. Não prepara a 2ª loja sozinho.
  O clube-avisos-envio.ts é compilado à parte pelo worker: a constante vem de arquivo leve.

## 2. Defeitos
| ID | Veredito | Gravidade justa | Alcançável hoje na homologação? | Já registrado? |
|---|---|---|---|---|
| c-D1 Pix online pago some | CONFIRMADO, reproduzido | ALTA; bloqueia o primeiro Pix de verdade | Não com dinheiro real (só simulador) | Não. A 0043 (item 11) protege só o Pix do caixa |
| c-D2 cancelar no totem | CONFIRMADO, reproduzido nos 2 casos | ALTA junto do c-D1 | Não pela tela (fonte fictícia) | Não. Contraria a H42 da 0066 |
| a-D1 suprimento em dobro | CONFIRMADO | MÉDIA | Sim | Não |
| c-D3 carrinho apagado | CONFIRMADO por leitura | MÉDIA | Sim | Só em parte (comentário em Acompanhar.tsx:102) |
| d-DF1 "Gerar novo Pix" | CONFIRMADO, servidor reproduzido | ALTA no piloto | Não (fictícia) | Não |
| d-DF2 internet pisca no Pix | CONFIRMADO por leitura | ALTA no piloto | Não (fictícia) | Não |
| d-DF3 "nada foi cobrado" | CONFIRMADO COM RESSALVA | ALTA no piloto | Não (fictícia) | Não |
| d-DF4 fora do ar até reiniciar | CONFIRMADO por leitura | MÉDIA/ALTA no piloto | Não (na fictícia noAr é sempre verdadeiro) | Não |
| d-DF9a auditoria sem limite | CONFIRMADO, reproduzido | MÉDIA | **SIM, pela internet** | Não. O PR 467 trata só a gestão |
| d-DF9b IPv6 sem /64 | CONFIRMADO por leitura | BAIXA/MÉDIA | Só se o servidor atender IPv6 (não verifiquei) | Em parte: a H37 aceita o teto de 500 |
| h-D1 tarefa que falha em silêncio | CONFIRMADO, reproduzido | MÉDIA | Sim | Não |
| h-D2 campanha atrasa avisos | CONFIRMADO, reproduzido com envio falso | MÉDIA quando ligar | Só com a chave de campanhas ligada (nasce desligada) e as chaves de aviso no servidor | Não |
| b-D1 liberação sem saldo dá erro | CONFIRMADO, reproduzido | BAIXA/MÉDIA | Sim | Não |

Nenhum PR aberto mexe em InicioDoTurno.tsx, Acompanhar.tsx, worker/src/index.ts, apps/totem/app, apps/totem/servidor ou fonte/servidor.ts.

Cenários:
- **c-D1:** roteiro próprio com os limites padrão da conferência e o papel erp_worker. Pago, aviso perdido, banco fora na volta do vencimento: "expirado" (loja-pagamento.ts:1228). O banco volta, 4 voltas: 0 devoluções, 0 alertas, o banco diz "paga".
  Contraprova: se o aviso chega depois, vira devolução. O comentário de :1158 está errado. O conserto deve copiar a janela da 0043 (até 30 min depois da validade, por último na fila) e cobrir também "falhou / cobranca_encerrada" (c-D2).
- **c-D2:** (a) já pago e banco mudo ao cancelar; (b) cancelado e o QR pago depois: nos dois, 0 devoluções. O (b) é o mais provável: basta o aviso falhar, sem o banco cair. A página da loja não tem esse botão; o totem tem.
- **a-D1:** mesma chave 2 vezes = 1 suprimento; chave trocada = 2. InicioDoTurno.tsx:394 troca em qualquer falha. Um detalhe do levantamento a acertar: só há repetição automática quando NÃO vem resposta (acoes-do-pedido.ts:28); no erro 500 a chave já troca na primeira.
  A sangria repetida não grava de novo e responde "feito" (caixa.ts:460), certo.
- **c-D3:** Acompanhar.tsx:104-115: cada vez que a página de um pedido pago abre, apaga o carrinho, mesmo de pedido de ontem. Subi de "baixa/média" para média: acontece no uso normal e a pessoa perde o que montou.
- **DF3 e DF1 se cruzam (o levantamento não viu):** hoje o pagamento em dobro pelo Pix no "Trocar a forma" é BARRADO pelo próprio DF1 (mesma chave, fonte/servidor.ts:301; se a pessoa muda o pedido ou o nome, a chave muda e passa). **Se corrigirem o DF1 sozinho, com chave nova, o pagamento em dobro passa a existir.**
  Corrigir os dois no mesmo PR: só gerar chave nova depois de o servidor confirmar que a anterior acabou sem pagamento.
- **DF4:** Totem.tsx:127-140 e 202-211; Problemas.tsx:67 não tem botão. Pior do que o descrito: qualquer erro ao revisar, até "muitos toques", também leva a "fora do ar" sem volta (Totem.tsx:231).
  Uma ressalva: se ninguém tocar com a loja fechada, o totem fica no descanso (caso DF5) e não trava.
- **DF9a:** 300 pedidos sem cookie = 300 linhas na auditoria. rotas.ts:112-113: exigirTotem antes de limitar. A auditoria não se apaga (RC-17), então o lixo fica para sempre. É o único defeito do totem que vale hoje na internet: fazer já, com o padrão do PR 467.

## 3. Onde eu mudaria a recomendação
- **Subir:** H1 (primeiro da lista); h-D1 junto do H3; DF9a (já); **DF6 e DF7** (alergia: conferi fonte/servidor.ts:165, que corta a observação em 140 letras, e :183, a frase quebrada): tratar como obrigatórios antes do piloto, não "médios". C16 entra com o conserto do c-D1.
- **Descer:** F1 e B8 para talvez; E1 sai da faxina (vira decisão visual, menos o conserto do aviso rápido).
- **Tirar:** A1, A2, F3 (PR 485). A5 e A6 só depois do 485.
- **"Não vale" conferidos e mantidos:** H6, A15 (laços do fiscal), E12, D12 (cabeçalhos). Concordo.
- **Itens repetidos entre letras (contar uma vez):** A7=C8; A8=D11; C6=D2; B6=E4; B10=E10 (duas das rotas); D7=H11; C7=H5; A13=E8; lista da gerência em A11=C9; A1/A2=F3.
- **Ordem sugerida:** defeitos DF9a, a-D1, c-D3, h-D1; antes do Pix de verdade c-D1+c-D2; antes do T3a DF1 a DF8 (DF1+DF3 juntos). Faxina: H1, F2, F5, A8+A9, C1, C10, C11, E3, H3; depois do 485: A3, C2, A4; depois do 473: B1(a).

## O que não consegui verificar
- Não rodei as telas: DF2, DF3, DF4, c-D3 e a troca da chave do a-D1 na tela foram lidos no código (a letra d viu os DF no navegador, com servidor imitado).
- Não medi C1, C2, B1 e B3 de novo: vale a medida das letras. Não testei os itens de estilo (E1) em tela; a disputa 12 x 16 px foi lida no CSS.
- Não sei se o servidor da homologação atende IPv6, nem se as campanhas do Clube estão ligadas lá.
- Não reli os itens fora do pedido (A5 a A7, A10, A12 a A14, B4 a B7, B9 a B14, C3, C5, C8 a C15, D2 a D11, E2 a E11, H4, H7 a H12, F4, F6 a F9), só as repetições entre eles.
- Não revisei o PR 485 por completo: li a descrição, a parte principal da mudança em caixa-conta.ts e a lista de arquivos; não rodei os testes dele.
