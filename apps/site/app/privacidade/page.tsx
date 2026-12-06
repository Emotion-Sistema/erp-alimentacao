import { Casca } from "../casca";
import { NOME, RESPONSAVEL_PELOS_DADOS } from "../conteudo";
import { metadados } from "../_partes/metadados";

export const metadata = metadados({
  titulo: "Política de privacidade",
  descricao:
    "Como o site da E-MOTION trata os seus dados: sem cookies de rastreamento, medição própria e dados usados só para responder.",
  caminho: "/privacidade",
  imagem: "inicio",
});

// PROVISÓRIO: confirmar com o responsável (texto a revisar antes de publicar)
export default function Privacidade() {
  return (
    <Casca>
      <section className="site-faixa site-g" aria-labelledby="privacidade-titulo">
        <div className="site-in site-texto">
          <h1 id="privacidade-titulo" className="site-titulo-pagina">
            Política de privacidade
          </h1>
          <p className="site-aviso">
            Texto provisório, ainda em revisão com a {NOME}.
          </p>
          <p>
            Esta página explica, em palavras simples, o que o site da {NOME} faz com os seus dados.
          </p>

          <h2>Cookies e rastreamento</h2>
          <p>
            O site não usa cookies de rastreamento nem de propaganda. Não usamos ferramentas de outras
            empresas para seguir o que você faz aqui.
          </p>
          <p>
            Se você ligar &quot;Letra grande&quot; ou &quot;Alto contraste&quot;, essa escolha fica guardada só no
            seu aparelho, para a próxima visita. Ela não vem para a gente.
          </p>

          <h2>Medição de visitas</h2>
          <p>
            Para saber quais páginas são mais vistas, contamos as visitas com uma medição própria, no
            nosso sistema. Ela não identifica quem você é e não é repassada a ninguém.
          </p>

          <h2>Mapa e redes sociais</h2>
          <p>
            Nenhum mapa ou conteúdo de outra empresa carrega sozinho. O Google Maps, o WhatsApp e o
            Instagram só abrem quando você toca no botão, e aí valem as regras de cada um.
          </p>

          <h2>Formulários</h2>
          <p>
            Quando você preenche um formulário do site (por exemplo, um pedido de orçamento), usamos os
            dados só para responder ao seu pedido. Pedimos apenas o necessário e não vendemos nem
            repassamos os seus dados.
          </p>

          <h2>Seus direitos</h2>
          <p>
            Você pode pedir para ver, corrigir ou apagar os seus dados a qualquer momento, como garante a
            Lei Geral de Proteção de Dados (LGPD).
          </p>

          <h2>Fale com o responsável pelos dados</h2>
          <p>
            {RESPONSAVEL_PELOS_DADOS.quem}:{" "}
            <a href={`mailto:${RESPONSAVEL_PELOS_DADOS.email}`}>{RESPONSAVEL_PELOS_DADOS.email}</a>.
          </p>
        </div>
      </section>
    </Casca>
  );
}
