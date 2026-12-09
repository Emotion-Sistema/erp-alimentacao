# 0053: conta do cliente, descontos no delivery e aplicativo instalável (E26 parte 2)

- Data: 09/12/2026
- Status: proposta (construída na branch `feat/e26-loja-parte2`; hipóteses H1 a H12 aguardam o "ok")
- Assunto da sessão: E26 parte 2, o cliente e os descontos (RC-08, RC-21, RC-13 §3a, decisão 0047; continua a 0051)

## Contexto
Fatos:
- A parte 1 da E26 (decisão 0051) fez a loja online e o carrinho com a conta feita no servidor, sem pagamento. Nada da
  E26 cria pedido, ticket, reserva ou baixa: o pedido online só entra no fluxo do RC-01 na E27, depois da confirmação
  autenticada do provedor de pagamento.
- O RC-08 pede identificação leve (nome e telefone), conta opcional, dados mínimos com consentimento e exclusão a pedido,
  o desconto de funcionário no delivery (RC-13 §3a: 15% sobre produtos + frete, sem acumular, vale o maior) e o
  aplicativo instalável com o cardápio em cache sem conexão.
- O RC-21 decidiu (19/11/2026): login **sem senha**, com **código de 6 números por e-mail**; o celular é opcional; a
  conta do Clube (CPF, CEP, nascimento, alergias) vem logo depois da E26.
- Nenhum serviço de e-mail ou SMS está contratado, e nenhum pode ser inventado. O Pix (decisão 0043) já tem o modelo de
  porta + simulador que só liga em ambiente de teste.
- A decisão 0047 deixou pronto o encaixe do convênio no delivery (`foraDaRegra(..., "delivery")`).

## Decisão
1. **Conta opcional, sem senha.** A pessoa digita o e-mail, recebe um código de 6 números (vale 10 minutos, 5
   tentativas; no máximo 5 códigos por e-mail em uma hora; um código novo derruba o anterior) e entra. Na primeira vez:
   nome, telefone e o aceite (texto e versão guardados com a hora). A resposta de "mandar o código" é a mesma com ou sem
   conta (ninguém descobre quem tem conta). O aparelho fica logado por 90 dias (segredo num cookie HttpOnly,
   SameSite=Lax; no banco, só o resumo). "Sair deste aparelho", "Sair de todos os aparelhos" e "Apagar a minha conta" na
   própria conta (`/entrar`, que virou "Sua conta").
2. **Envio do código: porta e simulador** (`cliente-codigo-envio.ts`), como no Pix. O simulador não manda nada: a loja
   mostra o código na tela com o aviso "Ambiente de teste". Ele só liga onde o simulador do Pix liga (testes,
   desenvolvimento, homologação e treino) e é recusado com `ERP_AMBIENTE=producao`; a trava
   `infra/conferir-sem-simulador.sh` também recusa `ERP_CODIGO_ENVIO=simulador` na configuração de produção. Sem envio
   ligado, a loja diz que a conta não está disponível e o cliente pede como convidado. **O envio de verdade é pendência.**
3. **Convidado (identificação leve):** sem conta, o pedido pede nome e telefone (o servidor confere o formato; sem eles,
   o pedido não fecha). Nesta etapa eles ficam só no aparelho do cliente; vão para o servidor com o pedido pago (E27).
4. **Dados mínimos (LGPD).** A conta guarda só nome, e-mail, telefone, o último endereço e o último carrinho. Nada de CPF
   na conta (o CPF do convênio é conferido pelo resumo da 0047 e não fica na conta).
   - **Exclusão a pedido:** apaga de verdade nome, e-mail, telefone, endereço, carrinho, os vínculos com funcionário e
     convênio e os códigos de entrada; encerra todos os aparelhos. Fica só o que não identifica a pessoa: o número e a
     data da conta, a hora da exclusão, os aceites (versão e hora) e os eventos (o tipo e a hora, sem o dado). É a
     exceção ao "nada se apaga" do RC-17 prevista no RC-21 §5a. Depois, o mesmo e-mail pode criar uma conta nova, do zero.
   - **Quem na gestão vê o telefone (e o nome e o e-mail): ninguém nesta etapa.** A gestão (seção Loja online) mostra só
     quantas contas existem. O telefone vai para quem prepara e entrega junto com o pedido pago (E27 a E29), com permissão
     própria a decidir. A auditoria não guarda dado de cliente.
