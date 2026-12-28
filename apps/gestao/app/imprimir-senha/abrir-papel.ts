/** Abre o papel da senha numa aba nova (a impressão do navegador abre sozinha lá). Plano da senha para todos, PR 9. */
export function abrirPapelDaSenha(pedidoId: number): void {
  window.open(`/imprimir-senha?pedido=${pedidoId}`, "_blank", "noopener");
}
