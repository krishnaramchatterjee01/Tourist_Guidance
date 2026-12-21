# Explore India — Full-Stack Tourism Guidance Platform

A production-grade, Apple-inspired full-stack web application for discovering India's 28 States, 8 Union Territories, 739 Districts, and iconic tourist attractions.

---

## 1. Project Overview & Technology Stack

The Explore India platform has been transformed from a static client application into a full-stack web application backed by a relational MySQL database.

```
React Frontend (Vite)
       │
       │ HTTP Requests (Fetch API / AbortController)
       ▼
Node.js + Express REST API (Port 5000)
       │
       │ Parameterized Queries (mysql2/promise)
       ▼
MySQL Database (Port 3306)
```

### Technology Stack:
- **Frontend:** React 18, Vite 6, React Router DOM 6, GSAP 3, CSS3, HTML5
- **Backend:** Node.js (v24+ / v18+), Express.js 4, Helmet, CORS, Express-Rate-Limit, Dotenv
- **Database:** MySQL 8.0+ (InnoDB, UTF8MB4)
- **Database Management Tool:** MySQL Workbench 8.0
- **Testing:** Node.js native test runner (`node --test`), Supertest

---

## 2. Final Project Directory Structure

```
Tourist_guide 2.0/
│
├── frontend/                     # React.js SPA Application
│   ├── public/
│   │   └── images/               # Verified local photographic assets
│   │       ├── attractions/      # 16 Top Places images
│   │       ├── destinations/     # 16 Explore destinations images
│   │       ├── districts/        # Curated district images (AP, AR, WB, UP)
│   │       ├── states/           # 28 State landmark images
│   │       ├── union-territories/# 8 Union Territory images
│   │       └── fallback/         # SVG fallback placeholder
│   ├── src/
│   │   ├── assets/               # Local icons & static placeholders
│   │   ├── components/           # Reusable UI components (Navbar, Slider, SmartImage, Modal)
│   │   ├── context/              # ThemeContext (Light & Dark mode state)
│   │   ├── hooks/                # useBackgroundImage hook
│   │   ├── pages/                # Route views (Home, Explore, States, StateDirectory, DistrictDetail, TopPlaces, ComingSoon)
│   │   ├── services/             # Centralized API client (api.js)
│   │   ├── styles/               # Glassmorphism stylesheets (style.css, districts.css)
│   │   ├── App.jsx               # React Router route registry
│   │   └── main.jsx              # React DOM entry point
│   ├── index.html                # Vite SPA entry HTML
│   ├── vite.config.js            # Vite config with /api reverse proxy
│   ├── package.json              # Frontend dependencies
│   ├── package-lock.json
│   └── .env.example              # Frontend environment template
│
├── backend/                      # Node.js + Express REST API
│   ├── src/
│   │   ├── config/
│   │   │   ├── db.js             # MySQL connection pooling with mysql2/promise
│   │   │   └── env.js            # Environment validation & loading
│   │   ├── controllers/          # State, District, Place, Collection, Search controllers
│   │   ├── middleware/           # Centralized errorHandler, rateLimiter, requestLogger
│   │   ├── models/               # Parameterized SQL database models (State, District, Place, Collection, Search)
│   │   ├── routes/               # API route definitions (/api/*)
│   │   ├── utils/                # Serializer (DB snake_case -> React camelCase)
│   │   ├── app.js                # Express app setup (separable for testing)
│   │   └── server.js             # Server listener & graceful shutdown
│   ├── database/
│   │   ├── schema.sql            # Master MySQL relational schema
│   │   ├── migrations/           # Versioned idempotent schema migrations (001_initial_schema.sql, migrate.js)
│   │   ├── seeds/                # Idempotent data seeding script (seed.js)
│   │   └── source-data/          # Migration source datasets (master baseline)
│   ├── scripts/
│   │   └── verify-data.js        # Automated verification comparing MySQL vs source baseline
│   ├── tests/
│   │   └── api.test.js           # REST API unit and integration tests
│   ├── package.json              # Backend dependencies
│   ├── package-lock.json
│   └── .env.example              # Backend environment template
│
├── .gitignore                    # Root gitignore rules
├── IMAGE_AUDIT_REPORT.md         # Image audit & verification documentation
├── IMAGE_CREDITS.md              # Image license & attribution registry
├── package.json                  # Root workspace runner scripts
└── README.md                     # Beginner-friendly setup documentation
```

---

## 3. Prerequisites & Environment Setup

Ensure you have the following installed on your system:
- **Node.js:** v18.0.0 or later (v24.20.0 verified)
- **npm:** v9.0.0 or later (v11.19.0 verified)
- **MySQL Community Server:** 8.0 or later running on port `3306`
- **MySQL Workbench:** 8.0 (optional, for inspecting data graphically)

---

## 4. Step-by-Step Installation & Database Setup

### Step 4.1 — Configure the public API

Use an existing, approved local MySQL instance with the catalog already loaded.
From the repository root, create only missing files. Keep existing credentials private.

```powershell
if (-not (Test-Path -LiteralPath backend/.env)) {
  Copy-Item -LiteralPath backend/.env.example -Destination backend/.env
}
if (-not (Test-Path -LiteralPath frontend/.env)) {
  Copy-Item -LiteralPath frontend/.env.example -Destination frontend/.env
}
```

For an existing installation, compare the **key names** with [backend/.env.example](backend/.env.example).
Configure the following in `backend/.env`.

