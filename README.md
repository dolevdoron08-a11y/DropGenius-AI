# DropGenius AI

An AI platform that helps a complete beginner build and run a dropshipping store. It finds products, writes the store pages, publishes them to Shopify, sends orders to the supplier, and makes video ads, with spending limits and a stop button the owner controls.

Built with Next.js 16, React 19, TypeScript, Tailwind CSS 4, Supabase (Postgres) and the Gemini and Claude APIs.

![Three phone screens: the start page, full autopilot, and free ways to share a product](docs/screens.png)

*Screens from the app, shown with test data.*

## Why it exists

Most store tools assume you already know the business. DropGenius AI is for someone who doesn't: six steps, one big button each, everyday words. The hard part is making automation safe when real money is involved, so the project puts most of its effort there.

## Features

- **Full autopilot:** picks products from a real supplier catalogue, checks price, stock, delivery time and profit, writes the page, and publishes it.
- **Shopify integration:** OAuth sign-in, two-way product and order sync, webhooks, publishing and refunds.
- **Automatic orders:** buys from CJdropshipping inside the owner's limits, follows the parcel, and updates the customer. It can't buy the same order twice.
- **AI video ads:** 12 styles in tall, square and wide shapes. The video is put together in the user's own browser with WebCodecs, with a free AI voice.
- **"Ask me" assistant:** typed or spoken, with about 30 tools. It can prepare serious actions but has no tool to approve them.
- **Marketing:** plans and posts to social accounts, and runs Meta ads with a hard budget.
- **Computer app:** a small Windows and Mac app made with Tauri.

## Architecture

```mermaid
flowchart LR
  U[Browser or computer app] --> N[Next.js server]
  N --> D[(Supabase Postgres)]
  N --> AI[Gemini or Claude]
  N <--> S[Shopify]
  N <--> C[CJdropshipping]
  N --> M[Social and ad platforms]
  K[Built-in clock] --> N
```

| Folder | What's in it |
| --- | --- |
| `src/app` | Pages, and the API routes under `api/` |
| `src/components` | The screens |
| `src/lib/actions.ts` | Every change the app can make, with its validation, role and rate limit |
| `src/lib/approvals.ts` | The only code that performs a protected action |
| `src/lib/ai`, `src/lib/agent` | AI clients, output schemas, and the assistant with its tools |
| `src/lib/manager` | Full autopilot for products |
| `src/lib/autopilot` | Automatic orders |
| `src/lib/marketing` | Video ads, posts and paid ads |
| `src/lib/integrations` | Shopify, CJdropshipping, Meta, TikTok, YouTube, email and payments |
| `supabase/migrations` | Tables, row level security and database guards |
| `desktop` | The Tauri computer app |
| `tests`, `scripts` | Tests and helper programs |

### How it stays safe

- Store, supplier and AI keys pasted into the app are encrypted with AES-256-GCM and never sent to the browser.
- Each account's data is separated by Postgres row level security.
- Spending limits are checked and reserved in the database, in one locked step, before anything is bought.
- A product counts as published, or an order as shipped, only after the platform confirms it.
- An emergency stop is checked before every outside action.

## Installation

You need [Node.js](https://nodejs.org) 20.9 or newer and a free [Supabase](https://supabase.com) project.

```bash
git clone https://github.com/dolevdoron08-a11y/DropGenius-AI.git
cd DropGenius-AI
npm install
```

1. In Supabase, open **SQL Editor** and run `supabase/setup/new-project.sql` once.
2. Run `npm run setup`. It asks for your Supabase address and keys, checks them, and creates `.env.local`.
3. Run `npm run dev` and open http://localhost:3000.
4. Create your account. The first account is the owner, and adds the other keys under **Check my setup**.

## Setup

| Service | Needed for | Cost |
| --- | --- | --- |
| Supabase | Accounts and data | Free level |
| Google Gemini or Claude | Writing and the assistant | Gemini has a free level |
| Shopify | The store | Paid plan to sell |
| CJdropshipping | Products and orders | Pay for each order |
| Replicate, ElevenLabs, Resend, Stripe | Optional extras | By use |

[docs/SETUP.md](docs/SETUP.md) explains each service and how to put the app online. `.env.example` lists every setting. **Never commit your `.env.local`.**

## Tests

```bash
npm test            # unit and integration tests
npm run typecheck
npm run test:rls    # database rules, needs Postgres
npm run test:e2e    # main screens in Chrome, build first
npm run test:live   # signed-in flows, needs Postgres and PostgREST
```

The tests use stand-ins for outside services, so they need no keys and spend nothing.

## Status

In active development. It has connected to a real Shopify store, written pages with Gemini, and published products there. Real customer orders, paid ads and social posting are built and tested against stand-ins, but haven't been used with real accounts yet.

The computer app's address is a placeholder (`your-app.example.com`) in `desktop/`. Change it to your own before building.

## Credits

Built by [dolevdoron08-a11y](https://github.com/dolevdoron08-a11y) with Claude, Anthropic's AI, which wrote much of the code. The bundled fonts (Sora, Fredoka, Figtree) use the SIL Open Font License.
