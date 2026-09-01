# frdb - Turso Database Explorer & GUI Client

**Live Demo**: [https://frenda-s.github.io/frdb/](https://frenda-s.github.io/frdb/)

`frdb` is a lightweight, web-based graphical user interface (GUI) and SQL runner for Turso and libSQL databases. It allows developers and administrators to manage database profiles, inspect table structures, browse rows with pagination, and execute raw SQL queries directly from their web browser.

The project is built as a client-side web application capable of 100% static export, making it deployable on any web host without needing a backend server or database infrastructure.

---

## Key Features

- **Client-Side Profile Management**: Save and manage database connections (Database URL & Auth Token) securely inside your browser's `localStorage`. No sensitive credentials are ever sent to or stored on a server.
- **Table Schema & Data Browser**: View all database tables, inspect column definitions (types, primary keys, nullability), and browse table data with built-in pagination.
- **SQL Terminal Query Runner**: Execute custom SQL queries with built-in syntax highlighting (SQL keywords, strings, numbers, operators, comments) and line numbers.
- **Stateless & Serverless Architecture**: Connects directly from the browser to Turso database endpoints via HTTPS (`@libsql/client/web`).
- **Static Export Ready**: Configured for `next build` static HTML export (`out/`), suitable for hosting on Vercel, GitHub Pages, Cloudflare Pages, Netlify, or static web servers.

---

## Tech Stack

- **Framework**: Next.js 16 (App Router)
- **UI Library**: React 19
- **Language**: TypeScript
- **Styling**: Tailwind CSS v4
- **Database Client**: `@libsql/client/web`
- **Icons**: Lucide React

---

## Security & Architecture

`frdb` operates entirely on the client side:

1. **Zero Server Storage**: Your database URLs and authentication tokens are kept strictly inside your browser's local storage.
2. **Direct Database Communication**: Requests are issued directly from your browser to Turso's HTTP pipeline endpoints (`https://<your-db>.turso.io`).
3. **No Middleware / API Server Required**: Eliminates data leakage concerns when deployed as a public web utility.

---

## Getting Started

### Prerequisites

- Node.js 18.x or higher
- npm, yarn, pnpm, or bun

### Local Development

1. Clone the repository:
   ```bash
   git clone https://github.com/frenda-s/frdb.git
   cd frdb
   ```

2. Install dependencies:
   ```bash
   npm install
   ```

3. Run the development server:
   ```bash
   npm run dev
   ```

4. Open `http://localhost:3000` in your web browser.

---

## Building and Static Export

To create an optimized production build and static HTML export:

```bash
npm run build
```

The compiled static output will be generated inside the `out/` directory.

---

## Deployment Guide

Because `frdb` is compiled as a static website, you can host it on any static hosting service.

### Deploying to Vercel

1. Import the repository into Vercel.
2. Vercel will automatically detect Next.js and build the static output.

### Deploying to GitHub Pages

1. Build the project using `npm run build`.
2. Configure GitHub Pages to serve from the `out/` directory or publish the static files using `gh-pages`.

### Deploying to Cloudflare Pages / Netlify

1. Set the build command to `npm run build`.
2. Set the build output directory to `out`.