| Settings | Local development values |
|---|---|
| `PORT`, `NODE_ENV`, `APP_ROLE` | `5000`, `development`, `public_api` |
| `DB_ENVIRONMENT` | `LIVE_RUNTIME` selects the approved existing local database. Use it only with authorization for that instance. |
| `DB_HOST`, `DB_PORT`, `DB_NAME` | `127.0.0.1`, `3306`, `explore_india` |
| `DB_USER`, `DB_PASSWORD` | `explore_api_runtime` and its own password, delivered privately. Never reuse an administrator or worker password. |
| `DB_SERVER_UUID` | The actual server UUID from trusted instance records, independently checked against MySQL `server_uuid`. |
| `DB_DATA_DIRECTORY` | The verified absolute Windows path matching MySQL `datadir`. Use forward slashes. |
| `DB_TLS_CA_BASE64`, `DB_TLS_SERVER_CERT_BASE64` | Base64 of the verified MySQL CA and server **public certificates** in DER format. Get these from the database owner. Never use private keys or certificates learned from an unverified connection. |
| `FRONTEND_URL` | `http://localhost:3000` |

Keep `LOCAL_READ_ONLY=true` to bind the API to loopback and ignore image failure reports without creating jobs.
Use `ENABLE_READ_CACHE=false`, `DISABLE_CTDMS_INVALIDATION_POLLER=true`,
`DISABLE_CIMS_SCHEDULER=true` and `DISABLE_CIMS_BACKGROUND_RECOVERY=true`.
Use `CSP_MODE=report-only` for the local template. Leave worker credentials unset.
Never commit `.env` files or put passwords in commands, screenshots or logs.

### Step 4.2 — Configure the frontend

Set `VITE_API_BASE_URL=/api` in `frontend/.env`. Vite forwards public API requests to
`http://127.0.0.1:5000`. Keep database settings out of frontend variables.

---

## 5. Database prerequisites

Ask the database owner to confirm that the approved account exists for the exact
loopback host and has the required table permissions. Stop if the account, password,
schema or identity is unavailable. Database provisioning, migrations and seeding are
separate administrative tasks. Never run them as part of a local startup or retry.

---

## 6. Running the Application

After saving the configuration, start both servers from the repository root.

```powershell
npm run dev
```

Open `http://localhost:3000`. The launcher waits for Vite and a verified database
connection before opening the browser. Set `BROWSER=none` to open it manually.
Check the API directly and then through Vite.

```powershell
Invoke-RestMethod http://127.0.0.1:5000/api/health
Invoke-RestMethod http://127.0.0.1:5000/api/ready
Invoke-RestMethod http://localhost:3000/api/health
```

Expect `UP`, then `READY` with `CONNECTED`, then `UP` through the proxy.
Readiness tests the connection. Confirm catalog access separately by checking that
`/api/featured`, `/api/destinations`, `/api/states` and `/api/top-places`
return successful JSON with the expected content.

- If Vite serves pages but API requests fail, check the backend terminal first.
  `DB_POLICY` can stop Express before it opens port 5000. Check the named field,
  including shell overrides, then restart the development command after correcting it.
- If health works but readiness fails, ask the database owner to recheck account
  access and the pinned identity. Keep identity checks enabled. Never guess the
  pins or switch to an administrator account.

---

## 7. REST API Documentation & Response Contract

All API endpoints return JSON with consistent response envelopes.

### Response Contract Format:
```json
{
  "success": true,
  "data": []
}
```

### Available Endpoints:

| Endpoint | Method | Description |
|---|---|---|
| `/api/health` | GET | Check Express server status (`{ success: true, status: "UP" }`) |
| `/api/ready` | GET | Verify MySQL connectivity and schema readiness |
| `/api/states` | GET | List all 28 States and 8 Union Territories (supports `?type=state` or `?type=ut`) |
| `/api/states/:stateSlug` | GET | Retrieve single state details along with its district list |
| `/api/states/:stateSlug/districts` | GET | Retrieve all districts for a specific state |
| `/api/states/:stateSlug/districts/:districtSlug` | GET | Retrieve full district details and local tourist attractions |
| `/api/destinations` | GET | Curated Explore destinations collection (16 destinations) |
| `/api/top-places` | GET | Iconic Top Places collection (16 attractions) |
| `/api/featured` | GET | Homepage advertisement sliders (UTs, Explore, Top Places) |
| `/api/places` | GET | Paginated tourist places list (supports `?category=...&limit=...&page=...`) |
| `/api/places/:id` | GET | Retrieve single tourist attraction by ID |
| `/api/search?q=keyword` | GET | Full-text global search across states, districts, and attractions |

---

## 8. Testing & Production Build

### Running Backend Tests:
```powershell
cd backend
npm test
```
Executes unit tests verifying health, readiness, 404 JSON handling, and search validation.

### Building Frontend for Production:
```powershell
cd frontend
npm run build
npm run preview
```
Compiles optimized production bundles in `frontend/dist/`.

---

## 9. Known Considerations & Preserved Scope

1. **Duplicate District Images:**
   - In accordance with project instructions, duplicate district images across certain administrative districts are intentionally preserved in this phase and will be addressed in a future dedicated geographical image phase.
2. **Local Image Serving:**
   - All images reside in `frontend/public/images/` and are referenced in MySQL as `/images/...` paths, ensuring zero external hotlink blocks or network dependencies.
