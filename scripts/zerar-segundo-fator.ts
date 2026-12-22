// Zerar o segundo fator de alguém pelo terminal do servidor (H6 da decisão 0011): o caminho do sócio investidor único
// que perdeu o celular quando não há outro sócio investidor nem o programador (que zera pela tela desde 19/12/2026). Só
// quem tem acesso ao servidor usa; não há tela. Registra na auditoria e avisa os sócios
// investidores. Uso (no servidor): erp zerar-segundo-fator <login>   (chama este arquivo dentro do contêiner)
import { criarBanco } from "../packages/banco/src/index";
import { ErroDeRegra, zerarSegundoFatorPeloServidor } from "../packages/dominio/src/index";

const args = process.argv.slice(2).filter((a) => a !== "--");
const db = criarBanco(undefined, 2);
try {
  if (args.length !== 1) throw new ErroDeRegra("dados_invalidos", "Uso: erp zerar-segundo-fator <login>");
  const p = await zerarSegundoFatorPeloServidor(db, args[0]!);
  console.log(`\nPronto: o segundo fator de ${p.nome} (login "${p.login}") foi zerado e as sessões abertas dele foram encerradas.`);
  console.log("Ficou na auditoria, e os sócios investidores receberam o aviso no sino.");
  console.log("No próximo acesso, o sistema pede para configurar de novo o código do aplicativo autenticador.\n");
} catch (e) {
  console.error(`\nNão foi possível: ${e instanceof ErroDeRegra ? e.message : (e as Error).message}\n`);
  process.exitCode = 1;
} finally {
  await db.destroy();
}
