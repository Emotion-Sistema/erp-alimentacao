/** Letra grande e alto contraste (P7): o que o botão do rodapé e o script do <head> dividem. */
export const PREFERENCIAS = [
  { classe: "letra-grande", texto: "Letra grande" },
  { classe: "alto-contraste", texto: "Alto contraste" },
] as const;

/** Chave no localStorage de cada preferência (nada de cookie). */
export const chaveDaPreferencia = (classe: string) => `site:${classe}`;

/**
 * Código pequeno que roda no <head>, antes de pintar a tela, para a página não piscar. Também marca o
 * <html> com "com-js": o formulário de orçamento mostra uma etapa por vez só quando há JavaScript (sem
 * ele, as 3 etapas aparecem juntas e o envio é normal).
 */
export const SCRIPT_DAS_PREFERENCIAS = `document.documentElement.classList.add("com-js");try{var h=document.documentElement;${JSON.stringify(
  PREFERENCIAS.map((p) => p.classe),
)}.forEach(function(c){if(localStorage.getItem(${JSON.stringify(chaveDaPreferencia(""))}+c)==="1")h.classList.add(c)})}catch(e){}`;
