# 0056: site, parte final (E25.7): medição própria, dados para o Google, kit em PDF e carga leve

- Data: 10/12/2026
- Status: aceita (construída na `feat/e25-7-site-final`; hipóteses H1 a H6 a confirmar com o responsável)
- Assunto da sessão: E25.7, a última parte do site emotionjf.com.br (RC-07 §5 e §7)
- Complementa: decisões 0040 (site), 0052, 0054 e 0055 (painel do site e equipe), 0042 (layout)

## Contexto
- RC-07 §5: "medição própria e sem cookies (visitas por página, cliques em iFood e WhatsApp, orçamentos enviados),
  guardada no nosso banco e mostrada ao gestor. Nada enviado a terceiros". Bom para busca: dados estruturados de
  restaurante, cardápio e serviços. RC-07 §3.3: "kit para empresas em PDF para baixar (gerado com os mesmos textos e
  fotos do site)". RC-07 §7, E25.7: medição própria, dados para o Google, kit em PDF, teste de carga leve.
- Pedido do coordenador: nada de Google Analytics nem script de terceiros; sem cookies e sem guardar dado pessoal
  (contagens agregadas, sem IP guardado).
- O site já tinha JSON-LD de restaurante (Início, Visite), cardápio (Menu), item do cardápio e serviço (E25.1 a E25.3).

## Decisão
1. **Medição própria (migração 0075).**
   - Um script próprio do site (inline, sem nada de fora; a política de conteúdo já só aceita script do próprio site)
     manda, ao abrir a página, só **o caminho e a categoria de onde a pessoa veio** (direto, busca, Instagram,
     Facebook, WhatsApp, outro site, dentro do próprio site), calculada no navegador: o endereço de origem nunca sai do
     aparelho. Ao tocar num link de WhatsApp, Instagram, mapa, e-mail ou telefone, manda só o tipo do link.
   - **Sem iFood (revisão do CI):** o RC-07 §5 fala em "cliques em iFood", mas o site não mostra iFood (decisão 0040:
     o pedido é o do delivery próprio; "ifood" está na lista do que não pode aparecer no site, `site.spec.ts`), e não há
     link de iFood para medir. O tipo "ifood" saiu da medição (do script, da tabela e da função) e a Privacidade não
     cita iFood. Quando o site ganhar o "Fazer pedido" da loja online (E27), o toque nele pode virar um tipo novo
     ("pedido"), com migração própria.
   - **Não conta:** quem liga "Não rastrear" ou o Controle Global de Privacidade no navegador, robôs e prévias de link
     (pelo nome do navegador), a prévia do painel, endereço que não é página do site.
   - **Sem cookie, sem identificador, sem IP:** o site só soma 1 numa contagem na memória (dia + página + categoria) e
     grava as **somas** a cada minuto, em lotes de até 500, pela função `site_contar` (SECURITY DEFINER). Nem na memória
     nem no banco há IP, endereço de origem, aparelho ou identificador. A tabela `site_medicao_dia` tem só dia, tipo,
     caminho, origem ou alvo e a quantidade.
   - **O dia vai junto (revisão):** cada contagem guarda o dia em que a visita aconteceu (fuso da loja) e o lote leva
     esse dia; a função aceita hoje ou ontem. A soma gravada logo depois da meia-noite cai no dia certo.
   - **Quem grava:** o papel de gravação do site que já existia (`erp_site_orcamento`) ganha só a execução de
     `site_contar`; continua sem ler nem gravar nenhuma tabela direto. O papel de leitura (`erp_site`) segue só lendo a
     vitrine. A função confere tudo de novo: hoje ou ontem (fuso da loja), no máximo 500 itens, `n` inteiro de 1 a 10 mil
     (comparado como número: valor fora disso, até 1e30, é ignorado e não derruba o lote), só categorias da lista e só
     caminhos que são páginas do site agora (fixas, livres no ar, categorias e produtos que o site mostra).
   - **Lote grande no tempo-limite (revisão):** as páginas válidas são calculadas **uma vez por lote**, numa consulta só
     (antes era página a página e 500 caminhos parecidos com produto estouravam os 3 s do papel, perdendo o lote). E o
     site, antes de anotar, confere o caminho com as páginas que ele mesmo tem (painel + vitrine, já na memória):
     endereço inventado nem ocupa vaga. Teste com o papel real e 3 s: 2 mil caminhos inventados de produto mais visitas
     reais, as reais gravadas a tempo.
   - **Limites:** a memória do minuto aceita até 2 mil contagens diferentes; `/medir` passa pelo limite por endereço do
     site e só aceita 512 bytes; responde sempre 204, sem corpo e sem cookie.
   - **Na gestão:** "Visitas do site" (`/site/visitas`, grupo Cardápio, `site.editar`): 7, 30 ou 90 dias; páginas mais
     vistas, de onde vieram, toques nos contatos, pedidos de orçamento pelo site (da tabela de orçamentos, por serviço) e
     visitas por dia. Só tabelas e só contagens.
   - Contagem não é registro de alguém: a linha do dia é somada (UPDATE), mas DELETE e TRUNCATE são recusados.
