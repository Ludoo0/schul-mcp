# Add the school connector to claude.ai

*[Deutsche Fassung](claude-ai-anleitung.md)*

A connector you add in claude.ai belongs to your **Claude account**. You can then use it wherever you are signed in: claude.ai in the browser, the desktop app, the mobile app and Claude Code. You can add it in the browser or in the desktop app.

> **Free plan:** only **one** custom connector. That is enough, because the school connector covers Untis **and** itslearning.

> `https://<your-server>` below stands for the address of the server. You get it together with the invitation from the person who runs it.

One connector for Untis **and** itslearning, and everyone uses their **own** school accounts. The pages of the connector itself are in German; the German labels are given below in brackets.

## What you need
- An **invite code** from the operator (first time only).
- For **itslearning:** the address of your school (e.g. `https://yourschool.itslearning.com`), user name and password. This only works if you sign in to itslearning directly with user name and password, not through Microsoft or Google (single sign-on).
- For **Untis (optional):** the link from the Untis QR code. Open WebUntis in the browser → profile → **Freigaben** (access) → **Anzeigen** (show) next to the QR code for Untis Mobile. Below the QR code there is a link that starts with `untis://setschool?`. Copy the whole link.

## Steps
1. **claude.ai** → **Customize** → **Connectors** → **Add custom connector**.
2. Name `School`, URL: **`https://<your-server>/mcp`**.
3. Sign-in: **OAuth / Sign in now** (detected automatically). OAuth client: keep the suggested option.
4. **Connect** → a page of the school connector opens:
   1. Enter the **invite code** (Einladungscode, first time only).
   2. Read the **privacy notice** (Datenschutz-Hinweis) and agree. Under 16: please ask your parents first.
   3. **Connect itslearning** (itslearning verbinden) and/or **Untis** (Untis verbinden). Your itslearning password is used once to sign in and is **not stored**.
   4. **Allow access** (Zugriff erlauben) → you are back in claude.ai.
5. Turn on the **School** connector in a chat and ask: "What's on tomorrow?"
6. **Phone:** reopen the app, the connector is there automatically.

## Later
- **Reconnect** (e.g. after changing your password or when you see `RELINK_REQUIRED`): open `https://<your-server>/account`, or use **Disconnect** and **Connect** on the connector in claude.ai.
- **Delete your account:** `https://<your-server>/account` → sign in → **Konto löschen**. This removes all stored credentials and caches. Remove the connector in claude.ai as well.
- **Claude Code:** `claude mcp add --transport http school https://<your-server>/mcp`, then `/mcp` → **Authenticate** in Claude Code.

## What is stored
- One encrypted credential per connected system (itslearning: refresh token, Untis: QR code key), **no itslearning password**.
- Caches for downloaded files and teacher names, only for you.
- What you ask in claude.ai and what the tools answer goes to Anthropic, like any chat. Names of other people are redacted in it.

## If something goes wrong

| Message | Cause and solution |
|---|---|
| "Couldn't connect" right away | Check the address: it has to start with `https://` and end with `/mcp`. |
| The invite code is rejected | Codes work only once and expire. Ask the operator for a new one. |
| Error 403 "Origin not allowed" (server logs) | For operators: set `MCP_ALLOWED_ORIGINS=https://claude.ai,https://claude.com` and restart. |

Want to run your own server? See the [`schul-mcp` README](../packages/schul-mcp/README.md#run-docker).
