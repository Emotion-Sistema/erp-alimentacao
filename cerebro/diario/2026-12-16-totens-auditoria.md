# 2026-12-16: totens de autoatendimento (auditoria e arquitetura)

- Assunto da sessão: auditoria profunda do sistema e arquitetura dos totens (ideia nº 20)
- Branch / PR: `claude/brave-feynman-3ibde1` (só `cerebro/` e `docs/`)

## O que foi pedido
15/12: atuar como arquiteto, investigar o sistema de verdade (sem presumir pelo nome dos arquivos) e só depois propor
a arquitetura dos totens (pedido, personalização, promoções, Pix, crédito e débito, confirmação, acompanhamento, gestão
central), com evidências e sem escrever código nem criar arquivos. 16/12: "Pode registrar".

## O que foi feito
- Auditoria só de leitura: 4 agentes (pedidos/estoque/produção; pagamentos/financeiro/fiscal; loja online e mesa QR;
  autenticação/gestão/infra) e conferência própria dos pontos críticos no SQL e no domínio.
- Documento com 15 seções entregue no chat; a versão para o cérebro está em `cerebro/frentes/totens.md`.
- Registrado: ideia nº 20, decisão 0066 (proposta), linha do totem no RC-03 apontando para a decisão.

## O que foi decidido (e por quê)
- Proposta (falta o "ok"): totem = novo ponto de venda do canal `loja`, com o motor de "pagar antes do preparo" do
  pedido online generalizado (`ponto_de_venda` em `loja_pedido`), para herdar baixa única, gatilho do banco e devolução
  automática sem copiar nada. Canal novo e tabelas próprias foram descartados (custo e duplicação).
- Porta nova de cartão presencial; modalidade só depois da documentação e do contrato do adquirente.

## O que ficou pendente
- "ok" às hipóteses H1 a H10 da 0066; dono (maquininha integrada) e contador (nota no totem).
- Encaixar as fases T1 a T8 no roteiro (o totem não está em E01 a E36).

## O que deu errado ou surpreendeu
- A homologação não recebe versão nova desde o PR 302 (no ar: 93bf440). As implantações de f3afd98, 4befb06 e
  2525b40 falharam ("não mostrou a versão em 30 minutos"; no servidor: `erp registros`). Fora deste assunto: anotado no
  estado atual para uma sessão própria.
- Teste instável no CI do PR 319: `loja-codigo-funcionario.teste.ts`, "o worker (papel erp_worker) marca o vencido e a
  auditoria na mesma transação", com `role "erp_app" does not exist` (passou na main em 2525b40; parece depender da
  ordem). Fora deste assunto: anotado no estado atual.
- Pagamentos online (e os do totem) não entram no financeiro e não há conciliação com o provedor.

## 👉 Ficou para o responsável
Conferir H1 a H10 da 0066; perguntar ao dono pela maquininha e ao contador pela nota no totem.

## Skills usadas / skill que valeria criar
`nova-ideia-cliente`, `encerrar-sessao`, `checklist-pr`. Nenhuma skill nova.
