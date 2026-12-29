# 0082: Pacote contábil do mês (versão, fotografia, entrega e dados da empresa)

- Data: 29/12/2026
- Status: aceita. O plano da E31 recebeu o "ok para construir" do responsável em 29/12/2026, com as respostas dele às
  perguntas 1 a 3 (quem gera, contador por fora, razão social e CNPJ). As hipóteses H1 a H13 são as do plano
  (`cerebro/frentes/plano-e31-contabil.md`); a **H14** nasceu aqui e segue a recomendação do plano (mês completo, H3).
- Assunto da sessão: E31, pacote contábil, PR 1 (banco e permissões).
- Complementa: RC-15 ("Pacote para a contabilidade", critérios 3, 4 e 5), decisões 0011 (matriz), 0041 (cargos dos sócios),
  0044 (financeiro básico) e 0048 (núcleo fiscal).

## Contexto
**Fato (RC-15):** o pacote é gerado por competência (mês), com um toque: PDF de apresentação com capa (razão social, CNPJ,
período, data de geração, quem gerou), índice e um resumo por seção (9 seções), planilhas de cada seção e os XML das notas
em pastas organizadas. Tem número e versão; registra quando foi gerado, enviado e confirmado; correção depois do envio gera
nova versão, com o que mudou. Critério 4: gerado duas vezes sem alteração, é idêntico.

**Fato (respostas do responsável, 29/12/2026):**
- quem gera e manda o pacote é o **administrador**;
- o contador recebe o pacote **por fora** (e-mail ou WhatsApp), **sem login** no sistema: a área do contador sai do escopo;
- a capa leva a razão social e o CNPJ da empresa (anotados em `cerebro/empresa/perfil.md`). Esses dados ficam num
  **cadastro editável** da empresa, nunca escritos no código nem nos testes.

**Fato (o que já existe):** o faturamento do mês (`fin_lancamento`, decisão 0044), as notas com o XML guardado
(`fiscal_documento_evento`, decisão 0048, hoje só do emissor de simulação), os fechamentos do caixa (decisão 0039) e o valor
do estoque por área. A tabela `empresa` (migração 0001) tem a razão social digitada no primeiro acesso e o CNPJ vazio, sem
histórico e sem tela: não serve para a capa.

**Dependências:** as seções 3, 4, 6 e 7 vêm da E30 (Financeiro completo, em construção) e as notas de verdade da E20 parte 2.
A E31 começa pelo que não depende delas.

## Decisão
### 1. Banco (migração 0181), tudo só de inserção (RC-17)
- **`empresa_cadastro`**: razão social, CNPJ (14 números, dígitos conferidos pela `empresa_cnpj_valido` da 0053) e nome
  fantasia (opcional), por loja (cada estabelecimento tem o seu CNPJ; com uma loja só, é o da empresa), com autor e hora.
  Vale a última linha. Mudar é gravar uma linha nova; a antiga fica. Sem cadastro, o pacote não é gerado (H11). A tela para
  preencher vem no PR 2 (Configurações, com a ação que já existe, `configuracao.gerenciar`: sócios, administrador e
  programador).
- **`contabil_pacote`**: um por loja e mês (competência = 1º dia do mês, H3). **H14:** só de mês que **já acabou** no fuso
  da loja (o banco recusa o mês corrente): um pacote de mês pela metade sairia com números que ainda vão mudar. O fuso da
  loja fica só em duas funções com o instante como parâmetro (`contabil_dia_da_loja` e `contabil_mes_acabou`), que as
  regras chamam com a hora do banco e o teste chama com o relógio fixado na virada do mês (revisão do PR 701, L1).
