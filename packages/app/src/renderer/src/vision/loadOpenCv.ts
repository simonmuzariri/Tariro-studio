import type { Cv } from './pipeline';

/**
 * Start OpenCV.js from its source text. The official build is a classic script (it assigns
 * globals), so it runs through an indirect eval, in global scope, inside the vision worker (which
 * the page's content security policy does not cover) or in Node for the tests. Node's own globals
 * are hidden from it, so it starts as it does in a browser (its Node mode would take over the
 * process's error handling).
 */
export function loadOpenCv(source: string): Promise<{ cv: Cv }> {
  return new Promise((resolve, reject) => {
    const g = globalThis as { cv?: Cv };
    try {
      (0, eval)(`(function (process, require, module, define) {${source}\n})`)(undefined, undefined, undefined, undefined);
    } catch (e) {
      reject(e instanceof Error ? e : new Error(String(e)));
      return;
    }
    if (!g.cv) {
      reject(new Error('OpenCV.js did not start.'));
      return;
    }
    // Ready when its classes exist, on the global `cv` (which is replaced by the started module:
    // keep reading it). It is handed over wrapped: the module has a `then` method, so a promise
    // resolved with it would wait on it for ever.
    const started = Date.now();
    const check = () => {
      const cv = g.cv;
      if (cv?.Mat) resolve({ cv });
      else if (Date.now() - started > 60_000) reject(new Error('OpenCV.js took too long to start.'));
      else setTimeout(check, 50);
    };
    check();
  });
}
