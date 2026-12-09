/**
 * "Quem já fez o roteiro", cargo por cargo (E24, decisão 0050): o "pronto quando cada cargo fez seu roteiro" da E24. Só
 * para quem cuida dos funcionários (`usuarios.ver`; a página só chama o domínio quando pode). Mostra os logins fictícios
 * do treino, quantas tarefas cada um marcou e quando completou. Nada de dado real.
 */
import { SeloDeSituacao, Tabela, Celula } from "@erp/interface";
import type { CargoNoTreino } from "@erp/dominio";

export function QuemJaFez({ cargos }: { cargos: CargoNoTreino[] }) {
  const completos = cargos.filter((c) => c.completo).length;
  return (
    <section className="cfg-cartao tr-cartao" aria-labelledby="tr-quem" data-testid="quem-ja-fez">
      <header className="tr-cabeca">
        <div>
          <h2 id="tr-quem" className="tr-cabeca__titulo">
            Quem já fez o roteiro
          </h2>
          <p className="tr-cabeca__intro">
            O treino está pronto quando cada cargo tem pelo menos uma pessoa com o roteiro completo. Aparece o login do treino que a
            pessoa usou: anote no papel quem usou cada login.
          </p>
        </div>
        <p className="tr-contagem" data-testid="cargos-completos">
          {completos} de {cargos.length} cargos completos
        </p>
      </header>
      <Tabela className="tr-quem">
        <thead>
          <tr>
            <th scope="col">Cargo</th>
            <th scope="col">Situação</th>
            <th scope="col">Quem fez (login do treino)</th>
          </tr>
        </thead>
        <tbody>
          {cargos.map((c) => (
            <tr key={c.cargo} data-testid={`quem-${c.cargo}`}>
              <Celula rotulo="Cargo">{c.nomeDoCargo}</Celula>
              <Celula rotulo="Situação">
                {c.completo ? (
                  <SeloDeSituacao situacao="ok">Feito</SeloDeSituacao>
                ) : c.pessoas.length ? (
                  <SeloDeSituacao situacao="atencao">Começou</SeloDeSituacao>
                ) : (
                  <SeloDeSituacao situacao="inativo">Ninguém ainda</SeloDeSituacao>
                )}
              </Celula>
              <Celula rotulo="Quem fez">
                {c.pessoas.length === 0 ? (
                  "—"
                ) : (
                  <ul className="tr-quem__pessoas">
                    {c.pessoas.map((p) => (
                      <li key={p.login}>
                        <strong>{p.login}</strong>: {p.feitas} de {c.total}
                        {p.completoEm ? `, completo em ${p.completoEm}` : ""}
                      </li>
                    ))}
                  </ul>
                )}
              </Celula>
            </tr>
          ))}
        </tbody>
      </Tabela>
    </section>
  );
}
