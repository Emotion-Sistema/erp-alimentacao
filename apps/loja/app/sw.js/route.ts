import { scriptDoServiceWorker, versaoDoApp } from "../../src/servidor/service-worker";

// Pronto na montagem: a versão é a da montagem (next.config.ts), igual para todos.
export const dynamic = "force-static";

export function GET(): Response {
  return new Response(scriptDoServiceWorker(versaoDoApp()), {
    headers: {
      "content-type": "text/javascript; charset=utf-8",
      // O navegador confere se o service worker mudou a cada visita (a versão nova troca o cache).
      "cache-control": "no-cache",
    },
  });
}
