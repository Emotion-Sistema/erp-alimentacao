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
