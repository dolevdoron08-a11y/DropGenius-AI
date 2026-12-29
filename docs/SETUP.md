# Detailed setup

For a short start, see the [README](../README.md). This page covers every service.

Copy `.env.example` to `.env.local`, fill in what you need, and restart. **Advanced > Settings > Connections** shows what's still missing.

### 1. Supabase (accounts and database)

1. Create a project at [supabase.com](https://supabase.com).
2. **New project:** in **SQL Editor**, run `supabase/setup/new-project.sql` once, then run `npm run setup` here. It asks for the three keys, checks them and creates the rest, so you can skip steps 3 and 5.
   **Or one by one:** run every file in `supabase/migrations` in order, from `0001` to `0014`. If you ran some of them before, run only the new ones.
3. From **Project Settings > API Keys**, copy the project URL, publishable key and secret key.
4. Under **Authentication > URL Configuration**, set the Site URL to your `APP_URL` and add `<APP_URL>/**` to the redirect URLs.
   - **Emails to other people:** Supabase's own mail service only writes to members of your Supabase team, and only a few times an hour. Before anyone else signs up, add your own under **Authentication > Emails > SMTP Settings** (Resend works).
   - **Links that also work on another device (optional):** in **Authentication > Emails**, change the link in "Confirm signup" to `{{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&type=email`, in "Reset password" to `{{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&type=recovery&next=/reset?step=new`, and in "Change email address" to `{{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&type=email_change&next=/app/account`.
   - **Continue with Google (optional):** switch it on under **Authentication > Sign In / Providers > Google** with the keys from Google Cloud, then set `GOOGLE_SIGN_IN=true`.
   - **Leaked passwords (optional, paid plan):** turn on leaked password protection under **Authentication > Sign In / Providers > Email**.
5. Set `ENCRYPTION_KEY` to the output of `openssl rand -base64 32`. Keep it safe: if it changes, every store and ad account has to be reconnected.

Signing up creates the person's workspace automatically. Everyone manages their own account under **My account**: name, email, password, signing out other devices, a copy of their data, and deleting the account. Changing the email or password, and deleting, asks for the password again. Deleting first stops everything, turns off paid ads and gives Shopify its access back. It refuses while a paid plan or an ad is still running.

### 2. The AI

**Google Gemini (has a free level):** create a key in [Google AI Studio](https://aistudio.google.com) and set `GEMINI_API_KEY`, or paste it in the app under **Check my setup**. It writes pages, ads and posts, and runs **Ask me**.

**Claude (paid by use):** used instead of Gemini when its key is set. It also adds web research.

Create a key in the [Claude Console](https://platform.claude.com) and set `ANTHROPIC_API_KEY`. The default model is `claude-sonnet-5-6`; set `ANTHROPIC_MODEL` to change it. Web research costs extra per search on top of tokens, so set a spend limit in the Console.

The same key runs **Ask me**. Set `ASSISTANT_MODEL` to use a stronger model there than elsewhere.

**How the assistant works**

- It's Claude with about 30 tools in `src/lib/agent/tools.ts`. Each one is a `read`, a `do` or an `ask`.
- `do` tools are ordinary work that costs nothing outside: finding products, writing pages, ads, posts and scripts, changing a price in the app, checking orders, the emergency stop.
- `ask` tools only put a yes/no button in the chat: publishing, ads, refunds, customer emails, stuck orders, spending limits, automatic orders, changing seller, deleting. **There is no tool that presses the button**, so neither a clever message nor text hidden in an order can get past it. Real money for automatic orders can only be switched on by the owner on its own screen.
- Numbers come from `src/lib/agent/sales.ts`, which adds up real orders. It lists what isn't known, such as store visits and ad spend per day.
- The ticks next to a reply are recorded by the server when a tool really finishes. They don't come from the AI's words.
- Customer emails and street addresses are never sent to the AI. Customer names, order contents and tracking numbers are.
- Chats are private to each person, enforced in Postgres.
- **Cost control:** a monthly message limit and a monthly dollar limit per plan (`chatUsd` in `src/lib/plans.ts`), at most 12 rounds per message, and 20 messages a minute. The dollar limit is checked before every round. Also set a spend limit in the Claude Console.

**Talking:** tap the microphone, speak, and it answers out loud and listens again. Tap the drop to interrupt. Buttons still have to be pressed. Set `ELEVENLABS_API_KEY` for a natural voice. Recordings are passed on and never saved here. Microphones need an https address.

### 3. Shopify

Open **Shopify** in the app's menu. It shows these steps with the exact values to copy (**Show me how**).

1. If the database was set up before version 0.8, run `supabase/setup/update.sql` in Supabase first.
2. At [dev.shopify.com/dashboard](https://dev.shopify.com/dashboard), signed in with the account that owns the store, choose **Create app**, then **Start from Dev Dashboard**.
3. App URL: `APP_URL/api/oauth/shopify/install`. Allowed redirection URL: `APP_URL/api/oauth/shopify/callback`. Scopes: copy them from the app's screen. Press **Release**.
4. Put the app's Client ID and secret on the server as `SHOPIFY_CLIENT_ID` and `SHOPIFY_CLIENT_SECRET`, and restart it.
5. Ask for **protected customer data** (name, email, phone, address). Without it, orders have no address and nothing can be sent.
6. In DropGenius AI, press **Connect Shopify**.

**What Shopify decides, not this app**

| Thing | What it needs |
| --- | --- |
| Opening a store | Done on Shopify's own site. The app links there and never takes payment for it. |
| Really selling | A paid Shopify plan, a payment provider, and the store password turned off. |
| Your own stores | No review, when the app is made in the same Shopify account as the stores. |
| One store outside your account | Custom distribution. Since 20 November 2026, new apps of this kind also need an IP allowlist. |
| Other people's stores | Public distribution and Shopify's review. Subscribe the three privacy messages (`customers/data_request`, `customers/redact`, `shop/redact`) to `APP_URL/api/webhooks/shopify`, and set `SHOPIFY_INSTALL_URL` to the App Store link, because reviewed apps may not ask for a store address. |
| Orders older than 60 days | A separate permission from Shopify. The app doesn't ask for it. |
| Messages the moment something changes | The app must be online with https. Until then it checks every 10 minutes when the clock runs, or when you press **Check now**. |

**How the copying works:** `src/lib/integrations/shopify-sync.ts`. A change made in Shopify is copied here. A change made here goes to Shopify only after a yes, or inside rules the owner switched on. If the same thing changed on both sides, Shopify's version is kept and the old one stays in the log. Nothing is called published until Shopify says shoppers can open it.

**More stores:** each store is its own workspace, so products, orders, keys and spending limits never mix. They share one plan (Free 1, Growth 3, Scale 10). When Stripe isn't set up, the limit is 10. The supplier and social accounts are connected per store.

### 4. Automatic orders

1. **CJdropshipping:** make an account, open **Apps > Install App**, add **API**, then **Add API** on the [API page](https://www.cjdropshipping.com/myCJ.html#/apikey). Paste the key in the app. Add money to your CJ wallet: that wallet is the only thing the app can pay with. It never sees a card.
2. **Keep it running:** set `CRON_SECRET` and `CLOCK=on` on the server, and the app wakes itself every 2 minutes. On Vercel, run `supabase/setup/clock.sql` instead in Supabase with your address and the same secret. Or run `npm run clock` on a computer that stays on. Without this, new orders are still bought when Shopify sends a message, but retries, tracking checks, stock updates and reports don't happen. The app shows a red warning when the clock stops.
3. In the app, open **I can send your orders for you** and follow the list. Choose **Send a test order first**: it makes CJ sandbox orders, charges nothing and never marks anything as sent.
4. When a test order works, turn on real money.

**What stops it and asks you:** possible fraud, more things than usual, over a spending limit, a sale that would lose money, a price that jumped, slow delivery, a missing address, an item or size nobody has matched, sold out with no backup, an empty wallet, a refused order, a supplier that cancels, a payment it can't confirm, a customer who wants a refund or a change.

**How it never buys twice**

- Each purchase has a fixed number that CJ treats as the same order if it's sent again.
- Postgres allows one live purchase per customer order, and purchases can only move forward.
- Limits are checked and the money is reserved in one locked step. Limits are in US dollars and days are UTC.
- If a payment gets no answer, it looks at the order on CJ first. It pays again only if CJ still says unpaid, and only with the same payment number.

**What counts as shipped:** CJ's own status says shipped *and* there's a tracking number. A tracking number alone can just be a printed label.

**Customer addresses** are read from Shopify and passed straight to CJ. They aren't stored here.

**Customer help page:** `<APP_URL>/help/<workspace id>`. The link is under **More rules**. Add it to your store.

### 5. Meta ads

Create a Business app with the Marketing API, add `<APP_URL>/api/oauth/meta/callback` as a valid OAuth redirect, and set `META_APP_ID` and `META_APP_SECRET`. It works for people with a role on your app straight away. Everyone else needs Meta's app review for `ads_management` and `ads_read`.

### 6. Everything else

- **Replicate:** set the token and a text-to-video model such as `owner/model` that accepts a `prompt` input.
- **Resend:** verify your domain, then set `RESEND_API_KEY` and `EMAIL_FROM`.
- **Stripe:** create two monthly prices and put their ids in `STRIPE_PRICE_GROWTH` and `STRIPE_PRICE_SCALE`. Send `customer.subscription.created`, `.updated` and `.deleted` to `<APP_URL>/api/webhooks/stripe`. Prices shown in the app are placeholders in `src/lib/plans.ts`: match them to Stripe.

## Put it online

The app has to be online with https before Shopify and CJdropshipping can send it messages.

**Render (simplest, `render.yaml` is ready):** put this folder in a private GitHub repository. At render.com choose New, then Blueprint, pick the repository and fill in the values it asks for. It builds the app, adds the free voice, makes the secrets and runs its own clock. It needs a paid plan, because free ones fall asleep. It needs the 2 GB plan: making a video uses about 1.6 GB. If you already saved store or seller keys on your computer, copy that `ENCRYPTION_KEY` over instead of making a new one.

**Any other host that keeps Node running:** `npm ci --include=dev && npm run voice && npm run build`, then `npm start`, with `APP_URL`, `CLOCK=on` and the rest of `.env.example`.

**Vercel:** add the variables, leave `CLOCK` empty and run `supabase/setup/clock.sql`. Use a plan that allows 300-second functions. The free voice doesn't fit there, so use ElevenLabs.

After that, change the redirect addresses at Supabase, Shopify, Meta, TikTok and Google to the new address.

### Check that it really works

- In the app: **More**, **Settings**, **Connections**, **Check my setup**. It contacts every service with your keys and says what works. Nothing is bought, sent or posted. Claude gets one very short question, which costs a tiny amount.
- On the command line, while the app runs: `npm run check`.
- For an uptime monitor: `/api/health/full` answers 200 when all is well and 503 when the database fails, the clock stops or orders are stuck. `/api/health` only says that the app is switched on.

Keys and hosting are shown only to the person who runs the app: `OWNER_EMAIL`, or whoever made the first account.

## How it's organised

```
src/app            pages, and API routes under api/
src/components     one file per screen, plus shared pieces in ui.tsx and charts.tsx
src/components/easy the simple screens, the helper and its drawings
src/lib/guide.ts   the six steps, the plain wording and what comes next
src/lib/actions.ts every change the app can make, with its validation, role and rate limit
src/lib/approvals.ts   the only code that performs a protected action
src/lib/agent          the assistant: tools, rules, sales maths, conversation, simple mode
src/lib/autopilot      automatic orders: engine, rules, clock jobs, customer help
src/lib/tasks.ts       the assistant's planner and step runner
src/lib/services.ts    content generation and product research
src/lib/ai             Claude client, output schemas, templates used only by the tests
src/lib/integrations   Shopify, Meta, suppliers, video, email, Stripe
src/lib/db             one interface, Supabase, plus an in-memory one used only by the tests
supabase/migrations    tables, Row Level Security, database guards
```

### Safety, and where it's enforced

- **Approvals** freeze a snapshot of what will run and its fingerprint. Postgres refuses to skip a step, edit a request, or approve without a person. Two people approving at once runs it once.
- **Unclear results** (a timeout after sending) are marked "Needs checking" and never repeated automatically.
- **Workspace privacy** is Row Level Security, plus foreign keys that can't point into another workspace.
- **Browsers can't write** approvals, plans, logs, tokens or "published" states, even by calling Supabase directly.
- **Emergency stop** is checked before every assistant step and every outside action. Anyone can press it. Only an owner or admin can resume.
- **Store and ad tokens** are encrypted with AES-256-GCM and tied to their workspace.

### Adding a supplier or video provider

For search, implement `SupplierAdapter` in `src/lib/integrations/suppliers.ts`. For automatic buying, implement `SupplierPort` from `src/lib/autopilot/ports.ts`. For video, implement `VideoProvider` in `video.ts`.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Start for development |
| `npm run build`, then `npm start` | Production build, then run it |
| `npm run phone` | Open the app on a phone on the same Wi-Fi |
| `npm run typecheck` | Check types |
| `npm run check` | Contact every service with your keys and say what works |
| `npm run clock` | Wake automatic orders every 5 minutes from this computer |
| `npm run check:shopify` | Check every Shopify call against their official schema (see the file for setup) |
| `npm test` | Unit and integration tests |
| `npm run test:rls` | Prove the database rules on a throwaway Postgres (Mac or Linux, needs Postgres installed) |
| `npm run test:e2e` | Click through every main flow in Chrome (build first) |
| `npm run test:live` | Signed-in mode against Postgres and [PostgREST](https://github.com/PostgREST/postgrest/releases) (build first, set `POSTGREST` to its path) |

## Video ads and marketing

**Already set up the database?** Run `supabase/setup/add-marketing.sql` once in Supabase > SQL Editor. New projects get it from `new-project.sql`.

| Part | What it needs | Cost |
| --- | --- | --- |
| Writing ads, studying products | `ANTHROPIC_API_KEY` | By use |
| Putting videos together, music | Nothing. ffmpeg comes with `npm install`; the four tracks are original (`assets/music/README.txt`) | Free |
| Voice | `npm run voice` once (350 MB, runs on your computer), or `ELEVENLABS_API_KEY` | Free, or by use |
| Photos that move | `REPLICATE_API_TOKEN` and `REPLICATE_CLIP_MODEL` (an image-to-video model). At most 2 clips for each ad | Each clip |
| Facebook, Instagram, paid ads | A Meta app: Facebook Login, Instagram and Marketing API. `META_APP_ID`, `META_APP_SECRET` | Posts are free; you pay Meta for ads |
| TikTok | A TikTok app: Login Kit and Content Posting API (Upload). `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET` | Free |
| YouTube | A Google Cloud project with YouTube Data API v3. `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Free |

Sign-in return addresses to enter at each platform: `<APP_URL>/api/oauth/meta/callback`, `/api/oauth/tiktok/callback`, `/api/oauth/youtube/callback`.

What the platforms decide, not this app:
- **TikTok** wants a person to agree to every direct post, and removes videos with promotional text on them. So the app sends a clean version to the owner's TikTok inbox, and they press Post.
- **YouTube** keeps every upload private until Google has checked the app. The app shows these as "Only you can see it", never as live.
- **Meta** has to approve the app before it can work with accounts that don't belong to the app's own team. Instagram has to be a business or creator account linked to a Facebook page.
- **TikTok Ads and Google Ads** aren't built. Paid ads run on Facebook and Instagram only.

How money and posting stay safe (`src/lib/marketing`):
- The most an ad can cost is set aside in the database, under a lock, before anything is created (`reserve_ads`). It counts in full until Meta's final cost is known.
- Ads use a budget for their whole life, not a daily one. Everything is created switched off, and the campaign is switched on last.
- Every upload keeps the platform's own id, and the platform is asked what happened before anything is tried again. The database refuses "published" without that id.
- The emergency stop, turning marketing off and unlinking Facebook all switch paid ads off at Meta, and say so if Meta doesn't confirm.
- Rules for stopping ads: `src/lib/marketing/judge.ts`. How the next kind of ad is chosen: `chooseStyles` in `styles.ts`.

Making videos needs a server that can run a program for a few minutes. Your own computer or a normal server works. A small serverless plan may be too slow.
