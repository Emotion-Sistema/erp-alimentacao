/**
 * Medição própria do site (E25.7, decisão 0056): o que o navegador manda e as regras comuns ao navegador e ao servidor.
 * Sem cookie, sem identificador, sem serviço de fora: o navegador manda só o caminho da página, a CATEGORIA de onde a
 * pessoa veio (nunca o endereço) ou em que tipo de link ela tocou. Quem pede para não ser acompanhado (Não rastrear ou
 * Controle Global de Privacidade) não é contado.
 */

export const ORIGENS = ["direto", "busca", "instagram", "facebook", "whatsapp", "outro_site", "proprio_site"] as const;
/**
 * Os links de contato que contam. Sem iFood: o site não mostra iFood (decisão 0040; está na lista de proibidos do
 * site.spec.ts), então não há link de iFood para medir (decisão 0056).
 */
export const ALVOS = ["whatsapp", "instagram", "mapa", "email", "telefone"] as const;
export type Origem = (typeof ORIGENS)[number];
export type Alvo = (typeof ALVOS)[number];

/** Uma anotação: visita (com a origem) ou clique (com o alvo). */
export type Anotacao = { tipo: "visita"; caminho: string; origem: Origem } | { tipo: "clique"; caminho: string; alvo: Alvo };

/** As páginas fixas do site (as mesmas da função site_contar, migração 0075). */
export const PAGINAS_FIXAS_MEDIDAS = [
  "/",
  "/cardapio",
  "/para-empresas",
  "/para-empresas/coffee-break",
  "/para-empresas/almoco-corporativo",
  "/para-empresas/eventos",
  "/quem-somos",
  "/visite",
  "/perguntas",
  "/privacidade",
  "/agenda",
] as const;

/** Caminho de página que pode ser contado (o banco ainda confere se a página existe). */
export const REGRA_DO_CAMINHO_MEDIDO = /^\/[a-z0-9/-]{0,160}$/;

/** Robôs e prévias de link (WhatsApp, Telegram...) não contam como visita. */
export const REGRA_DE_ROBO = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram|headless|lighthouse/i;

/** Confere o que chegou do navegador (JSON pequeno). Nula: fora da regra. */
export function lerAnotacao(dados: unknown): Anotacao | null {
  if (!dados || typeof dados !== "object" || Array.isArray(dados)) return null;
  const d = dados as Record<string, unknown>;
  const caminho = typeof d.c === "string" ? d.c : "";
  if (!REGRA_DO_CAMINHO_MEDIDO.test(caminho) || caminho.startsWith("/previa")) return null;
  if (d.t === "v" && (ORIGENS as readonly unknown[]).includes(d.o)) return { tipo: "visita", caminho, origem: d.o as Origem };
  if (d.t === "c" && (ALVOS as readonly unknown[]).includes(d.a)) return { tipo: "clique", caminho, alvo: d.a as Alvo };
  return null;
}

/**
 * O script que vai em toda página (próprio, inline: a política de conteúdo só deixa script do próprio site). Manda uma
 * visita ao abrir e um clique ao tocar num link de WhatsApp, Instagram, mapa, e-mail ou telefone. Nada fica no
 * aparelho (sem cookie, sem armazenamento local). Falhou: não faz nada (nunca atrapalha a página).
 */
export const SCRIPT_DA_MEDICAO = `(function(){try{
var n=navigator;if(n.doNotTrack==="1"||window.doNotTrack==="1"||n.globalPrivacyControl===true)return;
var p=location.pathname.toLowerCase().replace(/\\/+$/,"")||"/";if(p.indexOf("/previa")===0)return;p=p.slice(0,160);
function m(d){try{var b=JSON.stringify(d);if(n.sendBeacon&&n.sendBeacon("/medir",b))return;fetch("/medir",{method:"POST",body:b,keepalive:true,credentials:"omit"})}catch(e){}}
var o="direto",r=document.referrer;if(r){try{var h=new URL(r).hostname;o=h===location.hostname?"proprio_site":/(^|\\.)(google|bing|duckduckgo|yahoo|ecosia|yandex)\\./.test(h)?"busca":/(^|\\.)instagram\\.com$/.test(h)?"instagram":/(^|\\.)(facebook\\.com|fb\\.com|fb\\.me)$/.test(h)?"facebook":/(^|\\.)(whatsapp\\.com|wa\\.me)$/.test(h)?"whatsapp":"outro_site"}catch(e){o="outro_site"}}
m({t:"v",c:p,o:o});
document.addEventListener("click",function(ev){var a=ev.target&&ev.target.closest?ev.target.closest("a[href]"):null;if(!a)return;var h=a.getAttribute("href")||"",x=
/^mailto:/.test(h)?"email":/^tel:/.test(h)?"telefone":/^https:\\/\\/(wa\\.me|api\\.whatsapp\\.com|web\\.whatsapp\\.com)\\//.test(h)?"whatsapp":/^https:\\/\\/(www\\.)?instagram\\.com\\//.test(h)?"instagram":/^https:\\/\\/(www\\.)?google\\.[a-z.]+\\/maps|^https:\\/\\/maps\\.(google|app\\.goo)\\./.test(h)?"mapa":"";
if(x)m({t:"c",c:p,a:x})},true);
}catch(e){}})();`;
