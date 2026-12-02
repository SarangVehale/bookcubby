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

export const createClient = () => ({
  auth: {
    getSession: async () => ({ data: { session: null }, error: null }),
    getUser: async () => ({ data: { user: null }, error: null }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
    signOut: async () => ({ error: null }),
  },
  from: () => stand(),
  rpc: () => stand(),
  functions: stand(),
  storage: stand(),
  channel: () => stand(),
});

export class PostgrestError extends Error {}
