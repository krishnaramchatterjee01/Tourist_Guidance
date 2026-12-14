# Production Same-Origin Routing Readiness Report

**Current Deployment Status:** Locally reproduced and verified with compiled `frontend/dist` + separated `public_api` + separated `cims_worker`; **actual production reverse proxy / TLS deployment is NOT yet executed and requires owner infrastructure provisioning.**

## 1. Required Production Same-Origin Precedence Contract

Any production edge gateway / reverse proxy (e.g. Nginx, Caddy, Cloudflare, AWS ALB) MUST satisfy the following strict ordering:

1. **TLS Termination + Same Origin:** Terminate HTTPS on the public origin (`https://<domain>`) so `cims_admin_session` cookies (`HttpOnly; SameSite=Strict; Path=/api/admin; Secure`) and `CSP connect-src 'self'` operate seamlessly on one origin.
2. **Rule 1 (Highest Precedence) — `/api/admin` & `/api/admin/*` -> `cims_worker` (`127.0.0.1:5001`):**
   - Must match BEFORE generic `/api`.
   - Must preserve browser `Origin` and `Cookie` headers without forging internal trust headers.
   - Only configure Express `trust proxy` explicitly if deployed behind a verified trusted reverse proxy that strips client-supplied `X-Forwarded-For` / `X-Forwarded-Host` / `X-Forwarded-Proto`.
3. **Rule 2 — `/api/*` -> `public_api` (`127.0.0.1:5000`):**
   - Serves catalog endpoints + `POST /api/images/report-failure`.
   - Even if Rule 1 fails/misroutes `/api/admin/*` here, `public_api` fails closed with `503 CIMS_SEPARATED_PROCESS_REQUIRED`.
4. **Rule 3 — Static SPA Assets (`frontend/dist`) & HTML Fallback -> CDN or `public_api`:**
   - Must emit `Content-Security-Policy` headers on HTML responses (reproduced in our local gateway verification by delegating non-`/api/admin/*` requests to `public_api` with `securityHeadersMiddleware`).

## 2. Reference Nginx Server Block (Reviewable Contract Only)

```nginx
# Reference Contract — adjust upstream hostnames, TLS certs, and CSP/CORS origins for target host
server {
    listen 443 ssl http2;
    server_name <PRODUCTION_DOMAIN>;

    # Rule 1: CIMS Admin routes strictly BEFORE broad /api/
    location = /api/admin {
        proxy_pass http://127.0.0.1:5001;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location ^~ /api/admin/ {
        proxy_pass http://127.0.0.1:5001;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    # Rule 2: Public API routes & SPA fallback (applies CSP + static dist serving)
    location / {
        proxy_pass http://127.0.0.1:5000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

## 3. Reproducible Production-Like Verification Performed

Reproduced locally in `separatedAdminRouting.test.js` (`15070`) and Playwright (`15085`) with zero Vite processes running, `NODE_ENV=production`, `CSP_MODE=enforce`, compiled `frontend/dist`, restricted `p5_s2_*` MySQL credentials, and separated `public_api` + `cims_worker` processes.