2. **Dados estruturados (revisão do que existia).**
   - Restaurante com `@id` próprio (`/#casa`), `hasMenu` e o endereço numa forma só; o serviço e os eventos citam a casa
     por esse `@id`.
   - O horário semanal continua o da página (lista confirmada pelo responsável em 06/12/2026); entram as **datas
     especiais do cadastro** (feriado fechado, horário de evento) dos próximos 60 dias (`specialOpeningHoursSpecification`).
   - Novos: perguntas (`FAQPage`) iguais às da página, eventos da agenda (`Event`, com o dia), trilha (`BreadcrumbList`)
     nas páginas de categoria e de produto, dieta no item do cardápio (vegetariano, sem glúten, sem lactose, pelo mesmo
     selo da ficha técnica).
   - Continua: nada de nota ou avaliação; produto escondido no painel não entra no cardápio do Google; preço só com a
     chave da página ligada (decisão 0040).
   - **"Sem lactose" vira `LowLactoseDiet`**: o vocabulário do schema.org não tem dieta "sem lactose"; a mais próxima é
     "pouca lactose". O site continua escrevendo "Sem lactose" para as pessoas.
3. **Kit para empresas em PDF** (`/para-empresas/kit.pdf`, link na página Para empresas). Feito no próprio site com
   `pdf-lib` (só JavaScript) e as fotos refeitas pelo `sharp` (já usado no projeto): capa com a frase e as fotos da
   abertura, os 3 serviços, os contatos, uma página por serviço com as fotos e os pacotes, "Como funciona", "Bom saber",
   plano recorrente e o salão. **Sem preço** (decisão 0040, item 4). Os textos são os publicados no painel; parte com
   selo de provisório põe "Texto provisório." no rodapé de cada folha. Guardado na memória até o Para empresas ou os
   Dados da casa mudarem de versão (no máximo um kit sendo feito por vez); `ETag`, cache de 10 minutos. **Falha na
   montagem (revisão):** fica guardada por 60 s (a mesma versão não é refeita a cada pedido), com uma linha no registro.
4. **Teste de carga leve** (`pnpm --filter @erp/site carga:leve`, `apps/site/scripts/carga-leve.mjs`, sem ferramenta
   de fora): N visitantes simultâneos por S segundos nas páginas principais, no kit, no mapa do site e na medição;
   reprova com erro de rede, resposta 5xx ou p95 acima do limite; `--conferir-limite` confere que um só endereço rápido
   demais recebe 429. Recusa rodar contra o domínio real sem `--sei-o-que-faco`. **Limite dessa trava:** ela reconhece o
   domínio só pelo nome escrito no endereço (`emotionjf.com.br`); um IP do servidor ou outro nome que aponte para ele
   não é barrado. Quem roda é que combina antes.
   **Resultado (10/12/2026, sessão na nuvem, `next start` de produção com o banco local e as configurações padrão):**
   20 visitantes por 30 s, 4721 pedidos (156 por segundo), p50 100 ms, p95 295 ms, p99 376 ms, nenhum erro; o limite
   barrou 100 de 400 pedidos seguidos do mesmo endereço. As 2231 medições da carga viraram contagem no banco.

5. **Política de privacidade (revisão).** A versão 1 dizia "Hoje o site não mede as visitas", o que ficaria falso. A
   migração 0075 publica uma **versão nova da Privacidade** (a partir da que está no ar; nota "E25.7:" na versão) com a
   seção "Medição de visitas" reescrita em palavras simples: conta as visitas no nosso sistema, sem cookie, sem IP e sem
   identificar ninguém; conta só a página, de onde veio (por tipo) e os toques nos contatos; guarda só os totais do
   dia; "Não rastrear" e GPC são respeitados. O texto fica com o **selo de provisório** (o responsável revisa com o
   jurídico), como as outras partes da Privacidade. O espelho legível é `PRIVACIDADE_MEDICAO_DE_VISITAS` em
   `site-cms-inicial.ts` (a versão 1 continua lá, como era); a reversão da 0075 tira a versão nova e volta a anterior.

### Hipóteses (a confirmar com o responsável)
- **H1** Visita = cada página aberta (sem cookie não dá para contar pessoas diferentes). A navegação dentro do site
  aparece como origem "dentro do próprio site".