5. **"Pedir de novo"** (O19): logado, o último carrinho e o endereço ficam na conta (guardados a cada revisão que deu
   certo); "Pedir de novo" traz o carrinho para o aparelho, e o endereço preenche o carrinho vazio. Na E27/E28, com
   pedidos pagos, entra o histórico de pedidos.
6. **Desconto de funcionário no delivery (RC-13 §3a):** o funcionário liga a conta de cliente ao cadastro dele **uma
   vez**, com o usuário e a senha do sistema (o mesmo controle de tentativas do login, e mais 5 erros por conta em 10
   minutos). Precisa estar ativo e com cargo; sócios e administrador ainda não usam (decisão 0038). Uma conta por
   funcionário. O desconto é o percentual de hoje (`funcionario_desconto_config`, 15%) **sobre produtos + entrega**, com
   o mesmo arredondamento do caixa (meio centavo para cima). Desligado do cadastro, perde na hora, sozinho.
7. **Convênio no delivery (decisão 0047):** a pessoa liga a conta ao convênio pelo **CPF ou pelo código** da lista (o
   modo "nome na lista" não serve a distância). A busca passa só pelos convênios vigentes que têm o canal delivery; errar
   conta uma tentativa (5 em 10 minutos bloqueiam) e nada do que foi digitado é guardado. O desconto segue a regra de agora
   (dia, horário, canal, categorias) sobre os produtos do convênio. **O limite do convênio e a fatura da empresa ficam
   para a E27** (são da transação do pedido): a revisão avisa.
8. **Não acumula: vale o maior.** A revisão calcula o desconto de funcionário e o do convênio e aplica só o maior (pelo
   pedido inteiro), dizendo qual venceu. Convidado não tem desconto.
9. **Aplicativo instalável e cardápio sem conexão:** um service worker (`apps/loja/public/sw.js`) guarda só o que é
   público e igual para todos (a página do cardápio, os arquivos dela e a resposta do cardápio), sempre "primeiro a
   rede". Sem conexão, o cardápio guardado aparece com o aviso "dá para ver o cardápio guardado, mas não para pedir". No
   cardápio, o convite para instalar (Android: botão Instalar; iPhone: o passo a passo). O atalho abre no cardápio.
10. **Banco, migração 0070** (a 0069 está reservada para o CMS do site): `cliente_conta`, `cliente_conta_fim`,
    `cliente_aceite` e `cliente_evento` (só inserção, sem dado pessoal); `cliente_dados` (os dados pessoais, os únicos;
    apagados na exclusão); `cliente_codigo` e `cliente_sessao` (só resumos); `cliente_funcionario` e
    `cliente_convenio` (os vínculos). O índice e o "um por" são garantidos pelo banco (e-mail único, um funcionário e uma
    pessoa do convênio por conta).
11. **Rotas públicas novas:** `GET /api/loja/conta` e `POST /api/loja/conta/<ação>` (código, entrar, dados, guardar,
    sair, sair de todos, apagar, ligar e desligar funcionário e convênio). Todo POST exige o cabeçalho Origin da própria
    loja; limite por IP (IPv6 pela faixa /64; IPv4 escrito como IPv6 conta como o IPv4), por e-mail (3 códigos e 10
    entradas por minuto), por conta e um fusível geral; corpo pequeno; sem cache; sem detalhe técnico. A revisão do
    pedido usa a conta do aparelho, e a memória curta da revisão separa por conta (o desconto de uma conta nunca aparece
    para outra).

## Hipóteses para o "ok" do responsável
- **H1.** Login sem senha pelo código no e-mail (RC-21 §6), com o envio de verdade como pendência; até lá, conta só na
  homologação e no treino (simulador). Na produção, sem envio ligado, só convidado.
- **H2.** Na conta: nome, e-mail e telefone obrigatórios (o telefone é o da identificação leve do RC-08). Trocar o e-mail:
  apague a conta e crie outra (trocar contato com código novo fica para o Clube).
