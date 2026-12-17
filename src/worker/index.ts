// Placeholder entrypoint so the worker test pool can load wrangler.jsonc `main`.
// Replaced by the real Hono app in a later task.
export default {
  async fetch(): Promise<Response> {
    return new Response('not implemented', { status: 501 });
  },
};
