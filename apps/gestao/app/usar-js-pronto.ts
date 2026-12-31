"use client";

import { useEffect, useState } from "react";

/**
 * `true` depois que o JavaScript da página carregou e o formulário já responde (o efeito roda depois da hidratação, quando os
 * toques já vão para o React). Os formulários que têm um destino sem JavaScript (`?sem-js=1`) marcam `data-js="pronto"`: os
 * testes de tela esperam essa marca antes de tocar no botão (antes dela, o toque manda o formulário pelo jeito do navegador e
 * a página só pede para entrar de novo).
 */
export function usarJsPronto(): boolean {
  const [pronto, setPronto] = useState(false);
  useEffect(() => setPronto(true), []);
  return pronto;
}
