// Liberar um aparelho pelo terminal do servidor (H6 da decisão 0075): o caminho de quem ficou sem nenhum aparelho liberado
// (perdeu o celular, revogou todos) com "Exigir aparelho liberado" ligado. Gera um código de 10 minutos, em nome de uma
// pessoa que pode liberar (sócio, administrador ou programador), para digitar na tela de entrada do aparelho. Só quem tem
// acesso ao servidor usa; não há tela. Registra na auditoria e avisa os sócios no sino.
// Uso (no servidor): erp liberar-aparelho <login>   (chama este arquivo dentro do contêiner)
import { criarBanco } from "../packages/banco/src/index";
import { ErroDeRegra, gerarQrPeloServidor, QR_DO_SERVIDOR_VALE_MINUTOS } from "../packages/dominio/src/index";

const args = process.argv.slice(2).filter((a) => a !== "--");
const db = criarBanco(undefined, 2);
try {
  if (args.length !== 1) throw new ErroDeRegra("dados_invalidos", "Uso: erp liberar-aparelho <login>");
  const qr = await gerarQrPeloServidor(db, args[0]!);
  console.log(`\nCódigo de liberação, em nome de ${qr.pessoa}: ${qr.codigoNaTela}`);
  console.log(`Vale ${QR_DO_SERVIDOR_VALE_MINUTOS} minutos e serve uma vez só, para UM aparelho.`);
  console.log('No aparelho, abra a gestão, toque em "Liberar este aparelho" e digite o código.');
  console.log("Ficou na auditoria, e os sócios receberam o aviso no sino.\n");
} catch (e) {
  console.error(`\nNão foi possível: ${e instanceof ErroDeRegra ? e.message : (e as Error).message}\n`);
  process.exitCode = 1;
} finally {
  await db.destroy();
}
