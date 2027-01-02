# Integrasi Route `/api/users` pada Worker `alhikam-d1-proxy`

File `usersRoutes.ts` siap disalin langsung ke proyek Cloudflare Worker **`alhikam-d1-proxy`** (yang berada di luar repositori aplikasi ini).

## 1. Sambungkan ke Entry Point Worker

Di file utama Worker (`src/index.ts`), panggil `handleUsersRoute` sebelum fallback `404 {"error":"Not Found"}`:

```ts
import { handleUsersRoute, type UsersWorkerEnv } from './usersRoutes';
import { handleSantriPulanganRoute } from './santriPulanganRoutes';
import { handleSyncVersionsRoute } from './syncVersionsRoutes';

export default {
  async fetch(request: Request, env: UsersWorkerEnv): Promise<Response> {
    const url = new URL(request.url);

    const usersResponse = await handleUsersRoute(request, env, url);
    if (usersResponse) return usersResponse;

    const santriPulanganResponse = await handleSantriPulanganRoute(request, env, url);
    if (santriPulanganResponse) return santriPulanganResponse;

    const syncVersionsResponse = await handleSyncVersionsRoute(request, env, url);
    if (syncVersionsResponse) return syncVersionsResponse;

    // ... route existing (/api/collections, /api/laporan-liburan, /api/fcm-tokens)
    return new Response(JSON.stringify({ error: 'Not Found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  },
};
```

Pastikan `wrangler.toml` memiliki binding D1 `DB` mengarah ke `alhikam-portal-db` dan secret `PROXY_KEY` (atau `D1_PROXY_KEY`) terpasang via `wrangler secret put PROXY_KEY`.

## 2. Deploy Worker

```bash
cd <folder-worker-alhikam-d1-proxy>
npx wrangler deploy
```

## 3. Uji Cepat Endpoint & SA-001

```bash
# Cek daftar users (tanpa menampilkan hash di log Anda)
curl -sS -H "x-proxy-key: $PROXY_KEY" \
  "https://alhikam-d1-proxy.anassamudra78.workers.dev/api/users?limit=1"

# Cek lookup leading zero NIS (mis. 0104)
curl -sS -H "x-proxy-key: $PROXY_KEY" \
  "https://alhikam-d1-proxy.anassamudra78.workers.dev/api/users?nis=0104"

# Cek lookup SA-001
curl -sS -H "x-proxy-key: $PROXY_KEY" \
  "https://alhikam-d1-proxy.anassamudra78.workers.dev/api/users?kode_akun=SA-001"
```

Setelah `GET /api/users?limit=1` mengembalikan HTTP `200`, coba login `SA-001` langsung dari Portal Al-Hikam.
