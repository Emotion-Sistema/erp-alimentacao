import type { FotoNaPagina } from "./site";

/** Tamanho real de cada foto em public/fotos (largura x altura), para a página não pular ao carregar. */
const TAMANHOS: Record<string, [number, number]> = {
  "evento-3": [640, 1138],
};

/**
 * Foto do site que ainda vem do código (public/fotos, WebP): o cardápio por turno e Quem somos (vão ao painel na E25.5).
 * `acima` = aparece logo ao abrir a página (carrega já); o resto carrega só quando a pessoa rola até perto (loading="lazy").
 */
export function Foto({
  nome,
  alt,
  acima = false,
  className,
  posicao,
}: {
  nome: string;
  alt: string;
  acima?: boolean;
  className?: string;
  /** Parte da foto que fica à vista quando ela é recortada (ex.: "top"). */
  posicao?: string;
}) {
  const [largura, altura] = TAMANHOS[nome] ?? [640, 800];
  return (
    <img
      src={`/fotos/${nome}.webp`}
      alt={alt}
      width={largura}
      height={altura}
      loading={acima ? "eager" : "lazy"}
      decoding="async"
      className={className}
      style={posicao ? { objectPosition: posicao } : undefined}
    />
  );
}

/** Foto escolhida no painel do site (E25.4): o endereço e o tamanho vêm de `site.foto(...)`. */
export function FotoDoPainel({ foto, acima = false, className }: { foto: FotoNaPagina; acima?: boolean; className?: string }) {
  return (
    <img
      src={foto.src}
      alt={foto.alt}
      width={foto.largura}
      height={foto.altura}
      loading={acima ? "eager" : "lazy"}
      decoding="async"
      className={className}
      style={foto.posicao ? { objectPosition: foto.posicao } : undefined}
    />
  );
}
