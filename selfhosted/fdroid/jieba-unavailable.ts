// F-Droid builds only (see recipe.yml): jieba-wasm ships prebuilt WebAssembly,
// which F-Droid does not accept, so this replaces src/utils/jieba.ts. Never
// becoming ready makes speed reading use the system's word segmentation;
// Chinese word glosses are unavailable.
const initJieba = async (): Promise<void> => {};

const isJiebaReady = (): boolean => false;

const cutZh = (text: string): string[] => [text];

export { initJieba, isJiebaReady, cutZh };
