import "server-only";

/** Keys saved inside the app (see vault.ts). Shared by every part of this server; the server's own settings always win. */
export const savedKeys = () => ((globalThis as any).__dgKeys ??= { at: 0, values: {} }) as { at: number; values: Record<string, string> };
/** Phones like to change capitals while typing a name, so SUPABASE_SECRET_KEY and Supabase_secret_key are the same thing here. The exact name wins. */
const anyCase = (k: string) => { for (const [n, x] of Object.entries(process.env)) if (n.length === k.length && n.toUpperCase() === k && x?.trim()) return x.trim(); };
export const onServer = (k: string) => process.env[k]?.trim() || anyCase(k);
const v = (k: string) => onServer(k) || savedKeys().values[k] || undefined;

/** Every environment variable the server reads, in one place. Nothing here reaches the browser. */
export const env = {
  get supabaseUrl() { return v("NEXT_PUBLIC_SUPABASE_URL"); },
  get supabaseKey() { return v("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"); },
  get supabaseSecret() { return v("SUPABASE_SECRET_KEY"); },
  get appUrl() { return (v("APP_URL") ?? v("RENDER_EXTERNAL_URL") ?? "http://localhost:3000").replace(/\/$/, ""); },
  /** Who runs this copy of the app and sees the checks of its keys. Without it: whoever made the first account. */
  get ownerEmail() { return v("OWNER_EMAIL"); },
  get encryptionKey() { return v("ENCRYPTION_KEY"); },
  get anthropicKey() { return v("ANTHROPIC_API_KEY"); },
  get anthropicModel() { return v("ANTHROPIC_MODEL") ?? "claude-sonnet-5-6"; },
  get geminiKey() { return v("GEMINI_API_KEY"); },
  get geminiModel() { return v("GEMINI_MODEL"); },
  get shopifyId() { return v("SHOPIFY_CLIENT_ID"); },
  get shopifySecret() { return v("SHOPIFY_CLIENT_SECRET"); },
  /** Shopify's own install link for the app. With it, nobody has to type a store address. */
  get shopifyInstall() { return v("SHOPIFY_INSTALL_URL"); },
  get shopifySignup() { return v("SHOPIFY_SIGNUP_URL") ?? "https://www.shopify.com/free-trial"; },
  /** Set after switching Google on in Supabase. */
  get google() { return v("GOOGLE_SIGN_IN") === "true"; },
  get metaId() { return v("META_APP_ID"); },
  get metaSecret() { return v("META_APP_SECRET"); },
  get metaVersion() { return v("META_GRAPH_VERSION") ?? "v26.0"; },
  get replicateToken() { return v("REPLICATE_API_TOKEN"); },
  get replicateModel() { return v("REPLICATE_VIDEO_MODEL"); },
  /** Turns still photos into moving clips. Any image-to-video model on Replicate works: its own input list is read first. */
  get clipModel() { return v("REPLICATE_CLIP_MODEL") ?? v("REPLICATE_VIDEO_MODEL"); },
  get metaConfig() { return v("META_LOGIN_CONFIG_ID"); },
  get tiktokKey() { return v("TIKTOK_CLIENT_KEY"); },
  get tiktokSecret() { return v("TIKTOK_CLIENT_SECRET"); },
  get googleId() { return v("GOOGLE_CLIENT_ID"); },
  get googleSecret() { return v("GOOGLE_CLIENT_SECRET"); },
  get adVoice() { return v("AD_VOICE_ID") ?? env.elevenVoice; },
  get ffmpegPath() { return v("FFMPEG_PATH"); },
  get resendKey() { return v("RESEND_API_KEY"); },
  get emailFrom() { return v("EMAIL_FROM"); },
  get assistantModel() { return v("ASSISTANT_MODEL") ?? env.anthropicModel; },
  get elevenKey() { return v("ELEVENLABS_API_KEY"); },
  get elevenVoice() { return v("ELEVENLABS_VOICE_ID") ?? "JBFqnCBsd6RMkjVDRZzb"; },
  get cronSecret() { return v("CRON_SECRET"); },
  get stripeKey() { return v("STRIPE_SECRET_KEY"); },
  get stripeWebhookSecret() { return v("STRIPE_WEBHOOK_SECRET"); },
  get stripeGrowth() { return v("STRIPE_PRICE_GROWTH"); },
  get stripeScale() { return v("STRIPE_PRICE_SCALE"); },
};

/** The app has a database and accounts. Without them it shows how to set them up, and nothing else. */
export const isConfigured = () => !!(env.supabaseUrl && env.supabaseKey && env.supabaseSecret);
/** Only for this project's own automated tests, which need a pretend workspace. Missing keys can never switch it on, and neither can a real app that has a database. */
export const isDemoMode = () => process.env.DROPGENIUS_TESTS === "practice" && !isConfigured();
const liveServicesAllowed = () => !isDemoMode() || process.env.NODE_ENV !== "production";
/** Something that can think and write is switched on: Claude, or Google's Gemini, which has a free level. */
export const claudeConfigured = () => !!env.anthropicKey && liveServicesAllowed();
export const aiConfigured = () => !!(env.anthropicKey || env.geminiKey) && liveServicesAllowed();
export const videoConfigured = () => !!(env.replicateToken && env.replicateModel) && liveServicesAllowed();
export const voiceConfigured = () => !!env.elevenKey && liveServicesAllowed();
export const emailConfigured = () => !!(env.resendKey && env.emailFrom) && !isDemoMode();
export const shopifyConfigured = () => !!(env.shopifyId && env.shopifySecret && env.encryptionKey) && !isDemoMode();
export const metaConfigured = () => !!(env.metaId && env.metaSecret && env.encryptionKey) && !isDemoMode();
export const clipsConfigured = () => !!env.replicateToken && liveServicesAllowed();
export const tiktokConfigured = () => !!(env.tiktokKey && env.tiktokSecret && env.encryptionKey) && !isDemoMode();
export const youtubeConfigured = () => !!(env.googleId && env.googleSecret && env.encryptionKey) && !isDemoMode();
export const billingConfigured = () => !!(env.stripeKey && env.stripeWebhookSecret && env.stripeGrowth && env.stripeScale) && !isDemoMode();
