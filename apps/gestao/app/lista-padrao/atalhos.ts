/**
 * Atalhos de tecla das listas (ex.: "A" em Ingredientes, "N" e "/" em Embalagens). Uma conferência só, para todas as
 * telas: a tecla só vale fora de campo de texto, sem Ctrl, Alt ou Cmd, e sem nada aberto por cima (uma janela ou
 * gaveta, um menu de filtro ou de colunas, ou um popover, como o "Mais" do celular).
 */
export function atalhoLivre(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return false;
  if (document.querySelector('dialog[open], [role="menu"]')) return false;
  try {
    if (document.querySelector(":popover-open")) return false;
  } catch {
    /* navegador sem popover: não há o que conferir */
  }
  const alvo = e.target as HTMLElement | null;
  if (!alvo) return true;
  return !(alvo.isContentEditable || alvo instanceof HTMLInputElement || alvo instanceof HTMLTextAreaElement || alvo instanceof HTMLSelectElement);
}
