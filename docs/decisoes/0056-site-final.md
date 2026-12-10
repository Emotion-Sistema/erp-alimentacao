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
1. **Medição própria (migração 0073).**
   - Um script próprio do site (inline, sem nada de fora; a política de conteúdo já só aceita script do próprio site)
     manda, ao abrir a página, só **o caminho e a categoria de onde a pessoa veio** (direto, busca, Instagram,
     Facebook, WhatsApp, outro site, dentro do próprio site), calculada no navegador: o endereço de origem nunca sai do
     aparelho. Ao tocar num link de WhatsApp, iFood, Instagram, mapa, e-mail ou telefone, manda só o tipo do link.
   - **Não conta:** quem liga "Não rastrear" ou o Controle Global de Privacidade no navegador, robôs e prévias de link
     (pelo nome do navegador), a prévia do painel, endereço que não é página do site.
   - **Sem cookie, sem identificador, sem IP:** o site só soma 1 numa contagem na memória (página + categoria) e grava
     as **somas do dia** a cada minuto, numa chamada só, pela função `site_contar` (SECURITY DEFINER). Nem na memória
     nem no banco há IP, endereço de origem, aparelho ou identificador. A tabela `site_medicao_dia` tem só dia, tipo,
     caminho, origem ou alvo e a quantidade.
   - **Quem grava:** o papel de gravação do site que já existia (`erp_site_orcamento`) ganha só a execução de
     `site_contar`; continua sem ler nem gravar nenhuma tabela direto. O papel de leitura (`erp_site`) segue só lendo a
     vitrine. A função confere tudo de novo: só hoje (fuso da loja), no máximo 500 itens e 10 mil por item, só categorias
     da lista e só caminhos que são páginas do site agora (fixas, livres no ar, categorias e produtos que o site mostra).
   - **Limites:** a memória do minuto aceita até 2 mil contagens diferentes (endereço inventado não enche); `/medir`
     passa pelo limite por endereço do site e só aceita 512 bytes; responde sempre 204, sem corpo e sem cookie.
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
3. **Kit para empresas em PDF** (`/para-empresas/kit.pdf`, link na página Para empresas). Feito no próprio site com
   `pdf-lib` (só JavaScript) e as fotos refeitas pelo `sharp` (já usado no projeto): capa com a frase e as fotos da
   abertura, os 3 serviços, os contatos, uma página por serviço com as fotos e os pacotes, "Como funciona", "Bom saber",
   plano recorrente e o salão. **Sem preço** (decisão 0040, item 4). Os textos são os publicados no painel; parte com
   selo de provisório põe "Texto provisório." no rodapé de cada folha. Guardado na memória até o Para empresas ou os
   Dados da casa mudarem de versão (no máximo um kit sendo feito por vez); `ETag`, cache de 10 minutos.
4. **Teste de carga leve** (`pnpm --filter @erp/site carga:leve`, `apps/site/scripts/carga-leve.mjs`, sem ferramenta
   de fora): N visitantes simultâneos por S segundos nas páginas principais, no kit, no mapa do site e na medição;
   reprova com erro de rede, resposta 5xx ou p95 acima do limite; `--conferir-limite` confere que um só endereço rápido
   demais recebe 429. Recusa rodar contra o domínio real sem `--sei-o-que-faco`.
   **Resultado (10/12/2026, sessão na nuvem, `next start` de produção com o banco local e as configurações padrão):**
   20 visitantes por 30 s, 4721 pedidos (156 por segundo), p50 100 ms, p95 295 ms, p99 376 ms, nenhum erro; o limite
   barrou 100 de 400 pedidos seguidos do mesmo endereço. As 2231 medições da carga viraram contagem no banco.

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

### Reversão da migração 0073
`0073_medicao_do_site.down.sql` é **só para desenvolvimento e teste**: apaga as contagens. Em homologação ou produção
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
  acesso direto; função descarta o que está fora da regra; tabela sem apagar; kit com os textos do painel, sem preço,
  com as fotos, guardado e refeito na versão nova; JSON-LD do Início com `@id`, datas especiais e sem nota; FAQPage,
  MenuItem com trilha e serviço citando a casa) e `packages/dominio/testes/site-medicao.teste.ts` (permissão cargo por
  cargo, período, somas por página, origem, toque e dia, orçamentos do período). Rota na matriz da API.
- Telas: `apps/gestao/testes-tela/site-final.spec.ts` (a visita e o toque no WhatsApp viram contagem, sem cookie, e
  "não rastrear" não manda nada; o painel em 390, 1280 e 1440, claro e escuro; o kit e o JSON-LD no site), mais
  `site.spec.ts`, `site-cms.spec.ts`, `site-cms-completo.spec.ts`, `site-equipe.spec.ts` e `cascas.spec.ts`.
- Carga leve com o resultado acima; `infra/homologacao/ensaio-local.sh` (papéis e funções).
