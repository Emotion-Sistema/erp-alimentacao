/**
 * Roda uma vez quando o servidor do totem liga (Next.js). Confere a unidade deste servidor (ERP_TOTEM_UNIDADE; 3ª revisão do
 * PR T2a, BAIXO 7): valor inválido, obrigatória e ausente na produção, ou unidade que não existe no banco, e o servidor NÃO
 * sobe (a mensagem diz o que fazer). O mesmo para ENDERECO_DA_LOJA (revisão do PR 538, B5) e para a montagem com a fonte de
 * exemplo na homologação ou na produção (revisão do PR 639, L3). Sem banco configurado (só a tela com a fonte fictícia), nada a conferir.
 * A chave do link do Acompanhe (ERP_CHAVE_ACOMPANHE, decisão 0076, adendo do totem): o totem dá o QR da tela final. Torta, o
 * servidor NÃO sobe; faltando (fora dos testes e do desenvolvimento), erro claro no registro e a tela final sem o QR (no ar, o
 * compose exige). Nunca o valor da chave na mensagem.
 *
 * Só roda no Node: o `instrumentation.ts` importa este arquivo dentro de `if (process.env.NEXT_RUNTIME === "nodejs")`,
 * como a documentação do Next.js manda ("Importing runtime-specific code"). Assim a compilação para o Edge nem o lê (antes,
 * o `process.exit` no mesmo arquivo dava "A Node.js API is used ... not supported in the Edge Runtime").
 */
export async function conferirAoLigar(): Promise<void> {
  const { bancoDoTotem } = await import("./servidor/banco");
  const { conferirUnidadeAoLigar, enderecoDaLojaDoServidor, unidadeDoServidor } = await import("./servidor/rotas");
  const { conferirChaveDoAcompanhe, esperaDoEstoqueMs } = await import("@erp/dominio");
  const { conferirMontagem } = await import("./fonte/montagem");
  try {
    // Na homologação e na produção, só com a montagem da fonte real (revisão do PR 639, L3).
    conferirMontagem();
    // A espera máxima pela trava do estoque no "Pagar" (ERP_ESPERA_ESTOQUE_MS; plano G3, PR 5): valor errado, não sobe.
    esperaDoEstoqueMs();
    // H297 (T5-2c): a credencial da Mercado Pago nunca fica neste servidor.
    const { conferirSemCredencialDoCartao } = await import("./servidor/cartao");
    conferirSemCredencialDoCartao();
    // O endereço da loja para o QR do "Tenho o app" (revisão do PR 538, B5): obrigatório na produção, válido sempre.
    enderecoDaLojaDoServidor();
    const semChave = conferirChaveDoAcompanhe();
    if (semChave) console.error(JSON.stringify({ nivel: "erro", mensagem: `totem: ${semChave}` }));
    const db = bancoDoTotem();
    if (db) await conferirUnidadeAoLigar(db);
    else unidadeDoServidor();
  } catch (e) {
    console.error(JSON.stringify({ nivel: "erro", mensagem: `totem: o servidor não sobe. ${(e as Error).message}` }));
    process.exit(1);
  }
}
