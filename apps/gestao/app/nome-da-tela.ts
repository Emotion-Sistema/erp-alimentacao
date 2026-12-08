import { aplicativoPorCodigo, itemDoCaminho, ITENS_DO_MENU_AGRUPADO, podeVerItemDoMenu, usaMenuAgrupado } from "@erp/dominio";

/**
 * Nome da tela para quem está vendo: o mesmo do item do menu dessa pessoa (regra da decisão 0042: o título é igual ao
 * item do menu). Quem usa o menu agrupado vê o nome do item agrupado (ex.: "Produção agora"); quem usa o aplicativo de
 * função vê o nome do item do aplicativo (ex.: "Visão geral" na cozinha). É a mesma escolha do topo da `Casca`
 * (`TituloDaTela` procura primeiro nos itens do menu agrupado e depois nos do aplicativo).
 */
export function nomeDaTela(cargoAtivo: string | null | undefined, app: string, caminho: string): string {
  if (usaMenuAgrupado(cargoAtivo)) {
    const doMenu = ITENS_DO_MENU_AGRUPADO.find((i) => i.caminho === caminho && podeVerItemDoMenu(cargoAtivo, i));
    if (doMenu) return doMenu.texto;
  }
  const item = itemDoCaminho(aplicativoPorCodigo(app), caminho);
  if (!item) throw new Error(`Tela ${caminho} fora do aplicativo ${app}`);
  return item.texto;
}
