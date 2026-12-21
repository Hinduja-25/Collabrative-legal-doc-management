# Legal Workspace — collaborative legal document management

Local prototype for the Exploration Lab / IIT Kanpur *Workspace Developer Assignment*:
firms and private cases, an evidence-linked document editor, real-time editing with
offline recovery, Git-style branches with review/approval/merge, and AI rewrite
suggestions with a demo mode (no model or API key needed).

**Stack:** React (Vite, JavaScript) · Express (Node.js, JavaScript) · MySQL 8 (InnoDB) via Knex · Socket.IO

> This README is completed in the final phase with full setup, test logins,
> design notes, test instructions, latency measurement and limitations.

## Quick start (work in progress)

```bash
npm install
cp .env.example .env      # set DB_PASSWORD and generate FILE_MASTER_KEY
npm run setup             # create DB, migrate, seed/reset sample data
npm run dev               # API http://localhost:4000, app http://localhost:5173
npm test
```
