/**
 * Tipos da parte da biblioteca `web-push` 4.0.0 que usamos (decisão 0071): ela não traz tipos, e os do DefinitelyTyped são
 * da 3.x. Só a montagem do pedido ao servidor de push (cifra RFC 8291 e assinatura VAPID RFC 8292); o envio é nosso
 * (fetch, sem seguir redirecionamento, com tempo máximo).
 */
declare module "web-push" {
  export type PushSubscription = { endpoint: string; keys: { p256dh: string; auth: string } };
  export type RequestDetails = {
    method: "POST";
    headers: Record<string, string | number>;
    body: Buffer | null;
    endpoint: string;
  };
  export function generateRequestDetails(
    subscription: PushSubscription,
    payload: string | Buffer | null,
    options: {
      vapidDetails: { subject: string; publicKey: string; privateKey: string };
      TTL?: number;
      urgency?: "very-low" | "low" | "normal" | "high";
      topic?: string;
      contentEncoding?: "aes128gcm";
    },
  ): RequestDetails;
}