- **`contabil_pacote_versao`**: a versão (1, 2, 3..., sem pular), a **fotografia** (H1: os números de cada seção, como o
  servidor os reuniu, em JSON), a **impressão** (sha256 do texto da fotografia, calculada pelo banco), os dados da empresa
  usados (a linha do cadastro que vale agora; o bloco `empresa` da fotografia tem de ser exatamente o do cadastro, com as três
  chaves e o nome fantasia vazio como null, nunca ausente: assim a mesma empresa é sempre o mesmo JSON; revisão do PR 701,
  L4), quem gerou e quando. O PDF, as planilhas e o ZIP saem sempre da fotografia: a versão 1 continua igual mesmo que o mês mude.
  - **H2 no banco:** uma versão nova com a fotografia igual à da última é recusada ("Nada mudou desde a versão N"). O
    servidor compara antes e devolve a versão que já existe; gerar de novo sem mudança não grava nada. A comparação é com a
    **última** versão: se o mês muda e depois volta ao que era, nasce a versão seguinte (igual à antiga nos números).
  - **Duas gerações ao mesmo tempo:** a segunda espera a primeira (trava do pacote) e é recusada ao ver a versão nova; nunca
    há duas versões com o mesmo número.
  - **H13:** a versão 2 em diante leva a lista do que mudou (o motivo da troca). A anterior fica "substituída pela versão N",
    sem sumir.
  - A fotografia tem a forma `{formato, competencia "AAAA-MM", simulacao, empresa {razaoSocial, cnpj, nomeFantasia},
    secoes {...}}` e nada que mude sozinho (a hora de gerar fica em `gerada_em`, a mesma para sempre). `simulacao` liga o
    selo "SIMULAÇÃO, SEM VALOR FISCAL" (H9).
- **`contabil_pacote_entrega`**: "Enviado" (o dia e por onde: e-mail, WhatsApp, em mãos ou outro, este com a observação) e
  "Recebido" (quando o contador confirmou por fora, marcado por quem enviou; H5). O dia vai do dia em que a versão foi gerada
  até hoje (marcar depois é normal; no futuro, não). Dois toques no mesmo envio não viram dois; reenviar por outro meio ou em
  outro dia é outro envio. "Recebido" só depois de um envio da versão, uma vez por versão.
- Textos (razão social, nome fantasia, observação do envio) sem caractere de controle nem invisível, pela
  `empresa_texto_limpo` da 0053 (revisão do PR 701, L5).
- **Papéis:** a gestão (`erp_app`) grava; o worker (`erp_worker`) só lê as quatro tabelas (para o aviso do PR 11). A gestão
  mantém o UPDATE em `contabil_pacote` e `contabil_pacote_versao` porque os gatilhos travam a linha (FOR UPDATE); os
  gatilhos de "nada muda" recusam qualquer mudança de verdade (revisão do PR 701, L3).
- A hora de toda linha é a do banco (ninguém grava com outra data). A volta da migração é recusada se houver qualquer pacote
  ou dado da empresa (o histórico não se apaga).

### 2. Matriz (decisão 0011), H4 ajustada pela resposta do responsável
| Ação | Quem tem |
|---|---|
| `contabil.ver` (já existia): ver e baixar os pacotes | sócios, administrador, financeiro, contador e programador |
| `contabil.gerar` (nova): gerar o pacote do mês, marcar "Enviado" e "Recebido" | administrador, sócios, financeiro e programador |
| `contabil.anexar` (nova): anexar ao mês a guia e o protocolo que o contador manda por fora | administrador, sócios, financeiro e programador |

As duas novas ficam em `ACOES_FINANCEIRAS`: o gerente (não sócio), o caixa e o supervisor nunca as têm (critério 5). O
contador continua só com `contabil.ver` e `fiscal.ver`. A ação `contabil.receber` do plano saiu com a área do contador.

### 3. A ordem dos PRs muda (o que não depende da E30 e da E20 parte 2 vem primeiro)
1. **Banco e permissões** (este): migração 0181, ações novas, esta decisão.
2. **Dados da empresa na tela:** Configurações, seção "Empresa" (razão social, CNPJ, nome fantasia), com o histórico.
3. **Números (esqueleto):** o servidor reúne as seções que já têm dados (1 faturamento, 2 notas com a lista dos XML, 5
   fechamentos do caixa e a linha da sorveteria, H10); as seções da E30 (3, 4, 6, 7) e o estoque (8, H7) saem "sem dados
   neste mês" (H8), nunca zero; fotografia, versão, "gerar de novo sem mudança devolve a mesma versão"; teste da soma contra a
   origem (critério 3).
4. **PDF de apresentação:** capa, índice e um resumo por seção, só da fotografia (mesma fotografia, mesmo PDF).
5. **ZIP:** PDF e XML em subpastas, download só com permissão, teto de tamanho, biblioteca nova registrada.
6. **Tela "Pacote contábil":** meses, versões, o que mudou, gerar, baixar, "Enviado" e "Recebido".
7. **Planilhas** (XLSX e CSV, H6), que passam a entrar no ZIP.
8. **Foto do estoque no fim do mês** (H7), com migração própria.
9. **Seções da E30** (3, 4, 6, 7), quando a E30 estiver aceita.
10. **Guias e protocolos do mês** (`contabil.anexar`), com migração própria.
11. **Aviso "o mês mudou depois do envio"** (worker), depois da resposta à pergunta 4 do plano (quem recebe).

