# 2026-12-29: mesa pelo QR, o seu total com o serviço e os nomes que não se repetem

- Assunto da sessão: os dois leves que o revisor deixou no PR 683.
- Branch / PR: `fix/mesa-qr-servico-e-nomes`. Sem migração, sem permissão nova.

## O que foi feito
1. **Seu total com o serviço.** Antes a Ana lia R$ 72,80 "(sem o serviço)" e o caixa cobrava R$ 80,08 dela. Agora o "Seu
   total" é a parte dela na conta do caixa como ele cobra (com o serviço), mais o que ela marcou e ainda não foi com a
   estimativa do serviço pela mesma regra do caixa (`parteEmCentavos` sobre os itens). Com e sem divisão, do mesmo jeito. A
   página: "Seu total: R$ 80,08 · Conta da mesa até agora: R$ 88,88 (com 10% de serviço)".
2. **Nomes iguais.** O caixa junta quem paga pelo nome, sem diferença de maiúsculas ("Ana" e "ana" eram um pagador só, e as
   duas viam a soma das duas partes). Ao entrar na mesa (no servidor, sob a trava da mesa), o nome que já está na comanda,
   ignorando maiúsculas, acentos e espaços repetidos, ganha o número seguinte: "Ana", "ána 2", "ANA 3". Contam os nomes dos
   outros celulares (também o "Cliente N" de quem não deu nome), os itens lançados pelo atendente com nome, a divisão gravada e
   os pagamentos com pagador. O número cabe nos 30 caracteres. Recusados, com a frase "Este nome é usado pela conta da mesa":
   "Mesa" (o pagador do que não tem dono, `PAGADOR_DA_MESA`, o único nome que o caixa e a divisão reservam) e "Cliente N" (o
   nome que o caixa usa para o celular sem nome).
- Testes contra PostgreSQL real (`clube-mesa.teste.ts`, bloco "leves"; `mesa-api.teste.ts`, B3): Ana e Bia com 10% de
  serviço, sem e com divisão, e o item ainda não enviado; três "Ana" separadas no caixa, cada uma vendo só a sua parte, a
  divisão e o pagamento de uma delas sem mexer nas outras; os reservados recusados sem gravar, pela API também. Sabotagens
  vermelhas e desfeitas: sem tirar os acentos; sem diferenciar o repetido; sem recusar os reservados; sem o serviço no que não
  foi; o seu total sem o serviço, como antes.

## Revisão do PR 689 (aprovado, com ajustes antes de juntar)
1. **Emoji partido:** o número do nome repetido cortava o nome com `slice`, que podia partir um emoji ao meio; o banco gravava
   "�" e os nomes seguintes saíam IGUAIS (o caixa juntava as partes). Agora o corte é por grafema (`Intl.Segmenter`). Teste:
   um nome de 30 posições quase só de emojis, 4 entradas, 4 nomes diferentes e sem "�". Com o `slice`, vermelho.
2. **Concorrência:** teste com 8 entradas ao mesmo tempo, "Ana" e "ÁNA": 8 nomes diferentes. Tirando a trava da mesa, o teste
   fica vermelho (em 3 de 3 rodadas), e o que aparece é a regra do banco `mesa_sessao_numero` (dois celulares com o mesmo
   número). O contador de entradas por minuto da comanda (uma linha travada na mesma transação) também enfileira as entradas;
   a trava da mesa é quem garante a ordem antes de tudo.
3. **Letras parecidas:** a comparação usa NFKD (era NFD): "Ｍｅｓａ", "𝐌𝐞𝐬𝐚" e "Cliente ２" são recusados. **Aceito:** o
   "Меsа" com letras cirílicas continua entrando (é outro alfabeto; o caixa também o vê como outro nome).
4. **Estimativa do que ainda não foi:** sai com o desconto do caixa por porcentagem (o comum e o de funcionário), como o caixa
   vai cobrar. Teste: 20% e 10% de serviço; a estimativa bate com a parte cobrada depois do envio (até 2 centavos do
   arredondamento da partilha). **Leve, anotado:** o desconto de convênio (por categoria) não entra na estimativa; o de valor
   fixo e a cortesia não mudam com itens novos.
5. **Quem perde o cookie, ou é tirado e entra de novo, vira "Ana 2":** os itens já enviados ficam com "Ana" (outro pagador no
   caixa), e o "Seu total" do celular novo recomeça só com os itens novos. O atendente vê os dois na lista e pode juntar no
   caixa pela divisão. Aceito.

## O que foi decidido (e por quê)
- **Hipótese (escolha de exibição, dá para voltar atrás):** o "Seu total" mostra o serviço, igual ao caixa (recomendação do
  revisor). Voltar atrás é trocar uma linha no domínio (`meuTotal`) e o texto da página.
- O nome repetido é diferenciado com o que a pessoa digitou ("ána 2"), sem trocar a grafia.

## O que ficou pendente
- O atendente ainda pode lançar um item com o nome de um celular (por exemplo, "Ana" quando já há uma Ana pelo QR): os dois
  ficam no mesmo pagador, como no caixa de sempre. Não mudou aqui.

## 👉 Ficou para o responsável
Nada.

## Skills usadas / skill que valeria criar
`pagina-publica`, `checklist-pr`.
