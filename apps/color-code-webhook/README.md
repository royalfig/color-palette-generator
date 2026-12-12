# color-code-webhook

A Cloudflare Worker that highlights a Ghost post's code cards whenever the post is published or edited. It uses
`@royalfig/color-code` (see that package's README for what it does to a post).

## Setup

1. In Ghost Admin, go to Settings → Integrations → Add custom integration. Copy the **Admin API key**.
2. Set the settings in `wrangler.jsonc` `vars`: `GHOST_URL`, `BASE_COLOR`, `PALETTE_KIND`, `PALETTE_STYLE`.
3. Add the secrets, then deploy:
   ```bash
   pnpm wrangler secret put GHOST_ADMIN_API_KEY
   pnpm wrangler secret put WEBHOOK_SECRET      # any long random string
   pnpm run deploy
   ```
4. Create a webhook on that integration for each of the events below. Use the Worker URL as the target and the same
   secret. With ghst:
   ```bash
   for e in post.published post.published.edited page.published page.published.edited; do
     ghst webhook create --event $e --target-url https://color-code-webhook.<you>.workers.dev --secret "$WEBHOOK_SECRET"
   done
   ```

## Behaviour and caveats

- Use `pnpm run deploy`, not `pnpm deploy` (that's pnpm's own built-in command). The scripts build the workspace
  packages the Worker imports first, so a fresh clone deploys without a separate build.
- Hand-pasted ColorCode Pro embeds are **not** converted by the Worker. Convert them with a reviewed CLI run
  (`color-code ghost --dry-run`, then `color-code ghost`).

- Each request gets a 202 immediately (Ghost waits at most 2s) and the work runs in `waitUntil`. Results are in the
  Worker logs.
- The Worker re-reads the post and saves with that `updated_at`, so a concurrent edit makes the save fail instead of
  being overwritten.
- The Worker's own save fires `post.published.edited` again. That run finds nothing to change, so there is no loop.
- **The newsletter email is sent from the content as it stood at publish time**, before the Worker runs. If a post is
  going out by email, run `color-code ghost --slug <draft>` first.
- If the editor is still open on the post after the Worker saves it, Ghost reports a conflict on your next save. Reload
  the editor.

`pnpm run check:bundle` reports the bundle size (about 430 KiB gzipped).
