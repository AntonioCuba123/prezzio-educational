# CLAUDE.md

## Herramientas: CLI antes que MCP
- Para git, GitHub, npm, Vercel, Supabase, Railway, Neon y Cloudflare usa su CLI (git, gh, npm, vercel, supabase, railway, neonctl, wrangler), no un servidor MCP.
- Pide salida estructurada (--json u --output json) cuando exista y fíltrala con jq.
- Usa MCP solo para servicios que piden mi cuenta y no tienen CLI (Gmail, Calendar, Notion, Drive).
- Si una CLI no está instalada o falla el inicio de sesión, avísame; no cambies a MCP sin decirlo.
- Nunca escribas tokens en comandos ni en archivos del repo.