- **H3.** Código: 6 números, 10 minutos, 5 tentativas, 5 por hora por e-mail. Aparelho logado por 90 dias.
- **H4.** Convidado: nome e telefone só no aparelho até o pedido pago (E27).
- **H5.** Ninguém na gestão vê os dados do cliente na E26; a gestão vê só o número de contas.
- **H6.** Limites por minuto da conta: ver 120 por IP; código 10 por IP e 3 por e-mail; entrar 30 por IP e 10 por e-mail;
  mudar 60 por IP e por conta; ligar funcionário ou convênio 10 por IP e por conta; fusíveis gerais bem acima do pico.
- **H7.** Funcionário liga a conta com o usuário e a senha do sistema (o RC-08 fala em "código pessoal": no sistema, é
  o login de cada um, como no caixa, decisão 0038).
- **H8.** Desconto de funcionário no delivery sobre produtos + entrega; convênio só sobre os produtos do convênio; vale
  o maior pelo pedido inteiro.
- **H9.** Convênio no delivery só por CPF ou código (não pelo nome), e só nos convênios que marcaram o canal delivery.
- **H10.** O carrinho e o endereço da conta são o "pedir de novo" da E26; o histórico de pedidos vem com o pedido pago.
- **H11.** O aplicativo guarda só o cardápio (público) para ver sem conexão; nada da conta nem do pedido.
- **H12.** Texto do aceite (versão 2026-12-09) provisório, a revisar com o jurídico (RC-21 §6).

## Pendências
- **Envio de verdade do código** (serviço de e-mail, chave no cofre): o responsável escolhe; nada contratado sem ele.
- **E27:** o limite do convênio e a fatura da empresa na transação do pedido; o nome e o telefone do convidado e da conta
  vão com o pedido pago; quem vê o telefone para entregar (permissão própria).
- Clube (logo depois da E26): CPF criptografado, CEP, nascimento, alergias, pontos (RC-21 §2 e §5a).
- Pedido de exclusão por outro canal (o cliente que perdeu o e-mail): ferramenta na gestão para o encarregado de dados.

## Alternativas descartadas
- **SMS ou e-mail de um serviço escolhido agora:** seria serviço pago sem contrato (regra do projeto).
- **Senha:** o RC-21 decidiu sem senha.
- **Guardar o histórico das mudanças de nome e telefone:** guardaria dado pessoal antigo para sempre; o evento sem o
  dado atende o "toda mudança fica registrada" do RC-21.
- **Mostrar a lista de clientes na gestão:** o RC-21 pede números totais, sem lista, salvo autorização do dono.
- **Convênio escolhendo a empresa numa lista pública:** mostraria a qualquer um quais empresas têm convênio; o documento
  basta.

## Critério de aceite e evidência
- `packages/dominio/testes/cliente-conta.teste.ts` (PostgreSQL real): código e cadastro (sem aceite não cria; o código
  não é gasto antes do cadastro), resposta igual com ou sem conta, 5 erros bloqueiam, vencido e anterior não entram, 5
  códigos por hora, formatos; endereço e carrinho guardados (preço no carrinho recusado), eventos sem o dado; sair e
  sair de todos; **exclusão: varredura do banco inteiro (todas as tabelas, inclusive a auditoria) sem o nome, o e-mail, o
  telefone e a rua**, e o que fica (número, fim, aceite, eventos); a gestão só com o número; funcionário (15% sobre
  produtos + entrega, desligado perde, sócio recusado, 5 erros bloqueiam, um por conta); convênio (CPF errado conta
  tentativa, categorias, fora do canal delivery não acha, vale o maior com o de funcionário); convidado sem nome e
  telefone não fecha; o simulador nunca em produção.
- `apps/gestao/testes/dados-do-cliente.teste.ts`: **cada cargo**, todas as leituras da gestão, a busca e a auditoria:
  nenhuma traz o telefone, o e-mail, o nome ou a rua do cliente.
- `apps/loja/testes/conta-api.teste.ts`: cookie HttpOnly e SameSite, Origin obrigatório, limite por e-mail, a memória da
  revisão não mistura contas, apagar pela API, sem envio ligado, IPv4 escrito como IPv6.
- `apps/gestao/testes-tela/loja-conta.spec.ts`: a conta em 390, 1280 e 1440, claro e escuro (criar pelo código, pedir
  de novo, apagar), o desconto de funcionário no resumo e o cardápio sem conexão.
