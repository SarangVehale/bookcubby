// Standalone builds have no account service: nobody signs in, so the real
// client is replaced by this stand-in. Everything it is asked for answers
// "nothing", the way a signed-out client does.
type Answer = { data: null; error: null };
const nothing: Answer = { data: null, error: null };

const stand = (): unknown =>
  new Proxy(function () {}, {
    get: (_target, property) => {
      if (property === 'then') return (resolve: (value: Answer) => void) => resolve(nothing);
      return stand();
    },
    apply: () => stand(),
  });

const known: Record<string, (...args: unknown[]) => unknown> = {
  getSession: async () => ({ data: { session: null }, error: null }),
  getUser: async () => ({ data: { user: null }, error: null }),
  onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
  signOut: async () => ({ error: null }),
};

// Any other sign-in call answers as a signed-out client would.
const auth = new Proxy(known, {
  get: (target, property: string) =>
    property === 'then'
      ? undefined
      : (target[property] ??
        (async () => ({ data: nothing.data, error: new Error('Signed out') }))),
});

export const createClient = () => ({
  auth,
  from: () => stand(),
  rpc: () => stand(),
  functions: stand(),
  storage: stand(),
  channel: () => stand(),
});

export class PostgrestError extends Error {}