- **H2** Quem vê as visitas: os mesmos que editam o site (`site.editar`: sócios, administrador e gerente).
- **H3** As somas do minuto que estavam na memória se perdem se o site cair ou o banco não responder (é medição, não
  registro de ninguém; fica uma linha no registro).
- **H4** O papel de gravação do site (`erp_site_orcamento`) serve à medição também (só mais uma função), em vez de um
  papel novo com senha nova no servidor.
- **H5** O kit não tem os depoimentos, logos e portfólio do RC-07 (ainda não existem conteúdos autorizados); quando o
  painel os tiver, entram no kit.
- **H6** "Proposta em PDF montada na gestão a partir da oportunidade" (S10) continua para depois (RC-07 §7, "Depois"):
  o kit é o material geral; a proposta tem itens e valores de cada pedido.

### Número da migração: 0075 (e não 0073)
Esta migração nasceu como 0073, mas a E27 parte 1 entrou antes na `main` com a 0074, e a homologação já tem a 0074. O
migrador (`packages/banco/src/migrar.ts`) aplica, em ordem de número, toda migração ainda não registrada: num banco com a
0074, a 0073 seria aplicada (fora de ordem no tempo), mas "reverter a última" desfaz sempre a de MAIOR número, ou seja,
desfaria a 0074 da E27 e não a 0073 que acabou de entrar (conferido de verdade num banco de teste migrado com a `main`
até a 0074 e depois com esta branch). Renumerada para **0075**: em todo banco ela vem depois da 0074, e a reversão
desfaz a migração certa. A E27 parte 2 passa a usar a 0076.

### Reversão da migração 0075
`0075_medicao_do_site.down.sql` é **só para desenvolvimento e teste**: apaga as contagens e a versão da Privacidade
publicada pela 0075 (a anterior volta a valer). Em homologação ou produção
não se roda; voltar atrás lá é uma migração nova que desliga o uso, sem apagar nada (skill `migracao-segura`).

## Alternativas descartadas
- **Google Analytics ou outro serviço de medição:** manda dado do visitante para terceiros, põe cookie e script de fora
  (proibido pelo RC-07 e pela política de conteúdo do site).
- **Guardar cada visita (uma linha por pedido):** cresceria sem fim e aproximaria de um registro de pessoas; a soma do
  dia responde ao que o gestor precisa.
- **Contar no proxy do site (todo pedido):** contaria robôs e endereços inventados, e o proxy não tem acesso ao banco;
  o script na página só conta quem abriu a página num navegador.
- **PDF gerado com o Chrome (imprimir a página):** precisaria de um navegador inteiro no servidor; `pdf-lib` é leve.
- **Ferramenta de carga de fora (k6, JMeter):** mais uma instalação; o `fetch` do Node basta para a carga leve.

## Consequências
- O gestor vê de onde vêm as visitas e quantos tocam no WhatsApp sem nenhum serviço de fora e sem dado pessoal.
- Mais uma função no papel de gravação do site (listas do `ensaio-local.sh` e de `empresas.teste.ts` atualizadas).
- O site ganha duas dependências (`pdf-lib` 1.17.1 e `sharp` 0.35.5, a mesma versão do domínio).

## Critério de aceite e evidência
- Testes contra PostgreSQL real: `apps/site/testes/site-final.teste.ts` (medição grava só as somas pelo papel de
  gravação; não conta robô, "não rastrear", prévia, corpo estranho; teto da memória; nada de IP na tabela; papéis sem
  acesso direto; função descarta o que está fora da regra, inclusive `n` de 1e30, negativo, fracionário ou texto;
  caminho inventado nem entra na memória; dia de ontem aceito e outro dia ignorado; lote de 2 mil caminhos inventados
  com o papel real e 3 s; tabela sem apagar; Privacidade publicada explica a medição e segue provisória; kit com os
  textos do painel, sem preço, com as fotos, guardado e refeito na versão nova, falha guardada por 60 s; JSON-LD do Início com `@id`, datas especiais e sem nota; FAQPage,
  MenuItem com trilha e serviço citando a casa) e `packages/dominio/testes/site-medicao.teste.ts` (permissão cargo por
  cargo, período, somas por página, origem, toque e dia, orçamentos do período). Rota na matriz da API.
- Telas: `apps/gestao/testes-tela/site-final.spec.ts` (a visita e o toque no WhatsApp viram contagem, sem cookie, e
  "não rastrear" não manda nada; o painel em 390, 1280 e 1440, claro e escuro; o kit e o JSON-LD no site), mais
  `site.spec.ts`, `site-cms.spec.ts`, `site-cms-completo.spec.ts`, `site-equipe.spec.ts` e `cascas.spec.ts`.
- Carga leve com o resultado acima; `infra/homologacao/ensaio-local.sh` (papéis e funções).
