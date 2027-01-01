/** Service worker: answers the addresses of page pictures by asking the page, which has the engine. Everything else passes. */
export {};
interface Client { postMessage(m: unknown, transfer: Transferable[]): void }
interface FetchEvent extends Event { request: Request; clientId: string; respondWith(r: Promise<Response>): void }
interface LifeEvent extends Event { waitUntil(p: Promise<unknown>): void }
const worker = self as unknown as { skipWaiting(): Promise<void>; clients: { claim(): Promise<void>; get(id: string): Promise<Client | undefined> }; addEventListener(type: string, f: (e: never) => void): void };

worker.addEventListener('install', () => void worker.skipWaiting());
worker.addEventListener('activate', (e: LifeEvent) => e.waitUntil(worker.clients.claim()));
worker.addEventListener('fetch', (e: FetchEvent) => {
  const url = new URL(e.request.url);
  if (!/^\/(page|image)\//.test(url.pathname)) return;
  e.respondWith((async () => {
    const client = await worker.clients.get(e.clientId);
    if (!client) return new Response(null, { status: 404 });
    const { port1, port2 } = new MessageChannel();
    const bytes = await new Promise<Uint8Array<ArrayBuffer> | null>((done) => { port1.onmessage = (m) => done(m.data); client.postMessage({ path: url.pathname + url.search }, [port2]); });
    return bytes ? new Response(bytes, { headers: { 'content-type': 'image/webp', 'cache-control': 'max-age=3600' } }) : new Response(null, { status: 404 });
  })());
});