Antes era planilhas, PDF e ZIP, e a tela no fim. O PDF e o ZIP vêm antes das planilhas porque só precisam da fotografia e dos
XML que já existem; as planilhas entram no ZIP quando ficarem prontas. Os dados da empresa entram cedo porque, sem eles, o
pacote não é gerado (H11).

### 4. Dados da empresa na tela (PR 2, Configurações → Empresa)
- O texto é limpo antes de gravar (metade solta de par sai, acento junto à letra em NFC, separadores de linha viram espaço,
  invisível sai, espaços repetidos viram um) e conferido com a mesma regra do banco; o erro chega em frase simples.
- **Duas pessoas com a tela aberta:** a última gravação vence; a anterior fica no histórico, com quem e quando (nada se
  perde, e a capa usa a que vale ao gerar). Sem aviso de "alguém mudou antes de você" nesta versão (revisão do PR 712, L7).
- **Pendência: CNPJ com letras.** A Receita Federal prevê um CNPJ alfanumérico (com letras) para inscrições novas; a norma, a
  data e a conta do dígito ficam a confirmar com o contador. Hoje o sistema só aceita os 14 números, aqui e no banco (`empresa_cnpj_valido`, migração 0053): letra no
  CNPJ é recusada com frase própria, nunca descartada calada. Quando a empresa (ou um fornecedor) tiver um CNPJ com letras,
  muda a conta do dígito nos dois lados, com teste (revisão do PR 712, L5). Não inventar a regra antes de ler a norma oficial.

## Alternativas descartadas
- **Guardar o ZIP (ou o PDF) de cada versão no banco:** o banco encheria com arquivos repetidos e a prova do critério 4
  dependeria de bytes de bibliotecas. A fotografia é pequena, e os arquivos saem dela sempre iguais.
- **Recusar a versão igual a QUALQUER versão anterior (chave única pela impressão):** o mês que muda e volta ao que era
  ficaria preso na versão errada. Compara com a última.
- **Usar a tabela `empresa` para a capa:** sem histórico, sem autor e com o nome do primeiro acesso. O cadastro novo guarda
  cada mudança.
- **Escrever a razão social e o CNPJ na migração ou no código:** pedido do responsável (cadastro editável) e regra do projeto
  (dados reais fora de código e testes).
- **Pacote de mês em andamento (prévia):** fica para a tela, se for pedido, sem gravar versão.

## Consequências
- O domínio (PR 3) só precisa montar a fotografia e comparar com a última; o banco garante a ordem, o "nada mudou" e a
  ligação com os dados da empresa, mesmo com dois cliques ao mesmo tempo.
- Mudar o jeito de reunir uma seção muda a fotografia: a próxima geração vira versão nova (o `formato` sobe), o que é o certo
  (o contador recebe o que mudou).
- As seções da E30 entram depois sem mudar o banco do pacote (a fotografia é JSON).
- Risco: uma fotografia muito grande (meses com milhares de notas). Teto de 20 MB no texto; o PR 3 mede.

## Critério de aceite e evidência
- `packages/banco/testes/migracao-0181.teste.ts` (PostgreSQL real): ida, volta e ida; CNPJ conferido; mês corrente recusado;
  versões em ordem; a mesma fotografia recusada (inclusive com as chaves em outra ordem); A, B, A vira versão 3; impressão =
  sha256 da fotografia; dados da empresa de agora e da mesma loja; duas gerações ao mesmo tempo; envio e recebido; nada muda
  nem se apaga (TRUNCATE recusado pelo gatilho de cada tabela); volta com dados recusada; o fuso da loja na virada do mês
  com a sessão em UTC, em Tóquio e em São Paulo; o worker só lê; nome fantasia ausente recusado; caractere invisível
  recusado. Sabotagens (ficaram vermelhas e foram desfeitas): sem o "nada mudou", sem a trava do pacote, recebido sem envio,
  mês corrente aceito, fuso trocado por UTC, fuso da sessão, sem o gatilho de TRUNCATE do pacote, sem o REVOKE do worker,
  comparação antiga do nome fantasia, conferência antiga de caractere.
- `packages/dominio/testes/matriz.teste.ts`: as duas ações novas só com administrador, sócios, financeiro e programador.
