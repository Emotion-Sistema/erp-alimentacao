/**
 * As permissões do aplicativo (erp_app) e do worker (erp_worker) nas tabelas, que o papeis.ts aplica a cada implantação.
 * Ficam aqui para o teste aplicar exatamente as mesmas (packages/banco/testes/papeis-permissoes.teste.ts).
 */
export const PERMISSOES_DAS_TABELAS = `
    GRANT USAGE ON SCHEMA public TO erp_app, erp_worker;
    GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO erp_app, erp_worker;
    REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public FROM erp_app, erp_worker;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO erp_app, erp_worker;
    REVOKE ALL ON migracao_aplicada FROM erp_app, erp_worker;
    -- Unidades padrão são fixas (decisão 0015): só migração muda o fator de kg ou litro.
    REVOKE INSERT, UPDATE ON unidade_medida FROM erp_app, erp_worker;
    -- Contador do limite de requisições da página pública (não é histórico): a loja limpa as janelas velhas.
    GRANT DELETE ON limite_publico TO erp_app;
    -- Conta do cliente da loja online (migração 0070, decisão 0053): a exclusão a pedido (LGPD) apaga os dados pessoais e
    -- os vínculos; os códigos de entrada e os contadores de tentativas são limpos ao passar do prazo (pela loja e, de hora
    -- em hora, pelo worker). Nos vínculos, o gatilho recusa o DELETE fora da exclusão (erp.exclusao_lgpd ligado na própria
    -- transação). Eventos, aceites e a própria conta nunca se apagam.
    GRANT DELETE ON cliente_dados, cliente_codigo, limite_tentativa, cliente_funcionario, cliente_funcionario_fim,
      cliente_convenio_pedido, cliente_convenio_decisao, cliente_convenio_fim TO erp_app;
    GRANT DELETE ON cliente_codigo, limite_tentativa TO erp_worker;
`;

/**
 * Em que banco o papeis.ts pode mexer (dono, permissões e migrações). Desde a E24 (decisão 0050) ele usa o banco da
 * URL_ADMIN (erp na homologação, erp_treino no treino), e não mais o nome fixo "erp". Por isso recusa os bancos de
 * sistema do PostgreSQL: "postgres" (o de manutenção) e os modelos "template*", que nunca podem virar o banco do ERP.
 */
export function nomeDoBancoDosPapeis(url: string): string {
  if (!URL.canParse(url)) throw new Error("URL_ADMIN inválida.");
  const nome = decodeURIComponent(new URL(url).pathname.slice(1));
  if (!nome) throw new Error("URL_ADMIN sem o nome do banco (ex.: .../erp).");
  if (nome === "postgres" || /^template/i.test(nome))
    throw new Error(`Recusado: "${nome}" é um banco de sistema do PostgreSQL; os papéis e as migrações vão no banco do ERP (ex.: erp, erp_treino).`);
  return nome;
}
