// Puts the built app in ui/ and one walkthrough into a single page that opens from disk, with no server.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIST = fileURLToPath(new URL('../ui/dist', import.meta.url));

/** The built app's script and styles. Read before any agent call, so a missing build stops the run early. */
export function readApp(dist = DIST) {
  const assets = path.join(dist, 'assets');
  const files = fs.existsSync(assets) ? fs.readdirSync(assets) : [];
  const [js, css] = ['.js', '.css'].map((ext) => files.filter((f) => f.endsWith(ext)).map((f) => fs.readFileSync(path.join(assets, f), 'utf8')));
  // An older build does not look for the data in the page, or cannot show comments.
  if (js.length !== 1 || css.length !== 1 || !js[0].includes('data-live')) {
    const ui = path.dirname(dist);
    throw new Error(`The app is not built, or its build is too old. Run:\n  npm --prefix "${ui}" install\n  npm --prefix "${ui}" run build`);
  }
  return { js: js[0], css: css[0] };
}

/** @param json what toJson returns. It holds code from the pull request, so no "<" may reach the HTML parser.
 *  @param live true when prwalk --serve is behind the page: it may then talk to that server, and only that. */
export function appPage({ js, css }, json, { live = false } = {}) {
  return `<!doctype html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'${live ? "; connect-src 'self'" : ''}">
<title>prwalk</title>
<style>${css.replace(/<\/style/gi, '<\\/style')}</style></head>
<body><div id="root"></div>
<script type="application/json" id="walkthrough-data"${live ? ' data-live' : ''}>${json.replaceAll('<', '\\u003c')}</script>
<script type="module">${js.replace(/<(?=\/script|!--)/gi, '\\x3c')}</script>
</body></html>
`;
}
