import type { FotoNaPagina } from "./site";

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
