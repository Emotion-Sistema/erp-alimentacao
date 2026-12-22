/**
 * Registro das falhas das rotas de foto do site (antes, o "503 Foto indisponível agora" não deixava rastro nenhum). Uma
 * linha JSON no erro padrão, no máximo uma a cada 10 s por rota: só a rota e a mensagem do erro (do banco ou do
 * pool: "timeout exceeded when trying to connect", "sorry, too many clients already"...). Nada de código da foto, endereço,
 * IP, endereço do banco nem senha.
 */
const ultimo = new Map<string, number>();

/** Tira da mensagem qualquer endereço de banco (postgres://usuario:senha@...), por garantia. */
const semSegredo = (texto: string) => texto.replace(/postgres(?:ql)?:\/\/\S+/gi, "postgres://…").slice(0, 300);

export function registrarFalhaDaFoto(rota: string, erro: unknown): void {
  const agora = Date.now();
  if (agora - (ultimo.get(rota) ?? 0) < 10_000) return;
  ultimo.set(rota, agora);
  const mensagem = erro instanceof Error ? erro.message : String(erro);
  console.error(JSON.stringify({ processo: "site", nivel: "erro", mensagem: `foto indisponível (${rota})`, erro: semSegredo(mensagem) }));
}
