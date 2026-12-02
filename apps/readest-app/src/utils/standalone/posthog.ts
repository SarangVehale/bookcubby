// Standalone builds never start analytics, so the real library is replaced by
// this empty stand-in and its code is left out of the app.
const noop = () => undefined;
const posthog = new Proxy(
  {},
  {
    get: (_target, property) => (property === 'then' ? undefined : noop),
  },
) as Record<string, (...args: unknown[]) => unknown>;

export default posthog;
