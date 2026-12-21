/** The library's Share button: asks the sharing screen to start as it opens. */
let requested = false;

export const requestShare = () => {
  requested = true;
};

export const takeShareRequest = () => {
  const was = requested;
  requested = false;
  return was;
};
